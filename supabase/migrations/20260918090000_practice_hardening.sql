-- ============================================================
-- MY WISE — hardening the practice features
-- 20260918090000_practice_hardening.sql
--
-- An adversarial review of the previous two migrations found a security hole
-- that is a REPEAT of one already fixed in this codebase, plus three defects
-- that would have shipped broken. Each is fixed below with the reasoning.
-- ============================================================

-- ── 1. Anonymous callers could run — and abuse — the new functions ───────────
--
-- Two mistakes compounding.
--
-- FIRST: both previous migrations only GRANTed to `authenticated` and never
-- REVOKEd from PUBLIC. Postgres grants EXECUTE to PUBLIC by default, so the
-- GRANT was decoration; every new function was already reachable with the anon
-- key that ships in the frontend bundle. 20260918030000_hardening.sql exists
-- because of exactly this, and I did it again.
--
-- SECOND, and worse: three functions guard ownership with
--
--     IF row.user_id <> auth.uid() THEN RAISE ...
--
-- For a signed-out caller auth.uid() is NULL, `owner <> NULL` evaluates to
-- NULL, the IF does not fire, and execution falls through to the mutation —
-- with SECURITY DEFINER having already bypassed RLS.
--
-- Concretely, before this migration, anyone with the anon key and a row UUID
-- could rewrite a stranger's review schedule, increment their prayer counts,
-- or — worst — call share_path on an already-shared path and be handed the
-- share token, giving them the whole path.
--
-- `IS DISTINCT FROM` is NULL-safe. Both changes are applied, plus an explicit
-- signed-in check at the top of each, because three guards agreeing is how
-- this stops being a class of bug rather than three bugs.

