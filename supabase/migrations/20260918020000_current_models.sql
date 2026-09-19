-- ============================================================
-- MY WISE — current model IDs, and a guard so this cannot happen again
-- 20260918020000_current_models.sql
--
-- THE BUG THIS FIXES:
--   claude-sonnet-4-20250514 was RETIRED by Anthropic on 2026-06-15. It is the
--   model the free plan has been asking for ever since, so every free-plan
--   chat has answered with a 500 carrying a raw 404 from the API. Three months
--   of it. Nothing in the system noticed, because nothing was watching: the ID
--   was a string constant in one file and a row in another, and a string
--   constant does not expire.
--
--   Retirements are published in advance and are not rare. So the fix is not
--   only "put the right string in" — it is to make a dead model a state the
--   system can be in, notice, and recover from:
--
--     * retired_at        — a date the provider published. Set it and the
--                           model can never be switched on again.
--     * unavailable_since — what we learned the hard way, from a real 404.
--                           Set automatically, clears when it works again.
--     * last_error        — what the provider actually said, so the admin
--                           panel can show a reason rather than a red dot.
--
--   Paired with the fallback in _shared/providers/fallback.ts, the same
--   situation now produces: the user gets an answer from a working model, the
--   dead model takes itself out of service, and the Models tab says why.
-- ============================================================

-- ── Retirement state ─────────────────────────────────────────────────────────

-- Published by the provider. A hard stop: a retired model cannot be activated.
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS retired_at DATE;

-- Discovered at runtime. Softer: it means the last real call failed in a way
-- that suggests the model is gone. Cleared by a successful call.
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS unavailable_since TIMESTAMPTZ;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE model_prices ADD COLUMN IF NOT EXISTS last_ok_at TIMESTAMPTZ;

-- ── Current Anthropic models ─────────────────────────────────────────────────
-- Prices and IDs from the published model list on 2026-09-18.
--
--   claude-opus-5               $5.00 / $25.00   frontier
--   claude-sonnet-5             $2.00 / $10.00   standard
--   claude-haiku-4-5-20251001   $1.00 /  $5.00   fast
--
-- Cache rates follow Anthropic's usual multipliers: writes at 1.25x input,
-- reads at 0.1x input.

INSERT INTO model_prices
  (model, display_name, provider_id, quality_tier, active, price_verified,
   supports_tools, context_window,
   input_micros_per_mtok, output_micros_per_mtok,
   cache_write_micros_per_mtok, cache_read_micros_per_mtok)
VALUES
  ('claude-opus-5', 'Claude Opus 5', 'anthropic', 'frontier', TRUE, TRUE,
   TRUE, 1000000, 5000000, 25000000, 6250000, 500000),

  ('claude-sonnet-5', 'Claude Sonnet 5', 'anthropic', 'standard', TRUE, TRUE,
   TRUE, 1000000, 2000000, 10000000, 2500000, 200000),

  ('claude-haiku-4-5-20251001', 'Claude Haiku 4.5', 'anthropic', 'fast', TRUE, TRUE,
   TRUE, 200000, 1000000, 5000000, 1250000, 100000)
ON CONFLICT (model) DO UPDATE SET
  display_name                = EXCLUDED.display_name,
  provider_id                 = EXCLUDED.provider_id,
  quality_tier                = EXCLUDED.quality_tier,
  price_verified              = TRUE,
  supports_tools              = TRUE,
  context_window              = EXCLUDED.context_window,
  input_micros_per_mtok       = EXCLUDED.input_micros_per_mtok,
  output_micros_per_mtok      = EXCLUDED.output_micros_per_mtok,
  cache_write_micros_per_mtok = EXCLUDED.cache_write_micros_per_mtok,
  cache_read_micros_per_mtok  = EXCLUDED.cache_read_micros_per_mtok;

-- ── Mark what is actually dead ───────────────────────────────────────────────
-- Retired 2026-06-15. Deactivated here rather than deleted: the credit ledger
-- references it by name on every historical row, and a margin report for June
-- still needs to know what Sonnet 4 cost.

UPDATE model_prices
   SET active     = FALSE,
       retired_at = DATE '2026-06-15',
       last_error = 'Retired by Anthropic on 2026-06-15. Replaced by claude-sonnet-5.'
 WHERE model = 'claude-sonnet-4-20250514';

-- Opus 4.6 is still served (tentative retirement not before 2027-02-05), so it
-- stays active. Recording the date means the guard below will start refusing it
-- on the day, instead of a user finding out.
UPDATE model_prices
   SET retired_at = DATE '2027-02-05'
 WHERE model = 'claude-opus-4-6' AND retired_at IS NULL;

-- ── The reference model ──────────────────────────────────────────────────────
-- Opus 5 is the same $5/$25 as Opus 4.6, so every inherited bill rate under
-- normalised billing is unchanged by this move. Deliberate: fixing a dead
-- model ID should not reprice anyone.

