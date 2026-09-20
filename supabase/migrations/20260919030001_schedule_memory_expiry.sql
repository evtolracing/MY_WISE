-- ============================================================
-- MY WISE — actually expiring short-term memories
-- 20260919030001_schedule_memory_expiry.sql
--
-- `expire_short_term_memories()` was written in March and never scheduled, so
-- a short-term memory was only ever HIDDEN, by a filter in the browser. The
-- rows stayed in the table for good — and any future reader that did not know
-- to repeat that filter would have served them back as current.
--
-- Kept apart from the migration that fixes the functions because this one
-- needs pg_cron, which the local test harness does not have and therefore
-- skips. Putting the two together would mean skipping both, and the logic is
-- the half worth testing.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;

GRANT USAGE ON SCHEMA cron TO postgres;

-- Hourly, not every minute. Expiry is a tidy-up, not a deadline — the client
-- already hides an expired memory the moment it lapses, so the only thing this
-- controls is when the row goes, and sweeping a whole table every sixty
-- seconds to delete nothing is a poor trade.
--
-- Unscheduled first so re-running this migration does not stack duplicate jobs.
SELECT cron.unschedule('expire-wise-memories')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expire-wise-memories');

SELECT cron.schedule(
  'expire-wise-memories',
  '7 * * * *',                    -- hourly, off the hour to avoid the rush
  $$SELECT expire_short_term_memories()$$
);
