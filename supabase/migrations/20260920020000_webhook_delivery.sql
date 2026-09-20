-- ============================================================
-- MY WISE — webhooks that actually fire
-- 20260920020000_webhook_delivery.sql
--
-- The Integrations page has had a webhook form since March. It saves a name,
-- a URL and a list of events; the row appears in the list with a "N fires"
-- chip. Nothing has ever been sent to any of those URLs. There is no
-- dispatcher anywhere in the product — no function, no trigger, no queue —
-- and `fire_count` and `last_fired` have never been written to, which is why
-- that chip can never appear.
--
-- ── The shape ──
--
-- Database triggers ENQUEUE. An edge function DELIVERS. Nothing in SQL makes
-- an HTTP request, for the same reason the agent scheduler does not: that
-- would need a credential in the database, and a webhook URL is attacker-
-- supplied, so a database that can POST to it is a database that can be
-- pointed at anything on the network.
--
-- Enqueuing in a trigger rather than in the app also means a task created by
-- the chat function, an agent, the importer or a person all fire the same
-- webhook, without five call sites having to remember.
--
-- ── Delivery is at-least-once ──
--
-- A queue row is claimed, attempted, and either marked delivered or left for
-- a later attempt with a widening backoff. A receiver may therefore see the
-- same event twice — after a timeout where the request actually arrived, say.
-- Every payload carries a stable `id`, so a receiver that cares can ignore a
-- repeat. Promising exactly-once over HTTP would be a lie.
-- ============================================================

-- gen_random_bytes() below comes from pgcrypto. Not enabled on this project
-- by default, unlike pg_cron — installed explicitly rather than assumed.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ── The queue ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id    UUID NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event         TEXT NOT NULL,
  payload       JSONB NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','delivered','failed','dead')),
  attempts      INT NOT NULL DEFAULT 0,
  next_attempt  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_status   INT,
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at  TIMESTAMPTZ
);

-- Partial: once a delivery is done it is history, and there is no sense
-- indexing history in the queue's hot path.
CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx
  ON webhook_deliveries (next_attempt)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS webhook_deliveries_hook_idx
  ON webhook_deliveries (webhook_id, created_at DESC);

ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;

