-- ============================================================
-- MY WISE — Pro Unlimited: metered credits at cost + markup
-- 20260917070000_credits.sql
--
-- THE UNIT. Everything here is an integer count of MICROS: millionths of one
-- US dollar. $1.00 = 1,000,000 micros. Money is never a float anywhere in this
-- system — floating point rounding on a billing ledger produces balances that
-- do not reconcile, and you find out from a customer.
--
-- TWO DIFFERENT NUMBERS, kept deliberately distinct:
--   cost_micros    what Anthropic charges us
--   billed_micros  what the customer is charged = cost × (1 + markup)
-- Both are recorded on every single call, so margin is a query, not a guess.
--
-- DRAW ORDER. A charge consumes the monthly allowance first, then purchased
-- credits. Allowance resets each period; purchased credits never expire.
-- ============================================================

-- ── What Anthropic charges us ─────────────────────────────────────────────────
-- Seeded from the published price list as of 2026-09-17. These are EDITABLE at
-- runtime from the admin panel: when Anthropic changes a price, or you add a
-- model, you change a row here — never a deploy.

CREATE TABLE IF NOT EXISTS model_prices (
  model               TEXT PRIMARY KEY,
  display_name        TEXT,
  -- micros per MILLION tokens. $5/MTok = 5_000_000.
  input_micros_per_mtok        BIGINT NOT NULL,
  output_micros_per_mtok       BIGINT NOT NULL,
  cache_write_micros_per_mtok  BIGINT,
  cache_read_micros_per_mtok   BIGINT,
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS set_updated_at ON model_prices;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON model_prices
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

INSERT INTO model_prices
  (model, display_name, input_micros_per_mtok, output_micros_per_mtok,
   cache_write_micros_per_mtok, cache_read_micros_per_mtok)
VALUES
  ('claude-opus-4-6',            'Claude Opus 4.6', 5000000, 25000000, 6250000,  500000),
  ('claude-sonnet-4-20250514',   'Claude Sonnet 4', 3000000, 15000000, 3750000,  300000)
ON CONFLICT (model) DO NOTHING;

-- A model that is NOT in this table must not be free. Charge it at the most
-- expensive active row, so an un-priced model costs us margin, never money.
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
  SELECT * INTO p FROM model_prices WHERE model = target_model AND active;
  IF FOUND THEN RETURN p; END IF;

  SELECT * INTO p FROM model_prices WHERE active
   ORDER BY output_micros_per_mtok DESC LIMIT 1;
  IF FOUND THEN
    RAISE WARNING 'no price row for model %, falling back to % ', target_model, p.model;
    RETURN p;
  END IF;

  -- Table is empty. Refuse to price at zero.
  p.model := target_model;
  p.input_micros_per_mtok  := 15000000;
  p.output_micros_per_mtok := 75000000;
  p.cache_write_micros_per_mtok := 18750000;
  p.cache_read_micros_per_mtok  := 1500000;
  RAISE WARNING 'model_prices is empty; using conservative fallback for %', target_model;
  RETURN p;
END;
$$;

-- ── Global billing settings ───────────────────────────────────────────────────
-- Single row. markup_pct is the number you asked to be able to change on the
-- fly: 30 means the customer pays our cost + 30%.

CREATE TABLE IF NOT EXISTS billing_settings (
  id                        BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  markup_pct                NUMERIC(6,2) NOT NULL DEFAULT 30.00 CHECK (markup_pct >= 0),
  -- Default hard cap on billed spend per period for metered plans.
  -- The account holder can raise their own; only an admin can lower it.
  default_spend_cap_micros  BIGINT NOT NULL DEFAULT 50000000,   -- $50
  -- Credits included each month, by plan.
  pro_allowance_micros      BIGINT NOT NULL DEFAULT 12000000,   -- $12 of billed value
  unlimited_allowance_micros BIGINT NOT NULL DEFAULT 24000000,  -- 2× Pro
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO billing_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS set_updated_at ON billing_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON billing_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE OR REPLACE FUNCTION public.global_markup_pct()
RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT markup_pct FROM billing_settings WHERE id; $$;

-- Effective markup for an account: its own override, else the global rate.
CREATE OR REPLACE FUNCTION public.markup_for_account(target_account UUID)
RETURNS NUMERIC
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  ent      RECORD;
  override NUMERIC;
BEGIN
  SELECT * INTO ent FROM public.effective_entitlement(target_account);

  IF ent.limits ? 'markup_pct'
     AND jsonb_typeof(ent.limits -> 'markup_pct') = 'number' THEN
    override := (ent.limits ->> 'markup_pct')::NUMERIC;
    IF override >= 0 THEN RETURN override; END IF;
  END IF;

  RETURN public.global_markup_pct();
END;
$$;

-- ── The plan ──────────────────────────────────────────────────────────────────
-- pro_unlimited: costs a little more than Pro, includes 2× the credits, and
-- keeps working past the allowance on purchased credits.

ALTER TABLE entitlements  DROP CONSTRAINT IF EXISTS entitlements_plan_check;
ALTER TABLE entitlements  ADD  CONSTRAINT entitlements_plan_check
  CHECK (plan IN ('free','pro','pro_unlimited'));

ALTER TABLE admin_grants  DROP CONSTRAINT IF EXISTS admin_grants_plan_check;
ALTER TABLE admin_grants  ADD  CONSTRAINT admin_grants_plan_check
  CHECK (plan IN ('free','pro','pro_unlimited'));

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
      'chat_messages_per_month',    NULL,               -- credits are the limit
      'agents_max',                 50,
      'agent_runs_per_day',         NULL,
      'document_imports_per_month', NULL,
      'google_calendar_sync',       TRUE,
      'webhooks',                   TRUE,
      'analytics_history_days',     NULL,
      'model_tier',                 'premium',
      'metered',                    TRUE,               -- may buy and burn credits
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
      'monthly_credit_micros',      COALESCE(s.pro_allowance_micros, 12000000),
      'spend_cap_micros',           NULL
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
      'monthly_credit_micros',      0,
      'spend_cap_micros',           NULL
    );
  END IF;
END;
$$;

-- ── Purchased credit balance ──────────────────────────────────────────────────
-- One row per account. Purchased credits never expire; the monthly allowance
-- is computed from usage, not stored here.

CREATE TABLE IF NOT EXISTS credit_accounts (
  account_id               UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  purchased_micros         BIGINT NOT NULL DEFAULT 0,
  lifetime_purchased_micros BIGINT NOT NULL DEFAULT 0,
  lifetime_granted_micros  BIGINT NOT NULL DEFAULT 0,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every movement, forever. This is the audit trail: if a customer disputes a
-- charge you can show them the exact call, model, tokens, our cost and the
-- markup that was in force at that moment.
CREATE TABLE IF NOT EXISTS credit_ledger (
  id             BIGSERIAL PRIMARY KEY,
  account_id     UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN
                   ('consumption','purchase','grant','refund','adjustment')),
  -- negative for consumption, positive for everything else
  micros         BIGINT NOT NULL,
  from_allowance BIGINT NOT NULL DEFAULT 0,
  from_purchased BIGINT NOT NULL DEFAULT 0,
  cost_micros    BIGINT,
  markup_pct     NUMERIC(6,2),
  model          TEXT,
  input_tokens   BIGINT,
  output_tokens  BIGINT,
  cache_write_tokens BIGINT,
  cache_read_tokens  BIGINT,
  feature        TEXT,
  note           TEXT,
  -- for purchases: the Stripe object, so a replayed webhook cannot double-credit
  external_id    TEXT UNIQUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS credit_ledger_account_idx
  ON credit_ledger(account_id, created_at DESC);

-- ── What a call costs ─────────────────────────────────────────────────────────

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
  p model_prices%ROWTYPE;
BEGIN
  p := public.price_for_model(target_model);

  -- Integer maths throughout. Prices are micros per MILLION tokens, so
  -- tokens × price / 1e6 lands back in micros. ROUND, not truncate: truncating
  -- every call silently gives away fractions of a cent at scale.
  RETURN
      ROUND(COALESCE(input_tokens, 0)       * p.input_micros_per_mtok       / 1000000.0)
    + ROUND(COALESCE(output_tokens, 0)      * p.output_micros_per_mtok      / 1000000.0)
    + ROUND(COALESCE(cache_write_tokens, 0) * COALESCE(p.cache_write_micros_per_mtok, p.input_micros_per_mtok) / 1000000.0)
    + ROUND(COALESCE(cache_read_tokens, 0)  * COALESCE(p.cache_read_micros_per_mtok,  p.input_micros_per_mtok) / 1000000.0);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_markup(cost_micros BIGINT, markup_pct NUMERIC)
RETURNS BIGINT
LANGUAGE sql IMMUTABLE
AS $$ SELECT CEIL(cost_micros * (1 + markup_pct / 100.0))::BIGINT; $$;

-- ── Balance ───────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.credit_balance(target_account UUID)
RETURNS TABLE (
  allowance_micros      BIGINT,
  allowance_used_micros BIGINT,
  allowance_left_micros BIGINT,
  purchased_micros      BIGINT,
  total_left_micros     BIGINT,
  spend_cap_micros      BIGINT,
  metered               BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ent       RECORD;
  allowance BIGINT;
  used      BIGINT;
  purchased BIGINT;
  cap       BIGINT;
BEGIN
  SELECT * INTO ent FROM public.effective_entitlement(target_account);

  allowance := COALESCE((ent.limits ->> 'monthly_credit_micros')::BIGINT, 0);
  used      := public.current_usage(target_account, 'billed_micros');
  purchased := COALESCE(
    (SELECT ca.purchased_micros FROM credit_accounts ca WHERE ca.account_id = target_account), 0);

  IF ent.limits ->> 'spend_cap_micros' IS NULL THEN
    cap := NULL;
  ELSE
    cap := (ent.limits ->> 'spend_cap_micros')::BIGINT;
  END IF;

  RETURN QUERY SELECT
    allowance,
    used,
    GREATEST(allowance - used, 0),
    purchased,
    GREATEST(allowance - used, 0) + purchased,
    cap,
    COALESCE((ent.limits ->> 'metered')::BOOLEAN, FALSE);
END;
$$;

-- ── Can this account make a call at all? ──────────────────────────────────────
-- Called BEFORE spending money with Anthropic.

CREATE OR REPLACE FUNCTION public.check_credit(target_account UUID)
RETURNS TABLE (allowed BOOLEAN, reason TEXT, total_left_micros BIGINT, spend_cap_micros BIGINT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b RECORD;
BEGIN
  SELECT * INTO b FROM public.credit_balance(target_account);

  -- The spend cap bites before the balance does: it is the runaway-bill guard.
  IF b.spend_cap_micros IS NOT NULL AND b.allowance_used_micros >= b.spend_cap_micros THEN
    RETURN QUERY SELECT FALSE, 'spend_cap', b.total_left_micros, b.spend_cap_micros;
    RETURN;
  END IF;

  IF b.total_left_micros <= 0 THEN
    RETURN QUERY SELECT FALSE,
      CASE WHEN b.metered THEN 'out_of_credits' ELSE 'allowance_exhausted' END,
      b.total_left_micros, b.spend_cap_micros;
    RETURN;
  END IF;

  RETURN QUERY SELECT TRUE, NULL::TEXT, b.total_left_micros, b.spend_cap_micros;
END;
$$;

-- ── Charge for a completed call ───────────────────────────────────────────────
-- Allowance first, then purchased credits. Always records both our cost and the
-- billed amount, so margin per account is a single query.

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

  markup := public.markup_for_account(target_account);
  cost   := public.compute_cost_micros(target_model, input_tokens, output_tokens,
                                       cache_write_tokens, cache_read_tokens);
  billed := public.apply_markup(cost, markup);

  SELECT * INTO b FROM public.credit_balance(target_account);

  use_allow := LEAST(billed, b.allowance_left_micros);
  use_purch := billed - use_allow;

  -- Billed total for the period drives the allowance and the spend cap.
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

-- ── Adding credits ────────────────────────────────────────────────────────────
-- external_id makes this idempotent: a replayed Stripe webhook cannot
-- double-credit, because the unique index rejects the second insert.

CREATE OR REPLACE FUNCTION public.add_credits(
  target_account UUID,
  micros         BIGINT,
  kind           TEXT DEFAULT 'purchase',
  external_id    TEXT DEFAULT NULL,
  note           TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_balance BIGINT;
BEGIN
  IF micros <= 0 THEN
    RAISE EXCEPTION 'add_credits needs a positive amount, got %', micros;
  END IF;

  IF external_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM credit_ledger cl WHERE cl.external_id = add_credits.external_id) THEN
    RETURN (SELECT ca.purchased_micros FROM credit_accounts ca WHERE ca.account_id = target_account);
  END IF;

  INSERT INTO credit_ledger (account_id, kind, micros, external_id, note)
  VALUES (target_account, kind, micros, external_id, note);

  INSERT INTO credit_accounts (account_id, purchased_micros,
                               lifetime_purchased_micros, lifetime_granted_micros)
  VALUES (target_account, micros,
          CASE WHEN kind = 'purchase' THEN micros ELSE 0 END,
          CASE WHEN kind = 'grant'    THEN micros ELSE 0 END)
  ON CONFLICT (account_id) DO UPDATE
    SET purchased_micros = credit_accounts.purchased_micros + micros,
        lifetime_purchased_micros = credit_accounts.lifetime_purchased_micros
          + CASE WHEN kind = 'purchase' THEN micros ELSE 0 END,
        lifetime_granted_micros = credit_accounts.lifetime_granted_micros
          + CASE WHEN kind = 'grant' THEN micros ELSE 0 END,
        updated_at = NOW()
  RETURNING purchased_micros INTO new_balance;

  RETURN new_balance;
END;
$$;

-- ── Credit packs ──────────────────────────────────────────────────────────────
-- What customers can buy. credit_micros is the billed value they receive; the
-- margin is already inside the per-call markup, so a pack sells $X of credit
-- for $X and you make your margin on consumption.

CREATE TABLE IF NOT EXISTS credit_packs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  price_cents     INT NOT NULL CHECK (price_cents > 0),
  credit_micros   BIGINT NOT NULL CHECK (credit_micros > 0),
  stripe_price_id TEXT,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order      INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO credit_packs (name, price_cents, credit_micros, sort_order)
SELECT * FROM (VALUES
  ('$10 of credit',  1000, 10000000::BIGINT, 1),
  ('$25 of credit',  2500, 25000000::BIGINT, 2),
  ('$50 of credit',  5000, 50000000::BIGINT, 3),
  ('$100 of credit',10000,100000000::BIGINT, 4)
) AS v(name, price_cents, credit_micros, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM credit_packs);

-- ── Spend cap: the account holder may raise their own ─────────────────────────
-- Raising is self-service, lowering below the plan default is not — that would
-- let someone set a cap of zero and then complain the product is broken.

CREATE OR REPLACE FUNCTION public.set_spend_cap(new_cap_micros BIGINT)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct    UUID;
  ent     RECORD;
  current BIGINT;
BEGIN
  acct := public.current_account_id();
  IF acct IS NULL THEN RAISE EXCEPTION 'no account'; END IF;

  IF new_cap_micros IS NOT NULL AND new_cap_micros < 0 THEN
    RAISE EXCEPTION 'spend cap cannot be negative';
  END IF;

  SELECT * INTO ent FROM public.effective_entitlement(acct);
  current := COALESCE((ent.limits ->> 'spend_cap_micros')::BIGINT, 0);

  IF new_cap_micros IS NOT NULL AND new_cap_micros < current THEN
    RAISE EXCEPTION 'A lower cap has to be set by support'
      USING HINT = 'cap_lower_requires_admin';
  END IF;

  UPDATE entitlements e
     SET limits = COALESCE(e.limits, '{}'::JSONB)
                  || jsonb_build_object('spend_cap_micros', new_cap_micros)
   WHERE e.account_id = acct AND e.source = ent.source;

  RETURN new_cap_micros;
END;
$$;

-- ── Client-readable views ─────────────────────────────────────────────────────

CREATE OR REPLACE VIEW my_credits
WITH (security_invoker = true) AS
SELECT a.id AS account_id, b.*
FROM accounts a
CROSS JOIN LATERAL public.credit_balance(a.id) b
WHERE public.is_account_member(a.id);

CREATE OR REPLACE VIEW my_credit_history
WITH (security_invoker = true) AS
SELECT
  l.id, l.account_id, l.kind, l.micros, l.model, l.feature,
  l.input_tokens, l.output_tokens, l.note, l.created_at
FROM credit_ledger l
WHERE public.is_account_member(l.account_id)
ORDER BY l.created_at DESC;

-- NOTE: my_credit_history deliberately omits cost_micros and markup_pct.
-- Customers see what they were charged, not what it cost us.

CREATE OR REPLACE VIEW my_credit_packs
WITH (security_invoker = true) AS
SELECT id, name, price_cents, credit_micros, sort_order
FROM credit_packs
WHERE active AND stripe_price_id IS NOT NULL
ORDER BY sort_order;

-- ── RLS ───────────────────────────────────────────────────────────────────────

ALTER TABLE credit_accounts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_ledger     ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_packs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_prices      ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_settings  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS credit_accounts_member_read ON credit_accounts;
CREATE POLICY credit_accounts_member_read ON credit_accounts
  FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS credit_ledger_member_read ON credit_ledger;
CREATE POLICY credit_ledger_member_read ON credit_ledger
  FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS credit_packs_read ON credit_packs;
CREATE POLICY credit_packs_read ON credit_packs
  FOR SELECT USING (active);

-- model_prices and billing_settings are OUR cost basis and margin. No browser
-- role reads them; the admin edge function reaches them with the service role.
DROP POLICY IF EXISTS model_prices_admin ON model_prices;
CREATE POLICY model_prices_admin ON model_prices
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS billing_settings_admin ON billing_settings;
CREATE POLICY billing_settings_admin ON billing_settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── Admin margin view ─────────────────────────────────────────────────────────
-- Service-role only, like admin_accounts.

CREATE OR REPLACE VIEW admin_margin
WITH (security_invoker = false) AS
SELECT
  l.account_id,
  u.email,
  DATE_TRUNC('month', l.created_at)::DATE AS month,
  SUM(-l.micros)      FILTER (WHERE l.kind = 'consumption') AS billed_micros,
  SUM(l.cost_micros)  FILTER (WHERE l.kind = 'consumption') AS cost_micros,
  SUM(-l.micros - l.cost_micros) FILTER (WHERE l.kind = 'consumption') AS margin_micros,
  SUM(l.micros)       FILTER (WHERE l.kind = 'purchase')    AS purchased_micros,
  SUM(l.micros)       FILTER (WHERE l.kind = 'grant')       AS granted_micros,
  COUNT(*)            FILTER (WHERE l.kind = 'consumption') AS calls
FROM credit_ledger l
JOIN accounts a ON a.id = l.account_id
JOIN auth.users u ON u.id = a.owner_user_id
GROUP BY l.account_id, u.email, DATE_TRUNC('month', l.created_at);

REVOKE ALL ON admin_margin FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON admin_margin FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON admin_margin FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT ON admin_margin TO service_role';
  END IF;
END $$;

-- ── Which tier did they actually buy? ─────────────────────────────────────────
-- sync_stripe_entitlement used to map every live subscription to 'pro'. With
-- two paid tiers it has to carry the plan through from checkout.

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'pro'
  CHECK (plan IN ('pro','pro_unlimited'));

CREATE OR REPLACE FUNCTION public.sync_stripe_entitlement(target_account UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sub          RECORD;
  mapped_plan  TEXT;
  mapped_state TEXT;
BEGIN
  SELECT * INTO sub FROM subscriptions WHERE account_id = target_account;

  IF sub IS NULL THEN
    DELETE FROM entitlements
     WHERE account_id = target_account AND source = 'stripe';
    RETURN;
  END IF;

  mapped_state := CASE sub.status
    WHEN 'active'   THEN 'active'
    WHEN 'trialing' THEN 'trialing'
    WHEN 'past_due' THEN 'past_due'
    WHEN 'unpaid'   THEN 'past_due'
    ELSE 'canceled'
  END;

  mapped_plan := CASE
    WHEN mapped_state IN ('active','trialing','past_due')
      THEN COALESCE(sub.plan, 'pro')
    ELSE 'free'
  END;

  INSERT INTO entitlements (account_id, plan, source, status, expires_at)
  VALUES (target_account, mapped_plan, 'stripe', mapped_state, sub.current_period_end)
  ON CONFLICT (account_id, source) DO UPDATE
    SET plan       = EXCLUDED.plan,
        status     = EXCLUDED.status,
        expires_at = EXCLUDED.expires_at,
        updated_at = NOW();
END;
$$;

-- ── Agent gating has to understand an unlimited cap ───────────────────────────
-- enforce_agent_limit() treats a NULL agents_max as unlimited already, and
-- pro_unlimited sets 50 rather than NULL so a runaway script still cannot
-- create ten thousand agents.
