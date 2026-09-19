-- ============================================================================
-- The Plus plan, and the shape of the ladder.
--
-- Most of this file asserts one property: every limit is monotonic up the
-- ladder. That sounds pedantic until you notice how a pricing mistake actually
-- happens — not as a crash, but as a tier that is quietly better than the one
-- above it at some limit nobody thought to check, discovered when Pro
-- customers start downgrading.
-- ============================================================================

\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION assert_eq(actual TEXT, expected TEXT, label TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAIL  %: expected %, got %', label, expected, actual;
  END IF;
  RAISE NOTICE 'pass  %', label;
END $$;

DO $$
DECLARE
  free_l  JSONB := public.plan_limits('free');
  plus_l  JSONB := public.plan_limits('plus');
  pro_l   JSONB := public.plan_limits('pro');
  unl_l   JSONB := public.plan_limits('pro_unlimited');
  u UUID; acct UUID; ent RECORD;
  k TEXT; lower_v BIGINT; upper_v BIGINT;
BEGIN
  -- ── Plus exists and is a real plan ────────────────────────────────────────

  PERFORM assert_eq((plus_l IS NOT NULL)::TEXT, 'true', 'plan_limits knows Plus');
  PERFORM assert_eq(public.plan_rank('plus')::TEXT, '1', 'Plus ranks between Free and Pro');
  PERFORM assert_eq(
    (public.plan_rank('free') < public.plan_rank('plus')
     AND public.plan_rank('plus') < public.plan_rank('pro')
     AND public.plan_rank('pro') < public.plan_rank('pro_unlimited'))::TEXT,
    'true', 'and the whole ladder is in order');

  -- An unknown plan must not outrank a real one.
  PERFORM assert_eq((public.plan_rank('enterprise') < 0)::TEXT, 'true',
    'an unknown plan ranks below everything');

  -- ── The numbers ───────────────────────────────────────────────────────────

  PERFORM assert_eq(plus_l ->> 'chat_messages_per_month', '150', 'Plus gets 150 messages');
  PERFORM assert_eq(plus_l ->> 'agents_max',              '3',   'and 3 agents');
  PERFORM assert_eq(plus_l ->> 'agent_runs_per_day',      '30',  'and 30 agent runs a day');
  PERFORM assert_eq(plus_l ->> 'google_calendar_sync',    'true','and calendar sync');

  -- The two things that keep Pro worth buying.
  PERFORM assert_eq(plus_l ->> 'webhooks', 'false', 'Plus does not get webhooks');
  PERFORM assert_eq(plus_l ->> 'model_tier', 'standard',
    'and runs the standard model, not the frontier one');
  PERFORM assert_eq(pro_l  ->> 'model_tier', 'premium',
    'while Pro keeps the frontier model');

  -- ── Metered and top-ups are different questions ───────────────────────────
  -- Plus counts messages, not credits — but it may still buy a pack. Conflating
  -- the two would either hide top-ups from Plus or start metering it.

  PERFORM assert_eq(plus_l ->> 'metered', 'false', 'Plus is not metered');
  PERFORM assert_eq(plus_l ->> 'may_purchase_credits', 'true', 'but it may buy top-ups');
  PERFORM assert_eq(pro_l  ->> 'metered', 'false', 'Pro is not metered');
  PERFORM assert_eq(pro_l  ->> 'may_purchase_credits', 'false', 'and does not buy top-ups');
  PERFORM assert_eq(unl_l  ->> 'metered', 'true',  'Pro Unlimited is metered');
  PERFORM assert_eq(free_l ->> 'may_purchase_credits', 'false', 'Free cannot buy credit');

  -- ── Every plan answers every question ─────────────────────────────────────
  -- A key present on one plan and missing on another reads as NULL, and NULL
  -- means "unlimited" throughout this codebase. A typo in a key name would
  -- therefore hand out unlimited usage rather than none.

  FOR k IN SELECT jsonb_object_keys(pro_l) LOOP
    PERFORM assert_eq((plus_l ? k)::TEXT, 'true', format('Plus answers %s', k));
    PERFORM assert_eq((free_l ? k)::TEXT, 'true', format('Free answers %s', k));
    PERFORM assert_eq((unl_l  ? k)::TEXT, 'true', format('Unlimited answers %s', k));
  END LOOP;

  -- ── Monotonic: no tier beats the one above it ─────────────────────────────
  -- NULL means unlimited, so a NULL above a number is fine and a number above
  -- a NULL is not.

  FOREACH k IN ARRAY ARRAY[
    'chat_messages_per_month', 'agents_max', 'agent_runs_per_day',
    'document_imports_per_month', 'analytics_history_days'
  ] LOOP
    -- Free <= Plus
    IF free_l ->> k IS NOT NULL THEN
      IF plus_l ->> k IS NULL THEN
        NULL;  -- unlimited beats any number
      ELSE
        PERFORM assert_eq(
          ((free_l ->> k)::BIGINT <= (plus_l ->> k)::BIGINT)::TEXT, 'true',
          format('%s: Free does not beat Plus', k));
      END IF;
    END IF;

    -- Plus <= Pro
    IF plus_l ->> k IS NOT NULL THEN
      IF pro_l ->> k IS NULL THEN
        NULL;
      ELSE
        PERFORM assert_eq(
          ((plus_l ->> k)::BIGINT <= (pro_l ->> k)::BIGINT)::TEXT, 'true',
          format('%s: Plus does not beat Pro', k));
      END IF;
    END IF;
  END LOOP;

  -- Boolean features only ever turn on as you go up.
  FOREACH k IN ARRAY ARRAY['google_calendar_sync', 'webhooks'] LOOP
    PERFORM assert_eq(
      (NOT (free_l ->> k)::BOOLEAN OR (plus_l ->> k)::BOOLEAN)::TEXT, 'true',
      format('%s: Free does not have it where Plus does not', k));
    PERFORM assert_eq(
      (NOT (plus_l ->> k)::BOOLEAN OR (pro_l ->> k)::BOOLEAN)::TEXT, 'true',
      format('%s: Plus does not have it where Pro does not', k));
  END LOOP;

  -- Plus genuinely beats Free somewhere, or it is not worth $49.99.
  PERFORM assert_eq(
    ((plus_l ->> 'chat_messages_per_month')::BIGINT > (free_l ->> 'chat_messages_per_month')::BIGINT
     AND (plus_l ->> 'agents_max')::BIGINT > (free_l ->> 'agents_max')::BIGINT)::TEXT,
    'true', 'Plus is a real step up from Free');

  -- And Pro genuinely beats Plus, or nobody pays the difference.
  PERFORM assert_eq(
    ((pro_l ->> 'chat_messages_per_month')::BIGINT > (plus_l ->> 'chat_messages_per_month')::BIGINT
     AND (pro_l ->> 'webhooks')::BOOLEAN AND NOT (plus_l ->> 'webhooks')::BOOLEAN)::TEXT,
    'true', 'and Pro is a real step up from Plus');

  -- ── The allowance ─────────────────────────────────────────────────────────

  PERFORM assert_eq(
    ((plus_l ->> 'monthly_credit_micros')::BIGINT
      < (pro_l ->> 'monthly_credit_micros')::BIGINT)::TEXT,
    'true', 'Plus includes less credit than Pro');
  PERFORM assert_eq(
    ((plus_l ->> 'monthly_credit_micros')::BIGINT > 0)::TEXT,
    'true', 'but more than nothing');

  -- ── End to end ────────────────────────────────────────────────────────────

  u := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u, 'plus@test.local', NOW());
  SELECT account_id INTO acct FROM account_members WHERE user_id = u LIMIT 1;

  INSERT INTO subscriptions (account_id, stripe_customer_id, stripe_subscription_id,
                             status, plan, current_period_end)
  VALUES (acct, 'cus_plus', 'sub_plus', 'active', 'plus', NOW() + INTERVAL '30 days');
  PERFORM public.sync_stripe_entitlement(acct);

  SELECT * INTO ent FROM public.effective_entitlement(acct);
  PERFORM assert_eq(ent.plan, 'plus', 'a Plus subscription entitles the Plus plan');
  PERFORM assert_eq(ent.limits ->> 'agents_max', '3', 'with Plus limits attached');

  -- Gating reads the limits rather than the plan name, so Plus lands correctly
  -- on both sides without any gate knowing Plus exists.
  PERFORM assert_eq(
    (SELECT COALESCE((limits ->> 'google_calendar_sync')::BOOLEAN, FALSE)::TEXT
       FROM public.effective_entitlement(acct)),
    'true', 'sync is allowed on Plus');
  PERFORM assert_eq(
    (SELECT COALESCE((limits ->> 'webhooks')::BOOLEAN, FALSE)::TEXT
       FROM public.effective_entitlement(acct)),
    'false', 'webhooks are not');

  PERFORM assert_eq(public.may_purchase_credits(acct)::TEXT, 'true',
    'and a Plus account may buy a top-up');

  -- The quota is the Plus quota, not Free's and not Pro's.
  PERFORM assert_eq(
    (SELECT quota::TEXT FROM public.check_quota(acct, 'chat_messages', 'chat_messages_per_month')),
    '150', 'the message quota is Plus''s 150');

  -- Upgrading moves everything with it.
  UPDATE subscriptions SET plan = 'pro' WHERE account_id = acct;
  PERFORM public.sync_stripe_entitlement(acct);
  SELECT * INTO ent FROM public.effective_entitlement(acct);
  PERFORM assert_eq(ent.plan, 'pro', 'upgrading to Pro takes effect');
  PERFORM assert_eq(ent.limits ->> 'webhooks', 'true', 'and unlocks webhooks');

  -- Downgrading takes it away again, which is the direction people forget.
  UPDATE subscriptions SET plan = 'plus' WHERE account_id = acct;
  PERFORM public.sync_stripe_entitlement(acct);
  SELECT * INTO ent FROM public.effective_entitlement(acct);
  PERFORM assert_eq(ent.limits ->> 'webhooks', 'false', 'downgrading takes webhooks back');

  -- Cancelling drops to Free, not to the tier below.
  UPDATE subscriptions SET status = 'canceled' WHERE account_id = acct;
  PERFORM public.sync_stripe_entitlement(acct);
  SELECT * INTO ent FROM public.effective_entitlement(acct);
  PERFORM assert_eq(ent.plan, 'free', 'cancelling a Plus subscription drops to Free');

  -- ── A Plus forever pass ───────────────────────────────────────────────────

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM information_schema.check_constraints cc
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = cc.constraint_name
     WHERE ccu.table_name = 'admin_grants'
       AND cc.check_clause LIKE '%plus%'),
    '1', 'an admin can grant a Plus pass');

  DELETE FROM subscriptions WHERE account_id = acct;

  RAISE NOTICE '';
  RAISE NOTICE 'All Plus plan tests passed.';
END $$;
