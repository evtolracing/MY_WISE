-- ============================================================
-- MY WISE — GPT-6 Astra, and the long-context pricing tier
-- 20260918040000_long_context_pricing.sql
--
-- Adding Astra is one row. The reason this is a migration and not a row is the
-- second half of its price list.
--
-- THE HAZARD:
--   OpenAI prices Astra at $10/$50 per MTok — until a request exceeds 272K
--   input tokens, at which point the ENTIRE request reprices to $20/$75.
--   Not the excess. The whole thing.
--
--   Every cost function in this codebase assumed one flat rate per model. A
--   300K-token request would therefore have cost us exactly double what we
--   recorded, and — under cost-plus — billed the customer for the half we
--   thought it cost. The margin report would have shown 23% on a turn that
--   made a loss.
--
--   And it fails in the worst possible pattern: invisibly, only on the
--   largest requests, which are the expensive ones, and more often as the
--   product gets more useful. A flat-rate assumption does not announce itself.
--
-- So: tiered rates are a first-class property of a model, and billing derives
-- from measured cost rather than from a reconstructed rate whenever it can.
-- ============================================================

-- ── Tiered rates ─────────────────────────────────────────────────────────────
-- NULL threshold means the model has one price, which is still true of every
-- Anthropic model and of the OpenAI models already seeded.

ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS long_context_threshold INT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS long_input_micros_per_mtok       BIGINT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS long_output_micros_per_mtok      BIGINT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS long_cache_write_micros_per_mtok BIGINT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS long_cache_read_micros_per_mtok  BIGINT;

-- A threshold with no rates behind it would silently keep charging the cheap
-- price, which is the exact bug this migration exists to prevent.
ALTER TABLE model_prices DROP CONSTRAINT IF EXISTS long_context_rates_present;
ALTER TABLE model_prices ADD CONSTRAINT long_context_rates_present CHECK (
  long_context_threshold IS NULL
  OR (long_input_micros_per_mtok IS NOT NULL AND long_output_micros_per_mtok IS NOT NULL)
);

-- ── GPT-6 Astra ──────────────────────────────────────────────────────────────
-- OpenAI's published Standard API rates, verified 2026-09-18:
--
--                     short context      long context (>272K input)
--   input                 $10.00              $20.00
--   cached input           $1.00               $2.00
--   cache writes          $12.50              $25.00
--   output                $50.00              $75.00
--
-- Frontier tier, and the most expensive model in the registry by some way:
-- $50/MTok output is twice Opus 5's $25, and at long context it is three
-- times. Worth knowing before pointing a surface at it.
--
-- provider_id is 'openai-responses', not 'openai': this model rejects
-- function tools on /v1/chat/completions outright, and both chat and agents
-- require tools. See _shared/providers/openai-responses.ts.

INSERT INTO model_prices
  (model, display_name, provider_id, quality_tier, active, price_verified,
   supports_tools, context_window,
   input_micros_per_mtok, output_micros_per_mtok,
   cache_write_micros_per_mtok, cache_read_micros_per_mtok,
   long_context_threshold,
   long_input_micros_per_mtok, long_output_micros_per_mtok,
   long_cache_write_micros_per_mtok, long_cache_read_micros_per_mtok)
VALUES
  ('gpt-6-astra', 'GPT-6 Astra', 'openai-responses', 'frontier', TRUE, TRUE,
   TRUE, 400000,
   10000000, 50000000,
   12500000, 1000000,
   272000,
   20000000, 75000000,
   25000000, 2000000)
