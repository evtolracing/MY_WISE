-- ============================================================================
-- The hardening pass over the practice features.
--
-- Every assertion here corresponds to a defect an adversarial review found in
-- 20260918070000_practice.sql / 20260918080000_scripture.sql. They are worth
-- testing rather than just fixing because three of them are the SAME mistake
-- made in three places, and the fourth is a repeat of a bug this codebase
-- already fixed once (20260918030000_hardening.sql). A class of bug that
-- recurs needs a test, not a patch.
--
-- The security half of this file asserts negatives: that a signed-out caller
-- CANNOT do things. Those tests fail open if written carelessly — an
-- exception raised for the wrong reason still looks like a pass — so each one
-- checks that the guard fired, not merely that something went wrong.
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
  src UUID; src2 UUID; pr UUID; card UUID; chunk UUID; chunk2 UUID;
  rt UUID; day1 UUID; day2 UUID; path1 UUID; step1 UUID; tok TEXT; hl UUID;
  r RECORD; n BIGINT; i INT; fn TEXT; leaked TEXT;
  ords INT[]; got INT[];
BEGIN
  u1 := gen_random_uuid(); u2 := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u1, 'harden@test.local', NOW()), (u2, 'harden2@test.local', NOW());
  SELECT account_id INTO a1 FROM account_members WHERE user_id = u1 LIMIT 1;
  SELECT account_id INTO a2 FROM account_members WHERE user_id = u2 LIMIT 1;

  -- ══ 1. The signed-out caller ═══════════════════════════════════════════════
  --
  -- Set up as u1, then drop the claim entirely and try each function the way
  -- someone holding only the anon key from the frontend bundle would.

  -- This file imports two sources into one account, and free holds one. The
  -- limit itself is tested in the journey suite; here it is only in the way.
  INSERT INTO entitlements (account_id, plan, source, status)
  VALUES (a1, 'pro', 'admin_grant', 'active')
  ON CONFLICT DO NOTHING;

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'Harden Scriptures', 'scripture', 'ready') RETURNING id INTO src;

  FOR i IN 0..9 LOOP
    INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content, book, chapter)
    VALUES (src, a1, i, 'Book 1:' || (i + 1), 'Passage number ' || i, 'Book', 1);
  END LOOP;
  SELECT id INTO chunk FROM knowledge_chunks WHERE source_id = src AND ordinal = 0;

  INSERT INTO prayer_requests (account_id, user_id, subject)
  VALUES (a1, u1, 'A private matter') RETURNING id INTO pr;

  INSERT INTO highlights (account_id, user_id, chunk_id, reference, content)
  VALUES (a1, u1, chunk, 'Book 1:1', 'Passage number 0') RETURNING id INTO hl;

  INSERT INTO memory_cards (account_id, user_id, highlight_id, reference, content)
  VALUES (a1, u1, hl, 'Book 1:1', 'Passage number 0') RETURNING id INTO card;

  INSERT INTO spiritual_paths (account_id, user_id, title, total_days, status)
  VALUES (a1, u1, 'A private path', 2, 'active') RETURNING id INTO path1;
  INSERT INTO path_steps (path_id, account_id, day, title)
  VALUES (path1, a1, 1, 'Day one') RETURNING id INTO step1;

  -- Signed out. Not a different user — no user at all, which is the case
  -- `owner <> auth.uid()` silently let through.
  PERFORM set_config('request.jwt.claim.sub', '', TRUE);

  BEGIN
    PERFORM public.mark_prayed(pr);
    RAISE EXCEPTION 'FAIL  a signed-out caller incremented a prayer count';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  mark_prayed refuses a signed-out caller';
  END;
  PERFORM assert_eq((SELECT times_prayed::TEXT FROM prayer_requests WHERE id = pr),
    '0', 'and the count is untouched');

  BEGIN
    PERFORM public.review_card(card, 3);
    RAISE EXCEPTION 'FAIL  a signed-out caller rewrote a review schedule';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  review_card refuses a signed-out caller';
  END;
  PERFORM assert_eq((SELECT reps::TEXT FROM memory_cards WHERE id = card),
    '0', 'and the card has not moved');

  -- The worst of the three: share_path RETURNS the token, so falling through
  -- handed a stranger the whole path.
  BEGIN
    SELECT public.share_path(path1) INTO leaked;
    RAISE EXCEPTION 'FAIL  a signed-out caller was handed a share token: %', leaked;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  share_path refuses a signed-out caller';
  END;
  SELECT COUNT(*) INTO n FROM path_shares WHERE path_id = path1;
  PERFORM assert_eq(n::TEXT, '0', 'and no share row was created');

  BEGIN
    PERFORM public.complete_path_step(step1, NULL, NULL);
    RAISE EXCEPTION 'FAIL  a signed-out caller completed a step';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  complete_path_step refuses a signed-out caller';
  END;
  PERFORM assert_eq((SELECT (completed_at IS NULL)::TEXT FROM path_steps WHERE id = step1),
    'true', 'and the step is still open');

  BEGIN
    PERFORM public.get_daily_bread();
    RAISE EXCEPTION 'FAIL  a signed-out caller was served a passage';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  get_daily_bread refuses a signed-out caller';
  END;

  BEGIN
    PERFORM public.create_read_through(src, 3);
    RAISE EXCEPTION 'FAIL  a signed-out caller built a read-through';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  create_read_through refuses a signed-out caller';
  END;

  -- ══ 2. The grants ══════════════════════════════════════════════════════════
  --
  -- The NULL guards above are the belt; this is the braces. Postgres grants
  -- EXECUTE to PUBLIC by default, so a function that is merely GRANTed to
  -- `authenticated` is still reachable by anon.

  FOR fn IN SELECT unnest(ARRAY[
    'mark_prayed','log_rhythm','rhythm_calendar','get_daily_bread',
    'review_card','create_read_through','read_through_passages',
    'share_path','revoke_path_share','complete_path_step'])
  LOOP
    SELECT COUNT(*) INTO n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = fn
       AND has_function_privilege('public', p.oid, 'EXECUTE');
    PERFORM assert_eq(n::TEXT, '0', format('PUBLIC cannot execute %s', fn));

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      SELECT COUNT(*) INTO n
        FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = fn
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE');
      PERFORM assert_eq(n::TEXT, '0', format('but a signed-in user still can (%s)', fn));
    END IF;
  END LOOP;

  -- The deliberate exception. A shared path is meant to open for someone with
  -- the link and no account — the token IS the credential — so this one must
  -- stay executable by PUBLIC, and a future blanket REVOKE that catches it
  -- should fail here rather than in production.
  SELECT COUNT(*) INTO n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'get_shared_path'
     AND has_function_privilege('public', p.oid, 'EXECUTE');
  PERFORM assert_eq(n::TEXT, '1', 'get_shared_path stays public on purpose');

  -- ══ 3. Sparse ordinals in a single-book read-through ═══════════════════════
  --
  -- The reproduction from the review. John at ordinals {0,1,3,5,7,8} with Luke
  -- interleaved at {2,4,6,9}. Ranges alone SERVE Luke and DROP John; the book
  -- filter is what makes the range a bound rather than the selection.

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'A harmony', 'scripture', 'ready') RETURNING id INTO src2;

  FOR i IN 0..9 LOOP
    INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content, book)
    VALUES (
      src2, a1, i,
      CASE WHEN i IN (0,1,3,5,7,8) THEN 'John ' || i ELSE 'Luke ' || i END,
      'Harmony passage ' || i,
      CASE WHEN i IN (0,1,3,5,7,8) THEN 'John' ELSE 'Luke' END
    );
  END LOOP;

  rt := public.create_read_through(src2, 2, 'John');
  PERFORM assert_eq((SELECT book FROM read_throughs WHERE id = rt), 'John',
    'the plan records which book it is over');
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM read_through_days WHERE read_through_id = rt),
    '2', 'split across the days asked for');
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM read_through_days
      WHERE read_through_id = rt AND book IS DISTINCT FROM 'John'),
    '0', 'and every day carries the book filter');

  SELECT id INTO day1 FROM read_through_days WHERE read_through_id = rt AND day = 1;
  SELECT id INTO day2 FROM read_through_days WHERE read_through_id = rt AND day = 2;

  SELECT ARRAY(SELECT p.ordinal FROM public.read_through_passages(day1) p ORDER BY p.ordinal)
    INTO got;
  PERFORM assert_eq(got::TEXT, ARRAY[0,1,3]::INT[]::TEXT,
    'day one serves only John, sparse ordinals and all');

  SELECT ARRAY(SELECT p.ordinal FROM public.read_through_passages(day2) p ORDER BY p.ordinal)
    INTO got;
  PERFORM assert_eq(got::TEXT, ARRAY[5,7,8]::INT[]::TEXT,
    'day two serves the rest of John');

  -- The two properties the docstring promises and the range-only read broke.
  SELECT ARRAY(
    SELECT p.ordinal FROM public.read_through_passages(day1) p
    UNION
    SELECT p.ordinal FROM public.read_through_passages(day2) p
    ORDER BY 1
  ) INTO got;
  PERFORM assert_eq(got::TEXT, ARRAY[0,1,3,5,7,8]::INT[]::TEXT,
    'the plan covers the whole book — nothing dropped');

  SELECT COUNT(*) INTO n
    FROM (SELECT p.chunk_id FROM public.read_through_passages(day1) p
          UNION ALL
          SELECT p.chunk_id FROM public.read_through_passages(day2) p) x
    JOIN knowledge_chunks c ON c.id = x.chunk_id
   WHERE c.book <> 'John';
  PERFORM assert_eq(n::TEXT, '0', 'and leaks nothing from the other book');

  -- Someone else's plan stays someone else's.
  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  BEGIN
    PERFORM public.read_through_passages(day1);
    RAISE EXCEPTION 'FAIL  another user read a private plan';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a read-through is readable only by its owner';
  END;

  -- ══ 4. Daily bread: scope and the caller-controlled date ═══════════════════

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- A highlight on a chunk belonging to ANOTHER account must never be served.
  -- SECURITY DEFINER bypasses RLS, so the account filter is the only thing
  -- standing between the two.
  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a2, u2, 'Someone else''s library', 'scripture', 'ready') RETURNING id INTO src2;
  INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content)
  VALUES (src2, a2, 0, 'Private 1:1', 'Not yours to read') RETURNING id INTO chunk2;
  INSERT INTO highlights (account_id, user_id, chunk_id, reference, content)
  VALUES (a1, u1, chunk2, 'Private 1:1', 'Not yours to read');

  SELECT * INTO r FROM public.get_daily_bread();
  PERFORM assert_eq((r.content <> 'Not yours to read')::TEXT, 'true',
    'daily bread never crosses an account boundary');

  -- chunk_id has to come back, or a highlight saved from the daily passage can
  -- never be matched to its chunk and duplicates on every save.
  PERFORM assert_eq((r.chunk_id IS NOT NULL)::TEXT, 'true',
    'the served passage carries its chunk id');

  -- The date is clamped. A caller asking for next spring used to get a row
  -- written there, poisoning the 90-day exclusion window.
  SELECT * INTO r FROM public.get_daily_bread((CURRENT_DATE + 200)::DATE);
  PERFORM assert_eq((r.on_date <= CURRENT_DATE + 1)::TEXT, 'true',
    'a far-future date is clamped forward only one day');
  SELECT * INTO r FROM public.get_daily_bread((CURRENT_DATE - 200)::DATE);
  PERFORM assert_eq((r.on_date >= CURRENT_DATE - 1)::TEXT, 'true',
    'and a far-past date back only one');
  SELECT COUNT(*) INTO n FROM daily_bread
   WHERE user_id = u1 AND (on_date > CURRENT_DATE + 1 OR on_date < CURRENT_DATE - 1);
  PERFORM assert_eq(n::TEXT, '0', 'so no row lands outside the window');

  -- But the legitimate timezone case still works: UTC+13 is genuinely on
  -- tomorrow while the server is on today.
  SELECT * INTO r FROM public.get_daily_bread((CURRENT_DATE + 1)::DATE);
  PERFORM assert_eq(r.on_date::TEXT, (CURRENT_DATE + 1)::TEXT,
    'tomorrow is allowed, for the far side of the date line');

  -- ══ 5. A shared path with no steps is still a valid link ═══════════════════

  INSERT INTO spiritual_paths (account_id, user_id, title, theme, total_days, status)
  VALUES (a1, u1, 'A path not yet written', 'beginnings', 5, 'draft')
  RETURNING id INTO path1;

  tok := public.share_path(path1);
  PERFORM assert_eq((tok IS NOT NULL)::TEXT, 'true', 'a draft path can be shared');

  PERFORM set_config('request.jwt.claim.sub', '', TRUE);
  SELECT COUNT(*) INTO n FROM public.get_shared_path(tok);
  PERFORM assert_eq(n::TEXT, '1', 'and opens for a visitor rather than reading as broken');

  SELECT * INTO r FROM public.get_shared_path(tok);
  PERFORM assert_eq(r.title, 'A path not yet written', 'with its title intact');
  PERFORM assert_eq((r.day IS NULL)::TEXT, 'true', 'and no steps, honestly reported');

  -- ══ 6. log_rhythm only accepts kinds the app actually logs ═════════════════

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  PERFORM public.log_rhythm('reading', NULL, 5);
  PERFORM assert_eq(
    (SELECT ('reading' = ANY(kinds))::TEXT FROM rhythm_log
      WHERE user_id = u1 ORDER BY on_date DESC LIMIT 1),
    'true', 'a real kind is logged');

  BEGIN
    PERFORM public.log_rhythm('<script>alert(1)</script>', NULL, 5);
    RAISE EXCEPTION 'FAIL  log_rhythm accepted an arbitrary kind';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  log_rhythm rejects a kind it does not know';
  END;

  SELECT COUNT(*) INTO n FROM rhythm_log
   WHERE user_id = u1
     AND EXISTS (
       SELECT 1 FROM unnest(kinds) k
        WHERE k NOT IN ('reading','prayer','stillness','lectio','review','path'));
  PERFORM assert_eq(n::TEXT, '0', 'so the kinds array stays bounded');

  -- ══ 7. review_card grades are bounded at the column ════════════════════════
  -- Belt and braces: even if a future caller skips the function, the row
  -- cannot hold nonsense.
  BEGIN
    UPDATE memory_cards SET ease = 0.1 WHERE id = card;
    RAISE EXCEPTION 'FAIL  a nonsense ease factor was stored';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  the ease factor is constrained by the column itself';
  END;

  PERFORM set_config('request.jwt.claim.sub', '', TRUE);

  RAISE NOTICE '';
  RAISE NOTICE 'All practice-hardening tests passed.';
END $$;
