-- ============================================================================
-- Credit and margin tests.
--
-- Billing arithmetic is the one place where a quiet off-by-one becomes money
-- moving the wrong way. Every assertion here is a rule you would otherwise
-- discover from a customer's invoice.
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
  u_free UUID; u_pro UUID; u_unl UUID;
  a_free UUID; a_pro UUID; a_unl UUID;
  ent RECORD; bal RECORD; chk RECORD; chg RECORD;
  n BIGINT; ok BOOLEAN;
BEGIN
  -- ── Cost maths ────────────────────────────────────────────────────────────
  -- Opus 4.6: $5/MTok in, $25/MTok out.
  -- 1,000,000 in  -> 5,000,000 micros ($5.00)
  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-4-6', 1000000, 0)::TEXT,
    '5000000', 'input tokens price at $5/MTok');

  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-4-6', 0, 1000000)::TEXT,
    '25000000', 'output tokens price at $25/MTok');

  -- A realistic WISE turn: 15k in, 1k out = 75,000 + 25,000 micros = $0.10
  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-4-6', 15000, 1000)::TEXT,
    '100000', 'a typical turn costs 10 cents');

  -- Cache tokens are billed at their own rates and must not be ignored.
  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-4-6', 0, 0, 1000000, 0)::TEXT,
    '6250000', 'cache writes price at $6.25/MTok');
  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-4-6', 0, 0, 0, 1000000)::TEXT,
    '500000', 'cache reads price at $0.50/MTok');

  -- An unknown model must never be free.
  PERFORM assert_eq(
    (public.compute_cost_micros('some-model-we-never-priced', 1000000, 0) > 0)::TEXT,
    'true', 'an unpriced model still costs something');

  -- ── Markup ────────────────────────────────────────────────────────────────
  PERFORM assert_eq(public.apply_markup(100000, 30)::TEXT, '130000', '30% markup on 10 cents');
  PERFORM assert_eq(public.apply_markup(100000, 0)::TEXT,  '100000', 'zero markup bills at cost');
  PERFORM assert_eq(public.apply_markup(1, 30)::TEXT,      '2',      'markup rounds up, never down');

  -- ── Accounts ──────────────────────────────────────────────────────────────
  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('free-c@example.com', NOW()) RETURNING id INTO u_free;
  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('pro-c@example.com', NOW()) RETURNING id INTO u_pro;
  INSERT INTO auth.users (email, email_confirmed_at)
  VALUES ('unl-c@example.com', NOW()) RETURNING id INTO u_unl;

  SELECT account_id_for_user(u_free) INTO a_free;
  SELECT account_id_for_user(u_pro)  INTO a_pro;
  SELECT account_id_for_user(u_unl)  INTO a_unl;

  INSERT INTO subscriptions (account_id, stripe_customer_id, status, plan, current_period_end)
  VALUES (a_pro, 'cus_pro', 'active', 'pro', NOW() + INTERVAL '30 days');
  PERFORM sync_stripe_entitlement(a_pro);

  INSERT INTO subscriptions (account_id, stripe_customer_id, status, plan, current_period_end)
  VALUES (a_unl, 'cus_unl', 'active', 'pro_unlimited', NOW() + INTERVAL '30 days');
  PERFORM sync_stripe_entitlement(a_unl);

  SELECT * INTO ent FROM effective_entitlement(a_pro);
  PERFORM assert_eq(ent.plan, 'pro', 'a pro subscription resolves to pro');

  SELECT * INTO ent FROM effective_entitlement(a_unl);
  PERFORM assert_eq(ent.plan, 'pro_unlimited', 'an unlimited subscription resolves to pro_unlimited');
  PERFORM assert_eq((ent.limits ->> 'metered'), 'true', 'pro_unlimited is metered');
  PERFORM assert_eq((ent.limits ->> 'chat_messages_per_month'), NULL, 'pro_unlimited has no message cap');

  -- ── The pitch: Unlimited gets double the credit ───────────────────────────
  PERFORM assert_eq(
    ((SELECT (plan_limits('pro_unlimited') ->> 'monthly_credit_micros')::BIGINT)
     = 2 * (SELECT (plan_limits('pro') ->> 'monthly_credit_micros')::BIGINT))::TEXT,
    'true', 'Pro Unlimited includes exactly 2x Pro credit');

  -- ── Balance before any use ────────────────────────────────────────────────
  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.allowance_micros::TEXT, '24000000', 'unlimited allowance is $24');
  PERFORM assert_eq(bal.allowance_used_micros::TEXT, '0', 'nothing used yet');
  PERFORM assert_eq(bal.purchased_micros::TEXT, '0', 'no purchased credit yet');
  PERFORM assert_eq(bal.metered::TEXT, 'true', 'balance reports metered');

  -- ── Charging draws the allowance first ────────────────────────────────────
  SELECT * INTO chg FROM charge_usage(a_unl, 'claude-opus-4-6', 15000, 1000, 0, 0, 'chat');
  PERFORM assert_eq(chg.cost_micros::TEXT,   '100000', 'charge records our cost');
  PERFORM assert_eq(chg.billed_micros::TEXT, '130000', 'charge bills cost + 30%');

  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.allowance_used_micros::TEXT, '130000', 'allowance used is the BILLED amount');
  PERFORM assert_eq(bal.allowance_left_micros::TEXT, '23870000', 'allowance drops by the billed amount');
  PERFORM assert_eq(bal.purchased_micros::TEXT, '0', 'purchased credit untouched while allowance remains');

  PERFORM assert_eq(
    (SELECT from_allowance::TEXT FROM credit_ledger
      WHERE account_id = a_unl AND kind = 'consumption' ORDER BY id DESC LIMIT 1),
    '130000', 'the ledger records it came from the allowance');

  -- ── Margin is recorded, not inferred ──────────────────────────────────────
  PERFORM assert_eq(
    (SELECT (-micros - cost_micros)::TEXT FROM credit_ledger
      WHERE account_id = a_unl AND kind = 'consumption' ORDER BY id DESC LIMIT 1),
    '30000', 'margin on that call is 3 cents');

  -- ── Purchased credit ──────────────────────────────────────────────────────
  PERFORM add_credits(a_unl, 10000000, 'purchase', 'checkout:test_1', 'test pack');
  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.purchased_micros::TEXT, '10000000', 'a pack adds $10');

  -- Idempotency: the same Stripe session must not credit twice.
  PERFORM add_credits(a_unl, 10000000, 'purchase', 'checkout:test_1', 'replayed webhook');
  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.purchased_micros::TEXT, '10000000', 'a replayed webhook does not double-credit');

  -- ── Overflow: allowance first, then purchased ─────────────────────────────
  -- Burn the rest of the allowance in one very large call.
  PERFORM charge_usage(a_unl, 'claude-opus-4-6', 4000000, 100000, 0, 0, 'chat');
  -- cost = 4,000,000*5 + 100,000*25 = 20,000,000 + 2,500,000 = 22,500,000
  -- billed = 29,250,000. Allowance left was 23,870,000.
  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.allowance_left_micros::TEXT, '0', 'allowance is fully drawn down');

  PERFORM assert_eq(
    (SELECT from_allowance::TEXT FROM credit_ledger
      WHERE account_id = a_unl AND kind = 'consumption' ORDER BY id DESC LIMIT 1),
    '23870000', 'the call takes exactly what was left of the allowance');
  PERFORM assert_eq(
    (SELECT from_purchased::TEXT FROM credit_ledger
      WHERE account_id = a_unl AND kind = 'consumption' ORDER BY id DESC LIMIT 1),
    '5380000', 'and the remainder comes out of purchased credit');

  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.purchased_micros::TEXT, '4620000', 'purchased balance drops by the overflow only');

  -- ── Running out ───────────────────────────────────────────────────────────
  SELECT * INTO chk FROM check_credit(a_unl);
  PERFORM assert_eq(chk.allowed::TEXT, 'true', 'still allowed with credit left');

  PERFORM charge_usage(a_unl, 'claude-opus-4-6', 1000000, 0, 0, 0, 'chat');  -- $5 cost, $6.50 billed
  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq((bal.total_left_micros <= 0)::TEXT, 'true', 'balance is exhausted');

  SELECT * INTO chk FROM check_credit(a_unl);
  PERFORM assert_eq(chk.allowed::TEXT, 'false', 'an empty balance blocks the next call');
  PERFORM assert_eq(chk.reason, 'out_of_credits', 'and says why');

  -- Topping up lets them straight back in.
  PERFORM add_credits(a_unl, 25000000, 'purchase', 'checkout:test_2');
  SELECT * INTO chk FROM check_credit(a_unl);
  PERFORM assert_eq(chk.allowed::TEXT, 'true', 'a top-up restores service');

  -- ── Spend cap ─────────────────────────────────────────────────────────────
  UPDATE entitlements
     SET limits = COALESCE(limits, '{}'::JSONB) || '{"spend_cap_micros": 1000}'::JSONB
   WHERE account_id = a_unl AND source = 'stripe';

  SELECT * INTO chk FROM check_credit(a_unl);
  PERFORM assert_eq(chk.allowed::TEXT, 'false', 'the spend cap stops a funded account');
  PERFORM assert_eq(chk.reason, 'spend_cap', 'and reports the cap as the reason');

  UPDATE entitlements
     SET limits = COALESCE(limits, '{}'::JSONB) || '{"spend_cap_micros": 999999999}'::JSONB
   WHERE account_id = a_unl AND source = 'stripe';
  SELECT * INTO chk FROM check_credit(a_unl);
  PERFORM assert_eq(chk.allowed::TEXT, 'true', 'raising the cap restores service');

  -- ── Per-account markup override ───────────────────────────────────────────
  PERFORM assert_eq(public.markup_for_account(a_pro)::TEXT, '30.00', 'default markup is the global rate');

  UPDATE entitlements
     SET limits = COALESCE(limits, '{}'::JSONB) || '{"markup_pct": 0}'::JSONB
   WHERE account_id = a_pro AND source = 'stripe';
  PERFORM assert_eq(public.markup_for_account(a_pro)::TEXT, '0', 'a per-account override wins');

  SELECT * INTO chg FROM charge_usage(a_pro, 'claude-opus-4-6', 15000, 1000, 0, 0, 'chat');
  PERFORM assert_eq(chg.billed_micros::TEXT, '100000', 'a 0% account is billed at cost');

  -- Changing the global rate moves everyone without an override.
  UPDATE billing_settings SET markup_pct = 50 WHERE id;
  PERFORM assert_eq(public.markup_for_account(a_unl)::TEXT, '50.00', 'global markup change applies live');
  PERFORM assert_eq(public.markup_for_account(a_pro)::TEXT, '0', 'but not to an overridden account');
  UPDATE billing_settings SET markup_pct = 30 WHERE id;

  -- ── A free account has no credit at all ───────────────────────────────────
  SELECT * INTO bal FROM credit_balance(a_free);
  PERFORM assert_eq(bal.allowance_micros::TEXT, '0', 'free gets no credit allowance');
  PERFORM assert_eq(bal.metered::TEXT, 'false', 'free is not metered');

  -- ── Changing the allowance in settings takes effect immediately ───────────
  UPDATE billing_settings SET unlimited_allowance_micros = 48000000 WHERE id;
  SELECT * INTO bal FROM credit_balance(a_unl);
  PERFORM assert_eq(bal.allowance_micros::TEXT, '48000000', 'allowance changes without a deploy');
  UPDATE billing_settings SET unlimited_allowance_micros = 24000000 WHERE id;

  -- ── Zero-token calls are free ─────────────────────────────────────────────
  SELECT COUNT(*) INTO n FROM credit_ledger WHERE account_id = a_free;
  PERFORM charge_usage(a_free, 'claude-opus-4-6', 0, 0, 0, 0, 'chat');
  PERFORM assert_eq(
    (SELECT COUNT(*) FROM credit_ledger WHERE account_id = a_free)::TEXT,
    n::TEXT, 'a zero-token call writes no ledger row');

  -- ── A comped Unlimited pass behaves like the paid tier ────────────────────
  INSERT INTO admin_grants (email, plan, note) VALUES ('comped@example.com', 'pro_unlimited', 'test');
  DECLARE u_comp UUID; a_comp UUID;
  BEGIN
    INSERT INTO auth.users (email, email_confirmed_at)
    VALUES ('comped@example.com', NOW()) RETURNING id INTO u_comp;
    SELECT account_id_for_user(u_comp) INTO a_comp;

    SELECT * INTO ent FROM effective_entitlement(a_comp);
    PERFORM assert_eq(ent.plan, 'pro_unlimited', 'a comped pass can grant Pro Unlimited');
    PERFORM assert_eq(ent.source, 'admin_grant', 'and it comes from the grant');

    SELECT * INTO bal FROM credit_balance(a_comp);
    PERFORM assert_eq(bal.allowance_micros::TEXT, '24000000', 'a comped account gets the full allowance');
    PERFORM assert_eq(bal.metered::TEXT, 'true', 'and can top up like a paying one');
  END;

  RAISE NOTICE '';
  RAISE NOTICE 'All credit tests passed.';
END $$;

DROP FUNCTION assert_eq(TEXT, TEXT, TEXT);
