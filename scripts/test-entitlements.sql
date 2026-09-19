-- ============================================================================
-- Entitlement resolver tests.
--
-- Run with scripts/verify-migrations.sh, or against a local Supabase:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f scripts/test-entitlements.sql
--
-- Every assertion below is a rule someone will otherwise discover in
-- production, on a real customer, with real money involved.
-- ============================================================================

\set ON_ERROR_STOP on
\timing off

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
  u1 UUID; u2 UUID; u3 UUID; u4 UUID;
  a1 UUID; a2 UUID; a3 UUID; a4 UUID;
  ent RECORD;
  q   RECORD;
  n   BIGINT;
  ok  BOOLEAN;
BEGIN
  -- ── Signup creates the whole account layer ────────────────────────────────
  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('free@example.com', NOW()) RETURNING id INTO u1;

  SELECT account_id_for_user(u1) INTO a1;
  PERFORM assert_eq((a1 IS NOT NULL)::TEXT, 'true', 'signup creates an account');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM account_members WHERE user_id = u1),
    '1', 'signup creates exactly one membership');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM life_areas WHERE user_id = u1),
    '6', 'signup still seeds the six life areas');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM life_areas WHERE user_id = u1 AND account_id = a1),
    '6', 'seeded rows carry account_id');

  -- ── A new account is free ─────────────────────────────────────────────────
  SELECT * INTO ent FROM effective_entitlement(a1);
  PERFORM assert_eq(ent.plan,   'free', 'new account is on free');
  PERFORM assert_eq(ent.source, 'free', 'new account entitlement comes from free');
  PERFORM assert_eq((ent.limits ->> 'agents_max'), '0', 'free gets no agents');
  PERFORM assert_eq((ent.limits ->> 'chat_messages_per_month'), '25', 'free chat cap is 25');

  -- ── An active Stripe subscription makes it pro ────────────────────────────
  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('paying@example.com', NOW()) RETURNING id INTO u2;
  SELECT account_id_for_user(u2) INTO a2;

  INSERT INTO subscriptions (account_id, stripe_customer_id, stripe_subscription_id,
                             status, current_period_end)
  VALUES (a2, 'cus_test', 'sub_test', 'active', NOW() + INTERVAL '30 days');
  PERFORM sync_stripe_entitlement(a2);

  SELECT * INTO ent FROM effective_entitlement(a2);
  PERFORM assert_eq(ent.plan,   'pro',    'active subscription grants pro');
  PERFORM assert_eq(ent.source, 'stripe', 'pro comes from stripe');
  PERFORM assert_eq((ent.limits ->> 'model_tier'), 'premium', 'pro gets the premium model');

  -- ── Cancelled falls back to free ──────────────────────────────────────────
  UPDATE subscriptions SET status = 'canceled' WHERE account_id = a2;
  PERFORM sync_stripe_entitlement(a2);

  SELECT * INTO ent FROM effective_entitlement(a2);
  PERFORM assert_eq(ent.plan, 'free', 'cancelled subscription falls back to free');

  -- ── past_due keeps pro inside the grace window ────────────────────────────
  UPDATE subscriptions
     SET status = 'past_due', current_period_end = NOW() - INTERVAL '2 days'
   WHERE account_id = a2;
  PERFORM sync_stripe_entitlement(a2);

  SELECT * INTO ent FROM effective_entitlement(a2);
  PERFORM assert_eq(ent.plan, 'pro', 'past_due keeps pro inside the 5-day grace window');

  -- ── past_due loses pro past the grace window ──────────────────────────────
  UPDATE subscriptions
     SET current_period_end = NOW() - INTERVAL '10 days'
   WHERE account_id = a2;
  PERFORM sync_stripe_entitlement(a2);

  SELECT * INTO ent FROM effective_entitlement(a2);
  PERFORM assert_eq(ent.plan, 'free', 'past_due loses pro past the grace window');

  -- ── A forever pass granted before signup is claimed at signup ─────────────
  INSERT INTO admin_grants (email, plan, note)
  VALUES ('friend@example.com', 'pro', 'beta tester');

  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('friend@example.com', NOW()) RETURNING id INTO u3;
  SELECT account_id_for_user(u3) INTO a3;

  SELECT * INTO ent FROM effective_entitlement(a3);
  PERFORM assert_eq(ent.plan,   'pro',         'pre-signup grant is claimed at signup');
  PERFORM assert_eq(ent.source, 'admin_grant', 'grant entitlement comes from admin_grant');
  PERFORM assert_eq(
    (SELECT (claimed_at IS NOT NULL)::TEXT FROM admin_grants WHERE LOWER(email) = 'friend@example.com'),
    'true', 'the grant is marked claimed');

  -- ── A grant beats a dead subscription ─────────────────────────────────────
  INSERT INTO subscriptions (account_id, stripe_customer_id, status)
  VALUES (a3, 'cus_friend', 'canceled');
  PERFORM sync_stripe_entitlement(a3);

  SELECT * INTO ent FROM effective_entitlement(a3);
  PERFORM assert_eq(ent.plan,   'pro',         'a forever pass survives a cancelled subscription');
  PERFORM assert_eq(ent.source, 'admin_grant', 'the grant, not stripe, is what entitles them');

  -- ── Revoking a grant hands control back to Stripe ─────────────────────────
  UPDATE entitlements SET status = 'revoked'
   WHERE account_id = a3 AND source = 'admin_grant';

  SELECT * INTO ent FROM effective_entitlement(a3);
  PERFORM assert_eq(ent.plan, 'free', 'revoking the pass with no live subscription drops to free');

  -- ── An unconfirmed signup claims its pass on confirmation ─────────────────
  INSERT INTO admin_grants (email, plan) VALUES ('later@example.com', 'pro');

  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('later@example.com', NULL) RETURNING id INTO u4;
  SELECT account_id_for_user(u4) INTO a4;

  SELECT * INTO ent FROM effective_entitlement(a4);
  PERFORM assert_eq(ent.plan, 'free', 'an unconfirmed address does not claim a pass');

  UPDATE auth.users SET email_confirmed_at = NOW() WHERE id = u4;

  SELECT * INTO ent FROM effective_entitlement(a4);
  PERFORM assert_eq(ent.plan, 'pro', 'confirming the address claims the pass');

  -- ── An expired grant does not entitle ─────────────────────────────────────
  UPDATE entitlements SET expires_at = NOW() - INTERVAL '1 day'
   WHERE account_id = a4 AND source = 'admin_grant';

  SELECT * INTO ent FROM effective_entitlement(a4);
  PERFORM assert_eq(ent.plan, 'free', 'an expired grant stops entitling');

  -- ── Usage counters ────────────────────────────────────────────────────────
  PERFORM record_usage(a1, 'chat_messages', 1);
  PERFORM record_usage(a1, 'chat_messages', 1);
  SELECT current_usage(a1, 'chat_messages') INTO n;
  PERFORM assert_eq(n::TEXT, '2', 'record_usage accumulates');

  PERFORM record_usage(a1, 'chat_input_tokens', 1500);
  SELECT current_usage(a1, 'chat_input_tokens') INTO n;
  PERFORM assert_eq(n::TEXT, '1500', 'token counts accumulate by amount');

  -- ── Quota checks ──────────────────────────────────────────────────────────
  SELECT * INTO q FROM check_quota(a1, 'chat_messages', 'chat_messages_per_month');
  PERFORM assert_eq(q.allowed::TEXT, 'true', 'under the cap is allowed');
  PERFORM assert_eq(q.quota::TEXT,   '25',   'the free cap is reported');
  PERFORM assert_eq(q.used::TEXT,    '2',    'usage is reported');

  PERFORM record_usage(a1, 'chat_messages', 23);
  SELECT * INTO q FROM check_quota(a1, 'chat_messages', 'chat_messages_per_month');
  PERFORM assert_eq(q.allowed::TEXT, 'false', 'at the cap is refused');

  -- Pro has a bigger cap, and an unlimited key means unlimited.
  UPDATE subscriptions SET status = 'active', current_period_end = NOW() + INTERVAL '30 days'
   WHERE account_id = a2;
  PERFORM sync_stripe_entitlement(a2);

  SELECT * INTO q FROM check_quota(a2, 'chat_messages', 'chat_messages_per_month');
  PERFORM assert_eq(q.quota::TEXT, '500', 'pro gets the larger cap');

  SELECT * INTO q FROM check_quota(a2, 'analytics_days', 'analytics_history_days');
  PERFORM assert_eq(q.allowed::TEXT, 'true',  'a null limit means unlimited');
  PERFORM assert_eq((q.quota IS NULL)::TEXT, 'true', 'an unlimited quota reports as null');

  -- ── Per-account override beats the plan default ───────────────────────────
  UPDATE entitlements SET limits = '{"chat_messages_per_month": 9999}'::JSONB
   WHERE account_id = a2 AND source = 'stripe';

  SELECT * INTO ent FROM effective_entitlement(a2);
  PERFORM assert_eq((ent.limits ->> 'chat_messages_per_month'), '9999',
                    'a per-account override wins over the plan default');
  PERFORM assert_eq((ent.limits ->> 'agents_max'), '10',
                    'keys the override does not mention keep the plan value');

  -- ── Gating triggers ───────────────────────────────────────────────────────
  BEGIN
    INSERT INTO agents (user_id, name, system_prompt)
    VALUES (u1, 'Nope', 'test');
    ok := FALSE;
  EXCEPTION WHEN check_violation THEN
    ok := TRUE;
  END;
  PERFORM assert_eq(ok::TEXT, 'true', 'a free account cannot create an agent');

  BEGIN
    INSERT INTO agents (user_id, name, system_prompt)
    VALUES (u2, 'Fine', 'test');
    ok := TRUE;
  EXCEPTION WHEN check_violation THEN
    ok := FALSE;
  END;
  PERFORM assert_eq(ok::TEXT, 'true', 'a pro account can create an agent');

  PERFORM assert_eq(
    (SELECT (account_id = a2)::TEXT FROM agents WHERE user_id = u2),
    'true', 'the stamp trigger fills account_id without the app sending it');

  BEGIN
    INSERT INTO webhooks (user_id, name, url, events)
    VALUES (u1, 'Nope', 'https://example.com', ARRAY['task.created']);
    ok := FALSE;
  EXCEPTION WHEN check_violation THEN
    ok := TRUE;
  END;
  PERFORM assert_eq(ok::TEXT, 'true', 'a free account cannot create a webhook');

  RAISE NOTICE '';
  RAISE NOTICE 'All entitlement tests passed.';
END $$;

DROP FUNCTION assert_eq(TEXT, TEXT, TEXT);
