-- ============================================================
-- MY WISE — everything that needs doing, on the calendar
-- 20260918120000_calendar_feed.sql
--
-- The calendar already showed events, tasks and goals. Everything else the app
-- asks of someone — habits, the day's step on a spiritual path, a mission, a
-- reminder, passages due for review, a reading plan, the daily rhythm — lived
-- on its own page and nowhere else. Which means the calendar answered "what is
-- scheduled" rather than "what does today ask of me", and those are different
-- questions. The second one is the reason people open a calendar.
--
-- TWO THINGS THIS DELIBERATELY DOES NOT DO.
--
-- It does not COPY anything into `events`. A habit written into the events
-- table is a duplicate that has to be kept in step for ever: rename the habit
-- and the calendar disagrees, delete it and a ghost remains, change its days
-- and yesterday's copies are wrong. Everything here is DERIVED at read time
-- from the row that already exists, so there is exactly one copy of the truth.
--
-- And it does not invent schedule. A habit of "three times a week" with no days
-- chosen is not placed on Monday, Wednesday and Friday — it is marked flexible
-- and offered on every day, because putting it on days the person never picked
-- would be the app making up a commitment and then showing them failing it.
-- ============================================================

-- ── The span a feed may cover ────────────────────────────────────────────────
-- A daily habit over ten years is 3,650 rows per habit. The cap is generous
-- enough for any real view (a year planner) and small enough that a mistyped
-- range cannot ask the database to expand a decade.
CREATE OR REPLACE FUNCTION public.calendar_feed_max_days()
RETURNS INT LANGUAGE sql IMMUTABLE AS $$ SELECT 400 $$;

/**
 * Everything with a date attached, for one person, over one range.
 *
 * Returns DERIVED occurrences, not stored rows: `source_id` points at the
 * thing itself (the habit, the step, the card) so the UI can open it, and
 * `occurrence_date` is the day this particular occurrence falls on.
 *
 * `at_time` is NULL for anything all-day, which is most of it. A habit has no
 * hour unless the rhythm says so, and inventing 9am for everything makes a
 * day look booked when it is merely full of intentions.
 */
