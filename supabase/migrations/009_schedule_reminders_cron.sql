-- ============================================================
-- 009: Schedule reminder delivery via pg_cron
-- ============================================================
-- pg_cron extension must be enabled in Supabase dashboard first:
-- Dashboard > Database > Extensions > search "pg_cron" > Enable

-- Enable pg_cron extension (safe to run if already enabled)
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;

-- Grant usage to postgres role
GRANT USAGE ON SCHEMA cron TO postgres;

-- Schedule deliver_due_reminders() to run every minute
-- This checks for pending reminders that have passed their remind_at time
-- and converts them into notifications
SELECT cron.schedule(
  'deliver-wise-reminders',     -- job name
  '* * * * *',                  -- every minute
  $$SELECT deliver_due_reminders()$$
);
