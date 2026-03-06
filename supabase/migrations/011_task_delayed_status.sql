-- Add 'delayed' status to tasks and a delay_reason column
-- 1. Drop the old CHECK, add new one including 'delayed'
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check
  CHECK (status IN ('todo','in_progress','done','cancelled','delayed'));

-- 2. Add delay_reason and delayed_at columns
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS delay_reason  TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS delayed_at    TIMESTAMPTZ;
