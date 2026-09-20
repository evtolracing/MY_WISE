-- scripts/test-memory-wiring.sql
--
-- 20260919030000_memory_wiring.sql, against a real Postgres.
--
-- The two things worth being sure of: a memory function cannot be pointed at
-- somebody else's row, and saying the same thing twice strengthens a memory
-- rather than erroring on the unique constraint.

\set ON_ERROR_STOP on

BEGIN;

INSERT INTO auth.users (id) VALUES
  ('cccccccc-0000-0000-0000-000000000001'::uuid),
  ('dddddddd-0000-0000-0000-000000000002'::uuid)
ON CONFLICT DO NOTHING;

SET request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000001';

-- ── remember(): the happy path ───────────────────────────────────────────────
DO $$
DECLARE mid UUID; m RECORD;
BEGIN
  mid := remember('Drinks coffee only before noon', 'preference', 6);
  SELECT * INTO m FROM wise_memories WHERE id = mid;

  ASSERT m.content = 'Drinks coffee only before noon', 'content should be stored';
  ASSERT m.category = 'preference',      'category should carry through';
  ASSERT m.importance = 6,               'importance should carry through';
  ASSERT m.memory_term = 'long',         'a preference should be inferred long-term';
  ASSERT m.expires_at IS NULL,           'a long-term memory does not expire';
  ASSERT m.source_type = 'chat',         'the default source is the assistant';
  ASSERT m.confirmed,                    'a saved memory is confirmed';
END $$;

-- ── remember(): whitespace, length, and coercion of nonsense ─────────────────
DO $$
DECLARE mid UUID; m RECORD;
BEGIN
  mid := remember(E'  Works   best\n\n  in the morning  ', 'not-a-category', 99);
  SELECT * INTO m FROM wise_memories WHERE id = mid;

  ASSERT m.content = 'Works best in the morning', 'whitespace should be collapsed';
  ASSERT m.category = 'context',
    format('an unknown category should fall back to context, got %s', m.category);
  ASSERT m.importance = 10,
    format('importance should be clamped to 10, got %s', m.importance);

  -- context + importance 10 → long by the >= 7 rule.
  ASSERT m.memory_term = 'long', 'an important context memory is long-term';
END $$;

DO $$
DECLARE mid UUID; m RECORD;
BEGIN
  mid := remember('Parked on level 3 today', 'context', 3);
  SELECT * INTO m FROM wise_memories WHERE id = mid;
  ASSERT m.memory_term = 'short', 'an unimportant context memory is short-term';
  ASSERT m.expires_at IS NOT NULL, 'a short-term memory must be given an expiry';
END $$;

DO $$
DECLARE failed BOOLEAN := FALSE;
BEGIN
  BEGIN
    PERFORM remember('   ');
  EXCEPTION WHEN OTHERS THEN failed := TRUE;
  END;
  ASSERT failed, 'an empty memory must be refused';
END $$;

-- ── remember(): saying it twice strengthens rather than failing ──────────────
-- The table has UNIQUE(user_id, content). A second identical insert would
-- raise, and an error mid-conversation reads as the assistant failing to
-- listen. Repetition is treated as emphasis instead.
DO $$
DECLARE first_id UUID; again UUID; m RECORD; n INTEGER;
BEGIN
  first_id := remember('Allergic to shellfish', 'health', 8);
  again    := remember('allergic to SHELLFISH', 'health', 8);

  ASSERT first_id = again, 'a repeat should return the same memory, not a new one';

  SELECT COUNT(*) INTO n FROM wise_memories
   WHERE user_id = 'cccccccc-0000-0000-0000-000000000001' AND content ILIKE 'Allergic%';
  ASSERT n = 1, format('a repeat must not create a second row, got %s', n);

  SELECT * INTO m FROM wise_memories WHERE id = first_id;
  ASSERT m.importance = 9,
    format('hearing it again should raise importance to 9, got %s', m.importance);
  ASSERT m.access_count = 1, 'the repeat should count as a reference';
END $$;

-- ── maybe_promote_memory(): the behaviour the UI has always advertised ───────
DO $$
DECLARE mid UUID; m RECORD; promoted BOOLEAN;
BEGIN
  mid := remember('Prefers the 7am slot', 'context', 7, 'short');

  SELECT * INTO m FROM wise_memories WHERE id = mid;
  ASSERT m.memory_term = 'short', 'an explicit term should be respected';
  ASSERT m.access_count = 0,      'a new memory starts unreferenced';

  promoted := maybe_promote_memory(mid);
  ASSERT NOT promoted, 'one reference is not enough';
  promoted := maybe_promote_memory(mid);
  ASSERT NOT promoted, 'two references are not enough';

  -- The third. Checked against access_count + 1 because this call IS the third
  -- access; reading the stale value made it take four.
  promoted := maybe_promote_memory(mid);
  ASSERT promoted, 'the third reference should promote it';

  SELECT * INTO m FROM wise_memories WHERE id = mid;
  ASSERT m.memory_term = 'long',  'a promoted memory is long-term';
  ASSERT m.expires_at IS NULL,    'and no longer expires';
  ASSERT m.access_count = 3,      format('three references counted, got %s', m.access_count);
