-- ============================================================
-- MY WISE — uploading real files to the knowledge base
-- 20260918100000_knowledge_files.sql
--
-- Until now a source could only be created by POSTing its whole text as a
-- JSON string, and the entire import ran inside one edge function call. That
-- works for a psalm and falls over for a Bible, for three separate reasons:
--
--   1. The text had to fit in a JSON request body, and be held in memory as a
--      string on both sides.
--   2. Embeddings were written back ONE CHUNK AT A TIME — a separate UPDATE
--      round trip per chunk. A Bible is ~4,900 chunks at ~220 tokens each, so
--      that alone is two to four minutes of pure latency, before a single
--      embedding is computed. Edge functions are killed long before that.
--   3. Any failure lost the whole import, because there was nowhere to record
--      how far it had got.
--
-- So this migration adds the three things that were missing: somewhere to put
-- the file, a job row that remembers progress, and a way to write thousands of
-- embeddings in a handful of statements instead of thousands.
-- ============================================================

-- ── 1. Where the file lives ──────────────────────────────────────────────────
--
-- Private bucket. Nothing here is public, ever: an uploaded text may be a
-- licensed translation, a church's teaching material, or someone's own
-- journal-adjacent notes.

-- Guarded on the storage schema existing, so this migration also applies to a
-- plain Postgres — the verification harness runs one, and a migration that can
-- only be tested against a live Supabase project is a migration that does not
-- get tested.

DO $storage$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE NOTICE 'no storage schema here; skipping bucket and policies';
    RETURN;
  END IF;

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'knowledge', 'knowledge', FALSE,
    104857600,  -- 100 MB at the bucket; per-plan limits are tighter (below)
    ARRAY[
      'text/plain','text/markdown','text/csv','text/tab-separated-values',
      'application/json','application/xml','text/xml','text/html',
      'application/pdf','application/epub+zip',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword','application/octet-stream'
    ]
  )
  ON CONFLICT (id) DO UPDATE
    SET file_size_limit    = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types,
        public             = FALSE;

  -- Objects are laid out as  <account_id>/<source_id>/<filename>  so one
  -- expression covers every case: you may touch an object whose first path
  -- segment is an account you belong to.
  --
  -- Note the deliberate asymmetry. Reads and deletes are allowed straight from
  -- the browser, because those are safe and useful — download your own file,
  -- remove a source. INSERT is NOT: uploads go through a signed URL minted by
  -- an edge function that has already checked the plan's size limit. Without
  -- that, the limit would be a suggestion the browser could decline to follow.

  EXECUTE 'DROP POLICY IF EXISTS "knowledge read own account" ON storage.objects';
  EXECUTE $p$
    CREATE POLICY "knowledge read own account" ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'knowledge'
        AND (storage.foldername(name))[1] IN (
          SELECT am.account_id::TEXT FROM account_members am WHERE am.user_id = auth.uid()
        )
      )
  $p$;

  EXECUTE 'DROP POLICY IF EXISTS "knowledge delete own account" ON storage.objects';
  EXECUTE $p$
    CREATE POLICY "knowledge delete own account" ON storage.objects
      FOR DELETE TO authenticated
      USING (
        bucket_id = 'knowledge'
        AND (storage.foldername(name))[1] IN (
          SELECT am.account_id::TEXT FROM account_members am WHERE am.user_id = auth.uid()
        )
      )
  $p$;
END
$storage$;

-- ── 2. What the source remembers about its file ──────────────────────────────

ALTER TABLE knowledge_sources
  ADD COLUMN IF NOT EXISTS storage_path  TEXT,
  ADD COLUMN IF NOT EXISTS file_name     TEXT,
  ADD COLUMN IF NOT EXISTS file_size     BIGINT,
  ADD COLUMN IF NOT EXISTS mime_type     TEXT,
  -- What the parser made of the file, in plain words: which extractor ran,
  -- how many pages or chapters it found, anything it had to skip. Shown in
  -- the UI, because "why does my PDF only have 3 passages" is otherwise
  -- unanswerable.
  ADD COLUMN IF NOT EXISTS parse_note    TEXT,
  ADD COLUMN IF NOT EXISTS source_format TEXT;