ON CONFLICT (model) DO UPDATE SET
  display_name                     = EXCLUDED.display_name,
  provider_id                      = EXCLUDED.provider_id,
  quality_tier                     = EXCLUDED.quality_tier,
  active                           = EXCLUDED.active,
  price_verified                   = TRUE,
  supports_tools                   = TRUE,
  context_window                   = EXCLUDED.context_window,
  input_micros_per_mtok            = EXCLUDED.input_micros_per_mtok,
  output_micros_per_mtok           = EXCLUDED.output_micros_per_mtok,
  cache_write_micros_per_mtok      = EXCLUDED.cache_write_micros_per_mtok,
  cache_read_micros_per_mtok       = EXCLUDED.cache_read_micros_per_mtok,
  long_context_threshold           = EXCLUDED.long_context_threshold,
  long_input_micros_per_mtok       = EXCLUDED.long_input_micros_per_mtok,
  long_output_micros_per_mtok      = EXCLUDED.long_output_micros_per_mtok,
  long_cache_write_micros_per_mtok = EXCLUDED.long_cache_write_micros_per_mtok,
  long_cache_read_micros_per_mtok  = EXCLUDED.long_cache_read_micros_per_mtok;

-- ── Cost, with the tier applied ──────────────────────────────────────────────
--
-- Two decisions worth stating, because both are places to get it wrong:
--
-- 1. WHAT COUNTS TOWARD THE THRESHOLD. It is an INPUT-token threshold, and
--    cached-read and cache-write tokens are input tokens — they occupy the
--    context window exactly like fresh ones. Counting only uncached input
--    would let a 500K-token conversation that is 90% cache-hits bill at the
--    short-context rate, which is precisely the case that gets large.
--
-- 2. THE WHOLE REQUEST REPRICES. Output is charged at the long rate too, even
--    though output is not what crossed the line. That is how OpenAI bills it,
--    so that is how we must record it.

CREATE OR REPLACE FUNCTION public.compute_cost_micros(
  target_model       TEXT,
  input_tokens       BIGINT,
  output_tokens      BIGINT,
  cache_write_tokens BIGINT DEFAULT 0,
  cache_read_tokens  BIGINT DEFAULT 0
)
RETURNS BIGINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p         model_prices%ROWTYPE;
  ctx       BIGINT;
  r_in      BIGINT;
  r_out     BIGINT;
  r_cwrite  BIGINT;
  r_cread   BIGINT;
BEGIN
  p := public.price_for_model(target_model);

  -- Everything that occupies the context window.
  ctx := COALESCE(input_tokens, 0)
       + COALESCE(cache_write_tokens, 0)
       + COALESCE(cache_read_tokens, 0);

  IF p.long_context_threshold IS NOT NULL AND ctx > p.long_context_threshold THEN
    r_in     := p.long_input_micros_per_mtok;
    r_out    := p.long_output_micros_per_mtok;
    -- Cache rates fall back to the long INPUT rate rather than to the short
    -- cache rate: a missing figure must never make a long request cheaper
    -- than the tier it is in.
    r_cwrite := COALESCE(p.long_cache_write_micros_per_mtok, r_in);
    r_cread  := COALESCE(p.long_cache_read_micros_per_mtok,  r_in);
  ELSE
    r_in     := p.input_micros_per_mtok;
    r_out    := p.output_micros_per_mtok;
    r_cwrite := COALESCE(p.cache_write_micros_per_mtok, r_in);
    r_cread  := COALESCE(p.cache_read_micros_per_mtok,  r_in);
  END IF;

  -- Integer maths throughout. Prices are micros per MILLION tokens, so
  -- tokens × price / 1e6 lands back in micros. ROUND, not truncate: truncating
  -- every call silently gives away fractions of a cent at scale.
  RETURN
      ROUND(COALESCE(input_tokens, 0)       * r_in     / 1000000.0)
    + ROUND(COALESCE(output_tokens, 0)      * r_out    / 1000000.0)
    + ROUND(COALESCE(cache_write_tokens, 0) * r_cwrite / 1000000.0)
    + ROUND(COALESCE(cache_read_tokens, 0)  * r_cread  / 1000000.0);
END;
$$;