CREATE OR REPLACE FUNCTION public.calendar_feed(
  from_date DATE,
  to_date   DATE
)
RETURNS TABLE (
  kind            TEXT,
  source_id       UUID,
  occurrence_date DATE,
  at_time         TIME,
  title           TEXT,
  subtitle        TEXT,
  colour          TEXT,
  icon            TEXT,
  done            BOOLEAN,
  flexible        BOOLEAN,
  count           INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  uid  UUID := auth.uid();
  acct UUID;
  d1   DATE;
  d2   DATE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  d1 := LEAST(from_date, to_date);
  d2 := LEAST(GREATEST(from_date, to_date), d1 + public.calendar_feed_max_days());

  acct := public.account_id_for_user(uid);

  RETURN QUERY

  -- ── Habits ─────────────────────────────────────────────────────────────────
  --
  -- `frequency` is JSONB and has been written two ways over the life of this
  -- app: the bare string "daily", and {"type":"weekly","days":[1,3,5]}. Both
  -- are read here rather than migrated, because a migration that guesses at
  -- the meaning of old rows is a migration that silently reschedules habits
  -- someone is in the middle of keeping.
  SELECT
    'habit'::TEXT,
    h.id,
    g.d::DATE,
    NULL::TIME,
    h.name,
    CASE WHEN h.target_count > 1
         THEN h.target_count || ' ' || COALESCE(h.unit, 'times')
         ELSE NULL END,
    COALESCE(h.color, '#D4AF52'),
    COALESCE(h.icon, '⚡'),
    EXISTS (
      SELECT 1 FROM habit_logs l
       WHERE l.habit_id = h.id
         AND COALESCE(l.logged_date, l.completed_at::DATE) = g.d::DATE
    ),
    -- Flexible: the habit is due "so many times a week" with no days named, so
    -- it is offered every day rather than pinned to days nobody chose.
    COALESCE(
      CASE
        WHEN jsonb_typeof(h.frequency) = 'string' THEN FALSE
        WHEN h.frequency->>'type' IN ('weekly','custom')
             AND h.frequency ? 'days' THEN FALSE
        WHEN h.frequency->>'type' = 'daily' THEN FALSE
        WHEN h.frequency->>'type' = 'weekdays' THEN FALSE
        ELSE TRUE
      END, FALSE),
    1
  FROM habits h
  CROSS JOIN generate_series(d1, d2, INTERVAL '1 day') g(d)
  WHERE h.user_id = uid
    AND COALESCE(h.active, TRUE)
    AND g.d::DATE >= COALESCE(h.created_at::DATE, d1)
    AND (
      -- "daily", or {"type":"daily"}
      (jsonb_typeof(h.frequency) = 'string' AND h.frequency #>> '{}' = 'daily')
      OR h.frequency->>'type' = 'daily'
      OR h.frequency IS NULL
      -- Monday to Friday
      OR (h.frequency->>'type' = 'weekdays' AND EXTRACT(ISODOW FROM g.d) <= 5)
      OR (jsonb_typeof(h.frequency) = 'string' AND h.frequency #>> '{}' = 'weekdays'
          AND EXTRACT(ISODOW FROM g.d) <= 5)
      -- Named days, ISO 1=Monday
      OR (h.frequency ? 'days'
          AND EXTRACT(ISODOW FROM g.d)::INT IN (
            SELECT jsonb_array_elements_text(h.frequency->'days')::INT))
      -- Anything else: offered every day, flagged flexible above.
      OR (jsonb_typeof(h.frequency) = 'object'
          AND COALESCE(h.frequency->>'type', '') NOT IN ('daily','weekdays')
          AND NOT (h.frequency ? 'days'))
    )

  UNION ALL

  -- ── The day's step on an active path ───────────────────────────────────────
  -- Day 1 falls on the day the path was started, so a 21-day path lays itself
  -- across the next three weeks the moment it begins.
  SELECT
    'path_step'::TEXT,
    s.id,
    (p.started_at::DATE + (s.day - 1)),
    NULL::TIME,
    p.title || ' · day ' || s.day,
    COALESCE(s.title, s.reading_reference),
    '#8FA98F'::TEXT,
    '🕊'::TEXT,
    s.completed_at IS NOT NULL,
    FALSE,
    1
  FROM path_steps s
  JOIN spiritual_paths p ON p.id = s.path_id
  WHERE p.user_id = uid
    AND p.status = 'active'
    AND p.started_at IS NOT NULL
    AND (p.started_at::DATE + (s.day - 1)) BETWEEN d1 AND d2

  UNION ALL

  -- ── Missions ───────────────────────────────────────────────────────────────
  SELECT
    'mission'::TEXT,
    m.id,
    m.due_at::DATE,
    NULL::TIME,
    m.title,
    m.reference,
    '#C9A227'::TEXT,
    '✦'::TEXT,
    m.status = 'done',
    FALSE,
    1
  FROM spiritual_missions m
  WHERE m.user_id = uid
    AND m.due_at IS NOT NULL
    AND m.due_at::DATE BETWEEN d1 AND d2

  UNION ALL

  -- ── Reminders ──────────────────────────────────────────────────────────────
  -- These DO carry a time: a reminder is a moment, not a day.
  SELECT
    'reminder'::TEXT,
    r.id,
    r.remind_at::DATE,
    r.remind_at::TIME,
    r.message,
    NULL::TEXT,
    '#7FB5D5'::TEXT,
    '🔔'::TEXT,
    r.status = 'delivered',
    FALSE,
    1
  FROM reminders r
  WHERE r.user_id = uid
    AND r.status <> 'cancelled'
    AND r.remind_at::DATE BETWEEN d1 AND d2

  UNION ALL

  -- ── Passages due for review ────────────────────────────────────────────────
  --
  -- AGGREGATED, one row per day. Forty overdue cards would otherwise bury a
  -- day under forty identical pills and hide the dentist appointment beneath
  -- them. "12 passages to review" is the thing a person needs to see.
  --
  -- Overdue cards roll onto today, which is how the review queue itself
  -- behaves — showing them on the day they were originally due would paint a
  -- fortnight of red behind someone who simply had a busy week.
  SELECT
    'review'::TEXT,
    NULL::UUID,
    x.on_day,
    NULL::TIME,
    x.n || ' passage' || CASE WHEN x.n = 1 THEN '' ELSE 's' END || ' to review',
    NULL::TEXT,
    '#D4AF52'::TEXT,
    '🔁'::TEXT,
    FALSE,
    FALSE,
    x.n::INT
  FROM (
    SELECT GREATEST(c.due_on, CURRENT_DATE) AS on_day, COUNT(*) AS n
      FROM memory_cards c
     WHERE c.user_id = uid
     GROUP BY GREATEST(c.due_on, CURRENT_DATE)
  ) x
  WHERE x.on_day BETWEEN d1 AND d2

  UNION ALL

  -- ── A reading plan's day ───────────────────────────────────────────────────
  SELECT
    'reading'::TEXT,
    rd.id,
    (rt.started_at::DATE + (rd.day - 1)),
    NULL::TIME,
    COALESCE(rt.book, rt.source_title, rt.title) ||
      COALESCE(' · ' || rd.label, ' · day ' || rd.day),
    rt.title,
    '#B08D57'::TEXT,
    '📖'::TEXT,
    rd.status = 'read',
    FALSE,
    1
  FROM read_through_days rd
  JOIN read_throughs rt ON rt.id = rd.read_through_id
  WHERE rt.user_id = uid
    AND rt.status = 'active'
    AND (rt.started_at::DATE + (rd.day - 1)) BETWEEN d1 AND d2

  UNION ALL

  -- ── The daily rhythm ───────────────────────────────────────────────────────
  -- The one thing here with an hour on it, because the person chose an hour.
  SELECT
    'rhythm'::TEXT,
    rs.user_id,
    g.d::DATE,
    rs.time_of_day,
    'Time to sit'::TEXT,
    NULL::TEXT,
    '#8FA98F'::TEXT,
    '🕯'::TEXT,
    EXISTS (
      SELECT 1 FROM rhythm_log rl
       WHERE rl.user_id = uid AND rl.on_date = g.d::DATE
    ),
    FALSE,
    1
  FROM rhythm_settings rs
  CROSS JOIN generate_series(d1, d2, INTERVAL '1 day') g(d)
  WHERE rs.user_id = uid
    AND rs.enabled
    AND EXTRACT(ISODOW FROM g.d)::INT = ANY(rs.days)

  UNION ALL

  -- ── The prayer list ────────────────────────────────────────────────────────
  -- Aggregated for the same reason reviews are, and only on days from today
  -- onwards: a list of people you meant to pray for is a present intention,
  -- not a record of the past, and painting it backwards across a month reads
  -- as a ledger of failure.
  SELECT
    'prayer'::TEXT,
    NULL::UUID,
    g.d::DATE,
    NULL::TIME,
    p.n || ' on your prayer list',
    NULL::TEXT,
    '#A3B8CC'::TEXT,
    '🙏'::TEXT,
    EXISTS (
      SELECT 1 FROM prayer_requests pr
       WHERE pr.user_id = uid AND pr.is_daily
         AND pr.last_prayed_at::DATE = g.d::DATE
    ),
    FALSE,
    p.n::INT
  FROM (
    SELECT COUNT(*) AS n FROM prayer_requests
     WHERE user_id = uid AND is_daily AND status = 'open'
  ) p
  CROSS JOIN generate_series(GREATEST(d1, CURRENT_DATE), d2, INTERVAL '1 day') g(d)
  WHERE p.n > 0;

END;
$$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- REVOKE from PUBLIC first. Postgres grants EXECUTE to PUBLIC by default, and
-- this function reads a person's whole week.

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.calendar_feed(DATE, DATE) FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.calendar_feed_max_days() FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.calendar_feed(DATE, DATE) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.calendar_feed(DATE, DATE) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.calendar_feed_max_days() TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.calendar_feed(DATE, DATE) TO service_role';
  END IF;
END $$;

-- ── Indexes for the queries above ────────────────────────────────────────────
-- Each of these backs one arm of the UNION. Without them a month view does a
-- sequential scan per source, which is survivable at ten rows and not at ten
-- thousand.

CREATE INDEX IF NOT EXISTS habit_logs_habit_date_idx
  ON habit_logs(habit_id, logged_date);
CREATE INDEX IF NOT EXISTS reminders_user_when_idx
  ON reminders(user_id, remind_at) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS missions_user_due_idx
  ON spiritual_missions(user_id, due_at) WHERE due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS memory_cards_user_due_idx
  ON memory_cards(user_id, due_on);
