-- ============================================================
-- MY WISE — Spiritual Journey, and the Knowledge Base behind it
-- 20260918060000_spiritual_journey.sql
--
-- Two things, and the second is what makes the first trustworthy.
--
-- 1. SPIRITUAL JOURNEY — a section beside Journal and Habits. A `path` is a
--    named multi-day journey ("Forgiveness, 21 days") made of ordered steps,
--    each with a reading, a reflection prompt and an optional practice.
--    Missions are shorter one-off challenges.
--
-- 2. KNOWLEDGE BASE — scripture and other spiritual texts the user imports,
--    chunked and embedded so the assistant can find the right passage and
--    QUOTE IT, rather than recalling it.
--
-- WHY THE KNOWLEDGE BASE IS THE POINT.
--
--   A language model asked for a verse will produce something verse-shaped
--   with total confidence. Often it is right. Sometimes the wording drifts,
--   the reference is off by a chapter, or the whole thing is a plausible
--   invention. For most subjects that is an annoyance. For someone's faith it
--   is not: they may write it down, memorise it, repeat it to someone else.
--
--   So the rule this schema exists to enforce is:
--
--       Scripture is QUOTED FROM A STORED CHUNK, never recalled.
--
--   Every chunk keeps its exact text and its reference. Retrieval returns
--   both. The assistant's tool contract says to quote only what came back and
--   to say plainly when nothing did. That is worth more than any amount of
--   prompt-level pleading not to hallucinate.
--
-- ON TRADITION. Bible-first in its defaults and starter content, open to
-- anything the user imports. `tradition` is free text rather than an enum for
-- exactly that reason — an enum here would be a statement about whose
-- practice counts.
--
-- ON COPYRIGHT. The user imports their own texts. Many translations are under
-- copyright; public-domain ones (KJV, ASV, WEB, Douay-Rheims) are not. Each
-- source records `license_note` so the position is recorded rather than
-- assumed, and nothing is bundled with the app.
-- ============================================================

-- pgvector ships with Supabase. Guarded so the local test harness, which has
-- no such extension, can still apply this file — the fallback path below
-- handles a database without it.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS vector;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pgvector unavailable; knowledge base will use text search only';
END $$;

-- ── Knowledge sources ────────────────────────────────────────────────────────
-- One imported work: a Bible, a commentary, a book of prayers, a teacher's
-- collected talks.

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  title         TEXT NOT NULL,
  -- Free text, deliberately. See the note at the top of this file.
  tradition     TEXT,
  -- 'scripture' gets special handling in the UI: its references are citable
  -- and it is what the assistant reaches for first.
  kind          TEXT NOT NULL DEFAULT 'text'
                CHECK (kind IN ('scripture','commentary','prayer','teaching','text')),
  edition       TEXT,           -- 'KJV', 'WEB', a publisher, a translator
  author        TEXT,
  -- Recorded, not enforced. The app cannot know what a user has the right to
  -- upload; it can make sure the question was at least asked.
  license_note  TEXT,

  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','indexing','ready','failed')),
  error         TEXT,

  chunk_count   INT NOT NULL DEFAULT 0,
  token_count   BIGINT NOT NULL DEFAULT 0,
  -- Whether the chunks actually carry embeddings. False means this source is
  -- searchable by words only, which is a real and supported state rather than
  -- a broken one.
  embedded      BOOLEAN NOT NULL DEFAULT FALSE,
  embed_model   TEXT,

  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS knowledge_sources_account_idx ON knowledge_sources(account_id);

DROP TRIGGER IF EXISTS set_updated_at ON knowledge_sources;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON knowledge_sources
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── Chunks ───────────────────────────────────────────────────────────────────
-- The retrievable unit. `content` is the exact text and is what gets quoted;
-- `reference` is how a human names it ("John 3:16-18", "Rule of St Benedict,
-- ch. 4"). Both travel together everywhere, because a quotation without its
-- reference is the thing we are trying to avoid.

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     UUID NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,

  ordinal       INT NOT NULL,
  reference     TEXT,
  content       TEXT NOT NULL,
  token_count   INT NOT NULL DEFAULT 0,

  -- Structured where the text has structure, so "show me Psalm 23" can work
  -- without semantics at all.
  book          TEXT,
  chapter       INT,
  verse_start   INT,
  verse_end     INT,

  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (source_id, ordinal)
);

