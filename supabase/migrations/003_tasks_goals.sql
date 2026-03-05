-- ============================================================
-- MY WISE — Stage 3 Migration
-- 003_tasks_goals.sql
-- Run in Supabase SQL Editor after 001 and 002
-- ============================================================

-- ── Subtasks support (self-referential already exists, just add index) ────────
CREATE INDEX IF NOT EXISTS tasks_parent_idx ON tasks(parent_task_id);

-- ── Recurrence patterns ───────────────────────────────────────────────────────
-- recurrence stored as JSONB: { freq: 'daily'|'weekly'|'monthly', interval: 1, days: [1,3,5] }

-- ── Goal milestones table ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS goal_milestones (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id     UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  completed   BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE goal_milestones ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "Users manage own milestones"
    ON goal_milestones FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS milestones_goal_idx ON goal_milestones(goal_id, sort_order);

-- ── Task comments / notes ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS task_notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id    UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE task_notes ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "Users manage own task notes"
    ON task_notes FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS task_notes_task_idx ON task_notes(task_id, created_at);

-- ── Add estimated_minutes column to tasks ────────────────────────────────────
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS estimated_minutes INTEGER;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS actual_minutes    INTEGER;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sort_order        INTEGER DEFAULT 0;

-- ── Add life_area_id column to tasks if not exists ───────────────────────────
-- (already in schema but ensure it's there)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS life_area_id UUID REFERENCES life_areas(id);

-- ── Goals: add target_value / current_value for numeric goals ────────────────
ALTER TABLE goals ADD COLUMN IF NOT EXISTS target_value  NUMERIC;
ALTER TABLE goals ADD COLUMN IF NOT EXISTS current_value NUMERIC;
ALTER TABLE goals ADD COLUMN IF NOT EXISTS unit          TEXT;  -- 'books', 'kg', 'km', '$'

-- ── Function: auto-calculate goal progress from milestones ───────────────────
CREATE OR REPLACE FUNCTION sync_goal_progress_from_milestones()
RETURNS TRIGGER AS $$
DECLARE
  total_count   INTEGER;
  done_count    INTEGER;
  new_progress  INTEGER;
BEGIN
  SELECT COUNT(*), COUNT(*) FILTER (WHERE completed = TRUE)
  INTO total_count, done_count
  FROM goal_milestones
  WHERE goal_id = COALESCE(NEW.goal_id, OLD.goal_id);

  IF total_count > 0 THEN
    new_progress := ROUND((done_count::NUMERIC / total_count) * 100);
    UPDATE goals SET progress = new_progress
    WHERE id = COALESCE(NEW.goal_id, OLD.goal_id);
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_milestone_change ON goal_milestones;
CREATE TRIGGER on_milestone_change
  AFTER INSERT OR UPDATE OR DELETE ON goal_milestones
  FOR EACH ROW EXECUTE FUNCTION sync_goal_progress_from_milestones();

-- ── Realtime for tasks and goals (idempotent — tasks/goals already added in 001) ──
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE tasks;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE goals;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE goal_milestones;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
