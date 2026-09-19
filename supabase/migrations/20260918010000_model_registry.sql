-- ============================================================
-- MY WISE — Multi-model, phase 1: registry + normalised credits
-- 20260918010000_model_registry.sql
--
-- TWO CHANGES, and the first one is a pricing decision made in code.
--
-- 1. BILLING BECOMES VENDOR-INDEPENDENT.
--    Until now the customer paid our cost + markup, so routing a turn to a
--    cheaper model cut our revenue as hard as our cost — margin per turn fell
--    by roughly the same percentage as the price. That makes every routing
--    improvement an accidental price cut.
--
--    From here the customer is charged a BILL RATE that belongs to the tier of
--    work, not to the vendor. Our cost is still recorded on every call, so
--    margin is still a query — it just stops being fixed at 30%.
--
-- 2. MODELS BECOME DATA.
--    providers + an extended model_prices, so a new model is a row rather than
--    a deploy. No routing yet: one model per surface, chosen by hand, which is
--    exactly enough to measure what a cheaper model actually costs and how
--    well it actually answers.
-- ============================================================

-- ── Providers ─────────────────────────────────────────────────────────────────
-- adapter says which wire format to speak. Two formats cover the market:
-- Anthropic's own, and the OpenAI chat-completions shape that OpenAI,
-- OpenRouter, DeepSeek, Groq, Together and Mistral all implement.
--
-- The API key is NEVER stored here. secret_name names a Supabase function
-- secret; the edge function reads it from the environment at call time.

