-- ============================================================
-- MY WISE — connecting memory to the assistant
-- 20260919030000_memory_wiring.sql
--
-- `wise_memories` has existed since March. The Memory page can add, promote,
-- demote and delete rows, and it does all of that correctly.
--
-- Nothing has ever read them.
--
-- Not the chat function, not the agent runner, not a tool, not the system
-- prompt. A search of the whole repository finds `wise_memories` in exactly
-- two places: this table's own migrations, and useMemory.js. The assistant has
-- never been told a single thing anybody stored. The page is a notepad wired
-- to nothing, under a heading that says "WISE Memory".
--
-- The reading is fixed in the client and the edge function. What is fixed here
-- is the database half:
--
-- 1. TOUCHING. `maybe_promote_memory()` bumps access_count and promotes a
--    well-used short-term memory. Nothing has ever called it, so access_count
--    is zero on every row in existence and the "promoted after 3 references"
--    behaviour the UI advertises has never once run. It also took any UUID and
--    updated it with no ownership check — a SECURITY DEFINER function, granted
--    to PUBLIC by default, that would happily promote somebody else's memory.
--
-- 2. EXPIRY. `expire_short_term_memories()` is scheduled by the companion
--    migration (kept separate because it needs pg_cron, which the test harness
--    does not have). Until now short-term rows were merely hidden by a client
--    filter and accumulated in the table forever.
--
-- 3. RECALL. `search_memories()` backs the assistant's lookup tool. Plain
--    text matching, deliberately: this table has no embedding column, and
--    pretending otherwise by bolting on pgvector here would be a much bigger
--    change than the one that makes the feature work at all.
-- ============================================================

-- ── 1. Touching a memory ──────────────────────────────────────────────────────

