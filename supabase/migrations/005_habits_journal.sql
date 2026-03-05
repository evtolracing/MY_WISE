-- ============================================================
-- MY WISE — Stage 5 Migration
-- 005_habits_journal.sql
-- ============================================================

-- ── Habits: add more tracking fields ─────────────────────────────────────────
ALTER TABLE habits ADD COLUMN IF NOT EXISTS description   TEXT;
ALTER TABLE habits ADD COLUMN IF NOT EXISTS color         TEXT DEFAULT '#D4AF37';
ALTER TABLE habits ADD COLUMN IF NOT EXISTS icon          TEXT DEFAULT '⚡';
ALTER TABLE habits ADD COLUMN IF NOT EXISTS target_count  INTEGER DEFAULT 1;
ALTER TABLE habits ADD COLUMN IF NOT EXISTS unit          TEXT; -- 'times', 'minutes', 'pages'
ALTER TABLE habits ADD COLUMN IF NOT EXISTS cue           TEXT; -- trigger/cue
ALTER TABLE habits ADD COLUMN IF NOT EXISTS reward        TEXT; -- habit reward
ALTER TABLE habits ADD COLUMN IF NOT EXISTS current_streak INTEGER DEFAULT 0;
ALTER TABLE habits ADD COLUMN IF NOT EXISTS longest_streak INTEGER DEFAULT 0;
ALTER TABLE habits ADD COLUMN IF NOT EXISTS total_completions INTEGER DEFAULT 0;
ALTER TABLE habits ADD COLUMN IF NOT EXISTS life_area_id  UUID REFERENCES life_areas(id);
ALTER TABLE habits ADD COLUMN IF NOT EXISTS active        BOOLEAN DEFAULT TRUE;
ALTER TABLE habits ADD COLUMN IF NOT EXISTS sort_order    INTEGER DEFAULT 0;

-- ── Habit logs: add value for quantitative tracking ───────────────────────────
ALTER TABLE habit_logs ADD COLUMN IF NOT EXISTS value     NUMERIC; -- e.g. 30 (minutes), 10 (pages)
ALTER TABLE habit_logs ADD COLUMN IF NOT EXISTS note      TEXT;
ALTER TABLE habit_logs ADD COLUMN IF NOT EXISTS logged_date DATE DEFAULT CURRENT_DATE;

-- Unique: one log per habit per day
CREATE UNIQUE INDEX IF NOT EXISTS habit_logs_unique_daily
  ON habit_logs(habit_id, logged_date);

-- ── Function: update streak on habit log ─────────────────────────────────────
CREATE OR REPLACE FUNCTION update_habit_streak()
RETURNS TRIGGER AS $$
DECLARE
  streak_count INTEGER;
  yesterday    DATE;
BEGIN
  yesterday := CURRENT_DATE - INTERVAL '1 day';

  -- Count consecutive days including today
  WITH RECURSIVE streak AS (
    SELECT logged_date FROM habit_logs
    WHERE habit_id = NEW.habit_id AND logged_date = CURRENT_DATE
    UNION ALL
    SELECT hl.logged_date FROM habit_logs hl
    JOIN streak s ON hl.logged_date = s.logged_date - INTERVAL '1 day'
    WHERE hl.habit_id = NEW.habit_id
  )
  SELECT COUNT(*) INTO streak_count FROM streak;

  UPDATE habits SET
    current_streak    = streak_count,
    longest_streak    = GREATEST(longest_streak, streak_count),
    total_completions = total_completions + 1
  WHERE id = NEW.habit_id;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_habit_logged ON habit_logs;
CREATE TRIGGER on_habit_logged
  AFTER INSERT ON habit_logs
  FOR EACH ROW EXECUTE FUNCTION update_habit_streak();

-- ── Journal: add sentiment + word count ──────────────────────────────────────
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS word_count   INTEGER;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS prompt_used  TEXT;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS is_private   BOOLEAN DEFAULT TRUE;

-- Full text search on journal
CREATE INDEX IF NOT EXISTS journal_search_idx
  ON journal_entries USING gin(to_tsvector('english', content));

-- ── Realtime ──────────────────────────────────────────────────────────────────
DO $$ BEGIN
  BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE habits; EXCEPTION WHEN duplicate_object THEN NULL; END;
  BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE habit_logs; EXCEPTION WHEN duplicate_object THEN NULL; END;
  BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE journal_entries; EXCEPTION WHEN duplicate_object THEN NULL; END;
END $$;
