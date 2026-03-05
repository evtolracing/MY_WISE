-- ============================================================
-- MY WISE — Stage 4 Migration
-- 004_calendar.sql
-- Run in Supabase SQL Editor after 001, 002, 003
-- ============================================================

-- ── Add columns to events for richer data ────────────────────────────────────
ALTER TABLE events ADD COLUMN IF NOT EXISTS color       TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS event_type  TEXT DEFAULT 'personal';
ALTER TABLE events ADD COLUMN IF NOT EXISTS recurrence  JSONB;
ALTER TABLE events ADD COLUMN IF NOT EXISTS attendees   JSONB DEFAULT '[]';
ALTER TABLE events ADD COLUMN IF NOT EXISTS meeting_url TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS calendar_id TEXT; -- which Google calendar
ALTER TABLE events ADD COLUMN IF NOT EXISTS sync_token  TEXT; -- Google sync token

-- ── Google Calendar sync state ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS calendar_sync (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_id     TEXT NOT NULL,
  calendar_name   TEXT,
  sync_token      TEXT,
  last_synced_at  TIMESTAMPTZ,
  is_primary      BOOLEAN DEFAULT FALSE,
  color           TEXT,
  enabled         BOOLEAN DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, calendar_id)
);

ALTER TABLE calendar_sync ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users manage own calendar sync"
  ON calendar_sync FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ── Indexes for calendar queries ──────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS events_date_range_idx
  ON events(user_id, start_at, end_at);

CREATE INDEX IF NOT EXISTS events_start_idx
  ON events(start_at);

CREATE INDEX IF NOT EXISTS events_source_idx
  ON events(source, external_id);

-- ── Realtime for events ───────────────────────────────────────────────────────
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE events;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;
