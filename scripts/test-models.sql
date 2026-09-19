-- ============================================================================
-- Model registry and normalised-credit tests.
--
-- The point of this phase is that a turn's PRICE stops depending on which
-- vendor answered it. These assertions are what stop that from quietly
-- reverting — because the failure mode is invisible: everything still works,
-- the customer is just charged less every time routing gets smarter.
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
  r RECORD; chg RECORD; v RECORD;
  cheap_billed BIGINT; dear_billed BIGINT;
  cheap_cost BIGINT; dear_cost BIGINT;
  ok BOOLEAN; n BIGINT;
  -- Captured so this suite puts back what it found. Hardcoding the restore
  -- value makes this file quietly dictate state to whichever suite runs next.
  orig_reference TEXT;
BEGIN
  SELECT reference_model INTO orig_reference FROM billing_settings WHERE id;
  -- ── Providers ─────────────────────────────────────────────────────────────

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM providers WHERE id IN ('anthropic','openai','openrouter')),
    '3', 'the three providers are registered');

  PERFORM assert_eq(
    (SELECT enabled::TEXT FROM providers WHERE id = 'anthropic'),
    'true', 'anthropic is the one provider on by default');

  PERFORM assert_eq(
    (SELECT (enabled OR enabled)::TEXT FROM providers WHERE id = 'openrouter'),
    'false', 'openrouter stays off until someone adds a key');

  -- A key in the database is a key in every backup, every replica and every
  -- table someone SELECTs during a support call. Only the NAME of the secret
  -- lives here.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM information_schema.columns
      WHERE table_name = 'providers'
        AND (column_name ILIKE '%api_key%' OR column_name ILIKE '%token%'
             OR column_name = 'key' OR column_name = 'secret')),
    '0', 'providers has nowhere to put an API key');

  PERFORM assert_eq(
    (SELECT secret_name FROM providers WHERE id = 'openrouter'),
    'OPENROUTER_API_KEY', 'it names the env secret instead');

  -- Two wire formats cover every provider we care about.
  PERFORM assert_eq(
    (SELECT COUNT(DISTINCT adapter)::TEXT FROM providers),
    '2', 'two adapters cover all three providers');

  -- ── The verified-price gate ───────────────────────────────────────────────
  -- An active model whose cost nobody checked makes every margin number a
  -- guess. Cheap to enforce, expensive to discover.

  BEGIN
    INSERT INTO model_prices (model, display_name, provider_id, active, price_verified,
                              input_micros_per_mtok, output_micros_per_mtok)
    VALUES ('test/unverified', 'Unverified', 'openrouter', TRUE, FALSE, 100000, 100000);
    RAISE EXCEPTION 'FAIL  an unverified model was allowed to go active';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  an unverified model cannot be activated';
  END;

  INSERT INTO model_prices (model, display_name, provider_id, active, price_verified,
                            quality_tier, input_micros_per_mtok, output_micros_per_mtok)
  VALUES ('test/cheap', 'Cheap', 'openrouter', FALSE, TRUE, 'fast', 200000, 1200000);
  RAISE NOTICE 'pass  an inactive model can be staged without verification pressure';

  BEGIN
    UPDATE model_prices SET price_verified = FALSE, active = TRUE WHERE model = 'test/cheap';
    RAISE EXCEPTION 'FAIL  verification could be dropped while activating';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  the gate holds on UPDATE, not just INSERT';
  END;

  -- ── Cost-plus mode is untouched ───────────────────────────────────────────
  -- Existing customers must not see their rate move because we shipped this.

  UPDATE billing_settings SET billing_mode = 'cost_plus', markup_pct = 30;

  SELECT * INTO r FROM public.bill_rates_for_model('claude-opus-4-6');
  PERFORM assert_eq(r.source, 'cost_plus', 'cost_plus mode reports itself');
  PERFORM assert_eq(r.input_micros_per_mtok::TEXT,  '6500000',  'opus input bills at cost +30%');
  PERFORM assert_eq(r.output_micros_per_mtok::TEXT, '32500000', 'opus output bills at cost +30%');

  -- ── Normalised mode ───────────────────────────────────────────────────────

  UPDATE billing_settings
     SET billing_mode = 'normalized',
         reference_model = orig_reference,
         tier_multipliers = '{"frontier": 1.0, "standard": 0.45, "fast": 0.2}'::JSONB;

  -- A frontier model inherits the reference rate unscaled, so nothing changes
  -- for the model people are already using.
  SELECT * INTO r FROM public.bill_rates_for_model(orig_reference);
  PERFORM assert_eq(r.source, 'tier', 'with no explicit rate it inherits by tier');
  PERFORM assert_eq(r.input_micros_per_mtok::TEXT, '6500000',
    'the frontier tier bills exactly what cost-plus did');

  -- A fast model bills a fifth of frontier — cheaper for the customer, but a
  -- price of its own rather than a pass-through of the vendor's.
  SELECT * INTO r FROM public.bill_rates_for_model('test/cheap');
  PERFORM assert_eq(r.input_micros_per_mtok::TEXT,  '1300000', 'the fast tier bills 20% of frontier');
  PERFORM assert_eq(r.output_micros_per_mtok::TEXT, '6500000', 'and 20% on output');

  -- An explicit rate overrides the tier.
  UPDATE model_prices
     SET bill_input_micros_per_mtok = 999000, bill_output_micros_per_mtok = 4999000
   WHERE model = 'test/cheap';
  SELECT * INTO r FROM public.bill_rates_for_model('test/cheap');
  PERFORM assert_eq(r.source, 'explicit', 'an explicit rate wins');
  PERFORM assert_eq(r.input_micros_per_mtok::TEXT, '999000', 'and is used verbatim');
  UPDATE model_prices
     SET bill_input_micros_per_mtok = NULL, bill_output_micros_per_mtok = NULL
   WHERE model = 'test/cheap';

  -- A model nobody has ever priced must not bill at zero. "Free by omission"
  -- is the one billing bug that scales with your success.
  SELECT * INTO r FROM public.bill_rates_for_model('test/never-seen-this');
  PERFORM assert_eq((r.input_micros_per_mtok > 0)::TEXT,  'true', 'an unknown model still bills on input');
  PERFORM assert_eq((r.output_micros_per_mtok > 0)::TEXT, 'true', 'and on output');

  -- Same if the reference model itself is missing.
  UPDATE billing_settings SET reference_model = 'model-that-does-not-exist';
  SELECT * INTO r FROM public.bill_rates_for_model('test/cheap');
  PERFORM assert_eq((r.input_micros_per_mtok > 0)::TEXT, 'true',
    'a missing reference model falls back to a floor, not to zero');
  UPDATE billing_settings SET reference_model = orig_reference;

  -- ── The actual point: price stops tracking vendor ─────────────────────────

  u := gen_random_uuid();
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (u, 'models@test.local', NOW());
  SELECT account_id INTO acct FROM account_members WHERE user_id = u LIMIT 1;

  INSERT INTO credit_accounts (account_id, purchased_micros)
  VALUES (acct, 100000000)
  ON CONFLICT (account_id) DO UPDATE SET purchased_micros = 100000000;

  -- Make the cheap model billable at the same TIER as the expensive one, which
  -- is the case that matters: same grade of work, different vendor. It has to
  -- be active for its own cost to count — an inactive model is costed at the
  -- most expensive active row, which is the safe direction to be wrong in.
  UPDATE model_prices SET quality_tier = 'frontier', active = TRUE WHERE model = 'test/cheap';

  PERFORM assert_eq(
    (public.compute_cost_micros('test/cheap', 1000000, 0)
     < public.compute_cost_micros('claude-opus-4-6', 1000000, 0))::TEXT,
    'true', 'an active cheap model is costed at its own price');

  SELECT * INTO chg FROM public.charge_usage(acct, 'claude-opus-4-6', 15000, 1000, 0, 0, 'chat');
  dear_billed := chg.billed_micros; dear_cost := chg.cost_micros;

  SELECT * INTO chg FROM public.charge_usage(acct, 'test/cheap', 15000, 1000, 0, 0, 'chat');
  cheap_billed := chg.billed_micros; cheap_cost := chg.cost_micros;

  PERFORM assert_eq(cheap_billed::TEXT, dear_billed::TEXT,
    'the same turn costs the customer the same on either model');

  PERFORM assert_eq((cheap_cost < dear_cost)::TEXT, 'true',
    'while costing us far less on the cheap one');

  -- And that is where the margin comes from: revenue flat, cost down.
  PERFORM assert_eq(
    ((cheap_billed - cheap_cost) > (dear_billed - dear_cost))::TEXT, 'true',
    'routing to the cheaper model widens margin instead of cutting price');

  UPDATE model_prices SET quality_tier = 'fast' WHERE model = 'test/cheap';

  -- ── Charging details ──────────────────────────────────────────────────────

  -- Cache traffic bills at the input rate rather than vanishing.
  SELECT * INTO chg FROM public.charge_usage(acct, 'claude-opus-4-6', 0, 0, 10000, 10000, 'chat');
  PERFORM assert_eq(chg.billed_micros::TEXT, '130000',
    'cache reads and writes bill at the input rate');

  -- A single token is not free.
  SELECT * INTO chg FROM public.charge_usage(acct, 'claude-opus-4-6', 1, 0, 0, 0, 'chat');
  PERFORM assert_eq((chg.billed_micros >= 1)::TEXT, 'true',
    'a tiny call still costs at least one micro');

  -- Nothing used, nothing charged, and no ledger noise.
  SELECT COUNT(*) INTO n FROM credit_ledger WHERE account_id = acct;
  SELECT * INTO chg FROM public.charge_usage(acct, 'claude-opus-4-6', 0, 0, 0, 0, 'chat');
  PERFORM assert_eq(chg.billed_micros::TEXT, '0', 'a zero-token call charges nothing');
  PERFORM assert_eq((SELECT COUNT(*) FROM credit_ledger WHERE account_id = acct)::TEXT,
    n::TEXT, 'and writes no ledger row');

  -- Our cost is still recorded on every consumption row, or margin reporting
  -- becomes fiction the moment we stop billing from cost.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM credit_ledger
      WHERE account_id = acct AND kind = 'consumption' AND cost_micros IS NULL),
    '0', 'every consumption row still records what it cost us');

  -- ── model_for_surface ─────────────────────────────────────────────────────

  UPDATE billing_settings SET chat_model = NULL, agent_model = NULL;
  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.model_for_surface('chat')),
    '0', 'no surface model set means fall back to the old behaviour');

  UPDATE model_prices SET active = TRUE WHERE model = 'test/cheap';
  UPDATE billing_settings SET chat_model = 'test/cheap';

  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.model_for_surface('chat')),
    '0', 'a model on a disabled provider is not offered');

  UPDATE providers SET enabled = TRUE WHERE id = 'openrouter';
  SELECT * INTO r FROM public.model_for_surface('chat');
  PERFORM assert_eq(r.model,       'test/cheap',                  'once the provider is on, the model is returned');
  PERFORM assert_eq(r.adapter,     'openai',                      'with the wire format to speak');
  PERFORM assert_eq(r.base_url,    'https://openrouter.ai/api/v1','the endpoint to speak it to');
  PERFORM assert_eq(r.secret_name, 'OPENROUTER_API_KEY',          'and the name of the key to read');
  PERFORM assert_eq(r.supports_tools::TEXT, 'true',
    'and whether it can call tools at all, which chat needs');

  UPDATE model_prices SET supports_tools = FALSE WHERE model = 'test/cheap';
  SELECT * INTO r FROM public.model_for_surface('chat');
  PERFORM assert_eq(r.supports_tools::TEXT, 'false',
    'a tool-less model is reported honestly rather than filtered out silently');
  UPDATE model_prices SET supports_tools = TRUE WHERE model = 'test/cheap';

  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.model_for_surface('agent')),
    '0', 'surfaces are set independently');

  UPDATE model_prices SET active = FALSE WHERE model = 'test/cheap';
  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.model_for_surface('chat')),
    '0', 'deactivating a model takes it out of service immediately');

  UPDATE providers SET enabled = FALSE WHERE id = 'openrouter';
  UPDATE billing_settings SET chat_model = NULL;

  -- ── admin_models ──────────────────────────────────────────────────────────

  SELECT * INTO v FROM admin_models WHERE model = 'claude-opus-4-6';
  PERFORM assert_eq(v.bill_rate_source, 'tier', 'the view says where a rate came from');
  PERFORM assert_eq((v.example_billed_micros > v.example_cost_micros)::TEXT, 'true',
    'and shows a margin on the example turn');
  PERFORM assert_eq(v.provider_name, 'Anthropic', 'claude models were backfilled onto anthropic');

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM admin_models WHERE bill_input_micros_per_mtok IS NULL
        OR bill_input_micros_per_mtok = 0),
    '0', 'no model in the registry bills at zero');

  -- ── The seeded OpenAI rows ────────────────────────────────────────────────

  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM model_prices WHERE provider_id = 'openrouter' AND active),
    '0', 'nothing seeded arrives switched on');

  PERFORM assert_eq(
    (SELECT input_micros_per_mtok::TEXT FROM model_prices WHERE model = 'openai/gpt-5.6-luna'),
    '200000', 'luna is priced at $0.20/MTok in, as published');

  PERFORM assert_eq(
    (SELECT (input_micros_per_mtok * 25 = (SELECT input_micros_per_mtok FROM model_prices
        WHERE model = 'claude-opus-4-6'))::TEXT
       FROM model_prices WHERE model = 'openai/gpt-5.6-luna'),
    'true', 'and is 25x cheaper than opus on input — the reason to bother');

  DELETE FROM model_prices WHERE model LIKE 'test/%';
  UPDATE billing_settings SET billing_mode = 'cost_plus', reference_model = orig_reference;

  RAISE NOTICE '';
  RAISE NOTICE 'All model registry tests passed.';
END $$;