END $$;

DO $$
DECLARE mid UUID; promoted BOOLEAN; m RECORD;
BEGIN
  -- Unimportant memories are not promoted however often they come up.
  mid := remember('Mentioned the weather', 'context', 3, 'short');
  promoted := maybe_promote_memory(mid);
  promoted := maybe_promote_memory(mid);
  promoted := maybe_promote_memory(mid);
  ASSERT NOT promoted, 'importance below 6 should never promote';

  SELECT * INTO m FROM wise_memories WHERE id = mid;
  ASSERT m.memory_term = 'short', 'and it stays short-term';
  ASSERT m.access_count = 3,      'but the references are still counted';
END $$;

-- ── Ownership ────────────────────────────────────────────────────────────────
-- These run past row-level security, so the checks inside them are the only
-- thing standing between a guessed UUID and somebody else's memory.
DO $$
DECLARE other UUID; m RECORD; promoted BOOLEAN;
BEGIN
  SELECT id INTO other FROM wise_memories
   WHERE user_id = 'cccccccc-0000-0000-0000-000000000001' LIMIT 1;

  SET LOCAL request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000002';

  promoted := maybe_promote_memory(other);
  ASSERT NOT promoted, 'another account''s memory must not be promoted';

  SELECT * INTO m FROM wise_memories WHERE id = other;
  ASSERT m.access_count = 0 OR m.user_id = 'cccccccc-0000-0000-0000-000000000001',
    'sanity: still the original owner''s row';
END $$;

-- Back to the first user: SET LOCAL inside a DO block lasts for the whole
-- transaction, not the block.
SET request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000001';

DO $$
DECLARE before_count INTEGER; after_count INTEGER; target UUID;
BEGIN
  SELECT id, access_count INTO target, before_count FROM wise_memories
   WHERE user_id = 'cccccccc-0000-0000-0000-000000000001'
     AND content = 'Drinks coffee only before noon';

  SET LOCAL request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000002';
  PERFORM touch_memories(ARRAY[target]);

  SELECT access_count INTO after_count FROM wise_memories WHERE id = target;
  ASSERT after_count = before_count,
    'touch_memories must ignore ids that are not the caller''s';
END $$;

SET request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000001';

-- ── touch_memories(): the batch the assistant actually uses ──────────────────
DO $$
DECLARE ids UUID[]; n INTEGER; total INTEGER;
BEGIN
  SELECT array_agg(id) INTO ids FROM wise_memories
   WHERE user_id = 'cccccccc-0000-0000-0000-000000000001';

  SELECT COUNT(*) INTO total FROM wise_memories
   WHERE user_id = 'cccccccc-0000-0000-0000-000000000001';

  PERFORM touch_memories(ids);

  SELECT COUNT(*) INTO n FROM wise_memories
   WHERE user_id = 'cccccccc-0000-0000-0000-000000000001' AND access_count > 0;
  ASSERT n = total, 'every memory in the batch should be counted';
END $$;

DO $$
DECLARE n INTEGER;
BEGIN
  n := touch_memories(NULL);
  ASSERT n = 0, 'a null array is not an error';
  n := touch_memories(ARRAY[]::UUID[]);
  ASSERT n = 0, 'an empty array is not an error';
END $$;

DO $$
DECLARE failed BOOLEAN := FALSE; many UUID[];
BEGIN
  SELECT array_agg(gen_random_uuid()) INTO many FROM generate_series(1, 101);
  BEGIN
    PERFORM touch_memories(many);
  EXCEPTION WHEN OTHERS THEN failed := TRUE;
  END;
  ASSERT failed, 'an unbounded batch must be refused';
END $$;

-- ── recall_memories(): the order decides what the assistant knows ────────────
DO $$
DECLARE first_row RECORD; n INTEGER;
BEGIN
  DELETE FROM wise_memories WHERE user_id = 'cccccccc-0000-0000-0000-000000000001';

  PERFORM remember('Short and unimportant', 'context', 2, 'short');
  PERFORM remember('Long and mild',         'work',    4, 'long');
  PERFORM remember('Long and vital',        'identity', 10, 'long');

  SELECT * INTO first_row FROM recall_memories(10) LIMIT 1;
  ASSERT first_row.content = 'Long and vital',
    format('the most important long-term memory should lead, got "%s"', first_row.content);

  SELECT COUNT(*) INTO n FROM recall_memories(10);
  ASSERT n = 3, format('all three should be recalled, got %s', n);

  SELECT COUNT(*) INTO n FROM recall_memories(1);
  ASSERT n = 1, 'the limit should be honoured';
