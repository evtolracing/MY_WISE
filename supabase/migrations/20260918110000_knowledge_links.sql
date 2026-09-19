-- ============================================================
-- MY WISE — linking to pages and Drive files
-- 20260918110000_knowledge_links.sql
--
-- A third way material arrives, after pasting and uploading: a link. The point
-- of doing it as a third INPUT rather than a third PIPELINE is that everything
-- downstream — parsing, chunking, embedding, the job, rebuilding — already
-- works and is already tested. A fetched page is written into the same storage
-- bucket under the same layout, so from the worker's point of view there is no
-- such thing as a linked source; there is a source with a file, which happens
-- to have arrived over HTTP.
--
-- What is genuinely new is small: where the link points, when it was last
-- fetched, and a hash of what came back so a refresh can tell whether anything
-- actually changed before spending money re-embedding it.
-- ============================================================

ALTER TABLE knowledge_sources
  ADD COLUMN IF NOT EXISTS source_url    TEXT,
  -- 'upload' | 'paste' | 'link'. Recorded because the three behave differently
  -- in the UI — only a link can be refreshed, only an upload has a file the
  -- person chose — and inferring it from which columns happen to be null is
  -- the kind of cleverness that breaks the first time a column is added.
  ADD COLUMN IF NOT EXISTS source_origin TEXT NOT NULL DEFAULT 'paste'
                          CHECK (source_origin IN ('upload','paste','link')),
  ADD COLUMN IF NOT EXISTS content_hash  TEXT,
  ADD COLUMN IF NOT EXISTS fetched_at    TIMESTAMPTZ,
  -- The title was guessed from the URL, so the page's own <title> may replace
  -- it on the first fetch. Cleared the moment that happens, and never set when
  -- the person typed a title — renaming a source someone has named themselves
  -- is the kind of helpfulness that reads as a bug.
  ADD COLUMN IF NOT EXISTS title_auto    BOOLEAN NOT NULL DEFAULT FALSE;

-- Finding an existing link before adding a second copy of it. Not a unique
-- constraint: someone may legitimately want the same page indexed twice under
-- different titles, and refusing that outright would be a rule nobody asked
-- for. The importer warns instead.
CREATE INDEX IF NOT EXISTS knowledge_sources_url_idx
  ON knowledge_sources(account_id, source_url)
  WHERE source_url IS NOT NULL;

-- Sources that already exist were either pasted or uploaded; the ones with a
-- file came from the upload path.
UPDATE knowledge_sources
   SET source_origin = CASE WHEN storage_path IS NOT NULL AND mime_type IS NOT NULL
                            THEN 'upload' ELSE 'paste' END
 WHERE source_origin = 'paste' AND storage_path IS NOT NULL;

-- ── Refreshing ───────────────────────────────────────────────────────────────

ALTER TABLE knowledge_import_jobs
  -- Tells the worker to go back to the network before parsing. A plain rebuild
  -- re-reads the file already in storage; a refresh fetches the page again
  -- first. Same job, same phases, one boolean of difference.
  ADD COLUMN IF NOT EXISTS refetch BOOLEAN NOT NULL DEFAULT FALSE;

/**
 * Start a refresh of a linked source.
 *
 * Exists as a function rather than a client-side insert because the browser
 * has no write policy on the jobs table — progress numbers are the worker's to
 * write, and a client that could insert a job could also claim one finished.
 *
 * Refuses a second job while one is already running. Two workers fetching and
 * re-chunking the same source at once would interleave two chunkings of it,
 * and a search would return the same passage twice, cut in two places.
 */
CREATE OR REPLACE FUNCTION public.refresh_linked_source(target_source UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid  UUID := auth.uid();
  src  knowledge_sources%ROWTYPE;
  acct UUID;
  j    UUID;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO src FROM knowledge_sources WHERE id = target_source;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such source'; END IF;

  acct := public.account_id_for_user(uid);
  IF src.account_id IS DISTINCT FROM acct THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF src.source_url IS NULL THEN
    RAISE EXCEPTION 'this source was not made from a link, so there is nothing to refresh';
  END IF;

  IF EXISTS (
    SELECT 1 FROM knowledge_import_jobs
     WHERE source_id = target_source
       AND status IN ('queued','parsing','chunking','embedding')
  ) THEN
    RAISE EXCEPTION 'this source is already being indexed';
  END IF;

  INSERT INTO knowledge_import_jobs (account_id, user_id, source_id, status, refetch)
  VALUES (acct, uid, target_source, 'queued', TRUE)
  RETURNING id INTO j;

  UPDATE knowledge_sources SET status = 'queued', error = NULL WHERE id = target_source;

  RETURN j;
END;
$$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- REVOKE from PUBLIC first, every time. Postgres grants EXECUTE to PUBLIC by
-- default, so a GRANT on its own is decoration — the mistake 20260918030000
-- and 20260918090000 both exist to correct.

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.refresh_linked_source(UUID) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.refresh_linked_source(UUID) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.refresh_linked_source(UUID) TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.refresh_linked_source(UUID) TO service_role';
  END IF;
END $$;
