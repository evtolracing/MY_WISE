-- ============================================================
-- MY WISE — Multi-tenant Phase 2: entitlements
-- 20260917020000_entitlements.sql
--
-- entitlements is the ONE table the app reads to answer "what can this
-- account do". Three writers, never the browser:
--   source = 'free'         signup trigger
--   source = 'stripe'       stripe-webhook edge function
--   source = 'admin_grant'  admin edge function (the forever pass)
--
-- effective_entitlement() picks the winner. Admin grants beat Stripe, so a
-- forever pass and a lapsed card cannot fight.
-- ============================================================

-- ── Plan defaults ─────────────────────────────────────────────────────────────
-- Limits live in data, not in code, so an individual account can be tuned
-- without a deploy. NULL inside limits means unlimited.

CREATE OR REPLACE FUNCTION public.plan_limits(p TEXT)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p
    WHEN 'pro' THEN '{
      "chat_messages_per_month": 500,
      "agents_max": 10,
      "agent_runs_per_day": 100,
      "document_imports_per_month": 100,
      "google_calendar_sync": true,
      "webhooks": true,
      "analytics_history_days": null,
      "model_tier": "premium"
    }'::JSONB
    ELSE '{
      "chat_messages_per_month": 25,
      "agents_max": 0,
      "agent_runs_per_day": 0,
      "document_imports_per_month": 3,
      "google_calendar_sync": false,
      "webhooks": false,
      "analytics_history_days": 30,
      "model_tier": "economy"
    }'::JSONB
  END;
$$;

-- ── Tables ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS entitlements (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  plan         TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro')),
  source       TEXT NOT NULL CHECK (source IN ('free','stripe','admin_grant')),
  status       TEXT NOT NULL DEFAULT 'active'
               CHECK (status IN ('active','trialing','past_due','canceled','revoked')),
  -- Per-account overrides merged over plan_limits(plan). NULL = no override.
  limits       JSONB,
  starts_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ,
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, source)
);

CREATE INDEX IF NOT EXISTS entitlements_account_idx ON entitlements(account_id);

