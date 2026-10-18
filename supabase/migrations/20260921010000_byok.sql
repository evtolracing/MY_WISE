-- ============================================================
-- MY WISE — Bring your own key
-- 20260921010000_byok.sql
--
-- A plan whose AI runs on the customer's own provider account, and the place
-- their keys live.
--
--   PLAN       'byok'. Off the Free → Pro ladder on purpose: it is not "more"
--              of anything, it is a different arrangement. We charge for the
--              app; the customer pays their provider directly for inference.
--              So it is not metered, has no credit balance and never calls
--              charge_usage — there is nothing to bill.
--
--   KEYS       byok_keys, one per provider per account. The key is ENCRYPTED
--              by the edge function (AES-256-GCM, bound to account and
--              provider) before it reaches this table. The database never
--              sees a plaintext key and the browser can never read one back:
--              both tables are closed to every browser role, and the only way
--              in or out is the byok-keys function.
--
--   SELECTION  byok_selection, which key and model answers chat and which
--              runs agents. Agents fall back to the chat choice.
--
-- A BYOK account with no usable key gets an error telling it to add one. It
-- NEVER falls through to the platform's own key — that would be free
-- inference for the one plan that is not paying for any.
-- ============================================================

-- ── The plan ─────────────────────────────────────────────────────────────────

ALTER TABLE entitlements  DROP CONSTRAINT IF EXISTS entitlements_plan_check;
ALTER TABLE entitlements  ADD  CONSTRAINT entitlements_plan_check
  CHECK (plan IN ('free','plus','pro','pro_unlimited','byok'));

ALTER TABLE admin_grants  DROP CONSTRAINT IF EXISTS admin_grants_plan_check;
ALTER TABLE admin_grants  ADD  CONSTRAINT admin_grants_plan_check
  CHECK (plan IN ('free','plus','pro','pro_unlimited','byok'));

ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_plan_check;
ALTER TABLE subscriptions ADD  CONSTRAINT subscriptions_plan_check
  CHECK (plan IN ('plus','pro','pro_unlimited','byok'));