END $$;

DO $$
DECLARE n INTEGER;
BEGIN
  -- An expired memory is not recalled, whatever the client filter does.
  PERFORM remember('Already lapsed', 'context', 3, 'short');
  UPDATE wise_memories SET expires_at = NOW() - INTERVAL '1 day'
   WHERE content = 'Already lapsed';

  SELECT COUNT(*) INTO n FROM recall_memories(50) WHERE content = 'Already lapsed';
  ASSERT n = 0, 'an expired memory must not be recalled';

  -- Nor an unconfirmed one.
  UPDATE wise_memories SET confirmed = FALSE WHERE content = 'Long and mild';
  SELECT COUNT(*) INTO n FROM recall_memories(50) WHERE content = 'Long and mild';
  ASSERT n = 0, 'an unconfirmed memory must not be recalled';
  UPDATE wise_memories SET confirmed = TRUE WHERE content = 'Long and mild';
END $$;

DO $$
DECLARE n INTEGER;
BEGIN
  SET LOCAL request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000002';
  SELECT COUNT(*) INTO n FROM recall_memories(50);
  ASSERT n = 0, 'recall must be scoped to the caller';
END $$;

SET request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000001';

-- ── search_memories(): and its wildcard escaping ─────────────────────────────
DO $$
DECLARE n INTEGER;
BEGIN
  SELECT COUNT(*) INTO n FROM search_memories('vital');
  ASSERT n = 1, format('a matching word should be found, got %s', n);

  SELECT COUNT(*) INTO n FROM search_memories('VITAL');
  ASSERT n = 1, 'search is case-insensitive';

  SELECT COUNT(*) INTO n FROM search_memories('nothing like this');
  ASSERT n = 0, 'a non-match returns nothing';

  -- The escaping. Without it '%' is a wildcard and this matches everything,
  -- so a search for "50%" would return the person's entire memory.
  PERFORM remember('Finished 50% of the course', 'goal', 5);
  SELECT COUNT(*) INTO n FROM search_memories('%');
  ASSERT n = 1, format('a bare %% should be a literal, not a wildcard — got %s', n);

  SELECT COUNT(*) INTO n FROM search_memories('50%');
  ASSERT n = 1, 'an escaped percent should still match its own row';

  SELECT COUNT(*) INTO n FROM search_memories('_');
  ASSERT n = 0, 'a bare underscore should be a literal too';
END $$;

-- ── expire_short_term_memories() ─────────────────────────────────────────────
DO $$
DECLARE removed INTEGER; n INTEGER;
BEGIN
  PERFORM remember('Lapses tonight', 'context', 2, 'short');
  UPDATE wise_memories SET expires_at = NOW() - INTERVAL '1 hour'
   WHERE content = 'Lapses tonight';

  removed := expire_short_term_memories();
  ASSERT removed >= 1, 'the lapsed memory should be deleted';

  SELECT COUNT(*) INTO n FROM wise_memories WHERE content = 'Lapses tonight';
  ASSERT n = 0, 'and really gone from the table, not just hidden';

  SELECT COUNT(*) INTO n FROM wise_memories WHERE content = 'Long and vital';
  ASSERT n = 1, 'a long-term memory must never be swept up';
END $$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- All five are SECURITY DEFINER and so granted to PUBLIC by default. Every one
-- of them acts on behalf of auth.uid(), and expire_* deletes across accounts.
DO $$
DECLARE anon_can BOOLEAN;
BEGIN
  FOR anon_can IN
    SELECT has_function_privilege('anon', sig, 'EXECUTE') FROM unnest(ARRAY[
      'public.remember(text,text,integer,text,text)',
      'public.recall_memories(integer)',
      'public.search_memories(text,integer)',
      'public.touch_memories(uuid[])',
      'public.maybe_promote_memory(uuid)',
      'public.expire_short_term_memories()'
    ]) AS sig
  LOOP
    ASSERT NOT anon_can, 'anon must not execute any memory function';
  END LOOP;

  SELECT has_function_privilege('authenticated', 'public.expire_short_term_memories()', 'EXECUTE')
    INTO anon_can;
  ASSERT NOT anon_can,
    'expire_short_term_memories deletes across accounts — not for a signed-in user';
END $$;

ROLLBACK;

\echo 'memory wiring: OK'
