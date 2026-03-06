-- ============================================================
-- 008: Reminders — scheduled notification delivery
-- ============================================================

-- Dedicated reminders table for time-based notifications
CREATE TABLE IF NOT EXISTS reminders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message     TEXT NOT NULL,
  remind_at   TIMESTAMPTZ NOT NULL,
  channel     TEXT DEFAULT 'notification' CHECK (channel IN ('notification','email')),
  status      TEXT DEFAULT 'pending' CHECK (status IN ('pending','delivered','cancelled')),
  source      TEXT DEFAULT 'wise_ai',
  metadata    JSONB DEFAULT '{}'::jsonb,
  delivered_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Index for efficient due-reminder queries
CREATE INDEX IF NOT EXISTS reminders_pending_due_idx
  ON reminders(remind_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS reminders_user_idx ON reminders(user_id);

-- RLS
ALTER TABLE reminders ENABLE ROW LEVEL SECURITY;

CREATE POLICY reminders_user_policy ON reminders
  FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Function to deliver due reminders (creates notification + marks delivered)
-- Can be called by pg_cron: SELECT deliver_due_reminders();
CREATE OR REPLACE FUNCTION deliver_due_reminders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  delivered_count INTEGER := 0;
  r RECORD;
BEGIN
  FOR r IN
    SELECT id, user_id, message, channel, metadata
    FROM reminders
    WHERE status = 'pending'
      AND remind_at <= NOW()
    ORDER BY remind_at
    LIMIT 100  -- batch size
    FOR UPDATE SKIP LOCKED
  LOOP
    -- Create notification
    INSERT INTO notifications (user_id, type, title, body, read, source, metadata)
    VALUES (
      r.user_id,
      'reminder',
      'Reminder',
      r.message,
      false,
      'wise_ai',
      r.metadata || jsonb_build_object('reminder_id', r.id)
    );

    -- Mark delivered
    UPDATE reminders
    SET status = 'delivered', delivered_at = NOW()
    WHERE id = r.id;

    delivered_count := delivered_count + 1;
  END LOOP;

  RETURN delivered_count;
END;
$$;

-- Enable pg_cron to run every minute (if available)
-- NOTE: pg_cron must be enabled in Supabase dashboard > Database > Extensions
-- Then run: SELECT cron.schedule('deliver-reminders', '* * * * *', 'SELECT deliver_due_reminders()');

-- Add to realtime
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE reminders;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