-- Replaced, not patched. The original signature stays so nothing that learns
-- to call it later breaks, but the body now refuses a row that is not the
-- caller's, and pins search_path — a SECURITY DEFINER function without one can
-- be pointed at an attacker's table by setting the path before calling it.
CREATE OR REPLACE FUNCTION public.maybe_promote_memory(mem_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  mem      RECORD;
  promoted BOOLEAN := FALSE;
BEGIN
  -- Ownership, checked rather than assumed. This runs past row-level security.
  SELECT * INTO mem
  FROM wise_memories
  WHERE id = mem_id AND user_id = auth.uid();

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- Promote if: short-term AND referred to enough AND worth keeping.
  -- Checked against access_count + 1 because this call IS the next access —
  -- reading the stale value meant a memory needed a fourth reference to cross
  -- a threshold documented as three.
  IF mem.memory_term = 'short'
     AND mem.access_count + 1 >= 3
     AND mem.importance >= 6 THEN
    UPDATE wise_memories
    SET memory_term = 'long', expires_at = NULL
    WHERE id = mem_id;
    promoted := TRUE;
  END IF;

  UPDATE wise_memories
  SET last_accessed = NOW(), access_count = access_count + 1
  WHERE id = mem_id;

  RETURN promoted;
END;
$$;

REVOKE ALL ON FUNCTION public.maybe_promote_memory(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.maybe_promote_memory(UUID) TO authenticated;

/**
 * Mark several memories as used, in one call.
 *
 * The assistant is given a set of memories per turn, not one — a round trip
 * per memory to record that would be absurd. Returns how many were promoted,
 * which is only ever of interest to a log.
 */
CREATE OR REPLACE FUNCTION public.touch_memories(p_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  mem_id    UUID;
  promoted  INTEGER := 0;
BEGIN
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  -- Bounded. This is called on every assistant turn, and an unbounded array
  -- from a client is an invitation to make one request do arbitrary work.
  IF array_length(p_ids, 1) > 100 THEN
    RAISE EXCEPTION 'touch_memories: too many ids';
  END IF;

  FOREACH mem_id IN ARRAY p_ids LOOP
    -- Ownership is enforced inside maybe_promote_memory, which returns FALSE
    -- rather than raising for a row that is not the caller's. One id from
    -- another account should be ignored, not fail the whole turn.
    IF public.maybe_promote_memory(mem_id) THEN
      promoted := promoted + 1;
    END IF;
  END LOOP;

  RETURN promoted;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_memories(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.touch_memories(UUID[]) TO authenticated;

-- ── 2. Expiry ─────────────────────────────────────────────────────────────────

-- Same body as before, now with a pinned search_path and without the blanket
-- PUBLIC grant. Deleting rows is not something the anon role should be able to
-- ask for, however harmless the filter looks.
CREATE OR REPLACE FUNCTION public.expire_short_term_memories()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM wise_memories
  WHERE memory_term = 'short'
    AND expires_at IS NOT NULL
    AND expires_at < NOW();
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_short_term_memories() FROM PUBLIC;
-- Not granted to `authenticated`: this deletes across every account, so it is
-- for the scheduler and the service role only.

-- ── 3. Recall ─────────────────────────────────────────────────────────────────

/**
 * The memories the assistant should be told about, in priority order.
 *
 * Long-term before short-term, then importance, then most recently used. That
 * ordering is the whole point: what gets injected into a prompt is the head of
 * this list, so the ranking decides what the assistant knows when there is
 * more than fits.
 */
CREATE OR REPLACE FUNCTION public.recall_memories(p_limit INTEGER DEFAULT 30)
RETURNS TABLE (
  id           UUID,
  content      TEXT,
  category     TEXT,
  importance   INTEGER,
  memory_term  TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id, m.content, m.category, m.importance, m.memory_term
  FROM wise_memories m
  WHERE m.user_id = auth.uid()
    AND m.confirmed
    AND (m.expires_at IS NULL OR m.expires_at > NOW())
  ORDER BY
    (m.memory_term = 'long') DESC,
    m.importance DESC,
    m.last_accessed DESC NULLS LAST
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 200);
$$;

REVOKE ALL ON FUNCTION public.recall_memories(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recall_memories(INTEGER) TO authenticated;

/**
 * Look something up that did not fit in the prompt.
 *
 * Plain ILIKE over the content. There is no embedding column on this table, so
 * this finds what the words match and nothing cleverer — which is honest, and
 * better than the assistant insisting it knows nothing because the first
 * thirty memories did not happen to mention it.
 */
CREATE OR REPLACE FUNCTION public.search_memories(p_query TEXT, p_limit INTEGER DEFAULT 10)
RETURNS TABLE (
  id           UUID,
  content      TEXT,
  category     TEXT,
  importance   INTEGER,
  memory_term  TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id, m.content, m.category, m.importance, m.memory_term
  FROM wise_memories m
  WHERE m.user_id = auth.uid()
    AND m.confirmed
    AND (m.expires_at IS NULL OR m.expires_at > NOW())
    -- The escapes matter: a query containing % or _ would otherwise be a
    -- wildcard, so searching for "50%" would match everything.
    AND m.content ILIKE '%' || replace(replace(replace(
          COALESCE(p_query, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  ORDER BY m.importance DESC, m.last_accessed DESC NULLS LAST
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50);
$$;

REVOKE ALL ON FUNCTION public.search_memories(TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_memories(TEXT, INTEGER) TO authenticated;

-- ── 4. Remembering something ──────────────────────────────────────────────────

/**
 * Save a memory, or strengthen one that is already there.
 *
 * The assistant will be told the same fact more than once — people repeat
 * themselves, and a model asked to save what it learned will save "prefers
 * mornings" in three different conversations. The table has
 * UNIQUE(user_id, content), so a second identical insert is an error rather
 * than a no-op, and an error mid-turn reads to the user as the assistant
 * failing to listen.
 *
 * So a repeat is treated as a signal instead: the memory is touched, which
 * raises its access count and can promote it. Saying something twice is how a
 * person tells you it matters.
 */
CREATE OR REPLACE FUNCTION public.remember(
  p_content     TEXT,
  p_category    TEXT DEFAULT 'context',
  p_importance  INTEGER DEFAULT 5,
  p_term        TEXT DEFAULT NULL,
  p_source      TEXT DEFAULT 'chat'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid        UUID := auth.uid();
  v_content      TEXT;
  v_term       TEXT;
  v_importance INTEGER;
  v_category   TEXT;
  v_existing   UUID;
  v_new_id     UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  v_content := NULLIF(regexp_replace(COALESCE(p_content, ''), '\s+', ' ', 'g'), ' ');
  v_content := TRIM(COALESCE(v_content, ''));
  IF v_content = '' THEN
    RAISE EXCEPTION 'remember: empty content';
  END IF;
  -- A memory is a fact, not an essay. Long enough for a sentence with detail.
  v_content := LEFT(v_content, 1000);

  -- Anything unrecognised is coerced rather than rejected, for the same reason
  -- the task proposals do it: a model that answers "very important" should
  -- cost the field, not the memory.
  v_category := CASE WHEN p_category IN
      ('identity','goal','preference','relationship','context','health','work')
    THEN p_category ELSE 'context' END;

  v_importance := LEAST(GREATEST(COALESCE(p_importance, 5), 1), 10);

  v_term := CASE WHEN p_term IN ('short','long') THEN p_term ELSE NULL END;
  IF v_term IS NULL THEN
    -- The same rule useMemory.inferTerm applies in the browser, kept here so
    -- a memory saved by the assistant is classified like one saved by hand.
    v_term := CASE
      WHEN v_category IN ('identity','relationship','preference') THEN 'long'
      WHEN v_importance >= 7 THEN 'long'
      WHEN v_category = 'context' THEN 'short'
      ELSE 'long'
    END;
  END IF;

  SELECT m.id INTO v_existing
  FROM wise_memories m
  WHERE m.user_id = v_uid AND lower(m.content) = lower(v_content);

  IF v_existing IS NOT NULL THEN
    -- Heard again. Raise importance by one (capped) and count the reference,
    -- which is what may promote it out of short-term.
    --
    -- The SET target is the COLUMN; the locals are all v_-prefixed because a
    -- plpgsql variable sharing a column's name makes every reference to it
    -- ambiguous, and Postgres refuses the whole function rather than guessing.
    UPDATE wise_memories
    SET importance = LEAST(GREATEST(v_importance, wise_memories.importance + 1), 10)
    WHERE id = v_existing;

    PERFORM public.maybe_promote_memory(v_existing);
    RETURN v_existing;
  END IF;

  INSERT INTO wise_memories (
    user_id, content, category, importance, memory_term,
    source_type, confirmed, expires_at
  )
  VALUES (
    v_uid, v_content, v_category, v_importance, v_term,
    CASE WHEN p_source IN ('manual','chat','agent','system') THEN p_source ELSE 'chat' END,
    TRUE,
    CASE WHEN v_term = 'short' THEN NOW() + INTERVAL '7 days' ELSE NULL END
  )
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.remember(TEXT, TEXT, INTEGER, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remember(TEXT, TEXT, INTEGER, TEXT, TEXT) TO authenticated;

-- Finding a memory by its text is now something two functions do on every
-- save. Lower-cased because the duplicate check is case-insensitive.
CREATE INDEX IF NOT EXISTS memories_content_lower_idx
  ON wise_memories(user_id, lower(content));