-- 'queued' and 'parsing' join the existing states. A source is only ever
-- 'ready' when its chunks are all stored — search reads ready sources only,
-- so a half-imported book stays invisible rather than half-answering.
ALTER TABLE knowledge_sources DROP CONSTRAINT IF EXISTS knowledge_sources_status_check;
ALTER TABLE knowledge_sources ADD CONSTRAINT knowledge_sources_status_check
  CHECK (status IN ('pending','queued','parsing','indexing','ready','failed'));

-- ── 3. The job ───────────────────────────────────────────────────────────────
--
-- One row per import, holding exactly enough state to pick the work back up
-- after the worker is killed mid-way. The cursors are the whole point: a
-- worker that dies at chunk 3,200 restarts at chunk 3,200.

CREATE TABLE IF NOT EXISTS knowledge_import_jobs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Nullable, and SET NULL rather than CASCADE, because a job outlives its
  -- source. Cancelling an import deletes the half-built source — and with
  -- CASCADE the job row went with it, so the UI had nothing left to show and
  -- the record of what happened was gone. A job is the history of an attempt;
  -- it should survive the thing it was attempting.
  source_id      UUID REFERENCES knowledge_sources(id) ON DELETE SET NULL,

  status         TEXT NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued','parsing','chunking','embedding','done','failed','cancelled')),

  -- Progress, as the UI shows it.
  total_chunks   INT NOT NULL DEFAULT 0,
  stored_chunks  INT NOT NULL DEFAULT 0,
  embedded_chunks INT NOT NULL DEFAULT 0,

  -- Where to resume. `embed_cursor` is an ordinal, not an offset, so it stays
  -- correct even if chunk numbering is ever made sparse.
  embed_cursor   INT NOT NULL DEFAULT 0,

  -- Crash protection. A worker takes the job by stamping `claimed_at`; another
  -- worker may steal a job whose claim has gone stale, which is what makes the
  -- thing self-healing rather than permanently stuck.
  claimed_at     TIMESTAMPTZ,
  claimed_by     TEXT,
  slices         INT NOT NULL DEFAULT 0,

  error          TEXT,
  note           TEXT,

  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS knowledge_jobs_user_idx
  ON knowledge_import_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_jobs_source_idx
  ON knowledge_import_jobs(source_id);
-- Finding work to resume: the partial index keeps this cheap however many
-- finished jobs pile up.
CREATE INDEX IF NOT EXISTS knowledge_jobs_live_idx
  ON knowledge_import_jobs(claimed_at)
  WHERE status IN ('queued','parsing','chunking','embedding');

ALTER TABLE knowledge_import_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own import jobs" ON knowledge_import_jobs;
CREATE POLICY "own import jobs" ON knowledge_import_jobs
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- Deliberately no INSERT/UPDATE policy for the browser. Progress numbers are
-- written by the worker with the service role; a client that could write them
-- could claim an import finished that never ran.

-- ── 4. Writing thousands of embeddings without thousands of round trips ──────
--
-- This is the fix for the timeout. One statement per batch instead of one per
-- chunk: ~51 statements for a Bible rather than ~4,900.
--
-- Vectors arrive as text because PostgREST cannot send a vector[] — each
-- element is cast on the way in, which also means a malformed vector raises
-- here rather than being silently stored.

-- Created dynamically, the same way search_knowledge_semantic is: the body
-- mentions the vector type, and naming a type that does not exist makes the
-- whole migration fail to parse rather than fail at call time. Where pgvector
-- is absent the function still exists and returns 0, so the worker has one
-- code path instead of a special case — a text with no embeddings is a
-- supported state (searchable by words), not an error.

