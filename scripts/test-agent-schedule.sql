-- ============================================================================
-- Scheduled agents: claiming, leasing, and staying honest
--
-- The property that matters most is EXACTLY ONCE. An agent picked up twice by
-- two overlapping sweeps runs twice, charges twice, and posts two
-- notifications; an agent that stops being due runs never, which is the bug
-- this whole thing exists to fix. Both failures are silent.
-- ============================================================================

\set ON_ERROR_STOP on
\timing off
SET client_min_messages TO NOTICE;

DO $$
DECLARE
  u1 UUID := '00000000-0000-0000-0000-0000000000a1';
  u2 UUID := '00000000-0000-0000-0000-0000000000a2';
  a_due     UUID;
  a_future  UUID;
  a_off     UUID;
  a_manual  UUID;
  n         INT;
  claimed   INT;
  tz        TEXT;
  nxt       TIMESTAMPTZ;
  acct      UUID;
BEGIN
  -- ── Fixtures ──────────────────────────────────────────────────────────────
  -- Agents are gated on the plan, and rightly so: creating one on Free is
  -- refused by a trigger. These accounts need to be entitled before any of
  -- the scheduling behaviour can be exercised at all.
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    (u1, 'sched1@test.local', NOW()), (u2, 'sched2@test.local', NOW())
  ON CONFLICT (id) DO NOTHING;

  FOR acct IN SELECT account_id FROM account_members WHERE user_id IN (u1, u2) LOOP
    INSERT INTO subscriptions (account_id, stripe_customer_id, stripe_subscription_id,
                               status, plan, current_period_end)
    VALUES (acct, 'cus_' || acct, 'sub_' || acct, 'active', 'pro', NOW() + INTERVAL '30 days')
    ON CONFLICT DO NOTHING;
    PERFORM public.sync_stripe_entitlement(acct);
  END LOOP;

  INSERT INTO profiles (id, name, timezone) VALUES
    (u1, 'One', 'Europe/London'), (u2, 'Two', 'America/New_York')
  ON CONFLICT (id) DO UPDATE SET timezone = EXCLUDED.timezone;

  -- Due now
  INSERT INTO agents (user_id, name, trigger_type, schedule_cron, active)
  VALUES (u1, 'Due agent', 'schedule', '0 7 * * *', TRUE)
  RETURNING id INTO a_due;
  UPDATE agents SET next_run_at = NOW() - INTERVAL '1 minute' WHERE id = a_due;

  -- Scheduled but not yet due
  INSERT INTO agents (user_id, name, trigger_type, schedule_cron, active)
  VALUES (u2, 'Future agent', 'schedule', '0 7 * * *', TRUE)
  RETURNING id INTO a_future;
  UPDATE agents SET next_run_at = NOW() + INTERVAL '2 hours' WHERE id = a_future;

  -- Switched off
  INSERT INTO agents (user_id, name, trigger_type, schedule_cron, active)
  VALUES (u1, 'Paused agent', 'schedule', '0 7 * * *', FALSE)
  RETURNING id INTO a_off;

  -- Manual
  INSERT INTO agents (user_id, name, trigger_type, active)
  VALUES (u1, 'Manual agent', 'manual', TRUE)
  RETURNING id INTO a_manual;

  -- ── The trigger keeps next_run_at honest ──────────────────────────────────

  SELECT next_run_at INTO nxt FROM agents WHERE id = a_manual;
  IF nxt IS NOT NULL THEN
    RAISE EXCEPTION 'a manual agent must never be due (next_run_at = %)', nxt;
  END IF;
  RAISE NOTICE '  ok  a manual agent is never due';

  SELECT next_run_at INTO nxt FROM agents WHERE id = a_off;
  IF nxt IS NOT NULL THEN
    RAISE EXCEPTION 'a switched-off agent must not be due';
  END IF;
  RAISE NOTICE '  ok  a switched-off agent is not due';

  -- Switching it back on must put it in the queue without anyone editing it.
  UPDATE agents SET active = TRUE WHERE id = a_off;
  SELECT next_run_at INTO nxt FROM agents WHERE id = a_off;
  IF nxt IS NULL THEN
    RAISE EXCEPTION 'switching an agent back on must make it due again';
  END IF;
  RAISE NOTICE '  ok  switching one back on re-queues it';

  -- And switching it off again must take it back out.
  UPDATE agents SET active = FALSE WHERE id = a_off;
  SELECT next_run_at INTO nxt FROM agents WHERE id = a_off;
  IF nxt IS NOT NULL THEN
    RAISE EXCEPTION 'switching an agent off must take it out of the queue';
  END IF;
  RAISE NOTICE '  ok  switching one off removes it';

  -- Changing the expression re-times it.
  UPDATE agents SET next_run_at = NOW() + INTERVAL '5 hours' WHERE id = a_future;
  UPDATE agents SET schedule_cron = '0 9 * * *' WHERE id = a_future;
  SELECT next_run_at INTO nxt FROM agents WHERE id = a_future;
  IF nxt > NOW() + INTERVAL '1 minute' THEN
    RAISE EXCEPTION 'editing the cron must hand the agent back to the scheduler';
  END IF;
  RAISE NOTICE '  ok  editing the schedule re-times it';

  -- Put it back out of range for the claiming tests.
  UPDATE agents SET next_run_at = NOW() + INTERVAL '2 hours' WHERE id = a_future;

  -- ── Claiming ──────────────────────────────────────────────────────────────

  SELECT count(*) INTO claimed FROM claim_due_agents(20);
  IF claimed <> 1 THEN
    RAISE EXCEPTION 'expected to claim exactly the one due agent, claimed %', claimed;
  END IF;
  RAISE NOTICE '  ok  claims only what is due';

  -- THE test: a second sweep must not pick the same agent up again.
  SELECT count(*) INTO claimed FROM claim_due_agents(20);
  IF claimed <> 0 THEN
    RAISE EXCEPTION 'a claimed agent was handed out twice — it would run twice';
  END IF;
  RAISE NOTICE '  ok  a claimed agent is not handed out again';

  -- The lease, not a clear. An agent whose run never reported back has to
  -- become due again rather than stopping for good.
  SELECT next_run_at INTO nxt FROM agents WHERE id = a_due;
  IF nxt IS NULL THEN
    RAISE EXCEPTION 'claiming must lease, not clear — a crashed run would strand the agent';
  END IF;
  IF nxt <= NOW() THEN
    RAISE EXCEPTION 'the lease must be in the future';
  END IF;
  RAISE NOTICE '  ok  claiming leases rather than clearing';

  -- Once the lease expires it is due again.
  UPDATE agents SET next_run_at = NOW() - INTERVAL '1 second' WHERE id = a_due;
  SELECT count(*) INTO claimed FROM claim_due_agents(20);
  IF claimed <> 1 THEN
    RAISE EXCEPTION 'an expired lease must make the agent due again';
  END IF;
  RAISE NOTICE '  ok  an expired lease is retried';

  -- ── What comes back ───────────────────────────────────────────────────────

  UPDATE agents SET next_run_at = NOW() - INTERVAL '1 second' WHERE id = a_due;
  SELECT c.timezone INTO tz FROM claim_due_agents(20) c WHERE c.id = a_due;
  IF tz IS DISTINCT FROM 'Europe/London' THEN
    RAISE EXCEPTION 'the claim must carry the owner timezone, got %', tz;
  END IF;
  RAISE NOTICE '  ok  the claim carries the owner timezone';

  -- ── The batch limit is honoured and bounded ───────────────────────────────

  FOR n IN 1..5 LOOP
    INSERT INTO agents (user_id, name, trigger_type, schedule_cron, active)
    VALUES (u1, 'Bulk ' || n, 'schedule', '0 7 * * *', TRUE);
  END LOOP;
  UPDATE agents SET next_run_at = NOW() - INTERVAL '1 minute'
   WHERE name LIKE 'Bulk %';

  SELECT count(*) INTO claimed FROM claim_due_agents(2);
  IF claimed <> 2 THEN
    RAISE EXCEPTION 'p_limit must cap the batch, claimed %', claimed;
  END IF;
  RAISE NOTICE '  ok  the batch limit is honoured';

  SELECT count(*) INTO claimed FROM claim_due_agents(0);
  IF claimed <> 1 THEN
    RAISE EXCEPTION 'a nonsense limit must still claim at least one, claimed %', claimed;
  END IF;
  RAISE NOTICE '  ok  a nonsense limit is clamped';

  RAISE NOTICE 'agent schedule: all good';
END $$;

-- ── The function is not reachable from a browser ────────────────────────────
DO $$
DECLARE
  ok BOOLEAN;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    SELECT has_function_privilege('authenticated', 'public.claim_due_agents(int)', 'EXECUTE')
      INTO ok;
    IF ok THEN
      RAISE EXCEPTION 'claim_due_agents is executable by authenticated — any signed-in browser could claim every account''s agents';
    END IF;
    RAISE NOTICE '  ok  claim_due_agents is not reachable by a signed-in browser';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    SELECT has_function_privilege('service_role', 'public.claim_due_agents(int)', 'EXECUTE')
      INTO ok;
    IF NOT ok THEN
      RAISE EXCEPTION 'the service role cannot call claim_due_agents — the scheduler could never run';
    END IF;
    RAISE NOTICE '  ok  the service role can call it';
  END IF;
END $$;
