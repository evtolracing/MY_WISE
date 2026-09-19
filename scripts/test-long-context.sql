-- ============================================================================
-- Tiered (long-context) pricing.
--
-- GPT-6 Astra costs $10/$50 per MTok until a request passes 272K input tokens,
-- at which point the WHOLE request reprices to $20/$75. Every cost function
-- here previously assumed one flat rate per model, so a long request would
-- have cost exactly double what was recorded — and under cost-plus, billed the
-- customer for the half we thought it cost.
--
-- The failure pattern is the dangerous kind: invisible, only on the largest
-- requests, and more frequent the more useful the product becomes.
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
  u UUID; acct UUID;
  chg RECORD; v RECORD;
  short_cost BIGINT; long_cost BIGINT;
BEGIN
  -- ── The published rates ───────────────────────────────────────────────────

  PERFORM assert_eq(
    (SELECT input_micros_per_mtok::TEXT FROM model_prices WHERE model = 'gpt-6-astra'),
    '10000000', 'Astra input is $10.00/MTok');
  PERFORM assert_eq(
    (SELECT output_micros_per_mtok::TEXT FROM model_prices WHERE model = 'gpt-6-astra'),
    '50000000', 'Astra output is $50.00/MTok');
  PERFORM assert_eq(
    (SELECT cache_read_micros_per_mtok::TEXT FROM model_prices WHERE model = 'gpt-6-astra'),
    '1000000', 'cached input is $1.00/MTok');
  PERFORM assert_eq(
    (SELECT cache_write_micros_per_mtok::TEXT FROM model_prices WHERE model = 'gpt-6-astra'),
    '12500000', 'cache writes are $12.50/MTok');
  PERFORM assert_eq(
    (SELECT long_context_threshold::TEXT FROM model_prices WHERE model = 'gpt-6-astra'),
    '272000', 'the tier starts above 272K input tokens');

  -- The worked example from the price list: 100K input + 10K output = $1.50.
  PERFORM assert_eq(
    public.compute_cost_micros('gpt-6-astra', 100000, 10000)::TEXT,
    '1500000', 'the published worked example comes out at $1.50');

  -- ── The tier ──────────────────────────────────────────────────────────────

  -- Just under: short rates. 272,000 in = $2.72.
  PERFORM assert_eq(
    public.compute_cost_micros('gpt-6-astra', 272000, 0)::TEXT,
    '2720000', 'at exactly the threshold it is still the short rate');

  -- Just over: the WHOLE request reprices, not the excess. 272,001 × $20 =
  -- $5.44002, not $2.72 + a little.
  PERFORM assert_eq(
    public.compute_cost_micros('gpt-6-astra', 272001, 0)::TEXT,
    '5440020', 'one token over and the entire request doubles');

  -- Output reprices too, even though output is not what crossed the line.
  PERFORM assert_eq(
    public.compute_cost_micros('gpt-6-astra', 300000, 10000)::TEXT,
    (6000000 + 750000)::TEXT, 'output goes to $75/MTok as well');

  -- The bug this prevents, stated as a number: the old flat-rate maths.
  -- Casts are not decoration: 300000 * 10000000 overflows int4 as a bare
  -- literal expression, which is its own small lesson about token maths.
  short_cost := ROUND(300000::NUMERIC * 10000000 / 1000000.0)
              + ROUND( 10000::NUMERIC * 50000000 / 1000000.0);
  long_cost  := public.compute_cost_micros('gpt-6-astra', 300000, 10000);
  PERFORM assert_eq((long_cost > short_cost)::TEXT, 'true',
    'a flat-rate assumption would have under-recorded this call');
  PERFORM assert_eq((long_cost - short_cost)::TEXT, '3250000',
    'by $3.25 on a single request');

  -- Cached tokens count toward the threshold: they occupy the context window
  -- like any other input. Counting only fresh input would let a 500K
  -- conversation that is mostly cache-hits bill at the cheap rate — which is
  -- exactly the conversation that gets long.
  PERFORM assert_eq(
    (public.compute_cost_micros('gpt-6-astra', 100000, 0, 0, 200000)
     > public.compute_cost_micros('gpt-6-astra', 100000, 0, 0, 100000) * 2)::TEXT,
    'true', 'cache reads push a request into the long tier');

  -- And the long cached rate is used, not the short one.
  PERFORM assert_eq(
    public.compute_cost_micros('gpt-6-astra', 0, 0, 0, 300000)::TEXT,
    '600000', 'cached input at long context is $2.00/MTok');

  -- ── Flat-priced models are untouched ──────────────────────────────────────

  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-5', 1000000, 0)::TEXT,
    '5000000', 'a model with no tier still prices flat at any size');
  PERFORM assert_eq(
    public.compute_cost_micros('claude-opus-5', 15000, 1000)::TEXT,
    '100000', 'and a typical turn is unchanged at 10 cents');
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM model_prices
      WHERE long_context_threshold IS NOT NULL AND model LIKE 'claude-%'),
    '0', 'no Anthropic model has a tier');

  -- A threshold with no rates behind it would keep charging the cheap price.
  BEGIN
    INSERT INTO model_prices (model, display_name, provider_id, price_verified,
                              input_micros_per_mtok, output_micros_per_mtok,
                              long_context_threshold)
    VALUES ('test/half-a-tier', 'Half', 'openai', TRUE, 1000000, 1000000, 100000);
    RAISE EXCEPTION 'FAIL  a threshold was accepted with no rates behind it';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a tier threshold cannot be set without its rates';
  END;

  -- ── Billing follows cost, not a reconstructed rate ────────────────────────

  u := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u, 'longctx@test.local', NOW());
  SELECT account_id INTO acct FROM account_members WHERE user_id = u LIMIT 1;
  INSERT INTO credit_accounts (account_id, purchased_micros)
  VALUES (acct, 500000000)
  ON CONFLICT (account_id) DO UPDATE SET purchased_micros = 500000000;

  UPDATE billing_settings SET billing_mode = 'cost_plus', markup_pct = 30;

  -- Short request: cost $1.50, billed $1.95.
  SELECT * INTO chg FROM public.charge_usage(acct, 'gpt-6-astra', 100000, 10000, 0, 0, 'chat');
  PERFORM assert_eq(chg.cost_micros::TEXT,   '1500000', 'a short Astra call costs $1.50');
  PERFORM assert_eq(chg.billed_micros::TEXT, '1950000', 'and bills $1.95 at 30%');

  -- Long request: the markup must apply to the REAL cost.
  SELECT * INTO chg FROM public.charge_usage(acct, 'gpt-6-astra', 300000, 10000, 0, 0, 'chat');
  PERFORM assert_eq(chg.cost_micros::TEXT, '6750000', 'a long Astra call costs $6.75');
  PERFORM assert_eq(chg.billed_micros::TEXT, '8775000', 'and bills $8.78, still +30%');

  -- The margin holds at the tier boundary, which is the whole point.
  PERFORM assert_eq(
    ROUND((chg.billed_micros - chg.cost_micros) * 100.0 / chg.billed_micros)::TEXT,
    '23', 'margin is the same 23% either side of the threshold');

  -- Cost-plus must still agree with the old rate-based maths on a flat model,
  -- or this migration quietly repriced every existing customer.
  SELECT * INTO chg FROM public.charge_usage(acct, 'claude-opus-5', 15000, 1000, 0, 0, 'chat');
  PERFORM assert_eq(chg.cost_micros::TEXT,   '100000', 'a normal turn still costs 10 cents');
  PERFORM assert_eq(chg.billed_micros::TEXT, '130000', 'and still bills 13 cents');

  -- ── Normalised mode never sells below cost ────────────────────────────────

  UPDATE billing_settings SET billing_mode = 'normalized';

  -- A normalised frontier rate is built from Opus 5 at $5/$25. Astra at long
  -- context costs far more than that, so the flat normalised price would be a
  -- loss on every large request.
  SELECT * INTO chg FROM public.charge_usage(acct, 'gpt-6-astra', 300000, 10000, 0, 0, 'chat');
  PERFORM assert_eq((chg.billed_micros >= chg.cost_micros)::TEXT, 'true',
    'normalised billing never charges less than the call cost');

  -- But a short request keeps its vendor-independent price rather than being
  -- dragged up by the floor.
  SELECT * INTO chg FROM public.charge_usage(acct, 'claude-opus-5', 15000, 1000, 0, 0, 'chat');
  PERFORM assert_eq(chg.billed_micros::TEXT, '130000',
    'and an ordinary turn is still priced by tier, not by cost');

  UPDATE billing_settings SET billing_mode = 'cost_plus';

  -- ── The admin view says the tier exists ───────────────────────────────────

  SELECT * INTO v FROM admin_models WHERE model = 'gpt-6-astra';
  PERFORM assert_eq(v.long_context_threshold::TEXT, '272000',
    'the Models tab can see the threshold');
  PERFORM assert_eq((v.example_long_cost_micros > v.example_cost_micros)::TEXT, 'true',
    'and what a long turn really costs');
  PERFORM assert_eq(v.status, 'provider_off',
    'Astra is staged but not serving until the OpenAI key is set');

  SELECT * INTO v FROM admin_models WHERE model = 'claude-opus-5';
  PERFORM assert_eq(COALESCE(v.example_long_cost_micros::TEXT, '<null>'), '<null>',
    'a flat-priced model shows no long-context figure');

  DELETE FROM model_prices WHERE model LIKE 'test/%';

  RAISE NOTICE '';
  RAISE NOTICE 'All long-context tests passed.';
END $$;
