-- ============================================================
-- MY WISE — Stage 8 Migration
-- Creates wise_memories table with short-term / long-term support
-- ============================================================

-- ── Create base memories table ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wise_memories (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content      TEXT NOT NULL,
  category     TEXT DEFAULT 'context'
    CHECK (category IN ('identity','goal','preference','relationship','context','health','work')),
  importance   INTEGER DEFAULT 5 CHECK (importance BETWEEN 1 AND 10),
  source_type  TEXT DEFAULT 'manual'
    CHECK (source_type IN ('manual','chat','agent','system')),
  confirmed    BOOLEAN DEFAULT TRUE,
  memory_term  TEXT DEFAULT 'long'
    CHECK (memory_term IN ('short', 'long')),
  expires_at   TIMESTAMPTZ,
  last_accessed TIMESTAMPTZ DEFAULT NOW(),
  access_count INTEGER DEFAULT 0,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, content)
);

-- ── RLS ───────────────────────────────────────────────────────────────────────
ALTER TABLE wise_memories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own memories"
  ON wise_memories FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Short-term: expires in 7 days by default
-- Long-term:  no expiry, persists indefinitely

-- ── Backfill existing memories as long-term ───────────────────────────────────
UPDATE wise_memories SET memory_term = 'long' WHERE memory_term IS NULL;

-- ── Auto-expire short-term memories (Postgres cron or called manually) ────────
CREATE OR REPLACE FUNCTION expire_short_term_memories()
RETURNS INTEGER AS $$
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
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── Promote short-term to long-term when accessed enough ─────────────────────
CREATE OR REPLACE FUNCTION maybe_promote_memory(mem_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  mem RECORD;
  promoted BOOLEAN := FALSE;
BEGIN
  SELECT * INTO mem FROM wise_memories WHERE id = mem_id;

  -- Promote if: short-term AND accessed 3+ times AND importance >= 6
  IF mem.memory_term = 'short' AND mem.access_count >= 3 AND mem.importance >= 6 THEN
    UPDATE wise_memories
    SET memory_term = 'long', expires_at = NULL
    WHERE id = mem_id;
    promoted := TRUE;
  END IF;

  -- Always update last_accessed + access_count
  UPDATE wise_memories
  SET last_accessed = NOW(), access_count = access_count + 1
  WHERE id = mem_id;

  RETURN promoted;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── Index for efficient term queries ─────────────────────────────────────────
CREATE INDEX IF NOT EXISTS memories_term_idx      ON wise_memories(user_id, memory_term, importance DESC);
CREATE INDEX IF NOT EXISTS memories_expires_idx   ON wise_memories(expires_at) WHERE expires_at IS NOT NULL;
