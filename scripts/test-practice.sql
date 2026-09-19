-- ============================================================================
-- Practice, scripture engagement, and the arithmetic underneath them.
--
-- Most of this file is about three things that fail silently:
--   * a daily passage that changes when you refresh
--   * a read-through that skips a paragraph
--   * a review queue that traps a card in daily purgatory
-- None of them raise an error. All of them make the feature quietly useless.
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
  u1 UUID; u2 UUID; a1 UUID;
  src UUID; pr UUID; card UUID; hl UUID; rt UUID; path1 UUID;
  r RECORD; r2 RECORD; tok TEXT; tok2 TEXT;
  n BIGINT; i INT; d DATE;
  first_ref TEXT; prev_to INT;
BEGIN
  u1 := gen_random_uuid(); u2 := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u1, 'practice@test.local', NOW()), (u2, 'nosy@test.local', NOW());
  SELECT account_id INTO a1 FROM account_members WHERE user_id = u1 LIMIT 1;

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- ── Prayer ────────────────────────────────────────────────────────────────

  INSERT INTO prayer_requests (account_id, user_id, subject, detail, category, is_daily)
  VALUES (a1, u1, 'My brother', 'That he finds work', 'family', TRUE)
  RETURNING id INTO pr;

  PERFORM assert_eq((SELECT times_prayed::TEXT FROM prayer_requests WHERE id = pr),
    '0', 'a new request starts at zero');

  SELECT * INTO r FROM public.mark_prayed(pr);
  PERFORM assert_eq(r.counted::TEXT, 'true', 'praying is counted');
  PERFORM assert_eq(r.times_prayed::TEXT, '1', 'and the count goes up');

  -- Twice in one day is once. A number that counts taps rather than days is
  -- not worth showing back to someone.
  SELECT * INTO r FROM public.mark_prayed(pr);
  PERFORM assert_eq(r.counted::TEXT, 'false', 'praying again the same day is not counted twice');
  PERFORM assert_eq(r.times_prayed::TEXT, '1', 'so the count holds');

  -- Yesterday's mark should not block today's.
  UPDATE prayer_requests SET last_prayed_at = NOW() - INTERVAL '1 day' WHERE id = pr;
  SELECT * INTO r FROM public.mark_prayed(pr);
  PERFORM assert_eq(r.counted::TEXT, 'true', 'a new day counts again');

  -- 'released' exists alongside 'answered' on purpose: some things are laid
  -- down rather than resolved, and a list that only offers "answered" tells
  -- people the rest were failures.
  UPDATE prayer_requests SET status = 'released' WHERE id = pr;
  PERFORM assert_eq((SELECT status FROM prayer_requests WHERE id = pr),
    'released', 'a request can be released rather than answered');

  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  BEGIN
    PERFORM public.mark_prayed(pr);
    RAISE EXCEPTION 'FAIL  someone else marked this prayer';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  only the owner can mark a prayer';
  END;
  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- ── Rhythm ────────────────────────────────────────────────────────────────

  PERFORM public.log_rhythm('reading');
  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM rhythm_log WHERE user_id = u1),
    '1', 'showing up is recorded');

  -- Two kinds on one day is one day.
  PERFORM public.log_rhythm('prayer', NULL, 10);
  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM rhythm_log WHERE user_id = u1),
    '1', 'a second practice the same day does not make a second day');
  PERFORM assert_eq(
    (SELECT array_length(kinds, 1)::TEXT FROM rhythm_log WHERE user_id = u1),
    '2', 'but both kinds are kept');
  PERFORM assert_eq((SELECT minutes::TEXT FROM rhythm_log WHERE user_id = u1),
    '10', 'and minutes add up');

  -- Repeating a kind does not duplicate it.
  PERFORM public.log_rhythm('prayer');
  PERFORM assert_eq(
    (SELECT array_length(kinds, 1)::TEXT FROM rhythm_log WHERE user_id = u1),
    '2', 'the same kind twice is still one kind');

  PERFORM public.log_rhythm('reading', CURRENT_DATE - 3);
  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.rhythm_calendar(120)),
    '2', 'the calendar returns the days that happened');

  -- Only days that happened. The table records presence, never absence — a
  -- table of misses invites a "streak broken" feature, and that is how people
  -- stop opening the app after a hard fortnight.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM public.rhythm_calendar(120) WHERE array_length(kinds,1) IS NULL),
    '0', 'and never an empty day');

  -- ── Daily bread ───────────────────────────────────────────────────────────

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'Test Scriptures', 'scripture', 'ready') RETURNING id INTO src;

  FOR i IN 0..9 LOOP
    INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content, book, chapter)
    VALUES (src, a1, i, 'Book 1:' || (i + 1), 'Passage number ' || i, 'Book', 1);
  END LOOP;

  SELECT * INTO r FROM public.get_daily_bread();
  PERFORM assert_eq((r.reference IS NOT NULL)::TEXT, 'true', 'a passage is served');
  first_ref := r.reference;

  -- THE property. A passage that changes on refresh is not a daily passage,
  -- it is a shuffle button, and it quietly says none of them mattered.
  SELECT * INTO r2 FROM public.get_daily_bread();
  PERFORM assert_eq(r2.reference, first_ref, 'the same passage all day, however often it is asked for');

  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM daily_bread WHERE user_id = u1),
    '1', 'and only one row is kept for the day');

  -- The date is clamped to a day either side of the server's, so successive
  -- days are simulated by ageing the history rather than asking for future
  -- dates — which is also closer to what actually happens.
  FOR i IN 1..9 LOOP
    UPDATE daily_bread SET on_date = on_date - 1 WHERE user_id = u1;
    PERFORM public.get_daily_bread();
  END LOOP;

  PERFORM assert_eq(
    (SELECT COUNT(DISTINCT chunk_id)::TEXT FROM daily_bread WHERE user_id = u1),
    '10', 'ten days give ten different passages');

  -- Day eleven has nothing unserved left, and must still answer rather than
  -- returning nothing. A library of thirty passages has to keep working.
  UPDATE daily_bread SET on_date = on_date - 1 WHERE user_id = u1;
  SELECT * INTO r FROM public.get_daily_bread();
  PERFORM assert_eq((r.reference IS NOT NULL)::TEXT, 'true',
    'an exhausted pool still serves something');

  -- And an out-of-range date is pulled back into the window rather than
  -- seeding a row a year out.
  SELECT * INTO r FROM public.get_daily_bread(CURRENT_DATE + 400);
  PERFORM assert_eq((r.on_date <= CURRENT_DATE + 1)::TEXT, 'true',
    'a far-future date is clamped');

  -- ── Highlights ────────────────────────────────────────────────────────────

  INSERT INTO highlights (account_id, user_id, chunk_id, reference, content, source_title)
  SELECT a1, u1, c.id, c.reference, c.content, 'Test Scriptures'
    FROM knowledge_chunks c WHERE c.source_id = src AND c.ordinal = 0
  RETURNING id INTO hl;

  -- Marking the same verse twice updates rather than duplicating: a collection
  -- full of the same verse is not what anyone meant.
  BEGIN
    INSERT INTO highlights (account_id, user_id, chunk_id, reference, content)
    SELECT a1, u1, c.id, c.reference, c.content
      FROM knowledge_chunks c WHERE c.source_id = src AND c.ordinal = 0;
    RAISE EXCEPTION 'FAIL  the same passage was highlighted twice';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a passage can only be highlighted once';
  END;

  -- The text is copied, so deleting the source does not empty the highlight.
  PERFORM assert_eq(
    (SELECT (content IS NOT NULL AND content <> '')::TEXT FROM highlights WHERE id = hl),
    'true', 'a highlight holds its own copy of the text');

  -- ── Memorisation ──────────────────────────────────────────────────────────

  INSERT INTO memory_cards (account_id, user_id, highlight_id, reference, content)
  SELECT a1, u1, hl, h.reference, h.content FROM highlights h WHERE h.id = hl
  RETURNING id INTO card;

  PERFORM assert_eq((SELECT due_on::TEXT FROM memory_cards WHERE id = card),
    CURRENT_DATE::TEXT, 'a new card is due today');

  -- First success is one day out, not six. A card seen a moment ago is not
  -- known, whatever the grader felt.
  SELECT * INTO r FROM public.review_card(card, 3);
  PERFORM assert_eq(r.interval_days::TEXT, '1', 'the first interval is one day even for "easy"');

  SELECT * INTO r FROM public.review_card(card, 2);
  PERFORM assert_eq(r.interval_days::TEXT, '6', 'the second is six');

  SELECT * INTO r FROM public.review_card(card, 2);
  PERFORM assert_eq((r.interval_days > 6)::TEXT, 'true', 'and then it grows by ease');
  PERFORM assert_eq(r.due_on::TEXT, (CURRENT_DATE + r.interval_days)::TEXT,
    'the due date matches the interval');

  -- Forgetting resets to tomorrow and costs ease.
  SELECT * INTO r FROM public.review_card(card, 0);
  PERFORM assert_eq(r.interval_days::TEXT, '1', 'forgetting brings it back tomorrow');
  PERFORM assert_eq((SELECT lapses::TEXT FROM memory_cards WHERE id = card),
    '1', 'and counts a lapse');
  PERFORM assert_eq((SELECT reps::TEXT FROM memory_cards WHERE id = card),
    '0', 'and starts the ladder again');

  -- The ease floor. Without it, a repeatedly failed card drives its own ease
  -- toward zero and then reappears every single day forever — which is how
  -- people abandon a review queue.
  FOR i IN 1..20 LOOP
    PERFORM public.review_card(card, 0);
  END LOOP;
  PERFORM assert_eq(
    (SELECT (ease >= 1.30)::TEXT FROM memory_cards WHERE id = card),
    'true', 'ease never falls through the floor');

  -- And an interval always moves forward.
  UPDATE memory_cards SET reps = 5, interval_days = 100, ease = 1.30 WHERE id = card;
  SELECT * INTO r FROM public.review_card(card, 1);
  PERFORM assert_eq((r.interval_days > 100)::TEXT, 'true',
    'a hard-but-correct review still schedules further out than last time');

  -- And never past the horizon where the schedule is fiction.
  UPDATE memory_cards SET reps = 10, interval_days = 700, ease = 2.50 WHERE id = card;
  SELECT * INTO r FROM public.review_card(card, 3);
  PERFORM assert_eq((r.interval_days <= 730)::TEXT, 'true', 'intervals are capped at two years');

  BEGIN
    PERFORM public.review_card(card, 7);
    RAISE EXCEPTION 'FAIL  an out-of-range grade was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a grade outside 0..3 is refused';
  END;

  -- ── Read-throughs ─────────────────────────────────────────────────────────
  -- 10 chunks over 3 days = 4 + 3 + 3. Contiguous, complete, no overlap.

  rt := public.create_read_through(src, 3);

  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM read_through_days WHERE read_through_id = rt),
    '3', 'a three-day plan has three days');

  PERFORM assert_eq(
    (SELECT SUM(to_ordinal - from_ordinal + 1)::TEXT
       FROM read_through_days WHERE read_through_id = rt),
    '10', 'the plan covers every passage exactly once');

  PERFORM assert_eq(
    (SELECT MIN(from_ordinal)::TEXT FROM read_through_days WHERE read_through_id = rt),
    '0', 'starting at the beginning');
  PERFORM assert_eq(
    (SELECT MAX(to_ordinal)::TEXT FROM read_through_days WHERE read_through_id = rt),
    '9', 'and ending at the end');

  -- Contiguity, day by day. A gap here is a paragraph someone never reads and
  -- blames on their own attention.
  prev_to := NULL;
  FOR r IN SELECT day, from_ordinal, to_ordinal FROM read_through_days
            WHERE read_through_id = rt ORDER BY day LOOP
    IF prev_to IS NOT NULL THEN
      PERFORM assert_eq((r.from_ordinal = prev_to + 1)::TEXT, 'true',
        format('day %s begins where day %s ended', r.day, r.day - 1));
    END IF;
    prev_to := r.to_ordinal;
  END LOOP;

  -- The remainder goes to the earliest days, so the longest reading is first
  -- rather than landing on someone at the end.
  PERFORM assert_eq(
    (SELECT (to_ordinal - from_ordinal + 1)::TEXT
       FROM read_through_days WHERE read_through_id = rt AND day = 1),
    '4', 'the extra passage falls on day one');

  -- An evenly divisible plan divides evenly.
  rt := public.create_read_through(src, 5);
  PERFORM assert_eq(
    (SELECT COUNT(DISTINCT to_ordinal - from_ordinal)::TEXT
       FROM read_through_days WHERE read_through_id = rt),
    '1', '10 over 5 gives five equal days');

  -- More days than passages would give empty days, which is not a plan.
  rt := public.create_read_through(src, 365);
  PERFORM assert_eq((SELECT total_days::TEXT FROM read_throughs WHERE id = rt),
    '10', 'a plan longer than the text is shortened to fit');
  PERFORM assert_eq(
    (SELECT MIN(to_ordinal - from_ordinal + 1)::TEXT
       FROM read_through_days WHERE read_through_id = rt),
    '1', 'and no day is empty');

  -- ── Sharing ───────────────────────────────────────────────────────────────

  INSERT INTO spiritual_paths (account_id, user_id, title, theme, total_days, status)
  VALUES (a1, u1, 'A shared path', 'hope', 2, 'active') RETURNING id INTO path1;
  INSERT INTO path_steps (path_id, account_id, day, title, reading_reference, reading_text, note)
  VALUES
    (path1, a1, 1, 'Day one', 'Book 1:1', 'Passage number 0', 'my private note'),
    (path1, a1, 2, 'Day two', NULL, NULL, NULL);

  tok := public.share_path(path1);
  PERFORM assert_eq((length(tok) >= 30)::TEXT, 'true', 'a share token is long enough not to guess');
  PERFORM assert_eq((tok ~ '^[A-Za-z0-9_-]+$')::TEXT, 'true', 'and is url-safe');

  -- Sharing twice returns the same link. Two live links means revoking one and
  -- wondering why the path is still reachable.
  tok2 := public.share_path(path1);
  PERFORM assert_eq(tok2, tok, 'sharing again returns the same link');

  SELECT COUNT(*) INTO n FROM public.get_shared_path(tok);
  PERFORM assert_eq(n::TEXT, '2', 'a visitor sees every day of the path');

  -- What a visitor must NOT see. They were sent a plan, not a diary.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'path_steps'
        AND column_name IN ('note','journal_entry_id','status')),
    '3', 'the private columns exist on path_steps');

  SELECT * INTO r FROM public.get_shared_path(tok) LIMIT 1;
  -- get_shared_path returns a fixed column list; this asserts the shape rather
  -- than trusting it.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM pg_proc p
      WHERE p.proname = 'get_shared_path'
        AND pg_get_function_result(p.oid) NOT LIKE '%note%'
        AND pg_get_function_result(p.oid) NOT LIKE '%journal%'),
    '1', 'and the shared view returns neither notes nor journal links');

  -- Views are SAMPLED, not counted one by one: a public endpoint that writes a
  -- row on every read serialises concurrent visitors and fills the table with
  -- dead tuples, so one read in ten adds ten. That makes a single-read
  -- assertion a coin toss, which is how a test starts failing once a fortnight
  -- and gets deleted. Two hundred reads instead: the chance of seeing no
  -- increment at all is 0.9^200, about one in a billion and a half.
  FOR i IN 1..200 LOOP
    PERFORM COUNT(*) FROM public.get_shared_path(tok);
  END LOOP;

  PERFORM assert_eq((SELECT (view_count > 0)::TEXT FROM path_shares WHERE token = tok),
    'true', 'views are counted');
  PERFORM assert_eq((SELECT (view_count % 10 = 0)::TEXT FROM path_shares WHERE token = tok),
    'true', 'in tens, because one read in ten is what is recorded');
  -- Sanity on the rate itself. 200 reads should add ~200; anything outside
  -- 50..500 means the sampling constant moved and the number on screen is now
  -- a fiction.
  PERFORM assert_eq(
    (SELECT (view_count BETWEEN 50 AND 500)::TEXT FROM path_shares WHERE token = tok),
    'true', 'and the estimate lands near the true count');

  PERFORM public.revoke_path_share(path1);
  SELECT COUNT(*) INTO n FROM public.get_shared_path(tok);
  PERFORM assert_eq(n::TEXT, '0', 'revoking a link stops it working');

  -- An expired link is dead too.
  tok := public.share_path(path1);
  UPDATE path_shares SET expires_at = NOW() - INTERVAL '1 hour' WHERE token = tok;
  SELECT COUNT(*) INTO n FROM public.get_shared_path(tok);
  PERFORM assert_eq(n::TEXT, '0', 'so does expiry');

  -- A made-up token returns nothing rather than erroring, so probing tells an
  -- attacker nothing about which tokens exist.
  SELECT COUNT(*) INTO n FROM public.get_shared_path('not-a-real-token');
  PERFORM assert_eq(n::TEXT, '0', 'an unknown token simply returns nothing');

  -- Someone else cannot share your path.
  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  BEGIN
    PERFORM public.share_path(path1);
    RAISE EXCEPTION 'FAIL  someone else shared this path';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  only the owner can share a path';
  END;
  PERFORM set_config('request.jwt.claim.sub', '', TRUE);

  -- ── Everything is locked down ─────────────────────────────────────────────

  SELECT COUNT(*) INTO n
    FROM pg_tables t
   WHERE t.schemaname = 'public'
     AND t.tablename IN ('prayer_requests','rhythm_settings','rhythm_log',
                         'stillness_sessions','lectio_sessions','highlights',
                         'collections','collection_items','daily_bread',
                         'memory_cards','read_throughs','read_through_days',
                         'path_shares')
     AND NOT t.rowsecurity;
  PERFORM assert_eq(n::TEXT, '0', 'row-level security is on for all thirteen new tables');

  RAISE NOTICE '';
  RAISE NOTICE 'All practice tests passed.';
END $$;