CREATE INDEX IF NOT EXISTS knowledge_chunks_source_idx  ON knowledge_chunks(source_id);
CREATE INDEX IF NOT EXISTS knowledge_chunks_account_idx ON knowledge_chunks(account_id);
CREATE INDEX IF NOT EXISTS knowledge_chunks_book_idx    ON knowledge_chunks(book, chapter);

-- Full-text search. Not a second-class fallback — it is what answers "find me
-- the exact phrase 'a still small voice'", which embeddings are bad at, and it
-- is the whole search path when no embedding provider is configured.
ALTER TABLE knowledge_chunks
  ADD COLUMN IF NOT EXISTS fts tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english', COALESCE(reference, '') || ' ' || content)
  ) STORED;

CREATE INDEX IF NOT EXISTS knowledge_chunks_fts_idx ON knowledge_chunks USING GIN (fts);

-- The embedding column and its index only exist where pgvector does.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    -- 1536 dimensions: OpenAI text-embedding-3-small, which is the cheap,
    -- good default. A different model with different dimensions means a new
    -- column and a re-index, which is why embed_model is recorded per source.
    EXECUTE 'ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS embedding vector(1536)';
    -- HNSW over IVFFlat: it needs no training pass, so the first import works
    -- properly instead of being slow until someone remembers to reindex.
    EXECUTE 'CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx
               ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)';
  END IF;
END $$;

-- ── Paths ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS spiritual_paths (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  title         TEXT NOT NULL,
  theme         TEXT,                    -- 'forgiveness', 'gratitude', 'grief'
  intention     TEXT,                    -- why they started, in their words
  tradition     TEXT,

  total_days    INT NOT NULL DEFAULT 7 CHECK (total_days BETWEEN 1 AND 365),
  current_day   INT NOT NULL DEFAULT 1,

  status        TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('draft','active','paused','completed','abandoned')),

  -- Where it came from. A path the assistant proposed and a path the person
  -- wrote are different things and should not look identical later.
  origin        TEXT NOT NULL DEFAULT 'user'
                CHECK (origin IN ('user','assistant','template')),
  -- The sources its readings were drawn from, so provenance survives even if a
  -- source is later deleted.
  source_titles TEXT[] DEFAULT '{}',

  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS spiritual_paths_user_idx    ON spiritual_paths(user_id, status);
CREATE INDEX IF NOT EXISTS spiritual_paths_account_idx ON spiritual_paths(account_id);

DROP TRIGGER IF EXISTS set_updated_at ON spiritual_paths;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON spiritual_paths
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TABLE IF NOT EXISTS path_steps (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id           UUID NOT NULL REFERENCES spiritual_paths(id) ON DELETE CASCADE,
  account_id        UUID REFERENCES accounts(id) ON DELETE CASCADE,

  day               INT NOT NULL CHECK (day >= 1),
  title             TEXT NOT NULL,

  -- The reading. reference and text are stored TOGETHER and copied from the
  -- chunk at creation time. Storing only a chunk id would mean a step whose
  -- scripture silently disappears when a source is deleted — on day 14 of
  -- someone's 21 days.
  reading_reference TEXT,
  reading_text      TEXT,
  reading_chunk_id  UUID REFERENCES knowledge_chunks(id) ON DELETE SET NULL,
  reading_source    TEXT,

  reflection_prompt TEXT,
  practice          TEXT,

  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','completed','skipped')),
  completed_at      TIMESTAMPTZ,
  -- Completing a step can write a journal entry; this links them so the
  -- journey and the journal are one story rather than two.
  journal_entry_id  UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  note              TEXT,

  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (path_id, day)
);

CREATE INDEX IF NOT EXISTS path_steps_path_idx ON path_steps(path_id, day);

-- ── Missions ─────────────────────────────────────────────────────────────────
-- Shorter than a path and not day-structured: one concrete thing to do.

CREATE TABLE IF NOT EXISTS spiritual_missions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  path_id       UUID REFERENCES spiritual_paths(id) ON DELETE SET NULL,

  title         TEXT NOT NULL,
  description   TEXT,
  reference     TEXT,
  scripture     TEXT,

  difficulty    TEXT NOT NULL DEFAULT 'gentle'
                CHECK (difficulty IN ('gentle','steady','stretching')),
  status        TEXT NOT NULL DEFAULT 'open'
                CHECK (status IN ('open','done','declined','expired')),

  origin        TEXT NOT NULL DEFAULT 'user'
                CHECK (origin IN ('user','assistant','template')),

  due_at        TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS spiritual_missions_user_idx ON spiritual_missions(user_id, status);