CREATE TABLE IF NOT EXISTS providers (
  id           TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  adapter      TEXT NOT NULL CHECK (adapter IN ('anthropic','openai')),
  base_url     TEXT,
  secret_name  TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL DEFAULT FALSE,
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS set_updated_at ON providers;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON providers
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

INSERT INTO providers (id, display_name, adapter, base_url, secret_name, enabled, notes) VALUES
  ('anthropic', 'Anthropic', 'anthropic', 'https://api.anthropic.com',
   'ANTHROPIC_API_KEY', TRUE, 'Direct. The model everything falls back to.'),
  ('openai', 'OpenAI', 'openai', 'https://api.openai.com/v1',
   'OPENAI_API_KEY', FALSE, 'Direct.'),
  ('openrouter', 'OpenRouter', 'openai', 'https://openrouter.ai/api/v1',
   'OPENROUTER_API_KEY', FALSE,
   'One key, many models. Start here to find out which models suit the traffic, then add direct providers for the ones that earn it.')
ON CONFLICT (id) DO NOTHING;

-- ── model_prices becomes a registry ───────────────────────────────────────────

ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS provider_id TEXT REFERENCES providers(id);
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS supports_tools     BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS supports_streaming BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS context_window     INT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS quality_tier       TEXT NOT NULL DEFAULT 'standard'
  CHECK (quality_tier IN ('frontier','standard','fast'));

-- What the CUSTOMER pays, per million tokens. NULL means "inherit the tier
-- rate" — never "free". price_for_model()'s sibling below enforces that.
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS bill_input_micros_per_mtok  BIGINT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS bill_output_micros_per_mtok BIGINT;

-- Set once someone has checked the cost against the provider's own price list.
-- A model cannot be switched on until this is true, because an unverified cost
-- means every margin figure downstream is fiction.
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS price_verified BOOLEAN NOT NULL DEFAULT FALSE;

-- The rows that were here before this migration were priced from the published
-- list and checked, so they keep their status.
UPDATE model_prices SET price_verified = TRUE
 WHERE model IN ('claude-opus-4-6', 'claude-sonnet-4-20250514');

CREATE OR REPLACE FUNCTION public.enforce_verified_price()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.active AND NOT NEW.price_verified THEN
    RAISE EXCEPTION 'Check % against the provider price list before enabling it', NEW.model
      USING HINT = 'price_unverified';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_verified_price ON model_prices;
CREATE TRIGGER enforce_verified_price
  BEFORE INSERT OR UPDATE ON model_prices
  FOR EACH ROW EXECUTE FUNCTION public.enforce_verified_price();

UPDATE model_prices SET provider_id = 'anthropic'
 WHERE provider_id IS NULL AND model LIKE 'claude-%';

UPDATE model_prices SET quality_tier = 'frontier'
 WHERE model LIKE '%opus%' AND quality_tier = 'standard';

-- ── Billing mode ──────────────────────────────────────────────────────────────

ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS billing_mode TEXT NOT NULL DEFAULT 'cost_plus'
  CHECK (billing_mode IN ('cost_plus','normalized'));

-- The model whose cost-plus price defines the frontier bill rate, so there is
-- always a sane number to inherit even for a model added five minutes ago.
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS reference_model TEXT NOT NULL DEFAULT 'claude-opus-4-6';

-- Phase 1 has no router. These are the hand-set model per surface; NULL falls
-- back to the entitlement's model tier, i.e. today's behaviour.
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS chat_model  TEXT;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS agent_model TEXT;

-- Tier multipliers against the frontier rate. A 'fast' model bills less than a
-- frontier one — the customer is buying a cheaper grade of work, not a cheaper
-- vendor — but it is still vendor-independent.
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS tier_multipliers JSONB NOT NULL
  DEFAULT '{"frontier": 1.0, "standard": 0.45, "fast": 0.2}'::JSONB;

-- ── What the customer is charged for a model ──────────────────────────────────
-- Returns micros per MTok for input and output. Three layers, in order:
--   1. the model's own explicit bill rates
--   2. the reference model's cost-plus rate, scaled by this model's tier
--   3. a conservative floor
-- Layer 3 exists because "a model with no price is free" is how you give away
-- inference to everyone the moment someone adds a row and forgets a field.

-- override_markup is the per-account rate an admin has set. It replaces the
-- global markup in BOTH modes, so an account put on 0% is still on 0% after
-- this migration — normalising the price across vendors must not quietly undo
-- a deal someone was given.
DROP FUNCTION IF EXISTS public.bill_rates_for_model(TEXT);

CREATE OR REPLACE FUNCTION public.bill_rates_for_model(
  target_model    TEXT,
  override_markup NUMERIC DEFAULT NULL
)
RETURNS TABLE (input_micros_per_mtok BIGINT, output_micros_per_mtok BIGINT, source TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s        billing_settings%ROWTYPE;
  m        model_prices%ROWTYPE;
  ref      model_prices%ROWTYPE;
  markup   NUMERIC;
  mult     NUMERIC;
  ref_in   BIGINT;
  ref_out  BIGINT;
BEGIN
  SELECT * INTO s FROM billing_settings WHERE id;
  SELECT * INTO m FROM model_prices WHERE model = target_model;

  -- Cost-plus keeps the old behaviour exactly: bill = our cost x (1 + markup).
  IF COALESCE(s.billing_mode, 'cost_plus') = 'cost_plus' THEN
    m := public.price_for_model(target_model);
    markup := COALESCE(override_markup, s.markup_pct, 30) / 100.0;
    RETURN QUERY SELECT
      CEIL(m.input_micros_per_mtok  * (1 + markup))::BIGINT,
      CEIL(m.output_micros_per_mtok * (1 + markup))::BIGINT,
      'cost_plus'::TEXT;
    RETURN;
  END IF;

  -- 1. An explicit rate on the model always wins.
  IF m.bill_input_micros_per_mtok IS NOT NULL
     AND m.bill_output_micros_per_mtok IS NOT NULL THEN
    RETURN QUERY SELECT
      m.bill_input_micros_per_mtok,
      m.bill_output_micros_per_mtok,
      'explicit'::TEXT;
    RETURN;
  END IF;

  -- 2. Inherit from the reference model, scaled by tier.
  SELECT * INTO ref FROM model_prices WHERE model = s.reference_model;
  markup := COALESCE(override_markup, s.markup_pct, 30) / 100.0;

  IF ref.model IS NOT NULL THEN
    ref_in  := CEIL(ref.input_micros_per_mtok  * (1 + markup))::BIGINT;
    ref_out := CEIL(ref.output_micros_per_mtok * (1 + markup))::BIGINT;
  ELSE
    -- No reference row. Fall back to frontier-ish numbers rather than zero.
    ref_in  := 6500000;    -- $6.50 / MTok
    ref_out := 32500000;   -- $32.50 / MTok
    RAISE WARNING 'reference model % missing from model_prices', s.reference_model;
  END IF;

  mult := COALESCE((s.tier_multipliers ->> COALESCE(m.quality_tier, 'standard'))::NUMERIC, 1.0);

  RETURN QUERY SELECT
    GREATEST(CEIL(ref_in  * mult)::BIGINT, 1::BIGINT),
    GREATEST(CEIL(ref_out * mult)::BIGINT, 1::BIGINT),
    'tier'::TEXT;
END;
$$;

-- ── Charging, rewritten around bill rates ─────────────────────────────────────
-- Same signature, same ledger, same draw order. The only change is how the
-- billed amount is derived: from what this grade of work is worth, not from
-- what the vendor happened to charge us for it.

CREATE OR REPLACE FUNCTION public.charge_usage(
  target_account     UUID,
  target_model       TEXT,
  input_tokens       BIGINT,
  output_tokens      BIGINT,
  cache_write_tokens BIGINT DEFAULT 0,
  cache_read_tokens  BIGINT DEFAULT 0,
  feature            TEXT DEFAULT 'chat'
)
RETURNS TABLE (billed_micros BIGINT, cost_micros BIGINT, total_left_micros BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  markup     NUMERIC;
  cost       BIGINT;
  billed     BIGINT;
  rates      RECORD;
  b          RECORD;
  use_allow  BIGINT;
  use_purch  BIGINT;
BEGIN
  IF COALESCE(input_tokens,0) = 0 AND COALESCE(output_tokens,0) = 0
     AND COALESCE(cache_write_tokens,0) = 0 AND COALESCE(cache_read_tokens,0) = 0 THEN
    RETURN QUERY SELECT 0::BIGINT, 0::BIGINT,
      (SELECT cb.total_left_micros FROM public.credit_balance(target_account) cb);
    RETURN;
  END IF;

  -- Our cost: unchanged, still recorded, still the basis for margin.
  cost := public.compute_cost_micros(target_model, input_tokens, output_tokens,
                                     cache_write_tokens, cache_read_tokens);

  -- What the customer pays, at THIS account's rate.
  markup := public.markup_for_account(target_account);
  SELECT * INTO rates FROM public.bill_rates_for_model(target_model, markup);

  billed :=
      ROUND(COALESCE(input_tokens, 0)  * rates.input_micros_per_mtok  / 1000000.0)
    + ROUND(COALESCE(output_tokens, 0) * rates.output_micros_per_mtok / 1000000.0)
    -- Cache traffic bills at the input rate. Cache economics are ours to
    -- optimise; the customer should not need a lecture on prompt caching to
    -- understand their bill.
    + ROUND(COALESCE(cache_write_tokens, 0) * rates.input_micros_per_mtok / 1000000.0)
    + ROUND(COALESCE(cache_read_tokens, 0)  * rates.input_micros_per_mtok / 1000000.0);

  -- Any real usage costs at least one micro. Rounding a tiny call to zero
  -- means a loop of tiny calls is free.
  billed := GREATEST(billed, 1);

  SELECT * INTO b FROM public.credit_balance(target_account);

  use_allow := LEAST(billed, b.allowance_left_micros);
  use_purch := billed - use_allow;

  PERFORM public.record_usage(target_account, 'billed_micros', billed);
  PERFORM public.record_usage(target_account, 'cost_micros',   cost);

  IF use_purch > 0 THEN
    INSERT INTO credit_accounts (account_id, purchased_micros)
    VALUES (target_account, -use_purch)
    ON CONFLICT (account_id) DO UPDATE
      SET purchased_micros = credit_accounts.purchased_micros - use_purch,
          updated_at = NOW();
  END IF;

  INSERT INTO credit_ledger (
    account_id, kind, micros, from_allowance, from_purchased,
    cost_micros, markup_pct, model,
    input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, feature)
  VALUES (
    target_account, 'consumption', -billed, use_allow, use_purch,
    cost, markup, target_model,
    input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, feature);

  RETURN QUERY SELECT billed, cost,
    (SELECT cb.total_left_micros FROM public.credit_balance(target_account) cb);
END;
$$;

-- ── Which model runs a surface ────────────────────────────────────────────────
-- Phase 1: a hand-set choice, not a router. Returns NULL when nothing is set,
-- and the caller falls back to the entitlement's tier as before.

-- supports_tools comes back with the row because chat and the agent runner
-- are useless without tools: they exist to create tasks and read the user's
-- data. A model that cannot call one has to be rejected by the caller rather
-- than discovered when the assistant cheerfully claims it added a task.
DROP FUNCTION IF EXISTS public.model_for_surface(TEXT);

CREATE OR REPLACE FUNCTION public.model_for_surface(surface TEXT)
RETURNS TABLE (model TEXT, provider_id TEXT, adapter TEXT, base_url TEXT,
               secret_name TEXT, supports_tools BOOLEAN)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s      billing_settings%ROWTYPE;
  chosen TEXT;
BEGIN
  SELECT * INTO s FROM billing_settings WHERE id;

  chosen := CASE surface
    WHEN 'chat'  THEN s.chat_model
    WHEN 'agent' THEN s.agent_model
    ELSE NULL
  END;

  IF chosen IS NULL THEN RETURN; END IF;

  RETURN QUERY
  SELECT mp.model, p.id, p.adapter, p.base_url, p.secret_name, mp.supports_tools
  FROM model_prices mp
  JOIN providers p ON p.id = mp.provider_id
  WHERE mp.model = chosen
    AND mp.active
    AND p.enabled;
END;
$$;

-- ── Admin view: cost, price and margin per model ──────────────────────────────

CREATE OR REPLACE VIEW admin_models
WITH (security_invoker = false) AS
SELECT
  mp.model,
  mp.display_name,
  mp.provider_id,
  p.display_name AS provider_name,
  p.adapter,
  p.enabled       AS provider_enabled,
  mp.quality_tier,
  mp.supports_tools,
  mp.context_window,
  mp.active,
  mp.input_micros_per_mtok,
  mp.output_micros_per_mtok,
  r.input_micros_per_mtok  AS bill_input_micros_per_mtok,
  r.output_micros_per_mtok AS bill_output_micros_per_mtok,
  r.source                 AS bill_rate_source,
  -- Margin on a representative turn: 15k in, 1k out.
  (ROUND(15000 * r.input_micros_per_mtok  / 1000000.0)
 + ROUND( 1000 * r.output_micros_per_mtok / 1000000.0))::BIGINT AS example_billed_micros,
  (ROUND(15000 * mp.input_micros_per_mtok  / 1000000.0)
 + ROUND( 1000 * mp.output_micros_per_mtok / 1000000.0))::BIGINT AS example_cost_micros
FROM model_prices mp
LEFT JOIN providers p ON p.id = mp.provider_id
CROSS JOIN LATERAL public.bill_rates_for_model(mp.model) r;

REVOKE ALL ON admin_models FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON admin_models FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON admin_models FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT ON admin_models TO service_role';
  END IF;
END $$;

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- providers names secrets and nothing else, but it is still infrastructure.
-- Admin-only, like model_prices.

ALTER TABLE providers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS providers_admin ON providers;
CREATE POLICY providers_admin ON providers
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── Seed comparison models ────────────────────────────────────────────────────
-- Costs taken from OpenAI's published price list on 2026-09-18 and marked
-- verified. All inactive: turning one on is a deliberate act, and OpenRouter
-- has to be enabled with a key first.
--
-- The interesting one is gpt-5.6-luna. Against Opus 4.6 at $5/$25 it is 25x
-- cheaper on input and 20x on output — the ratio the whole routing idea rests
-- on. Whether it is good enough at this app's traffic is the thing phase 1
-- exists to find out.

INSERT INTO model_prices
  (model, display_name, provider_id, quality_tier, active, price_verified,
   supports_tools, context_window, input_micros_per_mtok, output_micros_per_mtok)
VALUES
  ('openai/gpt-5.6-luna',  'GPT-5.6 Luna',  'openrouter', 'fast',     FALSE, TRUE, TRUE, NULL,  200000,  1200000),
  ('openai/gpt-5.6-terra', 'GPT-5.6 Terra', 'openrouter', 'standard', FALSE, TRUE, TRUE, NULL, 2000000, 12000000),
  ('openai/gpt-5.6-sol',   'GPT-5.6 Sol',   'openrouter', 'frontier', FALSE, TRUE, TRUE, NULL, 4000000, 20000000)
ON CONFLICT (model) DO NOTHING;