DROP TRIGGER IF EXISTS set_updated_at ON entitlements;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON entitlements
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Forever passes, grantable before the recipient has an account.
CREATE TABLE IF NOT EXISTS admin_grants (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        TEXT NOT NULL,
  account_id   UUID REFERENCES accounts(id) ON DELETE SET NULL,
  plan         TEXT NOT NULL DEFAULT 'pro' CHECK (plan IN ('free','pro')),
  limits       JSONB,
  expires_at   TIMESTAMPTZ,          -- NULL = forever
  note         TEXT,
  granted_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at   TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_grants_email_idx
  ON admin_grants(LOWER(email)) WHERE revoked_at IS NULL;

-- Who can reach the admin surface. Written by SQL only — never by the app.
CREATE TABLE IF NOT EXISTS admin_users (
  user_id     UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note        TEXT
);

CREATE OR REPLACE FUNCTION public.is_admin(target_user UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM admin_users WHERE user_id = target_user);
$$;

-- ── The resolver ──────────────────────────────────────────────────────────────
-- Precedence: live admin grant > live Stripe subscription > past-due within
-- grace > free. Grace is 5 days after a failed payment.

CREATE OR REPLACE FUNCTION public.effective_entitlement(target_account UUID)
RETURNS TABLE (plan TEXT, source TEXT, status TEXT, limits JSONB, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  grace_days CONSTANT INT := 5;
  e RECORD;
BEGIN
  SELECT * INTO e
  FROM entitlements en
  WHERE en.account_id = target_account
  ORDER BY
    CASE
      -- live forever pass
      WHEN en.source = 'admin_grant'
       AND en.status = 'active'
       AND (en.expires_at IS NULL OR en.expires_at > NOW())            THEN 0
      -- paying, or in trial
      WHEN en.source = 'stripe'
       AND en.status IN ('active','trialing')                          THEN 1
      -- card failed, still inside the grace window
      WHEN en.source = 'stripe'
       AND en.status = 'past_due'
       AND (en.expires_at IS NULL
            OR en.expires_at > NOW() - (grace_days || ' days')::INTERVAL) THEN 2
      ELSE 9
    END,
    en.created_at
  LIMIT 1;

  IF e IS NULL OR e.plan IS NULL THEN
    RETURN QUERY SELECT 'free'::TEXT, 'free'::TEXT, 'active'::TEXT,
                        public.plan_limits('free'), NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  -- A row that lost the ordering above is not entitling anyone to anything.
  IF NOT (
       (e.source = 'admin_grant' AND e.status = 'active'
        AND (e.expires_at IS NULL OR e.expires_at > NOW()))
    OR (e.source = 'stripe' AND e.status IN ('active','trialing'))
    OR (e.source = 'stripe' AND e.status = 'past_due'
        AND (e.expires_at IS NULL
             OR e.expires_at > NOW() - (grace_days || ' days')::INTERVAL))
  ) THEN
    RETURN QUERY SELECT 'free'::TEXT, 'free'::TEXT, 'active'::TEXT,
                        public.plan_limits('free'), NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  RETURN QUERY SELECT
    e.plan,
    e.source,
    e.status,
    public.plan_limits(e.plan) || COALESCE(e.limits, '{}'::JSONB),
    e.expires_at;
END;
$$;

-- Convenience wrappers used by RLS, triggers and the client.

CREATE OR REPLACE FUNCTION public.current_plan()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT plan FROM public.effective_entitlement(public.current_account_id());
$$;

CREATE OR REPLACE FUNCTION public.current_limits()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT limits FROM public.effective_entitlement(public.current_account_id());
$$;

-- Read-only view for the client: one row, the caller's own entitlement.
CREATE OR REPLACE VIEW my_entitlement
WITH (security_invoker = true) AS
SELECT
  a.id AS account_id,
  e.plan,
  e.source,
  e.status,
  e.limits,
  e.expires_at
FROM accounts a
CROSS JOIN LATERAL public.effective_entitlement(a.id) e
WHERE public.is_account_member(a.id);

-- ── Pre-existing bug: life areas were seeded twice ────────────────────────────
-- handle_new_user() (initial schema) seeds six life areas, and
-- create_default_life_areas() (migration 006, on profiles) seeds six more with
-- different colours and icons. Its ON CONFLICT DO NOTHING never fired because
-- nothing was unique. Every account created so far has twelve.
--
-- Keep the migration 006 trigger — it also seeds notification_preferences —
-- drop the duplicate seeding from handle_new_user below, and make the
-- constraint real so the ON CONFLICT does what it claims.

DELETE FROM life_areas a
 USING life_areas b
 WHERE a.user_id = b.user_id
   AND LOWER(a.name) = LOWER(b.name)
   AND a.ctid > b.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS life_areas_user_name_idx
  ON life_areas(user_id, LOWER(name));

-- ── Signup: account, membership, free entitlement, pending grant ──────────────
-- Replaces handle_new_user() from the initial schema.
--
-- Ordering matters here. The account and its membership are created BEFORE the
-- profile insert, because that insert fires create_default_life_areas(), whose
-- rows are stamped with account_id by looking up account_members. Create the
-- profile first and those rows come out with a null account_id.

CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_account UUID;
  grant_row   admin_grants%ROWTYPE;
BEGIN
  INSERT INTO public.accounts (owner_user_id, name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email, 'Personal'))
  ON CONFLICT (owner_user_id) DO UPDATE SET updated_at = NOW()
  RETURNING id INTO new_account;

  INSERT INTO public.account_members (account_id, user_id, role)
  VALUES (new_account, NEW.id, 'owner')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.profiles (id, account_id, name, avatar_url)
  VALUES (
    NEW.id,
    new_account,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.entitlements (account_id, plan, source, status)
  VALUES (new_account, 'free', 'free', 'active')
  ON CONFLICT (account_id, source) DO NOTHING;

  -- Claim a forever pass left for this address.
  -- Only for a confirmed email: the grant trusts the address as identity.
  IF NEW.email IS NOT NULL AND NEW.email_confirmed_at IS NOT NULL THEN
    SELECT * INTO grant_row
    FROM public.admin_grants
    WHERE LOWER(email) = LOWER(NEW.email)
      AND revoked_at IS NULL
      AND claimed_at IS NULL
    LIMIT 1;

    IF grant_row.id IS NOT NULL THEN
      INSERT INTO public.entitlements (account_id, plan, source, status, limits, expires_at, note)
      VALUES (new_account, grant_row.plan, 'admin_grant', 'active',
              grant_row.limits, grant_row.expires_at, grant_row.note)
      ON CONFLICT (account_id, source) DO UPDATE
        SET plan = EXCLUDED.plan, status = 'active',
            limits = EXCLUDED.limits, expires_at = EXCLUDED.expires_at;

      UPDATE public.admin_grants
         SET claimed_at = NOW(), account_id = new_account
       WHERE id = grant_row.id;
    END IF;
  END IF;

  -- Fallback only. create_default_life_areas() on profiles normally does this;
  -- this covers a database where migration 006 was never applied.
  IF NOT EXISTS (SELECT 1 FROM public.life_areas WHERE user_id = NEW.id) THEN
    INSERT INTO public.life_areas (user_id, account_id, name, icon, color, sort_order) VALUES
      (NEW.id, new_account, 'Work',     '💼', '#D4AF52', 1),
      (NEW.id, new_account, 'Health',   '💪', '#3EBA7C', 2),
      (NEW.id, new_account, 'Learning', '📚', '#5EB8E8', 3),
      (NEW.id, new_account, 'Finance',  '💰', '#E8A93C', 4),
      (NEW.id, new_account, 'Family',   '🏠', '#E05F5F', 5),
      (NEW.id, new_account, 'Social',   '🌐', '#9B8EFF', 6)
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- A user who signs up unconfirmed and confirms later still gets their pass.
CREATE OR REPLACE FUNCTION public.claim_grant_on_confirm()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct      UUID;
  grant_row admin_grants%ROWTYPE;
BEGIN
  IF OLD.email_confirmed_at IS NOT NULL OR NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public.account_id_for_user(NEW.id) INTO acct;
  IF acct IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO grant_row
  FROM public.admin_grants
  WHERE LOWER(email) = LOWER(NEW.email)
    AND revoked_at IS NULL
    AND claimed_at IS NULL
  LIMIT 1;

  IF grant_row.id IS NOT NULL THEN
    INSERT INTO public.entitlements (account_id, plan, source, status, limits, expires_at, note)
    VALUES (acct, grant_row.plan, 'admin_grant', 'active',
            grant_row.limits, grant_row.expires_at, grant_row.note)
    ON CONFLICT (account_id, source) DO UPDATE
      SET plan = EXCLUDED.plan, status = 'active',
          limits = EXCLUDED.limits, expires_at = EXCLUDED.expires_at;

    UPDATE public.admin_grants
       SET claimed_at = NOW(), account_id = acct
     WHERE id = grant_row.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_confirmed
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.claim_grant_on_confirm();

-- ── Backfill existing accounts with a free entitlement ────────────────────────

INSERT INTO entitlements (account_id, plan, source, status)
SELECT a.id, 'free', 'free', 'active'
FROM accounts a
ON CONFLICT (account_id, source) DO NOTHING;

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- Read-only for members. All writes go through edge functions holding the
-- service role key. A user who can write their own entitlement is a free
-- subscription.

ALTER TABLE entitlements  ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_grants  ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_users   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS entitlements_member_read ON entitlements;
CREATE POLICY entitlements_member_read ON entitlements
  FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS admin_grants_admin_read ON admin_grants;
CREATE POLICY admin_grants_admin_read ON admin_grants
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS admin_users_self_read ON admin_users;
CREATE POLICY admin_users_self_read ON admin_users
  FOR SELECT USING (user_id = auth.uid());