-- ── account_id stamping and RLS ──────────────────────────────────────────────

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'knowledge_sources','knowledge_chunks','spiritual_paths','path_steps',
    'spiritual_missions'
  ] LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS stamp_account_id ON public.%I;
      CREATE TRIGGER stamp_account_id
        BEFORE INSERT ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.stamp_account_id();
    ', t, t);

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- A person's scripture, their reflections and what they are struggling with
-- are among the most private things in this database. Membership of the
-- account is the only key.

DROP POLICY IF EXISTS knowledge_sources_member ON knowledge_sources;
CREATE POLICY knowledge_sources_member ON knowledge_sources
  FOR ALL USING (public.is_account_member(account_id))
  WITH CHECK (public.is_account_member(account_id));

DROP POLICY IF EXISTS knowledge_chunks_member ON knowledge_chunks;
CREATE POLICY knowledge_chunks_member ON knowledge_chunks
  FOR ALL USING (public.is_account_member(account_id))
  WITH CHECK (public.is_account_member(account_id));

DROP POLICY IF EXISTS spiritual_paths_own ON spiritual_paths;
CREATE POLICY spiritual_paths_own ON spiritual_paths
  FOR ALL USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Steps inherit their path's owner rather than carrying their own rule, so the
-- two can never disagree.
DROP POLICY IF EXISTS path_steps_own ON path_steps;
CREATE POLICY path_steps_own ON path_steps
  FOR ALL USING (EXISTS (
    SELECT 1 FROM spiritual_paths p WHERE p.id = path_id AND p.user_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM spiritual_paths p WHERE p.id = path_id AND p.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS spiritual_missions_own ON spiritual_missions;
CREATE POLICY spiritual_missions_own ON spiritual_missions
  FOR ALL USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ── Search ───────────────────────────────────────────────────────────────────
--
-- Two functions, one contract: both return chunks with their reference and
-- their exact text, and neither invents anything. The caller uses whichever
-- the install can support.

/**
 * Word search. Always available, and genuinely better than semantic search for
 * an exact phrase someone half-remembers.
 */
CREATE OR REPLACE FUNCTION public.search_knowledge_text(
  target_account UUID,
  query_text     TEXT,
  max_results    INT DEFAULT 6,
  only_source    UUID DEFAULT NULL
)
RETURNS TABLE (
  chunk_id UUID, source_id UUID, source_title TEXT,
  reference TEXT, content TEXT, score REAL
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.source_id, s.title, c.reference, c.content,
         ts_rank(c.fts, websearch_to_tsquery('english', query_text))::REAL
    FROM knowledge_chunks c
    JOIN knowledge_sources s ON s.id = c.source_id
   WHERE c.account_id = target_account
     AND s.status = 'ready'
     AND (only_source IS NULL OR c.source_id = only_source)
     AND c.fts @@ websearch_to_tsquery('english', query_text)
   ORDER BY ts_rank(c.fts, websearch_to_tsquery('english', query_text)) DESC
   LIMIT GREATEST(LEAST(max_results, 20), 1);
$$;

-- Semantic search, where pgvector exists. Created dynamically because the
-- signature mentions the vector type, which would make this whole file fail to
-- parse on a database without the extension.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.search_knowledge_semantic(
        target_account UUID,
        query_embedding vector(1536),
        max_results    INT DEFAULT 6,
        min_similarity REAL DEFAULT 0.15,
        only_source    UUID DEFAULT NULL
      )
      RETURNS TABLE (
        chunk_id UUID, source_id UUID, source_title TEXT,
        reference TEXT, content TEXT, score REAL
      )
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $inner$
        SELECT c.id, c.source_id, s.title, c.reference, c.content,
               (1 - (c.embedding <=> query_embedding))::REAL AS score
          FROM knowledge_chunks c
          JOIN knowledge_sources s ON s.id = c.source_id
         WHERE c.account_id = target_account
           AND s.status = 'ready'
           AND c.embedding IS NOT NULL
           AND (only_source IS NULL OR c.source_id = only_source)
           -- A threshold, because the nearest neighbour to a question with no
           -- answer in the corpus is still SOMETHING, and returning it invites
           -- the assistant to build on an irrelevant passage.
           AND (1 - (c.embedding <=> query_embedding)) >= min_similarity
         ORDER BY c.embedding <=> query_embedding
         LIMIT GREATEST(LEAST(max_results, 20), 1);
      $inner$;
    $fn$;
  END IF;
END $$;

-- ── Path progress ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.complete_path_step(
  target_step  UUID,
  entry_id     UUID DEFAULT NULL,
  step_note    TEXT DEFAULT NULL
)
RETURNS TABLE (path_id UUID, day INT, path_status TEXT, next_day INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  st  path_steps%ROWTYPE;
  p   spiritual_paths%ROWTYPE;
  remaining INT;
BEGIN
  SELECT * INTO st FROM path_steps WHERE id = target_step;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such step'; END IF;

  SELECT * INTO p FROM spiritual_paths WHERE id = st.path_id;

  -- The caller must own the path. SECURITY DEFINER bypasses RLS, so the check
  -- that RLS would have done has to be done here instead.
  IF p.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'not your path' USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE path_steps
     SET status = 'completed',
         completed_at = COALESCE(completed_at, NOW()),
         journal_entry_id = COALESCE(entry_id, journal_entry_id),
         note = COALESCE(step_note, note)
   WHERE id = target_step;

  SELECT COUNT(*) INTO remaining
    FROM path_steps WHERE path_steps.path_id = p.id AND status = 'pending';

  IF remaining = 0 THEN
    UPDATE spiritual_paths
       SET status = 'completed', completed_at = NOW(), current_day = total_days
     WHERE id = p.id;
  ELSE
    -- Move to the earliest day still outstanding rather than day + 1. Someone
    -- who skipped ahead should not be marched back, and someone who missed a
    -- day should not have it silently dropped.
    UPDATE spiritual_paths
       SET current_day = (
             SELECT MIN(s2.day) FROM path_steps s2
              WHERE s2.path_id = p.id AND s2.status = 'pending')
     WHERE id = p.id;
  END IF;

  RETURN QUERY
    SELECT p.id, st.day,
           (SELECT status FROM spiritual_paths WHERE id = p.id),
           (SELECT current_day FROM spiritual_paths WHERE id = p.id);
END;
$$;

-- ── Plan limits ──────────────────────────────────────────────────────────────
-- The knowledge base is the expensive part: storage, and an embedding call per
-- chunk on import. Free gets enough to understand what it is.

CREATE OR REPLACE FUNCTION public.knowledge_limit(p TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p
    WHEN 'pro_unlimited' THEN 50
    WHEN 'pro'           THEN 20
    WHEN 'plus'          THEN 5
    ELSE 1
  END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_knowledge_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct  UUID;
  ent   RECORD;
  have  INT;
  cap   INT;
BEGIN
  acct := COALESCE(NEW.account_id, public.account_id_for_user(NEW.user_id));
  IF acct IS NULL THEN RETURN NEW; END IF;

  SELECT * INTO ent FROM public.effective_entitlement(acct);
  cap := public.knowledge_limit(COALESCE(ent.plan, 'free'));

  SELECT COUNT(*) INTO have FROM knowledge_sources WHERE account_id = acct;

  IF have >= cap THEN
    RAISE EXCEPTION 'This plan can hold % knowledge sources', cap
      USING ERRCODE = 'check_violation', HINT = 'upgrade_required';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_knowledge_limit ON knowledge_sources;
CREATE TRIGGER enforce_knowledge_limit
  BEFORE INSERT ON knowledge_sources
  FOR EACH ROW EXECUTE FUNCTION public.enforce_knowledge_limit();

-- ── Grants ───────────────────────────────────────────────────────────────────

DO $$
DECLARE fn TEXT; sig TEXT;
BEGIN
  FOR fn, sig IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('search_knowledge_text','search_knowledge_semantic',
                         'knowledge_limit')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', fn, sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', fn, sig);
    END IF;
  END LOOP;
END $$;

-- complete_path_step checks ownership itself and is called by the browser, so
-- signed-in users keep it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.complete_path_step(UUID, UUID, TEXT) TO authenticated';
  END IF;
END $$;
