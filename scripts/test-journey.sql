-- ============================================================================
-- Spiritual Journey and the knowledge base.
--
-- The assertions that matter most here are not about features working. They
-- are about a citation surviving: that a passage keeps its reference, that a
-- path's readings do not vanish when a source is deleted, and that one
-- account's scripture is never reachable from another.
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
  src1 UUID; src2 UUID; chunk1 UUID;
  path1 UUID; step1 UUID; step2 UUID;
  r RECORD; n BIGINT;
BEGIN
  u1 := gen_random_uuid();
  u2 := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u1, 'seeker@test.local', NOW()), (u2, 'other@test.local', NOW());

  SELECT account_id INTO a1 FROM account_members WHERE user_id = u1 LIMIT 1;
  SELECT account_id INTO a2 FROM account_members WHERE user_id = u2 LIMIT 1;
  PERFORM assert_eq((a1 <> a2)::TEXT, 'true', 'two seekers have two accounts');

  -- ── The knowledge base ────────────────────────────────────────────────────

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, edition, tradition, status)
  VALUES (a1, u1, 'The Holy Bible', 'scripture', 'KJV', 'Christian', 'ready')
  RETURNING id INTO src1;

  INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content,
                                book, chapter, verse_start, verse_end)
  VALUES
    (src1, a1, 0, 'John 3:16',
     'For God so loved the world, that he gave his only begotten Son',
     'John', 3, 16, 16),
    (src1, a1, 1, 'Matthew 18:21-22',
     'Lord, how oft shall my brother sin against me, and I forgive him? till seven times? Jesus saith unto him, I say not unto thee, Until seven times: but, Until seventy times seven',
     'Matthew', 18, 21, 22),
    (src1, a1, 2, 'Psalm 23:1-2',
     'The LORD is my shepherd; I shall not want. He maketh me to lie down in green pastures',
     'Psalm', 23, 1, 2);

  SELECT id INTO chunk1 FROM knowledge_chunks WHERE source_id = src1 AND ordinal = 1;

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM knowledge_chunks WHERE source_id = src1),
    '3', 'passages are stored');

  -- Every chunk keeps its reference. A chunk without one cannot be quoted
  -- safely, which is the entire premise.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM knowledge_chunks
      WHERE source_id = src1 AND (reference IS NULL OR reference = '')),
    '0', 'every passage carries a reference');

  -- ── Word search ───────────────────────────────────────────────────────────

  SELECT * INTO r FROM public.search_knowledge_text(a1, 'forgive brother', 5) LIMIT 1;
  PERFORM assert_eq(r.reference, 'Matthew 18:21-22', 'text search finds the right passage');
  PERFORM assert_eq(r.source_title, 'The Holy Bible', 'and names its source');
  PERFORM assert_eq((r.content LIKE '%seventy times seven%')::TEXT, 'true',
    'and returns the text verbatim, to be quoted rather than recalled');

  -- The threshold that matters: nothing matched means NOTHING returned. A
  -- nearest-but-irrelevant passage invites the assistant to build on it.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM public.search_knowledge_text(a1, 'quantum chromodynamics', 5)),
    '0', 'a question with no answer here returns nothing at all');

  -- ── Isolation ─────────────────────────────────────────────────────────────
  -- Someone's scripture, and what they are searching it for, is among the most
  -- private data in this database.

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a2, u2, 'Another Library', 'text', 'ready')
  RETURNING id INTO src2;

  INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content)
  VALUES (src2, a2, 0, 'Private 1:1', 'A passage about forgiveness belonging to someone else');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM public.search_knowledge_text(a1, 'forgiveness', 10)
      WHERE source_title = 'Another Library'),
    '0', 'one account cannot search another''s library');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM public.search_knowledge_text(a2, 'forgiveness', 10)),
    '1', 'and each account can search its own');

  -- A source still indexing must not answer: half a text answering as though
  -- it were whole is worse than waiting.
  UPDATE knowledge_sources SET status = 'indexing' WHERE id = src1;
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM public.search_knowledge_text(a1, 'forgive', 10)),
    '0', 'a source mid-import does not answer yet');
  UPDATE knowledge_sources SET status = 'ready' WHERE id = src1;

  -- ── Plan limits ───────────────────────────────────────────────────────────

  PERFORM assert_eq(public.knowledge_limit('free')::TEXT,          '1',  'Free holds one text');
  PERFORM assert_eq(public.knowledge_limit('plus')::TEXT,          '5',  'Plus holds five');
  PERFORM assert_eq(public.knowledge_limit('pro')::TEXT,           '20', 'Pro holds twenty');
  PERFORM assert_eq(public.knowledge_limit('pro_unlimited')::TEXT, '50', 'Unlimited holds fifty');

  PERFORM assert_eq(
    (public.knowledge_limit('free') < public.knowledge_limit('plus')
     AND public.knowledge_limit('plus') < public.knowledge_limit('pro'))::TEXT,
    'true', 'and the ladder does not go backwards');

  -- u1 is on free with one source already, so a second is refused.
  BEGIN
    INSERT INTO knowledge_sources (account_id, user_id, title, kind)
    VALUES (a1, u1, 'A Second Text', 'text');
    RAISE EXCEPTION 'FAIL  a free account imported a second text';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  the free limit is enforced on import';
  END;

  -- ── Paths ─────────────────────────────────────────────────────────────────

  INSERT INTO spiritual_paths (account_id, user_id, title, theme, total_days, origin, status)
  VALUES (a1, u1, 'Learning to forgive', 'forgiveness', 3, 'assistant', 'active')
  RETURNING id INTO path1;

  INSERT INTO path_steps (path_id, account_id, day, title,
                          reading_reference, reading_text, reading_chunk_id)
  VALUES
    (path1, a1, 1, 'Seventy times seven', 'Matthew 18:21-22',
     'Lord, how oft shall my brother sin against me', chunk1),
    (path1, a1, 2, 'What it costs', 'Psalm 23:1-2', 'The LORD is my shepherd', NULL),
    (path1, a1, 3, 'Letting it go', NULL, NULL, NULL);

  SELECT id INTO step1 FROM path_steps WHERE path_id = path1 AND day = 1;
  SELECT id INTO step2 FROM path_steps WHERE path_id = path1 AND day = 2;

  -- The reading's text is COPIED onto the step, not merely referenced. A step
  -- whose scripture disappears on day 14 because a source was tidied away is
  -- the failure this guards against.
  DELETE FROM knowledge_sources WHERE id = src1;

  PERFORM assert_eq(
    (SELECT reading_reference FROM path_steps WHERE id = step1),
    'Matthew 18:21-22', 'a step keeps its reference after the source is deleted');
  PERFORM assert_eq(
    (SELECT (reading_text IS NOT NULL)::TEXT FROM path_steps WHERE id = step1),
    'true', 'and keeps the passage text');
  PERFORM assert_eq(
    (SELECT (reading_chunk_id IS NULL)::TEXT FROM path_steps WHERE id = step1),
    'true', 'while the dangling link is cleared');

  -- ── Progress ──────────────────────────────────────────────────────────────

  PERFORM assert_eq((SELECT current_day::TEXT FROM spiritual_paths WHERE id = path1),
    '1', 'a new path starts on day one');

  -- complete_path_step checks ownership itself, because SECURITY DEFINER
  -- bypasses the RLS that would otherwise do it.
  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  PERFORM public.complete_path_step(step1, NULL, 'Harder than I expected.');
  PERFORM assert_eq((SELECT status FROM path_steps WHERE id = step1),
    'completed', 'a step can be completed');
  PERFORM assert_eq((SELECT note FROM path_steps WHERE id = step1),
    'Harder than I expected.', 'and keeps what they wrote');
  PERFORM assert_eq((SELECT current_day::TEXT FROM spiritual_paths WHERE id = path1),
    '2', 'the path moves to the next day');

  -- Skipping ahead must not march them backwards afterwards.
  PERFORM public.complete_path_step((SELECT id FROM path_steps WHERE path_id = path1 AND day = 3));
  PERFORM assert_eq((SELECT current_day::TEXT FROM spiritual_paths WHERE id = path1),
    '2', 'completing day 3 leaves the outstanding day 2 as current');

  PERFORM public.complete_path_step(step2);
  PERFORM assert_eq((SELECT status FROM spiritual_paths WHERE id = path1),
    'completed', 'the path completes when no day is left');
  PERFORM assert_eq(
    (SELECT (completed_at IS NOT NULL)::TEXT FROM spiritual_paths WHERE id = path1),
    'true', 'and records when');

  -- Another person cannot advance someone else's path.
  INSERT INTO spiritual_paths (account_id, user_id, title, total_days, status)
  VALUES (a1, u1, 'Private path', 1, 'active') RETURNING id INTO path1;
  INSERT INTO path_steps (path_id, account_id, day, title)
  VALUES (path1, a1, 1, 'Day one') RETURNING id INTO step1;

  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  BEGIN
    PERFORM public.complete_path_step(step1);
    RAISE EXCEPTION 'FAIL  someone else completed a step on this path';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  only the owner can advance a path';
  END;
  PERFORM set_config('request.jwt.claim.sub', '', TRUE);

  -- ── Steps belong to their path ────────────────────────────────────────────

  DELETE FROM spiritual_paths WHERE id = path1;
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM path_steps WHERE path_steps.path_id = path1),
    '0', 'deleting a path takes its days with it');

  -- ── Missions ──────────────────────────────────────────────────────────────

  INSERT INTO spiritual_missions (account_id, user_id, title, difficulty, origin)
  VALUES (a1, u1, 'Call the person you have been avoiding', 'stretching', 'assistant');

  PERFORM assert_eq(
    (SELECT status FROM spiritual_missions WHERE user_id = u1 LIMIT 1),
    'open', 'a new mission is open');

  -- Origin is kept because a path the assistant proposed and one the person
  -- wrote are different things, and should not look identical a month later.
  PERFORM assert_eq(
    (SELECT origin FROM spiritual_missions WHERE user_id = u1 LIMIT 1),
    'assistant', 'and remembers who proposed it');

  -- ── Everything is account-stamped and locked down ─────────────────────────

  SELECT COUNT(*) INTO n
    FROM pg_tables t
   WHERE t.schemaname = 'public'
     AND t.tablename IN ('knowledge_sources','knowledge_chunks','spiritual_paths',
                         'path_steps','spiritual_missions')
     AND NOT t.rowsecurity;
  PERFORM assert_eq(n::TEXT, '0', 'row-level security is on for every new table');

  RAISE NOTICE '';
  RAISE NOTICE 'All spiritual journey tests passed.';
END $$;
