-- ============================================================
-- MY WISE — hardening the retirement fix
-- 20260918030000_hardening.sql
--
-- An adversarial review of the previous migration found four things wrong with
-- it, and one of them made the fix worse than useless: a quarantined model
-- could never be switched back on. Each is fixed below with the reasoning,
-- because "why" is the part that stops it coming back.
-- ============================================================

-- ── 1. A model could be quarantined but never un-quarantined ─────────────────
--
-- The admin panel enables a model with a PostgREST upsert, which sends only
-- the columns it wants to change: INSERT (model, active) ... ON CONFLICT DO
-- UPDATE. Postgres fires BEFORE INSERT triggers on the PROPOSED tuple, before
-- the conflict is resolved — and on that tuple every column the caller omitted
-- takes its DEFAULT. price_verified defaults to FALSE, so the guard rejected
-- the write even though the stored row was verified years ago.
--
-- The effect was one-way: switching a model OFF worked (the proposed row has
-- active = FALSE, so the guard skips), switching it back ON always failed. So
-- mark_model_unavailable() was a trap door. The UI even promised recovery it
-- could not deliver.
--
-- Fixed here rather than only in the caller, because any future caller writing
-- a perfectly ordinary upsert would hit the same wall. When a row already
-- exists, the ON CONFLICT DO UPDATE path fires the BEFORE UPDATE trigger on
-- the MERGED tuple, which enforces the rule properly — so the insert-time
-- check has nothing useful to say and should stand aside.

CREATE OR REPLACE FUNCTION public.enforce_verified_price()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  row_exists BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT TRUE INTO row_exists FROM model_prices WHERE model = NEW.model;
    IF row_exists THEN
      -- An upsert against a row that is already here. Judging the proposed
      -- tuple would judge column defaults the caller never sent; the UPDATE
      -- trigger will see the real merged row in a moment.
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.active THEN
    IF NOT NEW.price_verified THEN
      RAISE EXCEPTION 'Check % against the provider price list before enabling it', NEW.model
        USING HINT = 'price_unverified';
    END IF;

    IF NEW.retired_at IS NOT NULL AND NEW.retired_at <= CURRENT_DATE THEN
      RAISE EXCEPTION '% was retired by its provider on %', NEW.model, NEW.retired_at
        USING HINT = 'model_retired';
    END IF;
  END IF;

  IF NEW.active AND NOT COALESCE(OLD.active, FALSE) THEN
    NEW.unavailable_since := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- ── 2. Deactivating a model silently repriced it ─────────────────────────────
--
-- price_for_model() matched on `model = target AND active`, and on a miss
-- returned the most expensive active row. That rule exists so an UNKNOWN model
-- can never be free — a good rule. But it also caught models we know the price
-- of perfectly well and have merely taken out of service.
--
-- So the moment the retired Sonnet 4 was deactivated, recomputing the cost of
-- any historical call to it returned Opus 5's $5/$25 instead of its own
-- $3/$15: 67% too high. The previous migration's own comment said the row was
-- kept "so a margin report for June still knows what Sonnet 4 cost", and then
-- the lookup ignored it.
--
-- Same bug, more visibly: every inactive row in admin_models showed bill rates
-- derived from Opus, which erased the 25x-cheaper comparison the seeded
-- OpenAI rows exist to make.
--
-- `active` governs whether a model may be SERVED. It was never meant to govern
-- whether we know what it costs.

CREATE OR REPLACE FUNCTION public.price_for_model(target_model TEXT)
RETURNS model_prices
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p model_prices%ROWTYPE;
BEGIN
  -- A price we have, whether or not the model is currently in service.
  SELECT * INTO p FROM model_prices WHERE model = target_model;
  IF FOUND AND p.input_micros_per_mtok IS NOT NULL THEN RETURN p; END IF;

  -- Genuinely unknown. Charge it at the most expensive thing we serve, so an
  -- unpriced model costs us margin, never money.
  SELECT * INTO p FROM model_prices WHERE active
   ORDER BY output_micros_per_mtok DESC LIMIT 1;
  IF FOUND THEN RETURN p; END IF;

  -- An empty table. Still not free.
  p.model                  := target_model;
  p.input_micros_per_mtok  := 15000000;
  p.output_micros_per_mtok := 75000000;
  RETURN p;
END;
$$;

-- ── 3. Is this model one we already know is dead? ────────────────────────────
--
-- The chain of models the edge functions try still began with a hardcoded
-- string from entitlements.ts, and nothing checked it against the registry
-- before sending it to the API. The registry knew the model was retired; the
-- hot path never asked. That is the exact shape of the original incident, so
-- leaving it in place while writing a migration about it would be absurd.

