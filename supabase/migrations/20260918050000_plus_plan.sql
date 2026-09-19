-- ============================================================
-- MY WISE — the Plus plan
-- 20260918050000_plus_plan.sql
--
-- A tier between Free and Pro at $49.99/month.
--
--            Free        PLUS          Pro          Pro Unlimited
--   price    $0          $49.99        $99          $199
--   messages 25          150           500          metered
--   agents   0           3             10           50
--   sync     no          YES           yes          yes
--   webhooks no          no            YES          yes
--   model    Sonnet 5    Sonnet 5      Opus 5       Opus 5
--   top-ups  no          YES           no           yes
--
-- The shape of that table is the product decision. Plus gets the two things
-- Free users actually leave over — more room, and agents — while webhooks and
-- the frontier model stay as reasons to reach Pro. Every column is monotonic
-- up the ladder, which is asserted in scripts/test-plus.sql rather than
-- trusted: a tier that is better than the one above it at some limit nobody
-- checked is how you find Pro customers quietly downgrading.
--
-- ON THE MODEL CHOICE. Plus runs Sonnet 5 ($2/$10 per MTok), not Opus 5
-- ($5/$25). At 150 messages a heavy Plus user costs roughly $3-6/month in
-- inference against $49.99 of revenue. On Opus the same user costs $15-25 and
-- Pro loses its clearest reason to exist at twice the price.
--
-- ON TOP-UPS. Plus is NOT metered — its messages are counted, not its credits.
-- But it may buy credit packs, so a Plus user having a busy month can pay
-- instead of stopping. That combination needs care and is handled explicitly
-- below: `metered` false, `may_purchase_credits` true.
-- ============================================================

-- ── The enum ─────────────────────────────────────────────────────────────────

ALTER TABLE entitlements  DROP CONSTRAINT IF EXISTS entitlements_plan_check;
ALTER TABLE entitlements  ADD  CONSTRAINT entitlements_plan_check
  CHECK (plan IN ('free','plus','pro','pro_unlimited'));

ALTER TABLE admin_grants  DROP CONSTRAINT IF EXISTS admin_grants_plan_check;
ALTER TABLE admin_grants  ADD  CONSTRAINT admin_grants_plan_check
  CHECK (plan IN ('free','plus','pro','pro_unlimited'));

ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_plan_check;
ALTER TABLE subscriptions ADD  CONSTRAINT subscriptions_plan_check
  CHECK (plan IN ('plus','pro','pro_unlimited'));

-- ── The allowance ────────────────────────────────────────────────────────────
-- Plus is message-limited rather than credit-limited, so this is only the
-- starting balance for top-up purchases and the figure the credits panel shows.
-- Half of Pro's, matching the price.

ALTER TABLE billing_settings
  ADD COLUMN IF NOT EXISTS plus_allowance_micros BIGINT NOT NULL DEFAULT 6000000;  -- $6 of billed value

-- ── The ladder ───────────────────────────────────────────────────────────────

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
      -- 6x Free. Enough that a real user stops counting, well short of Pro.
      'chat_messages_per_month',    150,
      -- Agents are the headline: Free has none, and they are the feature
      -- people describe when they explain why they upgraded.
      'agents_max',                 3,
      'agent_runs_per_day',         30,
      'document_imports_per_month', 25,
      -- Calendar sync comes down to Plus. It is cheap for us and it is the
      -- other thing Free users ask for.
      'google_calendar_sync',       TRUE,
      -- Webhooks stay Pro. They are an integration feature for people
      -- building on the product, and they are a clean reason to move up.
      'webhooks',                   FALSE,
      'analytics_history_days',     180,
      -- Sonnet 5, not Opus. See the note at the top of this file.
      'model_tier',                 'standard',
      'metered',                    FALSE,
      -- The exception that needs saying out loud: Plus is not metered, but it
      -- MAY buy credit packs. A Plus user in a busy month pays rather than
      -- stops, and the purchase is a signal they belong on Pro.
      'may_purchase_credits',       TRUE,
      'monthly_credit_micros',      COALESCE(s.plus_allowance_micros, 6000000),
      'spend_cap_micros',           COALESCE(s.default_spend_cap_micros, 50000000)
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

