-- ============================================================================
-- Webhooks: enqueued by the database, delivered by the dispatcher
--
-- The form has saved webhooks since March and nothing has ever been sent to
-- one. These are the rules that make the difference between "a row exists"
-- and "the thing fired": the right events reach the right hooks, nobody
-- else's, and a failing endpoint backs off instead of hammering.
-- ============================================================================

\set ON_ERROR_STOP on
\timing off
SET client_min_messages TO NOTICE;

DO $$
DECLARE
  u1   UUID := '00000000-0000-0000-0000-0000000000b1';
  u2   UUID := '00000000-0000-0000-0000-0000000000b2';
  acct UUID;
  w1   UUID;   -- u1, tasks only
  w2   UUID;   -- u1, everything, switched off
  w3   UUID;   -- u2, tasks
  t1   UUID;
  g1   UUID;
  h1   UUID;
  n    INT;
  sec  TEXT;
  nxt  TIMESTAMPTZ;
  st   TEXT;
  d1   UUID;
BEGIN
  -- Webhooks are Pro-only, and rightly so — the account has to be entitled
  -- before any of this can be exercised.
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    (u1, 'hook1@test.local', NOW()), (u2, 'hook2@test.local', NOW())
  ON CONFLICT (id) DO NOTHING;

  FOR acct IN SELECT account_id FROM account_members WHERE user_id IN (u1, u2) LOOP
    INSERT INTO subscriptions (account_id, stripe_customer_id, stripe_subscription_id,
                               status, plan, current_period_end)
    VALUES (acct, 'cus_' || acct, 'sub_' || acct, 'active', 'pro', NOW() + INTERVAL '30 days')
    ON CONFLICT DO NOTHING;
    PERFORM public.sync_stripe_entitlement(acct);
  END LOOP;

  INSERT INTO webhooks (user_id, name, url, events, active)
  VALUES (u1, 'Tasks only', 'https://example.test/a', ARRAY['task.created','task.completed'], TRUE)
  RETURNING id INTO w1;

  INSERT INTO webhooks (user_id, name, url, events, active)
  VALUES (u1, 'Switched off', 'https://example.test/b',
          ARRAY['task.created','goal.updated','habit.logged','journal.created'], FALSE)
  RETURNING id INTO w2;

  INSERT INTO webhooks (user_id, name, url, events, active)
  VALUES (u2, 'Someone else', 'https://example.test/c', ARRAY['task.created'], TRUE)
  RETURNING id INTO w3;

  -- ── Every webhook gets a real signing secret ──────────────────────────────
  -- `secret` was nullable and nothing ever filled it in, so the "Copy secret"
  -- button copied the webhook's UUID while the toast said it had copied a
  -- secret.
  SELECT secret INTO sec FROM webhooks WHERE id = w1;
  IF sec IS NULL OR length(sec) < 32 THEN
    RAISE EXCEPTION 'a webhook must be born with a signing secret, got %', COALESCE(sec, 'NULL');
  END IF;
  IF sec = w1::TEXT THEN
    RAISE EXCEPTION 'the secret must not be the webhook id';
  END IF;
  RAISE NOTICE '  ok  every webhook gets a signing secret';

  -- ── A task fires the hooks that asked for it, and only those ──────────────
  INSERT INTO tasks (user_id, title, status) VALUES (u1, 'Write the thing', 'todo')
  RETURNING id INTO t1;

  SELECT count(*) INTO n FROM webhook_deliveries WHERE event = 'task.created';
  IF n <> 1 THEN
    RAISE EXCEPTION 'expected exactly one delivery for task.created, got %', n;
  END IF;
  RAISE NOTICE '  ok  a new task enqueues one delivery';

  SELECT count(*) INTO n FROM webhook_deliveries WHERE webhook_id = w2;
  IF n <> 0 THEN
    RAISE EXCEPTION 'a switched-off webhook must not be enqueued for';
  END IF;
  RAISE NOTICE '  ok  a switched-off webhook is skipped';

  SELECT count(*) INTO n FROM webhook_deliveries WHERE webhook_id = w3;
  IF n <> 0 THEN
    RAISE EXCEPTION 'another account''s webhook was enqueued — this is a data leak';
  END IF;
  RAISE NOTICE '  ok  another account''s webhook is never enqueued';

  -- ── Completion is its own event, and fires once ───────────────────────────
  UPDATE tasks SET status = 'done', completed_at = NOW() WHERE id = t1;
  SELECT count(*) INTO n FROM webhook_deliveries WHERE event = 'task.completed';
  IF n <> 1 THEN
    RAISE EXCEPTION 'expected one task.completed, got %', n;
  END IF;

  -- Touching an already-done task must not fire it again.
  UPDATE tasks SET status = 'done' WHERE id = t1;
  SELECT count(*) INTO n FROM webhook_deliveries WHERE event = 'task.completed';
  IF n <> 1 THEN
    RAISE EXCEPTION 'completing a task twice fired twice — got % deliveries', n;
  END IF;
  RAISE NOTICE '  ok  completion fires once, not on every later edit';

  -- ── An event nobody subscribed to enqueues nothing ────────────────────────
  INSERT INTO goals (user_id, title, status) VALUES (u1, 'Ship it', 'active')
  RETURNING id INTO g1;
  UPDATE goals SET progress = 40 WHERE id = g1;

  SELECT count(*) INTO n FROM webhook_deliveries WHERE event = 'goal.updated';
  IF n <> 0 THEN
    RAISE EXCEPTION 'goal.updated was enqueued for a hook that did not ask for it';
  END IF;
  RAISE NOTICE '  ok  an unsubscribed event enqueues nothing';

  -- ── The journal payload carries no journal ────────────────────────────────
  INSERT INTO webhooks (user_id, name, url, events, active)
  VALUES (u1, 'Journal', 'https://example.test/j', ARRAY['journal.created'], TRUE);

  INSERT INTO journal_entries (user_id, title, content, mood)
  VALUES (u1, 'A hard day', 'Something I would not want posted to a URL.', 3);

  SELECT payload::TEXT INTO st FROM webhook_deliveries WHERE event = 'journal.created';
  IF st IS NULL THEN
    RAISE EXCEPTION 'a journal entry should have enqueued a delivery';
  END IF;
  IF st LIKE '%would not want posted%' THEN
    RAISE EXCEPTION 'the journal payload carries the entry text — a webhook is a URL somebody typed into a form';
  END IF;
  IF st NOT LIKE '%A hard day%' THEN
    RAISE EXCEPTION 'the journal payload should still carry the title';
  END IF;
  RAISE NOTICE '  ok  the journal payload carries the title, never the entry';

  -- ── Claiming ──────────────────────────────────────────────────────────────
  SELECT count(*) INTO n FROM claim_webhook_deliveries(50);
  IF n < 3 THEN
    RAISE EXCEPTION 'expected to claim the pending deliveries, claimed %', n;
  END IF;
  RAISE NOTICE '  ok  claims what is due';

  SELECT count(*) INTO n FROM claim_webhook_deliveries(50);
  IF n <> 0 THEN
    RAISE EXCEPTION 'a claimed delivery was handed out twice — it would be sent twice';
  END IF;
  RAISE NOTICE '  ok  a claimed delivery is not handed out again';

  -- ── Recording an attempt ──────────────────────────────────────────────────
  SELECT id INTO d1 FROM webhook_deliveries WHERE event = 'task.created' LIMIT 1;

  PERFORM record_webhook_attempt(d1, TRUE, 200, NULL);
  SELECT status INTO st FROM webhook_deliveries WHERE id = d1;
  IF st <> 'delivered' THEN
    RAISE EXCEPTION 'a 200 must mark the delivery delivered, got %', st;
  END IF;

  SELECT fire_count INTO n FROM webhooks WHERE id = w1;
  IF COALESCE(n, 0) < 1 THEN
    RAISE EXCEPTION 'a delivered webhook must count — the "N fires" chip has never been able to appear';
  END IF;
  RAISE NOTICE '  ok  a delivered webhook is counted';

  -- A failure backs off rather than retrying immediately.
  SELECT id INTO d1 FROM webhook_deliveries WHERE status = 'pending' LIMIT 1;
  PERFORM record_webhook_attempt(d1, FALSE, 500, 'server error');
  SELECT status, next_attempt INTO st, nxt FROM webhook_deliveries WHERE id = d1;
  IF st <> 'pending' THEN
    RAISE EXCEPTION 'one failure must not kill a delivery, got %', st;
  END IF;
  IF nxt <= NOW() THEN
    RAISE EXCEPTION 'a failed delivery must back off, next attempt was %', nxt;
  END IF;
  RAISE NOTICE '  ok  a failure backs off';

  -- Six failures and it is dead, rather than retried for ever.
  UPDATE webhook_deliveries SET attempts = 6 WHERE id = d1;
  PERFORM record_webhook_attempt(d1, FALSE, 500, 'still broken');
  SELECT status INTO st FROM webhook_deliveries WHERE id = d1;
  IF st <> 'dead' THEN
    RAISE EXCEPTION 'a URL that has refused six times should be given up on, got %', st;
  END IF;
  RAISE NOTICE '  ok  a hopeless delivery is given up on';

  RAISE NOTICE 'webhook delivery: all good';
END $$;

-- ── Not reachable from a browser ────────────────────────────────────────────
DO $$
DECLARE ok BOOLEAN;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    SELECT has_function_privilege('authenticated', 'public.claim_webhook_deliveries(int)', 'EXECUTE') INTO ok;
    IF ok THEN
      RAISE EXCEPTION 'claim_webhook_deliveries is reachable by a signed-in browser';
    END IF;

    SELECT has_function_privilege('authenticated', 'public.record_webhook_attempt(uuid,boolean,int,text)', 'EXECUTE') INTO ok;
    IF ok THEN
      RAISE EXCEPTION 'record_webhook_attempt is reachable by a signed-in browser — anyone could mark their own deliveries sent';
    END IF;
    RAISE NOTICE '  ok  the dispatcher''s functions are not reachable by a browser';
  END IF;
END $$;
