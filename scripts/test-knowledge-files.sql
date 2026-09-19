-- ============================================================================
-- Uploaded files, and the job that indexes them.
--
-- The job machinery exists because the old importer could not finish a Bible.
-- So the assertions here are mostly about the ways a long-running job goes
-- wrong, and every one of them is a silent failure in the making:
--
--   * two workers taking the same job and paying for the same embeddings twice
--   * a killed worker leaving a job nobody will ever pick up again
--   * a job that finishes while its source still says 'indexing' — which means
--     a fully indexed text that search refuses to read, and no error anywhere
--   * a cancelled import leaving a third of a book in the library, looking
--     like a text you own and answering with a third of itself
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
  src UUID; src2 UUID; job UUID; job2 UUID;
  r RECORD; n BIGINT; i INT; fn TEXT;
  ords INT[]; vecs TEXT[]; has_vector BOOLEAN;
  dim INT := 1536;
BEGIN
  u1 := gen_random_uuid(); u2 := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u1, 'files@test.local', NOW()), (u2, 'files2@test.local', NOW());
  SELECT account_id INTO a1 FROM account_members WHERE user_id = u1 LIMIT 1;
  SELECT account_id INTO a2 FROM account_members WHERE user_id = u2 LIMIT 1;

  INSERT INTO entitlements (account_id, plan, source, status)
  VALUES (a1, 'pro', 'admin_grant', 'active') ON CONFLICT DO NOTHING;

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  -- ══ 1. What each plan may upload ═══════════════════════════════════════════

  PERFORM assert_eq(public.knowledge_file_limit('free')::TEXT,  '8388608',   'free tops out at 8MB');
  PERFORM assert_eq(public.knowledge_file_limit('plus')::TEXT,  '20971520',  'plus at 20MB');
  PERFORM assert_eq(public.knowledge_file_limit('pro')::TEXT,   '52428800',  'pro at 50MB');
  PERFORM assert_eq(public.knowledge_file_limit('pro_unlimited')::TEXT, '104857600',
    'pro unlimited at 100MB');
  PERFORM assert_eq(public.knowledge_file_limit('nonsense')::TEXT, '8388608',
    'an unknown plan gets the free limit, never an unlimited one');

  -- A whole public-domain Bible is ~4.5MB of plain text. Free having to refuse
  -- the one text the feature exists for would make the tier pointless rather
  -- than limited, so this is asserted rather than left to drift.
  PERFORM assert_eq((public.knowledge_file_limit('free') > 4718592)::TEXT, 'true',
    'and free still fits a whole Bible');

  SELECT * INTO r FROM public.knowledge_upload_allowance(a1);
  PERFORM assert_eq(r.plan, 'pro', 'the allowance reports the real plan');
  PERFORM assert_eq(r.sources_used::TEXT, '0', 'with nothing used yet');
  PERFORM assert_eq((r.sources_allowed > 0)::TEXT, 'true', 'and room for sources');

  -- ══ 2. Storing thousands of embeddings in one statement ════════════════════
  --
  -- The fix for the timeout. The previous importer issued one UPDATE per chunk;
  -- for a Bible that is ~4,900 round trips, minutes of pure latency, and the
  -- reason an import could never finish.

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'A test book', 'scripture', 'indexing') RETURNING id INTO src;

  FOR i IN 0..299 LOOP
    INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content)
    VALUES (src, a1, i, 'Book 1:' || (i + 1), 'Passage ' || i);
  END LOOP;

  SELECT ARRAY(SELECT generate_series(0, 299)) INTO ords;
  SELECT ARRAY(
    SELECT '[' || array_to_string(ARRAY(SELECT 0.001::TEXT FROM generate_series(1, dim)), ',') || ']'
      FROM generate_series(0, 299)
  ) INTO vecs;

  -- pgvector is absent from the bare-Postgres harness, so the write itself is
  -- only asserted where the column exists. The argument checking below is
  -- asserted either way, because that is the part that can be wrong in a way
  -- nobody notices.
  has_vector := EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector');

  IF has_vector THEN
    SELECT public.set_chunk_embeddings(src, ords, vecs) INTO n;
    PERFORM assert_eq(n::TEXT, '300', 'three hundred embeddings in one statement');

    SELECT COUNT(*) INTO n FROM knowledge_chunks
     WHERE source_id = src AND embedding IS NULL;
    PERFORM assert_eq(n::TEXT, '0', 'and none left unfilled');
  ELSE
    RAISE NOTICE 'skip  pgvector is not installed here; the bulk write is not exercised';
  END IF;

  -- Mismatched arrays would silently embed the wrong passages — the worst
  -- possible failure here, because a wrong embedding is a passage that comes
  -- back for the wrong question and looks perfectly fine doing it.
  BEGIN
    PERFORM public.set_chunk_embeddings(src, ARRAY[1,2,3], ARRAY['[0]']);
    RAISE EXCEPTION 'FAIL  mismatched arrays were accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  mismatched ordinals and vectors are refused';
  END;

  PERFORM assert_eq(public.set_chunk_embeddings(src, NULL, NULL)::TEXT, '0',
    'and empty input is a no-op rather than an error');

  -- It must not reach across sources.
  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'Another book', 'text', 'indexing') RETURNING id INTO src2;
  INSERT INTO knowledge_chunks (source_id, account_id, ordinal, reference, content)
  VALUES (src2, a1, 0, 'Other 1:1', 'A passage in the other book');

  IF has_vector THEN
    PERFORM public.set_chunk_embeddings(src, ARRAY[0], ARRAY[vecs[1]]);
    SELECT COUNT(*) INTO n FROM knowledge_chunks
     WHERE source_id = src2 AND embedding IS NOT NULL;
    PERFORM assert_eq(n::TEXT, '0', 'a write for one source never touches another');
  END IF;

  -- ══ 3. Claiming ════════════════════════════════════════════════════════════

  INSERT INTO knowledge_import_jobs (account_id, user_id, source_id, status)
  VALUES (a1, u1, src, 'queued') RETURNING id INTO job;

  SELECT COUNT(*) INTO n FROM public.claim_import_job(job, 'worker-a');
  PERFORM assert_eq(n::TEXT, '1', 'a queued job can be claimed');

  -- The property the whole design rests on: two workers cannot both be running
  -- the same embedding batches.
  SELECT COUNT(*) INTO n FROM public.claim_import_job(job, 'worker-b');
  PERFORM assert_eq(n::TEXT, '0', 'and not claimed twice while the claim is fresh');

  PERFORM assert_eq((SELECT claimed_by FROM knowledge_import_jobs WHERE id = job),
    'worker-a', 'the first worker keeps it');
  PERFORM assert_eq((SELECT slices::TEXT FROM knowledge_import_jobs WHERE id = job),
    '1', 'and the slice count moves');

  -- A worker that was killed must not leave a job nobody can ever pick up.
  UPDATE knowledge_import_jobs SET claimed_at = NOW() - INTERVAL '10 minutes' WHERE id = job;
  SELECT COUNT(*) INTO n FROM public.claim_import_job(job, 'worker-c');
  PERFORM assert_eq(n::TEXT, '1', 'a stale claim can be taken over');
  PERFORM assert_eq((SELECT claimed_by FROM knowledge_import_jobs WHERE id = job),
    'worker-c', 'by whoever asks next');
  PERFORM assert_eq((SELECT slices::TEXT FROM knowledge_import_jobs WHERE id = job),
    '2', 'and the slice count keeps climbing, so a stuck job can be spotted');

  -- ══ 4. Progress, and settling the source with the job ══════════════════════

  PERFORM public.advance_import_job(job, 'chunking', 300, 120, NULL, NULL, NULL, 'Read 12 pages.');
  SELECT * INTO r FROM knowledge_import_jobs WHERE id = job;
  PERFORM assert_eq(r.total_chunks::TEXT, '300', 'the total is recorded');
  PERFORM assert_eq(r.stored_chunks::TEXT, '120', 'and progress with it');
  PERFORM assert_eq(r.note, 'Read 12 pages.', 'along with what the parser made of the file');
  PERFORM assert_eq((SELECT status FROM knowledge_sources WHERE id = src), 'indexing',
    'the source follows the job into indexing');

  -- A NULL argument means "leave it alone", not "zero it".
  PERFORM public.advance_import_job(job, 'embedding');
  SELECT * INTO r FROM knowledge_import_jobs WHERE id = job;
  PERFORM assert_eq(r.stored_chunks::TEXT, '120', 'an unrelated update does not reset progress');
  PERFORM assert_eq(r.total_chunks::TEXT, '300', 'nor the total');

  PERFORM public.advance_import_job(job, NULL, NULL, 300, 300, 299);
  PERFORM public.advance_import_job(job, 'done');

  SELECT * INTO r FROM knowledge_sources WHERE id = src;
  -- The one that matters: a job marked done while its source still says
  -- 'indexing' is a fully indexed text that search will not read, and nothing
  -- anywhere reports a problem.
  PERFORM assert_eq(r.status, 'ready', 'finishing the job makes the source searchable');
  PERFORM assert_eq(r.chunk_count::TEXT, '300', 'with its passage count');
  PERFORM assert_eq(r.embedded::TEXT, 'true', 'and marked as searchable by meaning');
  PERFORM assert_eq((SELECT (finished_at IS NOT NULL)::TEXT FROM knowledge_import_jobs WHERE id = job),
    'true', 'the job is stamped finished');
  PERFORM assert_eq((SELECT (claimed_at IS NULL)::TEXT FROM knowledge_import_jobs WHERE id = job),
    'true', 'and released, so it does not look like work in progress');

  SELECT COUNT(*) INTO n FROM public.claim_import_job(job, 'worker-d');
  PERFORM assert_eq(n::TEXT, '0', 'a finished job cannot be claimed again');

  -- ══ 5. Failure ═════════════════════════════════════════════════════════════

  INSERT INTO knowledge_import_jobs (account_id, user_id, source_id, status)
  VALUES (a1, u1, src2, 'queued') RETURNING id INTO job2;

  PERFORM public.advance_import_job(job2, 'failed', NULL, NULL, NULL, NULL,
    'That PDF looks like a scan.');
  SELECT * INTO r FROM knowledge_sources WHERE id = src2;
  PERFORM assert_eq(r.status, 'failed', 'a failed job fails its source');
  PERFORM assert_eq(r.error, 'That PDF looks like a scan.',
    'and keeps the reason, in words a person can act on');

  -- ══ 6. Cancelling ══════════════════════════════════════════════════════════

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'Half a book', 'text', 'indexing') RETURNING id INTO src2;
  INSERT INTO knowledge_import_jobs (account_id, user_id, source_id, status)
  VALUES (a1, u1, src2, 'embedding') RETURNING id INTO job2;

  PERFORM assert_eq(public.cancel_import_job(job2)::TEXT, 'true', 'an import can be stopped');

  -- Deleted, not left behind. A third of a book in the library is a trap: it
  -- looks like a text you own and answers with a third of itself.
  SELECT COUNT(*) INTO n FROM knowledge_sources WHERE id = src2;
  PERFORM assert_eq(n::TEXT, '0', 'and its half-built source goes with it');

  PERFORM assert_eq((SELECT status FROM knowledge_import_jobs WHERE id = job2), 'cancelled',
    'the job records that it was cancelled rather than vanishing');

  -- Cancelling something already finished is a no-op, not an error.
  PERFORM assert_eq(public.cancel_import_job(job)::TEXT, 'false',
    'a finished import cannot be cancelled');

  -- Someone else's import is not yours to stop.
  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'Mine', 'text', 'indexing') RETURNING id INTO src2;
  INSERT INTO knowledge_import_jobs (account_id, user_id, source_id, status)
  VALUES (a1, u1, src2, 'embedding') RETURNING id INTO job2;

  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  BEGIN
    PERFORM public.cancel_import_job(job2);
    RAISE EXCEPTION 'FAIL  another user cancelled this import';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  only the owner can stop an import';
  END;

  -- And a signed-out caller certainly cannot. `owner <> auth.uid()` would let
  -- this through, which is the bug 20260918090000 exists to fix; the same
  -- mistake in a new function would be just as quiet.
  PERFORM set_config('request.jwt.claim.sub', '', TRUE);
  BEGIN
    PERFORM public.cancel_import_job(job2);
    RAISE EXCEPTION 'FAIL  a signed-out caller cancelled an import';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  cancel_import_job refuses a signed-out caller';
  END;
  PERFORM assert_eq((SELECT status FROM knowledge_import_jobs WHERE id = job2), 'embedding',
    'and the import carries on');

  -- ══ 7. Who may run what ════════════════════════════════════════════════════

  FOR fn IN SELECT unnest(ARRAY[
    'set_chunk_embeddings','claim_import_job','advance_import_job',
    'knowledge_upload_allowance'])
  LOOP
    SELECT COUNT(*) INTO n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = fn
       AND has_function_privilege('public', p.oid, 'EXECUTE');
    PERFORM assert_eq(n::TEXT, '0', format('PUBLIC cannot execute %s', fn));

    -- Nor may a signed-in user: these belong to the worker. A client that
    -- could call advance_import_job could mark an import finished that never
    -- ran, and one that could call set_chunk_embeddings could write whatever
    -- it liked into the index.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      SELECT COUNT(*) INTO n
        FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = fn
         AND has_function_privilege('authenticated', p.oid, 'EXECUTE');
      PERFORM assert_eq(n::TEXT, '0', format('and neither may a signed-in user (%s)', fn));
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    SELECT COUNT(*) INTO n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'cancel_import_job'
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE');
    PERFORM assert_eq(n::TEXT, '1', 'but stopping your own import is allowed');
  END IF;

  -- ══ 8. The job table itself ════════════════════════════════════════════════

  PERFORM assert_eq(
    (SELECT rowsecurity::TEXT FROM pg_tables
      WHERE schemaname = 'public' AND tablename = 'knowledge_import_jobs'),
    'true', 'row-level security is on for import jobs');

  -- Read your own, and nothing else. There is deliberately no INSERT or UPDATE
  -- policy: progress is the worker's to write.
  SELECT COUNT(*) INTO n FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'knowledge_import_jobs'
     AND cmd IN ('INSERT','UPDATE','ALL');
  PERFORM assert_eq(n::TEXT, '0', 'and the browser cannot write progress numbers');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'knowledge_import_jobs' AND cmd = 'SELECT'),
    '1', 'only a read policy exists');

  -- ══ 9. The file columns ════════════════════════════════════════════════════

  FOR fn IN SELECT unnest(ARRAY[
    'storage_path','file_name','file_size','mime_type','parse_note','source_format'])
  LOOP
    SELECT COUNT(*) INTO n FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'knowledge_sources' AND column_name = fn;
    PERFORM assert_eq(n::TEXT, '1', format('knowledge_sources remembers %s', fn));
  END LOOP;

  -- 'queued' and 'parsing' have to be sayable, or the worker cannot report
  -- where it is.
  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);
  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status)
  VALUES (a1, u1, 'Queued', 'text', 'queued') RETURNING id INTO src2;
  UPDATE knowledge_sources SET status = 'parsing' WHERE id = src2;
  PERFORM assert_eq((SELECT status FROM knowledge_sources WHERE id = src2), 'parsing',
    'a source can be queued and then parsing');

  BEGIN
    UPDATE knowledge_sources SET status = 'whatever' WHERE id = src2;
    RAISE EXCEPTION 'FAIL  an invented status was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  but not an invented one';
  END;

  PERFORM set_config('request.jwt.claim.sub', '', TRUE);


  -- ══ 10. Linked sources ═════════════════════════════════════════════════════

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status,
                                 source_url, source_origin, chunk_count)
  VALUES (a1, u1, 'A commentary page', 'commentary', 'ready',
          'https://example.org/john/3', 'link', 12)
  RETURNING id INTO src2;

  job2 := public.refresh_linked_source(src2);
  PERFORM assert_eq((job2 IS NOT NULL)::TEXT, 'true', 'a linked source can be refreshed');
  PERFORM assert_eq((SELECT refetch::TEXT FROM knowledge_import_jobs WHERE id = job2),
    'true', 'and the job knows to go back to the network');
  PERFORM assert_eq((SELECT status FROM knowledge_sources WHERE id = src2), 'queued',
    'the source goes back into the queue while it happens');

  -- Two refreshes at once would interleave two chunkings of the same page, and
  -- a search would then return the same passage twice, cut in two places.
  BEGIN
    PERFORM public.refresh_linked_source(src2);
    RAISE EXCEPTION 'FAIL  a second refresh started while one was running';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a second refresh is refused while one is in flight';
  END;

  -- Once it has finished, refreshing again is fine.
  PERFORM public.advance_import_job(job2, 'done');
  job2 := public.refresh_linked_source(src2);
  PERFORM assert_eq((job2 IS NOT NULL)::TEXT, 'true', 'and allowed again once it is done');
  PERFORM public.advance_import_job(job2, 'done');

  -- An uploaded or pasted source has no page to go back to.
  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status, source_origin)
  VALUES (a1, u1, 'An uploaded book', 'text', 'ready', 'upload') RETURNING id INTO src2;
  BEGIN
    PERFORM public.refresh_linked_source(src2);
    RAISE EXCEPTION 'FAIL  a source with no link was refreshed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a source with no link cannot be refreshed';
  END;

  -- Someone else's, and nobody's.
  INSERT INTO knowledge_sources (account_id, user_id, title, kind, status,
                                 source_url, source_origin)
  VALUES (a1, u1, 'Mine alone', 'text', 'ready', 'https://example.org/x', 'link')
  RETURNING id INTO src2;

  PERFORM set_config('request.jwt.claim.sub', u2::TEXT, TRUE);
  BEGIN
    PERFORM public.refresh_linked_source(src2);
    RAISE EXCEPTION 'FAIL  another user refreshed this source';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  only the owner can refresh a link';
  END;

  -- The NULL-comparison bug again, in the newest function. `owner <> auth.uid()`
  -- is NULL for a signed-out caller and the guard never fires.
  PERFORM set_config('request.jwt.claim.sub', '', TRUE);
  BEGIN
    PERFORM public.refresh_linked_source(src2);
    RAISE EXCEPTION 'FAIL  a signed-out caller refreshed a source';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  refresh_linked_source refuses a signed-out caller';
  END;

  PERFORM set_config('request.jwt.claim.sub', u1::TEXT, TRUE);

  SELECT COUNT(*) INTO n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'refresh_linked_source'
     AND has_function_privilege('public', p.oid, 'EXECUTE');
  PERFORM assert_eq(n::TEXT, '0', 'PUBLIC cannot execute refresh_linked_source');

  -- The columns a link needs.
  FOR fn IN SELECT unnest(ARRAY['source_url','source_origin','content_hash',
                                'fetched_at','title_auto'])
  LOOP
    SELECT COUNT(*) INTO n FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'knowledge_sources' AND column_name = fn;
    PERFORM assert_eq(n::TEXT, '1', format('knowledge_sources remembers %s', fn));
  END LOOP;

  -- source_origin is constrained, so a typo cannot create a fourth kind of
  -- source that no branch of the UI handles.
  BEGIN
    UPDATE knowledge_sources SET source_origin = 'magic' WHERE id = src2;
    RAISE EXCEPTION 'FAIL  an invented origin was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  and only knows three kinds of origin';
  END;

  PERFORM set_config('request.jwt.claim.sub', '', TRUE);

  RAISE NOTICE '';
  RAISE NOTICE 'All knowledge-file tests passed.';
END $$;
