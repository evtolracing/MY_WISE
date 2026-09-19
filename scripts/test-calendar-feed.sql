-- ============================================================================
-- Everything with a date on it, on one calendar.
--
-- The feed derives occurrences rather than storing them, so the failures worth
-- testing are all of the same family: a date computed wrongly, a recurrence
-- expanded wrongly, or somebody else's day appearing in yours. None of them
-- raise an error. All of them put a thing on a day it does not belong on, and
-- a calendar that is quietly wrong is worse than one that is obviously broken
-- — people plan around it.
-- ============================================================================

\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION assert_eq(actual TEXT, expected TEXT, label TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAIL  %: expected %, got %', label, expected, actual;
  END IF;
  RAISE NOTICE 'pass  %', label;
END $$;

DO $$
DECLARE
  u1 UUID; u2 UUID; a1 UUID; a2 UUID;
  h_daily UUID; h_mwf UUID; h_week UUID; h_flex UUID; h_old UUID;
  p1 UUID; mis UUID; rem UUID; rt UUID; src UUID;
  hl UUID; card UUID;
  r RECORD; n BIGINT; i INT;
  monday DATE; d DATE;
BEGIN
  u1 := gen_random_uuid(); u2 := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u1, 'cal@test.local', NOW()), (u2, 'cal2@test.local', NOW());
  SELECT account_id INTO a1 FROM account_members WHERE user_id = u1 LIMIT 1;
  SELECT account_id INTO a2 FROM account_members WHERE user_id = u2 LIMIT 1;

  -- A fixed Monday to reason about, well clear of today so nothing collides
  -- with the "from today onwards" rules further down.
  monday := date_trunc('week', CURRENT_DATE + 60)::DATE;

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- ══ 1. Signed out ══════════════════════════════════════════════════════════

  PERFORM set_config('request.jwt.claim.sub', '', TRUE);
  BEGIN
    PERFORM * FROM public.calendar_feed(CURRENT_DATE, CURRENT_DATE + 7);
    RAISE EXCEPTION 'FAIL  a signed-out caller read a calendar';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  calendar_feed refuses a signed-out caller';
  END;
  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- ══ 2. Habits, and the two shapes `frequency` has been written in ══════════

  -- The bare string the app actually writes today.
  INSERT INTO habits (user_id, name, frequency, color, icon, active)
  VALUES (u1, 'Morning pages', '"daily"'::JSONB, '#111111', '✍', TRUE)
  RETURNING id INTO h_daily;

  -- The documented object form, with named days. ISO: 1 = Monday.
  INSERT INTO habits (user_id, name, frequency, active)
  VALUES (u1, 'Long run', '{"type":"weekly","days":[1,3,5]}'::JSONB, TRUE)
  RETURNING id INTO h_mwf;

  INSERT INTO habits (user_id, name, frequency, active)
  VALUES (u1, 'Inbox zero', '{"type":"weekdays"}'::JSONB, TRUE)
  RETURNING id INTO h_week;

  -- "Three times a week", with no days chosen.
  INSERT INTO habits (user_id, name, frequency, active)
  VALUES (u1, 'Gym', '{"type":"times_per_week","count":3}'::JSONB, TRUE)
  RETURNING id INTO h_flex;

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_daily;
  PERFORM assert_eq(n::TEXT, '7', 'a daily habit lands on all seven days');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_mwf;
  PERFORM assert_eq(n::TEXT, '3', 'a Monday/Wednesday/Friday habit lands three times');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_mwf
     AND EXTRACT(ISODOW FROM occurrence_date)::INT NOT IN (1, 3, 5);
  PERFORM assert_eq(n::TEXT, '0', 'and on no other day — ISO days, so 1 really is Monday');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_week;
  PERFORM assert_eq(n::TEXT, '5', 'a weekdays habit skips the weekend');

  -- The one that could quietly invent a commitment.
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_flex;
  PERFORM assert_eq(n::TEXT, '7', 'a "three times a week" habit is offered every day');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_flex AND NOT flexible;
  PERFORM assert_eq(n::TEXT, '0',
    'and every one is marked flexible, so the UI never shows it as a missed appointment');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_daily AND flexible;
  PERFORM assert_eq(n::TEXT, '0', 'while a real daily habit is not flexible');

  -- A habit cannot have been due before it existed.
  INSERT INTO habits (user_id, name, frequency, active, created_at)
  VALUES (u1, 'Started later', '"daily"'::JSONB, TRUE, (monday + 3)::TIMESTAMPTZ)
  RETURNING id INTO h_old;

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_old;
  PERFORM assert_eq(n::TEXT, '4', 'a habit does not appear before the day it was created');

  -- An archived habit is not a commitment.
  UPDATE habits SET active = FALSE WHERE id = h_week;
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_week;
  PERFORM assert_eq(n::TEXT, '0', 'an inactive habit disappears from the calendar');
  UPDATE habits SET active = TRUE WHERE id = h_week;

  -- Done comes from the log, on the right day and only that day.
  INSERT INTO habit_logs (habit_id, user_id, logged_date)
  VALUES (h_daily, u1, monday + 2);

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_daily AND done;
  PERFORM assert_eq(n::TEXT, '1', 'the day it was logged shows as done');

  SELECT occurrence_date INTO d FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'habit' AND source_id = h_daily AND done;
  PERFORM assert_eq(d::TEXT, (monday + 2)::TEXT, 'and it is the right day');

  -- ══ 3. Somebody else's calendar ════════════════════════════════════════════

  INSERT INTO habits (user_id, name, frequency, active)
  VALUES (u2, 'Not yours', '"daily"'::JSONB, TRUE);

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE title = 'Not yours';
  PERFORM assert_eq(n::TEXT, '0', 'another person''s habits never appear');

  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE title = 'Morning pages';
  PERFORM assert_eq(n::TEXT, '0', 'and the traffic does not run the other way either');
  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- ══ 4. A path lays itself across the days ══════════════════════════════════

  INSERT INTO spiritual_paths (account_id, user_id, title, total_days, status, started_at)
  VALUES (a1, u1, 'Learning to forgive', 3, 'active', monday::TIMESTAMPTZ)
  RETURNING id INTO p1;
  -- No RETURNING INTO on a multi-row insert: plpgsql raises "query returned
  -- more than one row" rather than picking one, which is the right call and a
  -- trap this project has fallen into before.
  INSERT INTO path_steps (path_id, account_id, day, title)
  VALUES (p1, a1, 1, 'Begin'), (p1, a1, 2, 'Sit with it'), (p1, a1, 3, 'Let go');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'path_step';
  PERFORM assert_eq(n::TEXT, '3', 'a three-day path occupies three days');

  SELECT occurrence_date INTO d FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'path_step' AND title LIKE '%day 1';
  PERFORM assert_eq(d::TEXT, monday::TEXT, 'day one falls on the day it was started');

  SELECT occurrence_date INTO d FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'path_step' AND title LIKE '%day 3';
  -- The off-by-one that would put a 21-day path a day late for three weeks.
  PERFORM assert_eq(d::TEXT, (monday + 2)::TEXT, 'and day three two days later, not three');

  UPDATE path_steps SET completed_at = NOW() WHERE path_id = p1 AND day = 1;
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'path_step' AND done;
  PERFORM assert_eq(n::TEXT, '1', 'a finished step shows as done');

  -- A paused path is not asking anything of anyone.
  UPDATE spiritual_paths SET status = 'paused' WHERE id = p1;
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'path_step';
  PERFORM assert_eq(n::TEXT, '0', 'a paused path leaves the calendar');
  UPDATE spiritual_paths SET status = 'active' WHERE id = p1;

  -- A path that has not been started has no dates to be on.
  UPDATE spiritual_paths SET started_at = NULL WHERE id = p1;
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'path_step';
  PERFORM assert_eq(n::TEXT, '0', 'and neither does one that has not begun');
  UPDATE spiritual_paths SET started_at = monday::TIMESTAMPTZ WHERE id = p1;

  -- ══ 5. Missions and reminders ══════════════════════════════════════════════

  INSERT INTO spiritual_missions (account_id, user_id, title, due_at, status)
  VALUES (a1, u1, 'Write to your brother', (monday + 1)::TIMESTAMPTZ, 'open')
  RETURNING id INTO mis;

  SELECT * INTO r FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'mission';
  PERFORM assert_eq(r.occurrence_date::TEXT, (monday + 1)::TEXT, 'a mission sits on its due date');
  PERFORM assert_eq(r.done::TEXT, 'false', 'and is not done');
  PERFORM assert_eq((r.at_time IS NULL)::TEXT, 'true',
    'with no hour invented for it — a mission is a day, not an appointment');

  INSERT INTO reminders (user_id, message, remind_at, status)
  VALUES (u1, 'Ring the hospital', (monday + 1 + TIME '14:30')::TIMESTAMPTZ, 'pending')
  RETURNING id INTO rem;

  SELECT * INTO r FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'reminder';
  PERFORM assert_eq(r.at_time::TEXT, '14:30:00',
    'a reminder does carry its hour, because a reminder is a moment');

  UPDATE reminders SET status = 'cancelled' WHERE id = rem;
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'reminder';
  PERFORM assert_eq(n::TEXT, '0', 'a cancelled reminder is gone');

  -- ══ 6. Reviews are counted, not listed ═════════════════════════════════════
  --
  -- Forty cards would otherwise bury the day under forty identical pills, and
  -- the dentist appointment under those.

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'A book', 'scripture', 'ready') RETURNING id INTO src;
  INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content)
  VALUES (src, a1, 0, 'Book 1:1', 'A passage');

  FOR i IN 1..12 LOOP
    INSERT INTO highlights (account_id, user_id, reference, content)
    VALUES (a1, u1, 'Book 1:' || i, 'Passage ' || i) RETURNING id INTO hl;
    INSERT INTO memory_cards (account_id, user_id, highlight_id, reference, content, due_on)
    VALUES (a1, u1, hl, 'Book 1:' || i, 'Passage ' || i, monday + 1);
  END LOOP;

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'review';
  PERFORM assert_eq(n::TEXT, '1', 'twelve cards due on one day make one entry');

  SELECT * INTO r FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'review';
  PERFORM assert_eq(r.count::TEXT, '12', 'carrying the count');
  PERFORM assert_eq(r.title, '12 passages to review', 'and saying it in words');

  -- One card reads as singular. Small, and the kind of thing that makes an app
  -- feel written rather than generated.
  INSERT INTO highlights (account_id, user_id, reference, content)
  VALUES (a1, u1, 'Book 2:1', 'Another') RETURNING id INTO hl;
  INSERT INTO memory_cards (account_id, user_id, highlight_id, reference, content, due_on)
  VALUES (a1, u1, hl, 'Book 2:1', 'Another', monday + 4);
  PERFORM assert_eq(
    (SELECT title FROM public.calendar_feed(monday + 4, monday + 4) WHERE kind = 'review'),
    '1 passage to review', 'and one card is a passage, not passages');

  -- Overdue cards roll onto today rather than painting a fortnight of red
  -- behind someone who had a busy week.
  INSERT INTO highlights (account_id, user_id, reference, content)
  VALUES (a1, u1, 'Book 3:1', 'Overdue') RETURNING id INTO hl;
  INSERT INTO memory_cards (account_id, user_id, highlight_id, reference, content, due_on)
  VALUES (a1, u1, hl, 'Book 3:1', 'Overdue', CURRENT_DATE - 30);

  SELECT COUNT(*) INTO n FROM public.calendar_feed(CURRENT_DATE - 40, CURRENT_DATE - 1)
   WHERE kind = 'review';
  PERFORM assert_eq(n::TEXT, '0', 'nothing overdue is left in the past');

  SELECT count INTO i FROM public.calendar_feed(CURRENT_DATE, CURRENT_DATE) WHERE kind = 'review';
  PERFORM assert_eq((i >= 1)::TEXT, 'true', 'it is waiting on today instead');

  -- ══ 7. A reading plan ══════════════════════════════════════════════════════

  INSERT INTO read_throughs (user_id, account_id, source_id, title, total_days,
                             status, started_at)
  VALUES (u1, a1, src, 'John in 3 days', 3, 'active', monday::TIMESTAMPTZ)
  RETURNING id INTO rt;
  INSERT INTO read_through_days (read_through_id, account_id, day, from_ordinal, to_ordinal, label)
  VALUES (rt, a1, 1, 0, 3, 'John 1'), (rt, a1, 2, 4, 7, 'John 2'), (rt, a1, 3, 8, 11, 'John 3');

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'reading';
  PERFORM assert_eq(n::TEXT, '3', 'a reading plan lays out its days');

  SELECT occurrence_date INTO d FROM public.calendar_feed(monday, monday + 6)
   WHERE kind = 'reading' AND title LIKE '%John 2%';
  PERFORM assert_eq(d::TEXT, (monday + 1)::TEXT, 'day two on the second day');

  -- ══ 8. The rhythm ══════════════════════════════════════════════════════════

  INSERT INTO rhythm_settings (user_id, account_id, enabled, time_of_day, days)
  VALUES (u1, a1, TRUE, TIME '06:30', ARRAY[1, 2, 3, 4, 5]);

  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'rhythm';
  PERFORM assert_eq(n::TEXT, '5', 'the rhythm appears on the days chosen');

  PERFORM assert_eq(
    (SELECT at_time::TEXT FROM public.calendar_feed(monday, monday) WHERE kind = 'rhythm'),
    '06:30:00', 'at the hour that was set');

  UPDATE rhythm_settings SET enabled = FALSE WHERE user_id = u1;
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday, monday + 6) WHERE kind = 'rhythm';
  PERFORM assert_eq(n::TEXT, '0', 'and not at all when reminders are off');
  UPDATE rhythm_settings SET enabled = TRUE WHERE user_id = u1;

  -- ══ 9. The prayer list ═════════════════════════════════════════════════════

  INSERT INTO prayer_requests (account_id, user_id, subject, is_daily)
  VALUES (a1, u1, 'My brother', TRUE), (a1, u1, 'The Hendersons', TRUE);

  SELECT * INTO r FROM public.calendar_feed(CURRENT_DATE, CURRENT_DATE) WHERE kind = 'prayer';
  PERFORM assert_eq(r.count::TEXT, '2', 'the daily prayer list is counted');

  -- Never backwards: a list of people you meant to pray for is a present
  -- intention, not a ledger of failure.
  SELECT COUNT(*) INTO n FROM public.calendar_feed(CURRENT_DATE - 14, CURRENT_DATE - 1)
   WHERE kind = 'prayer';
  PERFORM assert_eq(n::TEXT, '0', 'and never painted across days already gone');

  -- ══ 10. The range is bounded ═══════════════════════════════════════════════
  --
  -- A daily habit over ten years is 3,650 rows per habit. Without a cap a
  -- mistyped range asks the database to expand a decade.

  SELECT COUNT(*) INTO n FROM public.calendar_feed(CURRENT_DATE, CURRENT_DATE + 3650)
   WHERE kind = 'habit';
  PERFORM assert_eq((n < 3000)::TEXT, 'true', 'a ten-year range is clamped');

  SELECT MAX(occurrence_date) INTO d FROM public.calendar_feed(CURRENT_DATE, CURRENT_DATE + 3650);
  PERFORM assert_eq((d <= CURRENT_DATE + public.calendar_feed_max_days())::TEXT, 'true',
    'to the documented maximum');

  -- Backwards arguments are a mistake, not a reason to return nothing at all.
  SELECT COUNT(*) INTO n FROM public.calendar_feed(monday + 6, monday);
  PERFORM assert_eq((n > 0)::TEXT, 'true', 'a range given backwards is read the right way round');

  -- ══ 11. Who may read a calendar ════════════════════════════════════════════

  SELECT COUNT(*) INTO n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'calendar_feed'
     AND has_function_privilege('public', p.oid, 'EXECUTE');
  PERFORM assert_eq(n::TEXT, '0', 'PUBLIC cannot execute calendar_feed');

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    SELECT COUNT(*) INTO n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'calendar_feed'
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE');
    PERFORM assert_eq(n::TEXT, '1', 'but a signed-in person can');
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '', TRUE);

  RAISE NOTICE '';
  RAISE NOTICE 'All calendar-feed tests passed.';
END $$;