-- ── Billing derives from measured cost where it can ──────────────────────────
--
-- charge_usage used to rebuild what the customer owed by multiplying tokens by
-- a rate. For a flat-priced model that is the same number as cost × markup.
-- For a tiered model it is not, and the difference is exactly the money lost
-- on the largest requests.
--
-- Under cost_plus the honest definition was always "what it cost us, plus the
-- markup" — so use that directly and let compute_cost_micros own every pricing
-- rule, including any tier added later. One place to be right.
--
-- Normalised mode keeps its vendor-independent rate, because that is its whole
-- purpose, but gains a floor: never bill below what the call cost. Without it,
-- a long-context request on a tiered model bills a flat rate against a doubled
-- cost, and the "margin" is negative.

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
  mode       TEXT;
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

  -- What it actually cost us, tier included.
  cost := public.compute_cost_micros(target_model, input_tokens, output_tokens,
                                     cache_write_tokens, cache_read_tokens);

  markup := public.markup_for_account(target_account);
  SELECT billing_mode INTO mode FROM billing_settings WHERE id;

  IF COALESCE(mode, 'cost_plus') = 'cost_plus' THEN
    -- Cost plus the markup, by definition. Immune to any future tier.
    billed := public.apply_markup(cost, markup);
  ELSE
    SELECT * INTO rates FROM public.bill_rates_for_model(target_model, markup);

    billed :=
        ROUND(COALESCE(input_tokens, 0)  * rates.input_micros_per_mtok  / 1000000.0)
      + ROUND(COALESCE(output_tokens, 0) * rates.output_micros_per_mtok / 1000000.0)
      -- Cache traffic bills at the input rate. Cache economics are ours to
      -- optimise; the customer should not need a lecture on prompt caching to
      -- understand their bill.
      + ROUND(COALESCE(cache_write_tokens, 0) * rates.input_micros_per_mtok / 1000000.0)
      + ROUND(COALESCE(cache_read_tokens, 0)  * rates.input_micros_per_mtok / 1000000.0);

    -- The floor. A normalised price is a promise about predictability, not a
    -- promise to sell at a loss.
    billed := GREATEST(billed, cost);
  END IF;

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

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.charge_usage(UUID, TEXT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT) FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.compute_cost_micros(TEXT, BIGINT, BIGINT, BIGINT, BIGINT) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.charge_usage(UUID, TEXT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT) TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.compute_cost_micros(TEXT, BIGINT, BIGINT, BIGINT, BIGINT) TO service_role';
  END IF;
END $$;

-- ── Show the tier in the admin view ──────────────────────────────────────────
-- A model whose price doubles past a threshold should say so where someone
-- chooses models, not only in a migration comment.

DROP VIEW IF EXISTS admin_models;

CREATE VIEW admin_models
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
  mp.price_verified,
  mp.retired_at,
  mp.unavailable_since,
  mp.last_error,
  mp.last_ok_at,
  CASE
    WHEN mp.retired_at IS NOT NULL AND mp.retired_at <= CURRENT_DATE THEN 'retired'
    WHEN mp.unavailable_since IS NOT NULL                            THEN 'unavailable'
    WHEN NOT mp.price_verified                                       THEN 'unverified'
    WHEN NOT COALESCE(p.enabled, FALSE)                              THEN 'provider_off'
    WHEN mp.active                                                   THEN 'live'
    ELSE 'off'
  END AS status,
  mp.input_micros_per_mtok,
  mp.output_micros_per_mtok,
  mp.long_context_threshold,
  mp.long_input_micros_per_mtok,
  mp.long_output_micros_per_mtok,
  r.input_micros_per_mtok  AS bill_input_micros_per_mtok,
  r.output_micros_per_mtok AS bill_output_micros_per_mtok,
  r.source                 AS bill_rate_source,
  (ROUND(15000 * r.input_micros_per_mtok  / 1000000.0)
 + ROUND( 1000 * r.output_micros_per_mtok / 1000000.0))::BIGINT AS example_billed_micros,
  public.compute_cost_micros(mp.model, 15000, 1000)               AS example_cost_micros,
  -- The same turn, but long enough to cross the threshold. NULL for a
  -- flat-priced model, which is most of them.
  CASE WHEN mp.long_context_threshold IS NULL THEN NULL
       ELSE public.compute_cost_micros(mp.model, mp.long_context_threshold + 1000, 1000)
  END AS example_long_cost_micros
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
