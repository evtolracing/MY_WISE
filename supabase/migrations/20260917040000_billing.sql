-- ============================================================
-- MY WISE — Multi-tenant Phase 4: Stripe
-- 20260917040000_billing.sql
--
-- subscriptions mirrors Stripe. It is never the source of truth for Stripe
-- itself — Stripe is. It exists so the app can answer questions without a
-- network call, and so the webhook has somewhere to write.
--
-- stripe_events is the idempotency ledger. Stripe retries on any non-2xx and
-- delivers out of order; both are handled here, not hoped away.
-- ============================================================

CREATE TABLE IF NOT EXISTS subscriptions (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id              UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  stripe_customer_id      TEXT,
  stripe_subscription_id  TEXT UNIQUE,
  status                  TEXT NOT NULL DEFAULT 'incomplete',
  price_id                TEXT,
  current_period_end      TIMESTAMPTZ,
  cancel_at_period_end    BOOLEAN NOT NULL DEFAULT FALSE,
  -- Guards against an out-of-order webhook overwriting newer state.
  last_event_at           TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS subscriptions_customer_idx
  ON subscriptions(stripe_customer_id);

DROP TRIGGER IF EXISTS set_updated_at ON subscriptions;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TABLE IF NOT EXISTS stripe_events (
  event_id      TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  account_id    UUID REFERENCES accounts(id) ON DELETE SET NULL,
  processed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload       JSONB
);

CREATE INDEX IF NOT EXISTS stripe_events_processed_idx
  ON stripe_events(processed_at DESC);

-- ── Sync subscription state into entitlements ─────────────────────────────────
-- Called by the webhook after it writes a subscriptions row. Keeping this in
-- SQL means the mapping from Stripe status to plan lives in exactly one place.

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
    WHEN mapped_state IN ('active','trialing','past_due') THEN 'pro'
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

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- Members read their own subscription. Nobody writes from the browser.

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE stripe_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subscriptions_member_read ON subscriptions;
CREATE POLICY subscriptions_member_read ON subscriptions
  FOR SELECT USING (public.is_account_member(account_id));

-- stripe_events gets no policy at all: service role only.
