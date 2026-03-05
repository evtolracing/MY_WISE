-- ============================================================
-- MY WISE — Stage 6 Migration
-- 006_settings_integrations.sql
-- ============================================================

-- ── Expand profiles table ─────────────────────────────────────────────────────
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bio            TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS avatar_url     TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS timezone       TEXT DEFAULT 'America/New_York';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS locale         TEXT DEFAULT 'en-US';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS week_start     TEXT DEFAULT 'monday';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS wise_name      TEXT DEFAULT 'WISE';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS wise_personality TEXT DEFAULT 'balanced';
-- balanced | concise | detailed | coach | friend

-- ── Notification preferences ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notification_preferences (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
  email_enabled   BOOLEAN DEFAULT TRUE,
  push_enabled    BOOLEAN DEFAULT TRUE,
  daily_briefing  BOOLEAN DEFAULT TRUE,
  briefing_time   TIME DEFAULT '08:00',
  task_reminders  BOOLEAN DEFAULT TRUE,
  habit_reminders BOOLEAN DEFAULT TRUE,
  habit_reminder_time TIME DEFAULT '20:00',
  weekly_review   BOOLEAN DEFAULT TRUE,
  goal_nudges     BOOLEAN DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "Users manage own notification prefs"
    ON notification_preferences FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── Webhooks table ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS webhooks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  secret      TEXT,
  events      TEXT[] NOT NULL DEFAULT '{}',
  active      BOOLEAN DEFAULT TRUE,
  last_fired  TIMESTAMPTZ,
  fire_count  INTEGER DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE webhooks ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "Users manage own webhooks"
    ON webhooks FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── Expand integrations table ─────────────────────────────────────────────────
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS icon_url     TEXT;
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS scopes       TEXT[];
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS last_synced  TIMESTAMPTZ;
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS sync_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS config       JSONB DEFAULT '{}';

-- ── Life areas: ensure defaults exist for new users ──────────────────────────
CREATE OR REPLACE FUNCTION create_default_life_areas()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO life_areas (user_id, name, color, icon, sort_order)
  VALUES
    (NEW.id, 'Work',     '#D4AF37', '💼', 0),
    (NEW.id, 'Health',   '#4CAF82', '🏃', 1),
    (NEW.id, 'Learning', '#5BC4E8', '📚', 2),
    (NEW.id, 'Finance',  '#F5A623', '💰', 3),
    (NEW.id, 'Family',   '#E57373', '🏡', 4),
    (NEW.id, 'Social',   '#9B8EFF', '👥', 5)
  ON CONFLICT DO NOTHING;

  INSERT INTO notification_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_user_created_setup ON profiles;
CREATE TRIGGER on_user_created_setup
  AFTER INSERT ON profiles
  FOR EACH ROW EXECUTE FUNCTION create_default_life_areas();
