-- ============================================================
-- MY WISE — living with the text
-- 20260918080000_scripture.sql
--
--   highlights          passages marked while reading
--   collections         named sets of them ("verses for hard days")
--   daily_bread         one passage a day, from their own library
--   memory_cards        spaced repetition over what they highlighted
--   read_throughs       sequential plans: "John in 21 days"
--   path_shares         a revocable link to a path
--
-- Two of these have logic that can be quietly wrong, and both are handled in
-- SQL rather than in the client so they cannot drift between callers:
--
--   * daily bread must not repeat until the pool is exhausted, and must give
--     the same answer all day. A passage that changes on refresh is not a
--     daily passage, it is a shuffle button.
--
--   * a read-through must cover its source EXACTLY once — no chunk skipped, no
--     chunk on two days. Someone reading a gospel over three weeks will notice
--     a missing paragraph, and will not know whether it was the plan or their
--     own attention.
-- ============================================================

-- ── Highlights ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS highlights (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  chunk_id      UUID REFERENCES knowledge_chunks(id) ON DELETE SET NULL,
  -- Copied, not linked. A highlight whose text vanishes because a source was
  -- removed is worse than no highlight: the person kept it for a reason.
  reference     TEXT,
  content       TEXT NOT NULL,
  source_title  TEXT,

  note          TEXT,
  colour        TEXT NOT NULL DEFAULT 'gold'
                CHECK (colour IN ('gold','sage','ice','rose','plain')),

  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS highlights_user_idx ON highlights(user_id, created_at DESC);
-- One highlight per passage per person. Marking the same verse twice should
-- update the note, not accumulate duplicates in a collection.
CREATE UNIQUE INDEX IF NOT EXISTS highlights_unique_chunk
  ON highlights(user_id, chunk_id) WHERE chunk_id IS NOT NULL;

DROP TRIGGER IF EXISTS set_updated_at ON highlights;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON highlights
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TABLE IF NOT EXISTS collections (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  name        TEXT NOT NULL,
  description TEXT,
  icon        TEXT DEFAULT '✦',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collection_items (
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  highlight_id  UUID NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
  position      INT NOT NULL DEFAULT 0,
  added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (collection_id, highlight_id)
);

-- ── Daily bread ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS daily_bread (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  on_date      DATE NOT NULL,
  chunk_id     UUID REFERENCES knowledge_chunks(id) ON DELETE SET NULL,
  reference    TEXT,
  content      TEXT NOT NULL,
  source_title TEXT,

  -- Why this one. 'theme' when it followed an active path, 'highlight' when it
  -- returned something they had marked, 'rotation' otherwise.
  reason       TEXT NOT NULL DEFAULT 'rotation',

  seen_at      TIMESTAMPTZ,
  saved        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, on_date)
);

CREATE INDEX IF NOT EXISTS daily_bread_user_idx ON daily_bread(user_id, on_date DESC);

/**
 * Today's passage, chosen once and then remembered.
 *
 * The UNIQUE(user_id, on_date) row IS the memory: the first call of the day
 * picks, every later call returns the same thing. Re-rolling on each request
 * would make the passage change when someone switched tabs, which quietly
 * says none of them mattered.
 *
 * Selection prefers, in order:
 *   1. a passage not served in the last 90 days
 *   2. failing that, the least recently served
 * so the pool is exhausted before anything repeats.
 */
CREATE OR REPLACE FUNCTION public.get_daily_bread(for_day DATE DEFAULT NULL)
RETURNS TABLE (
  reference TEXT, content TEXT, source_title TEXT, reason TEXT, on_date DATE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
-- The RETURNS TABLE columns (reference, content, on_date...) share names with
-- daily_bread's own, so an unqualified `on_date` inside ON CONFLICT is
-- ambiguous. Prefer the column: the OUT parameters are only ever written
-- through RETURN QUERY, where they are named explicitly anyway.
#variable_conflict use_column
DECLARE
  uid   UUID := auth.uid();
  acct  UUID;
  d     DATE := COALESCE(for_day, CURRENT_DATE);
  -- NOT named `found`: that would shadow plpgsql's built-in FOUND, and
  -- `IF FOUND THEN` would silently try to evaluate a whole row as a boolean.
  today_row daily_bread%ROWTYPE;
  pick  RECORD;
  why   TEXT := 'rotation';
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO today_row FROM daily_bread WHERE user_id = uid AND daily_bread.on_date = d;
  IF FOUND THEN
    RETURN QUERY SELECT today_row.reference, today_row.content, today_row.source_title,
                        today_row.reason, today_row.on_date;
    RETURN;
  END IF;

  acct := public.account_id_for_user(uid);

  -- Prefer something they already cared about: a passage they highlighted,
  -- coming back weeks later, lands differently from one they have never seen.
  SELECT c.id, c.reference, c.content, s.title AS source_title
    INTO pick
    FROM highlights h
    JOIN knowledge_chunks c ON c.id = h.chunk_id
    JOIN knowledge_sources s ON s.id = c.source_id
   WHERE h.user_id = uid
     AND s.status = 'ready'
     AND NOT EXISTS (
       SELECT 1 FROM daily_bread b
        WHERE b.user_id = uid AND b.chunk_id = c.id
          AND b.on_date > d - 90)
   ORDER BY random()
   LIMIT 1;

  IF FOUND THEN
    why := 'highlight';
  ELSE
    -- Otherwise anything from the library not served recently.
    SELECT c.id, c.reference, c.content, s.title AS source_title
      INTO pick
      FROM knowledge_chunks c
      JOIN knowledge_sources s ON s.id = c.source_id
     WHERE c.account_id = acct
       AND s.status = 'ready'
       AND NOT EXISTS (
         SELECT 1 FROM daily_bread b
          WHERE b.user_id = uid AND b.chunk_id = c.id
            AND b.on_date > d - 90)
     ORDER BY random()
     LIMIT 1;

    -- Pool exhausted. Fall back to the least recently served rather than
    -- returning nothing: a library of thirty passages should still work.
    IF NOT FOUND THEN
      SELECT c.id, c.reference, c.content, s.title AS source_title
        INTO pick
        FROM knowledge_chunks c
        JOIN knowledge_sources s ON s.id = c.source_id
        LEFT JOIN LATERAL (
          SELECT MAX(b.on_date) AS last_served
            FROM daily_bread b WHERE b.user_id = uid AND b.chunk_id = c.id
        ) last ON TRUE
       WHERE c.account_id = acct
         AND s.status = 'ready'
       ORDER BY last.last_served NULLS FIRST, random()
       LIMIT 1;
    END IF;
  END IF;

  -- An empty library is not an error. The caller shows an invitation to
  -- import something.
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO daily_bread (user_id, account_id, on_date, chunk_id, reference,
                           content, source_title, reason)
  VALUES (uid, acct, d, pick.id, pick.reference, pick.content, pick.source_title, why)
  ON CONFLICT (user_id, on_date) DO NOTHING;

  -- Re-read rather than returning what was just built: two tabs opening at
  -- once both insert, one loses the race, and both must show the same passage.
  SELECT * INTO today_row FROM daily_bread WHERE user_id = uid AND daily_bread.on_date = d;

  RETURN QUERY SELECT today_row.reference, today_row.content, today_row.source_title,
                      today_row.reason, today_row.on_date;
END;
$$;

-- ── Memorisation ─────────────────────────────────────────────────────────────
-- SM-2, simplified. The schedule lives here rather than in the client so that
-- reviewing on a phone and on a laptop cannot disagree about what is due.

CREATE TABLE IF NOT EXISTS memory_cards (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  highlight_id  UUID REFERENCES highlights(id) ON DELETE CASCADE,
  reference     TEXT NOT NULL,
  content       TEXT NOT NULL,
  source_title  TEXT,

  -- SM-2 state.
  ease          NUMERIC(4,2) NOT NULL DEFAULT 2.50 CHECK (ease >= 1.30),
  interval_days INT NOT NULL DEFAULT 0,
  reps          INT NOT NULL DEFAULT 0,
  lapses        INT NOT NULL DEFAULT 0,
  due_on        DATE NOT NULL DEFAULT CURRENT_DATE,

  last_grade    INT,
  last_reviewed TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, highlight_id)
);

CREATE INDEX IF NOT EXISTS memory_cards_due_idx ON memory_cards(user_id, due_on);

/**
 * Grade a review and schedule the next one.
 *
 *   0 again   — could not recall. Back to tomorrow, ease down, lapse counted.
 *   1 hard    — recalled with effort.
 *   2 good    — recalled.
 *   3 easy    — instant.
 *
 * The ease floor of 1.30 is SM-2's, and it matters: without it a card failed
 * repeatedly drives its own ease towards zero and then reappears every single
 * day forever, which is how people abandon a review queue.
 */
CREATE OR REPLACE FUNCTION public.review_card(target UUID, grade INT)
RETURNS TABLE (due_on DATE, interval_days INT, ease NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c          memory_cards%ROWTYPE;
  new_ease   NUMERIC;
  new_int    INT;
BEGIN
  SELECT * INTO c FROM memory_cards WHERE id = target;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such card'; END IF;
  IF c.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF grade < 0 OR grade > 3 THEN RAISE EXCEPTION 'grade must be 0..3'; END IF;

  IF grade = 0 THEN
    new_ease := GREATEST(c.ease - 0.20, 1.30);
    new_int  := 1;
    UPDATE memory_cards
       SET ease = new_ease, interval_days = new_int, reps = 0,
           lapses = memory_cards.lapses + 1,
           due_on = CURRENT_DATE + 1,
           last_grade = grade, last_reviewed = NOW()
     WHERE id = target;
  ELSE
    new_ease := GREATEST(
      c.ease + CASE grade WHEN 1 THEN -0.15 WHEN 2 THEN 0.00 ELSE 0.15 END,
      1.30);

    new_int := CASE
      -- The first two intervals are fixed rather than derived. A card seen
      -- once and graded "easy" is not known; it was just on screen a moment
      -- ago, and scheduling it six days out loses it.
      WHEN c.reps = 0 THEN 1
      WHEN c.reps = 1 THEN 6
      ELSE GREATEST(CEIL(c.interval_days * new_ease)::INT, c.interval_days + 1)
    END;

    -- Two years is long enough to call something learned. Beyond that the
    -- schedule is fiction anyway.
    new_int := LEAST(new_int, 730);

    UPDATE memory_cards
       SET ease = new_ease, interval_days = new_int,
           reps = memory_cards.reps + 1,
           due_on = CURRENT_DATE + new_int,
           last_grade = grade, last_reviewed = NOW()
     WHERE id = target;
  END IF;

  RETURN QUERY
    SELECT m.due_on, m.interval_days, m.ease FROM memory_cards m WHERE m.id = target;
END;
$$;

-- ── Read-throughs ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS read_throughs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  source_id    UUID REFERENCES knowledge_sources(id) ON DELETE SET NULL,
  title        TEXT NOT NULL,
  source_title TEXT,
  -- Optional: a single book out of a larger source.
  book         TEXT,

  total_days   INT NOT NULL CHECK (total_days BETWEEN 1 AND 1095),
  current_day  INT NOT NULL DEFAULT 1,
  status       TEXT NOT NULL DEFAULT 'active'
               CHECK (status IN ('active','paused','completed','abandoned')),

  started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS read_through_days (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  read_through_id UUID NOT NULL REFERENCES read_throughs(id) ON DELETE CASCADE,
  account_id      UUID REFERENCES accounts(id) ON DELETE CASCADE,

  day             INT NOT NULL CHECK (day >= 1),
  -- The slice of the source, by ordinal. Ranges are inclusive and, across a
  -- plan, contiguous and non-overlapping — asserted in the tests.
  from_ordinal    INT NOT NULL,
  to_ordinal      INT NOT NULL,
  label           TEXT,

  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','read','skipped')),
  read_at         TIMESTAMPTZ,

  UNIQUE (read_through_id, day),
  CHECK (to_ordinal >= from_ordinal)
);

CREATE INDEX IF NOT EXISTS read_through_days_idx ON read_through_days(read_through_id, day);

/**
 * Build a plan that covers a source exactly once.
 *
 * The arithmetic is the whole point. With C chunks over D days, each day gets
 * floor(C/D) and the first C mod D days get one extra. That is the only split
 * where the day boundaries are contiguous, nothing is dropped, and no chunk
 * appears twice — which someone reading a gospel over three weeks WILL notice,
 * and will blame on their own attention rather than on the plan.
 */
CREATE OR REPLACE FUNCTION public.create_read_through(
  target_source UUID,
  days          INT,
  only_book     TEXT DEFAULT NULL,
  plan_title    TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid      UUID := auth.uid();
  acct     UUID;
  src      knowledge_sources%ROWTYPE;
  ords     INT[];
  total    INT;
  base     INT;
  extra    INT;
  rt       UUID;
  i        INT;
  cursor_i INT := 1;
  take     INT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF days < 1 OR days > 1095 THEN RAISE EXCEPTION 'days must be 1..1095'; END IF;

  acct := public.account_id_for_user(uid);

  SELECT * INTO src FROM knowledge_sources
   WHERE id = target_source AND account_id = acct;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such source'; END IF;

  SELECT ARRAY(
    SELECT c.ordinal FROM knowledge_chunks c
     WHERE c.source_id = target_source
       AND (only_book IS NULL OR c.book = only_book)
     ORDER BY c.ordinal
  ) INTO ords;

  total := COALESCE(array_length(ords, 1), 0);
  IF total = 0 THEN RAISE EXCEPTION 'nothing to read in that source'; END IF;

  -- More days than passages would give empty days. Shorten the plan instead
  -- of pretending: a 365-day plan over a psalm is not a plan.
  IF days > total THEN days := total; END IF;

  base  := total / days;
  extra := total % days;

  INSERT INTO read_throughs (user_id, account_id, source_id, title, source_title,
                             book, total_days)
  VALUES (uid, acct, target_source,
          COALESCE(plan_title, COALESCE(only_book, src.title) || ' in ' || days || ' days'),
          src.title, only_book, days)
  RETURNING id INTO rt;

  FOR i IN 1..days LOOP
    take := base + CASE WHEN i <= extra THEN 1 ELSE 0 END;

    INSERT INTO read_through_days (read_through_id, account_id, day,
                                   from_ordinal, to_ordinal, label)
    VALUES (
      rt, acct, i,
      ords[cursor_i],
      ords[cursor_i + take - 1],
      (SELECT c.reference FROM knowledge_chunks c
        WHERE c.source_id = target_source AND c.ordinal = ords[cursor_i])
    );

    cursor_i := cursor_i + take;
  END LOOP;

  RETURN rt;
END;
$$;

-- ── Sharing a path ───────────────────────────────────────────────────────────
-- A link someone can send to a friend. Read-only, revocable, and it exposes
-- the path and its steps — never the owner's notes, journal entries, or
-- anything else in their account.

CREATE TABLE IF NOT EXISTS path_shares (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id     UUID NOT NULL REFERENCES spiritual_paths(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- 32 bytes of randomness, base64url. Guessing one is not a realistic attack;
  -- a short or sequential token would make it one.
  token       TEXT NOT NULL UNIQUE,
  revoked_at  TIMESTAMPTZ,
  expires_at  TIMESTAMPTZ,
  view_count  INT NOT NULL DEFAULT 0,

  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS path_shares_token_idx ON path_shares(token);

CREATE OR REPLACE FUNCTION public.share_path(target_path UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p spiritual_paths%ROWTYPE;
  existing path_shares%ROWTYPE;
  t TEXT;
BEGIN
  SELECT * INTO p FROM spiritual_paths WHERE id = target_path;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such path'; END IF;
  IF p.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Re-sharing returns the existing link rather than minting another. Two live
  -- links to the same path means revoking one and wondering why it still works.
  SELECT * INTO existing FROM path_shares
   WHERE path_id = target_path AND revoked_at IS NULL
   LIMIT 1;
  IF FOUND THEN RETURN existing.token; END IF;

  t := translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');

  INSERT INTO path_shares (path_id, user_id, token) VALUES (target_path, auth.uid(), t);
  RETURN t;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_path_share(target_path UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE path_shares
     SET revoked_at = NOW()
   WHERE path_id = target_path
     AND user_id = auth.uid()
     AND revoked_at IS NULL;
END;
$$;

/**
 * Read a shared path by its token.
 *
 * Returns the path and its steps and nothing else. Explicitly NOT returned:
 * the owner's per-step notes, their journal links, their completion state, or
 * their user id. Someone shared a plan, not a diary.
 */
CREATE OR REPLACE FUNCTION public.get_shared_path(share_token TEXT)
RETURNS TABLE (
  title TEXT, theme TEXT, total_days INT, source_titles TEXT[],
  day INT, step_title TEXT, reading_reference TEXT, reading_text TEXT,
  reflection_prompt TEXT, practice TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sh path_shares%ROWTYPE;
BEGIN
  SELECT * INTO sh FROM path_shares WHERE token = share_token;
  IF NOT FOUND OR sh.revoked_at IS NOT NULL
     OR (sh.expires_at IS NOT NULL AND sh.expires_at < NOW()) THEN
    RETURN;
  END IF;

  UPDATE path_shares SET view_count = path_shares.view_count + 1 WHERE id = sh.id;

  RETURN QUERY
    SELECT p.title, p.theme, p.total_days, p.source_titles,
           s.day, s.title, s.reading_reference, s.reading_text,
           s.reflection_prompt, s.practice
      FROM spiritual_paths p
      JOIN path_steps s ON s.path_id = p.id
     WHERE p.id = sh.path_id
     ORDER BY s.day;
END;
$$;

-- ── Stamping and RLS ─────────────────────────────────────────────────────────

DO $$
DECLARE t TEXT;
BEGIN
  -- Stamped: these carry account_id. path_shares deliberately does not — it
  -- belongs to a path, which already belongs to an account, and stamping a
  -- table without the column fails the insert with "record new has no field
  -- account_id" rather than anything that names the real problem.
  FOREACH t IN ARRAY ARRAY[
    'highlights','collections','daily_bread','memory_cards','read_throughs'
  ] LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS stamp_account_id ON public.%I;
      CREATE TRIGGER stamp_account_id
        BEFORE INSERT ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.stamp_account_id();
    ', t, t);
  END LOOP;

  -- Locked down: everything, including path_shares.
  FOREACH t IN ARRAY ARRAY[
    'highlights','collections','daily_bread','memory_cards','read_throughs','path_shares'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_own ON public.%I', t, t);
    EXECUTE format('
      CREATE POLICY %I_own ON public.%I
        FOR ALL USING (user_id = auth.uid())
        WITH CHECK (user_id = auth.uid())
    ', t, t);
  END LOOP;
END $$;

-- Child tables inherit their parent's owner rather than carrying their own
-- rule, so the two can never disagree.
ALTER TABLE collection_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE read_through_days  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS collection_items_own ON collection_items;
CREATE POLICY collection_items_own ON collection_items
  FOR ALL USING (EXISTS (
    SELECT 1 FROM collections c WHERE c.id = collection_id AND c.user_id = auth.uid()))
  WITH CHECK (EXISTS (
    SELECT 1 FROM collections c WHERE c.id = collection_id AND c.user_id = auth.uid()));

DROP POLICY IF EXISTS read_through_days_own ON read_through_days;
CREATE POLICY read_through_days_own ON read_through_days
  FOR ALL USING (EXISTS (
    SELECT 1 FROM read_throughs r WHERE r.id = read_through_id AND r.user_id = auth.uid()))
  WITH CHECK (EXISTS (
    SELECT 1 FROM read_throughs r WHERE r.id = read_through_id AND r.user_id = auth.uid()));

-- ── Grants ───────────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_daily_bread(DATE) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.review_card(UUID, INT) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.create_read_through(UUID, INT, TEXT, TEXT) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.share_path(UUID) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.revoke_path_share(UUID) TO authenticated';
  END IF;

  -- Reading a shared path is the one thing a signed-OUT visitor may do: the
  -- token is the credential, and the function returns only what was shared.
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_shared_path(TEXT) TO PUBLIC';
END $$;