DO $emb$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.set_chunk_embeddings(
        target_source UUID,
        ords          INT[],
        vecs          TEXT[]
      )
      RETURNS INT
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public, extensions
      AS $body$
      DECLARE
        n INT;
      BEGIN
        -- Mismatched arrays would pair ordinals with the wrong vectors, which
        -- is the worst failure available here: a passage that comes back for
        -- the wrong question, and looks perfectly fine doing it.
        IF array_length(ords, 1) IS DISTINCT FROM array_length(vecs, 1) THEN
          RAISE EXCEPTION 'ords and vecs must be the same length';
        END IF;
        IF array_length(ords, 1) IS NULL THEN RETURN 0; END IF;

        UPDATE knowledge_chunks c
           SET embedding = v.vec::vector
          FROM (
            SELECT UNNEST(ords) AS ordinal, UNNEST(vecs) AS vec
          ) v
         WHERE c.source_id = target_source
           AND c.ordinal = v.ordinal;

        GET DIAGNOSTICS n = ROW_COUNT;
        RETURN n;
      END;
      $body$;
    $fn$;
  ELSE
    RAISE NOTICE 'pgvector unavailable; set_chunk_embeddings will be a no-op';
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.set_chunk_embeddings(
        target_source UUID,
        ords          INT[],
        vecs          TEXT[]
      )
      RETURNS INT
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      BEGIN
        IF array_length(ords, 1) IS DISTINCT FROM array_length(vecs, 1) THEN
          RAISE EXCEPTION 'ords and vecs must be the same length';
        END IF;
        RETURN 0;
      END;
      $body$;
    $fn$;
  END IF;
END
$emb$;

-- ── 5. Claiming and releasing work ───────────────────────────────────────────

/**
 * Take a job, or refuse.
 *
 * Returns the job row when this caller now owns it. `FOR UPDATE SKIP LOCKED`
 * means two workers racing on the same job cannot both win — one gets it, the
 * other is told no and goes away, rather than both marching through the same
 * embedding batches and paying for them twice.
 *
 * A claim older than `stale_after` is treated as abandoned. That is what makes
 * a killed worker recoverable without anyone intervening.
 */
CREATE OR REPLACE FUNCTION public.claim_import_job(
  target_job  UUID,
  worker      TEXT,
  stale_after INTERVAL DEFAULT INTERVAL '2 minutes'
)
RETURNS SETOF knowledge_import_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  j knowledge_import_jobs%ROWTYPE;
BEGIN
  SELECT * INTO j FROM knowledge_import_jobs
   WHERE id = target_job
     AND status IN ('queued','parsing','chunking','embedding')
     AND (claimed_at IS NULL OR claimed_at < NOW() - stale_after)
     FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN RETURN; END IF;

  UPDATE knowledge_import_jobs
     SET claimed_at = NOW(),
         claimed_by = worker,
         slices     = slices + 1,
         updated_at = NOW()
   WHERE id = j.id
   RETURNING * INTO j;

  RETURN NEXT j;
END;
$$;

/**
 * Record progress and, when the work is finished, settle both the job and the
 * source together.
 *
 * Both in one function on purpose. A job marked done while its source still
 * says 'indexing' is a source that never becomes searchable, and that state is
 * invisible until someone asks why their Bible returns nothing.
 */
CREATE OR REPLACE FUNCTION public.advance_import_job(
  target_job   UUID,
  new_status   TEXT DEFAULT NULL,
  p_total      INT DEFAULT NULL,
  p_stored     INT DEFAULT NULL,
  p_embedded   INT DEFAULT NULL,
  p_cursor     INT DEFAULT NULL,
  p_error      TEXT DEFAULT NULL,
  p_note       TEXT DEFAULT NULL
)
RETURNS knowledge_import_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  j knowledge_import_jobs%ROWTYPE;
BEGIN
  UPDATE knowledge_import_jobs
     SET status          = COALESCE(new_status, status),
         total_chunks    = COALESCE(p_total, total_chunks),
         stored_chunks   = COALESCE(p_stored, stored_chunks),
         embedded_chunks = COALESCE(p_embedded, embedded_chunks),
         embed_cursor    = COALESCE(p_cursor, embed_cursor),
         error           = COALESCE(p_error, error),
         note            = COALESCE(p_note, note),
         -- Released on every terminal state, so a failed job is not left
         -- looking like it is still being worked on.
         claimed_at      = CASE WHEN COALESCE(new_status, status)
                                     IN ('done','failed','cancelled')
                                THEN NULL ELSE NOW() END,
         finished_at     = CASE WHEN COALESCE(new_status, status)
                                     IN ('done','failed','cancelled')
                                THEN NOW() ELSE finished_at END,
         updated_at      = NOW()
   WHERE id = target_job
   RETURNING * INTO j;

  IF NOT FOUND THEN RAISE EXCEPTION 'no such job'; END IF;

  IF j.status = 'done' THEN
    UPDATE knowledge_sources
       SET status      = 'ready',
           chunk_count = j.stored_chunks,
           embedded    = j.embedded_chunks > 0,
           error       = j.note
     WHERE id = j.source_id;
  ELSIF j.status = 'failed' THEN
    UPDATE knowledge_sources
       SET status = 'failed', error = LEFT(COALESCE(j.error, 'import failed'), 500)
     WHERE id = j.source_id;
  ELSIF j.status = 'cancelled' THEN
    -- Cancelling deletes the source outright. A half-imported book left in the
    -- library is a trap: it looks like a text you own and answers with a third
    -- of itself.
    DELETE FROM knowledge_sources WHERE id = j.source_id;
    -- Re-read, because that delete just set this row's source_id to NULL and
    -- the copy taken by RETURNING still holds the old one.
    SELECT * INTO j FROM knowledge_import_jobs WHERE id = target_job;
  ELSE
    UPDATE knowledge_sources
       SET status = CASE j.status
                      WHEN 'parsing' THEN 'parsing'
                      ELSE 'indexing'
                    END
     WHERE id = j.source_id;
  END IF;

  RETURN j;