CREATE OR REPLACE FUNCTION public.model_blocked(target_model TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- Unknown models are NOT blocked: the registry is not a whitelist, and a
  -- model nobody has added yet may still be perfectly good. Only a model we
  -- have positive evidence against is refused.
  SELECT COALESCE(
    (SELECT (mp.retired_at IS NOT NULL AND mp.retired_at <= CURRENT_DATE)
         OR mp.unavailable_since IS NOT NULL
       FROM model_prices mp WHERE mp.model = target_model),
    FALSE);
$$;

-- ── 4. These functions were callable by anyone with the anon key ─────────────
--
-- SECURITY DEFINER runs as the owner and bypasses RLS. Postgres grants EXECUTE
-- on new functions to PUBLIC by default, anon and authenticated are members of
-- PUBLIC, and PostgREST publishes every public-schema function as an RPC. The
-- anon key ships inside the frontend bundle.
--
-- So until this migration, anybody could POST to /rest/v1/rpc/ and switch off
-- every model in the product, wiping billing_settings.chat_model on the way
-- out — with no record of what it had been.
--
-- The functions below are infrastructure called by edge functions holding the
-- service-role key. Nothing in a browser has any business calling them. This
-- also covers the billing functions from earlier migrations, which had the
-- same exposure and a worse blast radius: add_credits() could mint credit.

DO $$
DECLARE
  fn TEXT;
  sig TEXT;
BEGIN
  FOR fn, sig IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid)
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         -- This migration's
         'mark_model_unavailable', 'mark_model_ok', 'default_model', 'model_blocked',
         'model_for_surface', 'bill_rates_for_model', 'price_for_model',
         -- Pre-existing, same exposure
         'add_credits', 'charge_usage', 'set_spend_cap', 'record_usage',
         'compute_cost_micros', 'apply_markup', 'markup_for_account',
         'plan_limits', 'sync_stripe_entitlement', 'claim_grant_on_confirm',
         'account_id_for_email'
       )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', fn, sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM anon', fn, sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM authenticated', fn, sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', fn, sig);
    END IF;
  END LOOP;
END $$;

-- The functions a signed-in user legitimately calls about their OWN account
-- keep their grants. effective_entitlement, credit_balance, check_quota and
-- check_credit are all scoped by RLS or by an account the caller belongs to.

-- ── 5. A second fallback tier ────────────────────────────────────────────────
--
-- default_model(tier) preferred the requested tier but could return the same
-- model the caller was already trying, which deduplicates down to a chain of
-- one. For a free-plan user — the population the original incident hit — the
-- plan model and the standard-tier default were both claude-sonnet-5, so the
-- "fallback" had nothing to fall back to.
--
-- This returns the best model that is NOT the one already being tried.

CREATE OR REPLACE FUNCTION public.alternate_model(
  tier    TEXT DEFAULT 'standard',
  exclude TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT mp.model
    FROM model_prices mp
    JOIN providers p ON p.id = mp.provider_id
   WHERE mp.active
     AND p.enabled
     AND mp.supports_tools
     AND mp.unavailable_since IS NULL
     AND (mp.retired_at IS NULL OR mp.retired_at > CURRENT_DATE)
     AND (exclude IS NULL OR mp.model <> exclude)
   ORDER BY (mp.quality_tier = tier) DESC, mp.output_micros_per_mtok ASC
   LIMIT 1;
$$;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.alternate_model(TEXT, TEXT) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.alternate_model(TEXT, TEXT) TO service_role';
  END IF;
END $$;

-- ── 6. A provider's base_url is where an API key gets sent ───────────────────
--
-- secret_name was carefully constrained so a database row could not name an
-- arbitrary environment variable. base_url was left wide open — and base_url
-- is the address the key is sent TO. Half a defence is not one: an admin
-- session, or anything that borrows it, could point a provider at any host and
-- have the key delivered on the next call.
--
-- Plain http is refused outright; a key on an unencrypted connection is a
-- published key.

CREATE OR REPLACE FUNCTION public.enforce_provider_base_url()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.base_url IS NULL THEN RETURN NEW; END IF;

  IF NEW.base_url !~ '^https://' THEN
    RAISE EXCEPTION 'provider base_url must be https'
      USING HINT = 'insecure_base_url';
  END IF;

  -- An allowlist of hosts we actually intend to send credentials to. Adding a
  -- provider means editing this list in a migration, which is a review step
  -- rather than a form field — deliberately.
  IF NEW.base_url !~ '^https://(api\.anthropic\.com|api\.openai\.com|openrouter\.ai|api\.deepseek\.com|api\.groq\.com|api\.together\.xyz|api\.mistral\.ai)(/|$)' THEN
    RAISE EXCEPTION 'provider base_url host % is not on the allowlist', NEW.base_url
      USING HINT = 'base_url_not_allowed';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_provider_base_url ON providers;
CREATE TRIGGER enforce_provider_base_url
  BEFORE INSERT OR UPDATE ON providers
  FOR EACH ROW EXECUTE FUNCTION public.enforce_provider_base_url();