CREATE OR REPLACE FUNCTION public.mark_prayed(target UUID)
RETURNS TABLE (times_prayed INT, counted BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r prayer_requests%ROWTYPE;
  uid UUID := auth.uid();
  already BOOLEAN;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO r FROM prayer_requests WHERE id = target;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such request'; END IF;
  IF r.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  already := r.last_prayed_at IS NOT NULL AND r.last_prayed_at::DATE = CURRENT_DATE;

  IF already THEN
    RETURN QUERY SELECT r.times_prayed, FALSE;
    RETURN;
  END IF;

  UPDATE prayer_requests
     SET times_prayed = prayer_requests.times_prayed + 1, last_prayed_at = NOW()
   WHERE id = target
   RETURNING prayer_requests.times_prayed INTO r.times_prayed;

  RETURN QUERY SELECT r.times_prayed, TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_card(target UUID, grade INT)
RETURNS TABLE (due_on DATE, interval_days INT, ease NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c        memory_cards%ROWTYPE;
  uid      UUID := auth.uid();
  new_ease NUMERIC;
  new_int  INT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF grade < 0 OR grade > 3 THEN RAISE EXCEPTION 'grade must be 0..3'; END IF;

  SELECT * INTO c FROM memory_cards WHERE id = target;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such card'; END IF;
  IF c.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF grade = 0 THEN
    new_ease := GREATEST(c.ease - 0.20, 1.30);
    UPDATE memory_cards
       SET ease = new_ease, interval_days = 1, reps = 0,
           lapses = memory_cards.lapses + 1,
           due_on = CURRENT_DATE + 1, last_grade = grade, last_reviewed = NOW()
     WHERE id = target;
  ELSE
    new_ease := GREATEST(
      c.ease + CASE grade WHEN 1 THEN -0.15 WHEN 2 THEN 0.00 ELSE 0.15 END, 1.30);

    new_int := CASE
      WHEN c.reps = 0 THEN 1
      WHEN c.reps = 1 THEN 6
      -- GREATEST against the floor as well as the previous interval: the row
      -- is client-writable through RLS, and a tampered negative interval
      -- would otherwise schedule a card in the past.
      ELSE GREATEST(CEIL(GREATEST(c.interval_days, 1) * new_ease)::INT,
                    GREATEST(c.interval_days, 1) + 1)
    END;
    new_int := LEAST(GREATEST(new_int, 1), 730);

    UPDATE memory_cards
       SET ease = new_ease, interval_days = new_int,
           reps = memory_cards.reps + 1,
           due_on = CURRENT_DATE + new_int, last_grade = grade, last_reviewed = NOW()
     WHERE id = target;
  END IF;

  RETURN QUERY SELECT m.due_on, m.interval_days, m.ease FROM memory_cards m WHERE m.id = target;
END;
$$;

-- Belt and braces: the column itself refuses a nonsense value, so tampering
-- through PostgREST is rejected at the source rather than sanitised later.
ALTER TABLE memory_cards DROP CONSTRAINT IF EXISTS memory_cards_interval_sane;
ALTER TABLE memory_cards ADD CONSTRAINT memory_cards_interval_sane
  CHECK (interval_days >= 0 AND interval_days <= 730);

CREATE OR REPLACE FUNCTION public.share_path(target_path UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p spiritual_paths%ROWTYPE;
  existing path_shares%ROWTYPE;
  uid UUID := auth.uid();
  t TEXT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO p FROM spiritual_paths WHERE id = target_path;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such path'; END IF;
  IF p.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Expiry now counts as well as revocation. Returning an expired token as
  -- "the" link means sharing appears to work and the recipient gets a dead
  -- page.
  SELECT * INTO existing FROM path_shares
   WHERE path_id = target_path
     AND revoked_at IS NULL
     AND (expires_at IS NULL OR expires_at > NOW())
   LIMIT 1;
  IF FOUND THEN RETURN existing.token; END IF;

  t := translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');
  INSERT INTO path_shares (path_id, user_id, token) VALUES (target_path, uid, t);
  RETURN t;
END;
$$;

-- The same NULL-comparison flaw, in a function from the earlier migration.
CREATE OR REPLACE FUNCTION public.complete_path_step(
  target_step UUID, entry_id UUID DEFAULT NULL, step_note TEXT DEFAULT NULL
)
RETURNS TABLE (path_id UUID, day INT, path_status TEXT, next_day INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  st path_steps%ROWTYPE;
  p  spiritual_paths%ROWTYPE;
  uid UUID := auth.uid();
  remaining INT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO st FROM path_steps WHERE id = target_step;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such step'; END IF;

  SELECT * INTO p FROM spiritual_paths WHERE id = st.path_id;
  IF p.user_id IS DISTINCT FROM uid THEN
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
    UPDATE spiritual_paths
       SET current_day = (SELECT MIN(s2.day) FROM path_steps s2
                           WHERE s2.path_id = p.id AND s2.status = 'pending')
     WHERE id = p.id;
  END IF;

  RETURN QUERY
    SELECT p.id, st.day,
           (SELECT status FROM spiritual_paths WHERE id = p.id),
           (SELECT current_day FROM spiritual_paths WHERE id = p.id);
END;
$$;

-- ── 2. A read-through over a single book skipped and leaked passages ─────────
--
-- create_read_through stores each day as an inclusive ORDINAL RANGE, and the
-- client reads it back with `ordinal BETWEEN from AND to`. That is correct
-- only when the selected ordinals are contiguous. With only_book set they are
-- not: in a harmony, a lectionary, or any import where some chunks have a
-- different book, the ordinals are sparse.
--
-- The review reproduced it. John at ordinals {0,1,3,5,7,8} over two days
-- produces ranges 0-3 and 5-8, which SERVE Luke at ordinals 2 and 6 and DROP
-- Luke at 4 — so the plan both leaks passages it excluded and covers fewer
-- than it claims. The file's own docstring promises the opposite.
--
-- The fix is to record which book a day belongs to and filter on it when
-- reading, so the range is a bound rather than the whole selection.

ALTER TABLE read_through_days ADD COLUMN IF NOT EXISTS book TEXT;

UPDATE read_through_days d
   SET book = r.book
  FROM read_throughs r
 WHERE r.id = d.read_through_id AND d.book IS NULL AND r.book IS NOT NULL;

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

  -- A plan built against a half-imported source silently covers only what was
  -- indexed at the time, and nothing ever goes back for the rest.
  SELECT * INTO src FROM knowledge_sources
   WHERE id = target_source AND account_id = acct AND status = 'ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'no such source, or it is still importing'; END IF;

  SELECT ARRAY(
    SELECT c.ordinal FROM knowledge_chunks c
     WHERE c.source_id = target_source
       AND (only_book IS NULL OR c.book = only_book)
     ORDER BY c.ordinal
  ) INTO ords;

  total := COALESCE(array_length(ords, 1), 0);
  IF total = 0 THEN RAISE EXCEPTION 'nothing to read in that source'; END IF;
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
                                   from_ordinal, to_ordinal, book, label)
    VALUES (
      rt, acct, i,
      ords[cursor_i],
      ords[cursor_i + take - 1],
      only_book,
      (SELECT c.reference FROM knowledge_chunks c
        WHERE c.source_id = target_source AND c.ordinal = ords[cursor_i])
    );

    cursor_i := cursor_i + take;
  END LOOP;

  RETURN rt;
END;
$$;

/**
 * The passages for one day, filtered the same way the plan was built.
 *
 * Exists so the range and the book filter can never disagree — the client
 * previously applied the range alone, which is the bug above.
 */
CREATE OR REPLACE FUNCTION public.read_through_passages(target_day UUID)
RETURNS TABLE (chunk_id UUID, ordinal INT, reference TEXT, content TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d  read_through_days%ROWTYPE;
  r  read_throughs%ROWTYPE;
  uid UUID := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  SELECT * INTO d FROM read_through_days WHERE id = target_day;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT * INTO r FROM read_throughs WHERE id = d.read_through_id;
  IF r.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
    SELECT c.id, c.ordinal, c.reference, c.content
      FROM knowledge_chunks c
     WHERE c.source_id = r.source_id
       AND c.ordinal BETWEEN d.from_ordinal AND d.to_ordinal
       AND (d.book IS NULL OR c.book = d.book)
     ORDER BY c.ordinal
     -- A seven-day plan over a whole Bible is ~4,400 passages in one request,
     -- every one rendered. The cap turns a frozen browser into a short day.
     LIMIT 400;
END;
$$;

-- ── 3. daily bread: account scope, and a caller-controlled date ──────────────
--
-- The highlight branch joined highlights to chunks with no account filter, so
-- after moving between accounts it would serve the OTHER account's current
-- chunk text — SECURITY DEFINER having bypassed RLS.
--
-- `for_day` was also unbounded, letting a signed-in caller seed rows for any
-- date and poison the 90-day exclusion window. The only caller passes NULL.

CREATE INDEX IF NOT EXISTS daily_bread_chunk_idx ON daily_bread(user_id, chunk_id);

-- Dropped rather than replaced: chunk_id is a new output column, and CREATE
-- OR REPLACE cannot change a function's return type. The client needs it —
-- without a chunk_id a highlight saved from the daily passage can never be
-- matched back to its chunk, so it duplicates on every save and can never be
-- re-served as "from your highlights".
DROP FUNCTION IF EXISTS public.get_daily_bread(DATE);

CREATE FUNCTION public.get_daily_bread(for_day DATE DEFAULT NULL)
RETURNS TABLE (
  chunk_id UUID, reference TEXT, content TEXT, source_title TEXT,
  reason TEXT, on_date DATE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  uid   UUID := auth.uid();
  acct  UUID;
  d     DATE;
  today_row daily_bread%ROWTYPE;
  pick  RECORD;
  why   TEXT := 'rotation';
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  -- Clamped to a day either side of the server's date. Wide enough for every
  -- timezone — someone at UTC+13 is legitimately on tomorrow's date while the
  -- server is still on today's, and someone at UTC-11 on yesterday's — and
  -- narrow enough that a caller cannot seed rows across the calendar and skew
  -- the 90-day rotation window.
  d := LEAST(GREATEST(COALESCE(for_day, CURRENT_DATE), CURRENT_DATE - 1), CURRENT_DATE + 1);

  SELECT * INTO today_row FROM daily_bread WHERE user_id = uid AND daily_bread.on_date = d;
  IF FOUND THEN
    RETURN QUERY SELECT today_row.chunk_id, today_row.reference, today_row.content,
                        today_row.source_title, today_row.reason, today_row.on_date;
    RETURN;
  END IF;

  acct := public.account_id_for_user(uid);

  SELECT c.id, c.reference, c.content, s.title AS source_title
    INTO pick
    FROM highlights h
    JOIN knowledge_chunks c ON c.id = h.chunk_id
    JOIN knowledge_sources s ON s.id = c.source_id
   WHERE h.user_id = uid
     AND c.account_id = acct          -- the missing scope
     AND s.status = 'ready'
     AND NOT EXISTS (
       SELECT 1 FROM daily_bread b
        WHERE b.user_id = uid AND b.chunk_id = c.id AND b.on_date > d - 90)
   ORDER BY random()
   LIMIT 1;

  IF FOUND THEN
    why := 'highlight';
  ELSE
    SELECT c.id, c.reference, c.content, s.title AS source_title
      INTO pick
      FROM knowledge_chunks c
      JOIN knowledge_sources s ON s.id = c.source_id
     WHERE c.account_id = acct
       AND s.status = 'ready'
       AND NOT EXISTS (
         SELECT 1 FROM daily_bread b
          WHERE b.user_id = uid AND b.chunk_id = c.id AND b.on_date > d - 90)
     ORDER BY random()
     LIMIT 1;

    IF NOT FOUND THEN
      SELECT c.id, c.reference, c.content, s.title AS source_title
        INTO pick
        FROM knowledge_chunks c
        JOIN knowledge_sources s ON s.id = c.source_id
        LEFT JOIN LATERAL (
          SELECT MAX(b.on_date) AS last_served
            FROM daily_bread b WHERE b.user_id = uid AND b.chunk_id = c.id
        ) last ON TRUE
       WHERE c.account_id = acct AND s.status = 'ready'
       ORDER BY last.last_served NULLS FIRST, random()
       LIMIT 1;
    END IF;
  END IF;

  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO daily_bread (user_id, account_id, on_date, chunk_id, reference,
                           content, source_title, reason)
  VALUES (uid, acct, d, pick.id, pick.reference, pick.content, pick.source_title, why)
  ON CONFLICT (user_id, on_date) DO NOTHING;

  SELECT * INTO today_row FROM daily_bread WHERE user_id = uid AND daily_bread.on_date = d;

  RETURN QUERY SELECT today_row.chunk_id, today_row.reference, today_row.content,
                      today_row.source_title, today_row.reason, today_row.on_date;
END;
$$;

-- ── 4. A shared path with no steps read as a broken link ─────────────────────
-- An inner join meant a draft path returned zero rows, which the page renders
-- as "this link is not available" for a perfectly valid token. Also bounded,
-- since this is the one endpoint an anonymous visitor can call repeatedly.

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

  -- Counted, but not on the hot path of an unauthenticated read: every view
  -- previously wrote a row, produced a dead tuple, and serialised concurrent
  -- viewers of the same link on one row. Sampling keeps the number useful
  -- without making a public endpoint a write endpoint.
  IF random() < 0.1 THEN
    UPDATE path_shares SET view_count = path_shares.view_count + 10 WHERE id = sh.id;
  END IF;

  RETURN QUERY
    SELECT p.title, p.theme, p.total_days, p.source_titles,
           s.day, s.title, s.reading_reference, s.reading_text,
           s.reflection_prompt, s.practice
      FROM spiritual_paths p
      LEFT JOIN path_steps s ON s.path_id = p.id
     WHERE p.id = sh.path_id
     ORDER BY s.day
     LIMIT 400;
END;
$$;

-- ── 5. log_rhythm accepted anything as a kind ────────────────────────────────
-- `kinds` accumulates DISTINCT values for ever, so an unvalidated string meant
-- the array was bounded only by what a caller chose to send.

CREATE OR REPLACE FUNCTION public.log_rhythm(
  kind TEXT, on_day DATE DEFAULT NULL, add_minutes INT DEFAULT 0
)
RETURNS DATE
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d DATE;
  uid UUID := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF kind IS NULL OR kind NOT IN ('reading','prayer','stillness','lectio','review','path') THEN
    RAISE EXCEPTION 'unknown practice: %', kind;
  END IF;

  d := LEAST(GREATEST(COALESCE(on_day, CURRENT_DATE), CURRENT_DATE - 7), CURRENT_DATE);

  INSERT INTO rhythm_log (user_id, on_date, kinds, minutes)
  VALUES (uid, d, ARRAY[kind], LEAST(GREATEST(COALESCE(add_minutes, 0), 0), 600))
  ON CONFLICT (user_id, on_date) DO UPDATE
    SET kinds = (SELECT ARRAY(SELECT DISTINCT unnest(rhythm_log.kinds || EXCLUDED.kinds) ORDER BY 1)),
        minutes = LEAST(rhythm_log.minutes + EXCLUDED.minutes, 1440);

  RETURN d;
END;
$$;

-- ── 6. The grants, done properly this time ───────────────────────────────────

DO $$
DECLARE fn TEXT; sig TEXT;
BEGIN
  FOR fn, sig IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         'mark_prayed','log_rhythm','rhythm_calendar','get_daily_bread',
         'review_card','create_read_through','read_through_passages',
         'share_path','revoke_path_share','complete_path_step')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', fn, sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM anon', fn, sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated', fn, sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', fn, sig);
    END IF;
  END LOOP;

  -- The one exception, deliberately: a shared path is meant to be readable by
  -- someone with the link and no account. The token is the credential.
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_shared_path(TEXT) TO PUBLIC';
END $$;