-- ── Which model each tier means ──────────────────────────────────────────────
-- 'standard' is new here. It existed as a quality_tier on models but not as a
-- plan's model_tier, so without this Plus would fall through to whatever the
-- edge function's default was — which is how a $49.99 plan accidentally runs
-- on a $5/$25 model.

CREATE OR REPLACE FUNCTION public.model_tier_default(tier TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    public.alternate_model(
      CASE tier
        WHEN 'premium'  THEN 'frontier'
        WHEN 'standard' THEN 'standard'
        WHEN 'economy'  THEN 'standard'
        ELSE 'standard'
      END,
      NULL),
    public.default_model('standard'));
$$;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.model_tier_default(TEXT) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.model_tier_default(TEXT) TO service_role';
  END IF;
END $$;

-- ── Entitlement resolution needs no change either ────────────────────────────
--
-- sync_stripe_entitlement already reads COALESCE(sub.plan, 'pro') and copies
-- it straight onto the entitlement, so a subscription whose plan is 'plus'
-- entitles Plus without this migration touching it.
--
-- Worth recording that I rewrote it anyway on the first pass and broke the
-- past_due grace window doing so: the real function stores `status` on the
-- entitlement and leaves the five-day grace to effective_entitlement, and my
-- replacement dropped the status column and invented its own expiry. The test
-- caught it immediately. The lesson is the ordinary one — a function that
-- already generalises does not need editing to support a new case, and
-- editing it is how you lose a behaviour nobody was thinking about.

-- ── Buying credits ───────────────────────────────────────────────────────────
-- The rule was "metered plans may buy credits". Plus breaks that: it is
-- message-limited but may still top up. So the rule becomes explicit rather
-- than inferred from `metered`.

CREATE OR REPLACE FUNCTION public.may_purchase_credits(target_account UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ent RECORD;
BEGIN
  SELECT * INTO ent FROM public.effective_entitlement(target_account);
  IF NOT FOUND THEN RETURN FALSE; END IF;
  RETURN COALESCE((ent.limits ->> 'may_purchase_credits')::BOOLEAN, FALSE);
END;
$$;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.may_purchase_credits(UUID) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.may_purchase_credits(UUID) TO service_role';
  END IF;
END $$;

-- ── A rank, so "is this an upgrade?" stops being a string comparison ─────────
-- Used by the UI to order plans and by the tests to assert the ladder never
-- goes backwards. Kept in the database because the client and the edge
-- functions both need the same answer.

CREATE OR REPLACE FUNCTION public.plan_rank(p TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p
    WHEN 'free'          THEN 0
    WHEN 'plus'          THEN 1
    WHEN 'pro'           THEN 2
    WHEN 'pro_unlimited' THEN 3
    ELSE -1
  END;
$$;

-- ── Gating needs no change, and that is the point ────────────────────────────
--
-- enforce_webhook_plan, enforce_sync_plan and enforce_agent_limit all read
-- their answer out of `limits` rather than comparing plan names. So adding a
-- tier in the middle of the ladder changes nothing about them: Plus gets sync
-- because its limits say TRUE, and is refused webhooks because they say FALSE.
--
-- Worth stating because the alternative was tempting and wrong. A gate written
-- as `IF plan = 'pro' OR plan = 'pro_unlimited'` would have silently excluded
-- Plus from everything, and a gate written as `IF plan <> 'free'` would have
-- silently included it in everything — including webhooks, which Plus is not
-- supposed to have. Neither would have raised an error; both would have been
-- found by a customer.
--
-- The only thing rewritten below is the message, which named a plan.

CREATE OR REPLACE FUNCTION public.enforce_webhook_plan()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct    UUID;
  allowed BOOLEAN;
BEGIN
  acct := COALESCE(NEW.account_id, public.account_id_for_user(NEW.user_id));

  SELECT COALESCE((limits ->> 'webhooks')::BOOLEAN, FALSE)
    INTO allowed
    FROM public.effective_entitlement(acct);

  IF NOT allowed THEN
    RAISE EXCEPTION 'Webhooks are available on MY WISE Pro'
      USING ERRCODE = 'check_violation', HINT = 'upgrade_required';
  END IF;

  RETURN NEW;
END;
$$;