-- plan_limits() is the whole ladder in one function, so adding a plan means
-- restating it. The four existing branches are unchanged from
-- 20260918050000_plus_plan.sql.
CREATE OR REPLACE FUNCTION public.plan_limits(p TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s billing_settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM billing_settings WHERE id;

  IF p = 'pro_unlimited' THEN
    RETURN jsonb_build_object(
      'chat_messages_per_month',    NULL,
      'agents_max',                 50,
      'agent_runs_per_day',         NULL,
      'document_imports_per_month', NULL,
      'google_calendar_sync',       TRUE,
      'webhooks',                   TRUE,
      'analytics_history_days',     NULL,
      'model_tier',                 'premium',
      'metered',                    TRUE,
      'may_purchase_credits',       TRUE,
      'monthly_credit_micros',      COALESCE(s.unlimited_allowance_micros, 24000000),
      'spend_cap_micros',           COALESCE(s.default_spend_cap_micros, 50000000)
    );

  ELSIF p = 'pro' THEN
    RETURN jsonb_build_object(
      'chat_messages_per_month',    500,
      'agents_max',                 10,
      'agent_runs_per_day',         100,
      'document_imports_per_month', 100,
      'google_calendar_sync',       TRUE,
      'webhooks',                   TRUE,
      'analytics_history_days',     NULL,
      'model_tier',                 'premium',
      'metered',                    FALSE,
      'may_purchase_credits',       FALSE,
      'monthly_credit_micros',      COALESCE(s.pro_allowance_micros, 12000000),
      'spend_cap_micros',           NULL
    );

  ELSIF p = 'plus' THEN
    RETURN jsonb_build_object(
      'chat_messages_per_month',    150,
      'agents_max',                 3,
      'agent_runs_per_day',         30,
      'document_imports_per_month', 25,
      'google_calendar_sync',       TRUE,
      'webhooks',                   FALSE,
      'analytics_history_days',     180,
      'model_tier',                 'standard',
      'metered',                    FALSE,
      'may_purchase_credits',       TRUE,
      'monthly_credit_micros',      COALESCE(s.plus_allowance_micros, 6000000),
      'spend_cap_micros',           COALESCE(s.default_spend_cap_micros, 50000000)
    );

  ELSIF p = 'byok' THEN
    RETURN jsonb_build_object(
      -- Messages and agent runs are not capped here: every one is paid for by
      -- the customer's own provider account, not by us.
      'chat_messages_per_month',    NULL,
      'agents_max',                 10,
      'agent_runs_per_day',         NULL,
      -- The exception. Document import embeds text with OUR embedding key, so
      -- it keeps a ceiling.
      'document_imports_per_month', 25,
      'google_calendar_sync',       TRUE,
      'webhooks',                   TRUE,
      'analytics_history_days',     NULL,
      -- Only the fallback label. Which model actually answers is whatever the
      -- customer selected on their own key.
      'model_tier',                 'economy',
      'metered',                    FALSE,
      'may_purchase_credits',       FALSE,
      'monthly_credit_micros',      0,
      'spend_cap_micros',           NULL,
      'byok',                       TRUE
    );

  ELSE
    RETURN jsonb_build_object(
      'chat_messages_per_month',    25,
      'agents_max',                 0,
      'agent_runs_per_day',         0,
      'document_imports_per_month', 3,
      'google_calendar_sync',       FALSE,
      'webhooks',                   FALSE,
      'analytics_history_days',     30,
      'model_tier',                 'economy',
      'metered',                    FALSE,
      'may_purchase_credits',       FALSE,
      'monthly_credit_micros',      0,
      'spend_cap_micros',           NULL
    );
  END IF;
END;
$$;

-- Knowledge-base ceilings. Import embeds text on our key, so BYOK sits with
-- Plus rather than with the one-source Free default it would otherwise fall to.
CREATE OR REPLACE FUNCTION public.knowledge_limit(p TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p
    WHEN 'pro_unlimited' THEN 50
    WHEN 'pro'           THEN 20
    WHEN 'plus'          THEN 5
    WHEN 'byok'          THEN 5
    ELSE 1
  END;
$$;

CREATE OR REPLACE FUNCTION public.knowledge_file_limit(p TEXT)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p
    WHEN 'pro_unlimited' THEN 104857600::BIGINT
    WHEN 'pro'           THEN  52428800::BIGINT
    WHEN 'plus'          THEN  20971520::BIGINT
    WHEN 'byok'          THEN  20971520::BIGINT
    ELSE                        8388608::BIGINT
  END;
$$;

-- ── Keys ─────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS byok_keys (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider         TEXT NOT NULL CHECK (provider ~ '^[a-z][a-z0-9-]{1,31}$'),
  adapter          TEXT NOT NULL CHECK (adapter IN ('anthropic','openai','openai-responses')),
  base_url         TEXT NOT NULL CHECK (base_url ~ '^https://'),
  label            TEXT CHECK (label IS NULL OR char_length(label) <= 80),
  -- base64(iv || ciphertext). Never a plaintext key; see the edge function.
  key_ciphertext   TEXT NOT NULL,
  -- Last four characters, so a person can tell their keys apart.
  key_hint         TEXT NOT NULL CHECK (char_length(key_hint) <= 8),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','rejected')),
  last_error       TEXT,
  last_verified_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- One key per provider keeps the set finite, which is also the cap on how
  -- many a single account can store.
  UNIQUE (account_id, provider)
);

DROP TRIGGER IF EXISTS set_updated_at ON byok_keys;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON byok_keys
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TABLE IF NOT EXISTS byok_selection (
  account_id   UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  chat_key_id  UUID REFERENCES byok_keys(id) ON DELETE SET NULL,
  chat_model   TEXT CHECK (chat_model  IS NULL OR chat_model  ~ '^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$'),
  agent_key_id UUID REFERENCES byok_keys(id) ON DELETE SET NULL,
  agent_model  TEXT CHECK (agent_model IS NULL OR agent_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$'),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS set_updated_at ON byok_selection;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON byok_selection
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Closed to every browser role. RLS on with no policy denies by default; the
-- REVOKE is the second lock, for the day somebody adds a policy in a hurry.
ALTER TABLE byok_keys      ENABLE ROW LEVEL SECURITY;
ALTER TABLE byok_selection ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON byok_keys, byok_selection FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON byok_keys, byok_selection FROM authenticated';
  END IF;
END $$;

-- ── Which key answers a surface ──────────────────────────────────────────────
-- Agents use their own selection when both halves of it are set, and the chat
-- selection otherwise. Returns nothing — never a platform default — when the
-- account has not chosen.

CREATE OR REPLACE FUNCTION public.byok_resolve(target_account UUID, surface TEXT)
RETURNS TABLE (
  key_id         UUID,
  provider       TEXT,
  adapter        TEXT,
  base_url       TEXT,
  key_ciphertext TEXT,
  model          TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT k.id, k.provider, k.adapter, k.base_url, k.key_ciphertext, pick.model
  FROM byok_selection s
  CROSS JOIN LATERAL (
    SELECT
      CASE WHEN surface = 'agent' AND s.agent_key_id IS NOT NULL AND s.agent_model IS NOT NULL
           THEN s.agent_key_id ELSE s.chat_key_id END AS key_id,
      CASE WHEN surface = 'agent' AND s.agent_key_id IS NOT NULL AND s.agent_model IS NOT NULL
           THEN s.agent_model  ELSE s.chat_model  END AS model
  ) pick
  JOIN byok_keys k ON k.id = pick.key_id AND k.account_id = s.account_id
  WHERE s.account_id = target_account
    AND pick.model IS NOT NULL;
$$;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.byok_resolve(UUID, TEXT) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.byok_resolve(UUID, TEXT) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.byok_resolve(UUID, TEXT) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.byok_resolve(UUID, TEXT) TO service_role';
  END IF;
END $$;