UPDATE billing_settings
   SET reference_model = 'claude-opus-5'
 WHERE reference_model = 'claude-opus-4-6';

-- A surface pinned to the retired model would keep failing. Unpin it.
UPDATE billing_settings
   SET chat_model = NULL
 WHERE chat_model = 'claude-sonnet-4-20250514';
UPDATE billing_settings
   SET agent_model = NULL
 WHERE agent_model = 'claude-sonnet-4-20250514';

-- ── The guard ────────────────────────────────────────────────────────────────
-- Replaces the verified-price trigger from the previous migration and adds
-- retirement to it. Both conditions are about the same thing: a model may only
-- be in service if we have current, checked information about it.

CREATE OR REPLACE FUNCTION public.enforce_verified_price()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.active THEN
    IF NOT NEW.price_verified THEN
      RAISE EXCEPTION 'Check % against the provider price list before enabling it', NEW.model
        USING HINT = 'price_unverified';
    END IF;

    -- A date in the past means the provider has already switched it off. No
    -- amount of wanting it back will make the API answer.
    IF NEW.retired_at IS NOT NULL AND NEW.retired_at <= CURRENT_DATE THEN
      RAISE EXCEPTION '% was retired by its provider on %', NEW.model, NEW.retired_at
        USING HINT = 'model_retired';
    END IF;
  END IF;

  -- Activating a model is a statement that you believe it works, so it clears
  -- a previous runtime failure. If it is still dead, the next call re-marks it.
  IF NEW.active AND NOT COALESCE(OLD.active, FALSE) THEN
    NEW.unavailable_since := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- ── Runtime quarantine ───────────────────────────────────────────────────────
-- Called by the edge functions when a provider says a model does not exist.
-- Takes it out of service immediately so the next user does not hit the same
-- wall, and leaves the reason where an admin will see it.
--
-- Deliberately narrow: only the caller decides this is a not-found, and only a
-- not-found should land here. A rate limit or an outage is temporary and must
-- NOT deactivate anything.

CREATE OR REPLACE FUNCTION public.mark_model_unavailable(
  target_model TEXT,
  reason       TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE model_prices
     SET active            = FALSE,
         unavailable_since = COALESCE(unavailable_since, NOW()),
         last_error        = LEFT(COALESCE(reason, 'Provider reported this model does not exist.'), 500)
   WHERE model = target_model;

  -- Stop pointing a surface at it, or every request keeps resolving to a model
  -- that is known not to work.
  UPDATE billing_settings SET chat_model  = NULL WHERE chat_model  = target_model;
  UPDATE billing_settings SET agent_model = NULL WHERE agent_model = target_model;
END;
$$;

/** The opposite: a call succeeded, so clear the doubt. */
CREATE OR REPLACE FUNCTION public.mark_model_ok(target_model TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE model_prices
     SET last_ok_at        = NOW(),
         unavailable_since = NULL,
         last_error        = NULL
   WHERE model = target_model
     AND (unavailable_since IS NOT NULL OR last_ok_at IS NULL
          OR last_ok_at < NOW() - INTERVAL '1 hour');
END;
$$;

-- ── model_for_surface: never hand back a model we know is dead ───────────────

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
    AND p.enabled
    AND mp.unavailable_since IS NULL
    AND (mp.retired_at IS NULL OR mp.retired_at > CURRENT_DATE);
END;
$$;

-- ── The registry's default model, for code that needs one ────────────────────
-- The fallback target when a configured model turns out to be gone. Picked
-- from the table rather than hardcoded, so the next retirement is a row edit
-- rather than a deploy — which is the whole lesson of this migration.

CREATE OR REPLACE FUNCTION public.default_model(tier TEXT DEFAULT 'frontier')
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
     AND p.id = 'anthropic'
     AND mp.supports_tools
     AND mp.unavailable_since IS NULL
     AND (mp.retired_at IS NULL OR mp.retired_at > CURRENT_DATE)
   -- Prefer the requested tier, then anything that works, cheapest first: a
   -- fallback is for keeping the lights on, not for spending more.
   ORDER BY (mp.quality_tier = tier) DESC, mp.output_micros_per_mtok ASC
   LIMIT 1;
$$;

-- ── Surface it in the admin view ─────────────────────────────────────────────

-- Dropped rather than replaced: CREATE OR REPLACE VIEW cannot insert a column
-- in the middle, and the new status fields belong next to the ones they
-- qualify rather than bolted on the end.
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
  -- One field the UI can branch on, rather than re-deriving the rules.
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
  r.input_micros_per_mtok  AS bill_input_micros_per_mtok,
  r.output_micros_per_mtok AS bill_output_micros_per_mtok,
  r.source                 AS bill_rate_source,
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