END;
$$;

/**
 * Stop an import from the browser.
 *
 * The only job mutation a signed-in user is allowed, and it only ever moves a
 * job to 'cancelled'. The worker checks for this between slices and stops.
 */
CREATE OR REPLACE FUNCTION public.cancel_import_job(target_job UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid UUID := auth.uid();
  j   knowledge_import_jobs%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO j FROM knowledge_import_jobs WHERE id = target_job;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF j.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF j.status IN ('done','failed','cancelled') THEN RETURN FALSE; END IF;

  PERFORM public.advance_import_job(target_job, 'cancelled');
  RETURN TRUE;
END;
$$;

-- ── 6. How big a file each plan may upload ───────────────────────────────────
--
-- Separate from the source-count limit, because the two constrain different
-- costs: count is storage and clutter, size is embedding spend and import
-- time. Free gets enough for a whole public-domain Bible (~4.5 MB of text),
-- because being unable to load the one text the feature exists for would make
-- the free tier pointless rather than limited.

CREATE OR REPLACE FUNCTION public.knowledge_file_limit(p TEXT)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p
    WHEN 'pro_unlimited' THEN 104857600::BIGINT   -- 100 MB
    WHEN 'pro'           THEN  52428800::BIGINT   --  50 MB
    WHEN 'plus'          THEN  20971520::BIGINT   --  20 MB
    ELSE                        8388608::BIGINT   --   8 MB
  END;
$$;

/**
 * Everything the upload endpoint needs to accept or refuse a file, in one
 * round trip: the plan, its size ceiling, and whether another source will fit.
 */
CREATE OR REPLACE FUNCTION public.knowledge_upload_allowance(target_account UUID)
RETURNS TABLE (plan TEXT, max_bytes BIGINT, sources_used INT, sources_allowed INT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ent RECORD;
BEGIN
  SELECT * INTO ent FROM public.effective_entitlement(target_account);
  plan            := COALESCE(ent.plan, 'free');
  max_bytes       := public.knowledge_file_limit(plan);
  SELECT COUNT(*) INTO sources_used FROM knowledge_sources WHERE account_id = target_account;
  sources_allowed := public.knowledge_limit(plan);
  RETURN NEXT;
END;
$$;

-- ── 7. Grants ────────────────────────────────────────────────────────────────
--
-- The same discipline as 20260918090000: REVOKE from PUBLIC first, because
-- Postgres grants EXECUTE to PUBLIC by default and a GRANT on its own is
-- decoration. Only cancel_import_job is reachable from the browser; the rest
-- are the worker's, and the worker is the service role.

DO $$
DECLARE fn TEXT; sig TEXT;
BEGIN
  FOR fn, sig IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         'set_chunk_embeddings','claim_import_job','advance_import_job',
         'cancel_import_job','knowledge_file_limit','knowledge_upload_allowance')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', fn, sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM anon', fn, sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', fn, sig);
    END IF;
  END LOOP;

  -- The one the browser may call.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.cancel_import_job(UUID) TO authenticated';
  END IF;
END $$;