-- Read-only to the owner: it is useful to see whether your hook is firing,
-- and there is nothing a browser should be writing here.
DO $$ BEGIN
  CREATE POLICY "Users read own webhook deliveries"
    ON webhook_deliveries FOR SELECT
    USING (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── Every webhook gets a signing secret ───────────────────────────────────────
--
-- `secret` has always been nullable and nothing ever filled it in, so the
-- "Copy secret" button on the Integrations page copied the webhook's UUID
-- while the toast said "Copied to clipboard". Anyone pasting that into Zapier
-- as a signing secret got something that is not a secret and cannot verify
-- anything.
CREATE OR REPLACE FUNCTION public.ensure_webhook_secret()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.secret IS NULL OR length(NEW.secret) < 32 THEN
    -- 32 random bytes, hex. gen_random_bytes comes from pgcrypto, enabled
    -- above; encode() is core. Schema-qualified because the migration runner
    -- applies this outside the default search_path.
    NEW.secret := encode(extensions.gen_random_bytes(32), 'hex');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_webhook_secret ON webhooks;
CREATE TRIGGER on_webhook_secret
  BEFORE INSERT ON webhooks
  FOR EACH ROW EXECUTE FUNCTION public.ensure_webhook_secret();

-- Existing webhooks have no secret at all.
UPDATE webhooks
   SET secret = encode(extensions.gen_random_bytes(32), 'hex')
 WHERE secret IS NULL OR length(secret) < 32;

-- ── Enqueuing ─────────────────────────────────────────────────────────────────

/*
 * Fan one thing that happened out to every webhook that asked for it.
 *
 * Deliberately does nothing when the person has no webhooks, which is almost
 * everybody — one indexed lookup per task created is a price worth paying, a
 * queue row per task is not.
 */
CREATE OR REPLACE FUNCTION public.enqueue_webhook(
  p_user_id UUID,
  p_event   TEXT,
  p_payload JSONB
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n INT := 0;
BEGIN
  INSERT INTO webhook_deliveries (webhook_id, user_id, event, payload)
  SELECT w.id, p_user_id, p_event,
         jsonb_build_object(
           'id',         gen_random_uuid(),
           'event',      p_event,
           'created_at', NOW(),
           'data',       p_payload
         )
    FROM webhooks w
   WHERE w.user_id = p_user_id
     AND COALESCE(w.active, TRUE)
     AND p_event = ANY (w.events);

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_webhook(UUID, TEXT, JSONB) FROM PUBLIC;

-- ── The five events the UI offers ─────────────────────────────────────────────
--
-- The trigger functions stay small and boring on purpose: they run inside
-- every write to these tables, so anything clever here is a tax on the whole
-- app. The payload carries what a receiver plausibly needs and nothing more —
-- notably NOT a journal entry's text, which is the one thing on that list
-- somebody would be upset to see leave the building.

CREATE OR REPLACE FUNCTION public.webhook_on_task()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM enqueue_webhook(NEW.user_id, 'task.created', jsonb_build_object(
      'id', NEW.id, 'title', NEW.title, 'priority', NEW.priority,
      'status', NEW.status, 'due_date', NEW.due_date
    ));
  ELSIF NEW.status = 'done' AND COALESCE(OLD.status, '') IS DISTINCT FROM 'done' THEN
    PERFORM enqueue_webhook(NEW.user_id, 'task.completed', jsonb_build_object(
      'id', NEW.id, 'title', NEW.title, 'completed_at', NEW.completed_at
    ));
  END IF;
  RETURN NULL;   -- AFTER trigger
END;
$$;

DROP TRIGGER IF EXISTS on_task_webhook ON tasks;
CREATE TRIGGER on_task_webhook
  AFTER INSERT OR UPDATE OF status ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.webhook_on_task();

CREATE OR REPLACE FUNCTION public.webhook_on_goal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Progress is recomputed by a trigger whenever a milestone moves, so an
  -- unconditional fire here would send an event for every unrelated edit.
  IF COALESCE(OLD.progress, -1) IS DISTINCT FROM COALESCE(NEW.progress, -1)
     OR COALESCE(OLD.status, '') IS DISTINCT FROM COALESCE(NEW.status, '')
  THEN
    PERFORM enqueue_webhook(NEW.user_id, 'goal.updated', jsonb_build_object(
      'id', NEW.id, 'title', NEW.title,
      'progress', NEW.progress, 'status', NEW.status
    ));
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS on_goal_webhook ON goals;
CREATE TRIGGER on_goal_webhook
  AFTER UPDATE ON goals
  FOR EACH ROW EXECUTE FUNCTION public.webhook_on_goal();

CREATE OR REPLACE FUNCTION public.webhook_on_habit_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  habit_name TEXT;
  streak     INT;
BEGIN
  SELECT h.name, h.current_streak INTO habit_name, streak
    FROM habits h WHERE h.id = NEW.habit_id;

  PERFORM enqueue_webhook(NEW.user_id, 'habit.logged', jsonb_build_object(
    'habit_id', NEW.habit_id, 'name', habit_name,
    'logged_date', NEW.logged_date, 'streak', streak
  ));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS on_habit_log_webhook ON habit_logs;
CREATE TRIGGER on_habit_log_webhook
  AFTER INSERT ON habit_logs
  FOR EACH ROW EXECUTE FUNCTION public.webhook_on_habit_log();

CREATE OR REPLACE FUNCTION public.webhook_on_journal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- The title and the mood, and deliberately NOT the entry. A journal is the
  -- most private thing in this app and a webhook is a URL somebody typed into
  -- a form; sending the text of what they wrote to it, because they ticked a
  -- box once, is not a trade anybody knowingly made.
  PERFORM enqueue_webhook(NEW.user_id, 'journal.created', jsonb_build_object(
    'id', NEW.id, 'title', NEW.title, 'mood', NEW.mood,
    'word_count', NEW.word_count, 'created_at', NEW.created_at
  ));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS on_journal_webhook ON journal_entries;
CREATE TRIGGER on_journal_webhook
  AFTER INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.webhook_on_journal();

-- ── Claiming, for the dispatcher ──────────────────────────────────────────────

/*
 * Hand out the deliveries that are due, exactly once per sweep.
 *
 * Same claim-by-UPDATE-RETURNING shape as the agent scheduler, and for the
 * same reason: a select-then-mark pair lets two overlapping sweeps send the
 * same webhook twice.
 *
 * Claiming pushes next_attempt out by a lease so a dispatcher that dies
 * mid-batch does not strand the row for ever.
 */
CREATE OR REPLACE FUNCTION public.claim_webhook_deliveries(p_limit INT DEFAULT 50)
RETURNS TABLE (
  id          UUID,
  webhook_id  UUID,
  url         TEXT,
  secret      TEXT,
  event       TEXT,
  payload     JSONB,
  attempts    INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT d.id
      FROM webhook_deliveries d
      JOIN webhooks w ON w.id = d.webhook_id
     WHERE d.status = 'pending'
       AND d.next_attempt <= NOW()
       AND COALESCE(w.active, TRUE)
     ORDER BY d.next_attempt
     FOR UPDATE OF d SKIP LOCKED
     LIMIT GREATEST(1, LEAST(p_limit, 200))
  )
  UPDATE webhook_deliveries d
     SET attempts     = d.attempts + 1,
         next_attempt = NOW() + INTERVAL '5 minutes'
    FROM due, webhooks w
   WHERE d.id = due.id
     AND w.id = d.webhook_id
  RETURNING d.id, d.webhook_id, w.url, w.secret, d.event, d.payload, d.attempts;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_webhook_deliveries(INT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.claim_webhook_deliveries(INT) TO service_role';
  END IF;
END $$;

/*
 * Record what happened to an attempt.
 *
 * Backoff widens: roughly a minute, five, twenty-five, two hours, ten hours.
 * After six attempts it is marked `dead` — a URL that has refused six times
 * over half a day is not coming back, and retrying it for ever is how a queue
 * turns into a bill.
 */
CREATE OR REPLACE FUNCTION public.record_webhook_attempt(
  p_id      UUID,
  p_ok      BOOLEAN,
  p_status  INT DEFAULT NULL,
  p_error   TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  tries INT;
BEGIN
  IF p_ok THEN
    UPDATE webhook_deliveries
       SET status = 'delivered', delivered_at = NOW(),
           last_status = p_status, last_error = NULL
     WHERE id = p_id;

    UPDATE webhooks w
       SET fire_count = COALESCE(w.fire_count, 0) + 1,
           last_fired = NOW()
      FROM webhook_deliveries d
     WHERE d.id = p_id AND w.id = d.webhook_id;
    RETURN;
  END IF;

  SELECT attempts INTO tries FROM webhook_deliveries WHERE id = p_id;

  UPDATE webhook_deliveries
     SET status       = CASE WHEN tries >= 6 THEN 'dead' ELSE 'pending' END,
         last_status  = p_status,
         last_error   = left(COALESCE(p_error, ''), 500),
         next_attempt = NOW() + (INTERVAL '1 minute' * POWER(5, LEAST(tries, 5)))
   WHERE id = p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_webhook_attempt(UUID, BOOLEAN, INT, TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_webhook_attempt(UUID, BOOLEAN, INT, TEXT) TO service_role';
  END IF;
END $$;
