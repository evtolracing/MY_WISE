-- ============================================================================
-- MY WISE — one-paste setup
--
-- Paste this ENTIRE file into the Supabase SQL Editor and press Run.
--
-- It does everything: applies all six billing/multi-tenancy migrations, makes
-- you an admin, gives you a forever pass, and records the migrations so a
-- later `supabase db push` does not try to re-run them.
--
-- Safe to run more than once. Every statement is idempotent — running it twice
-- changes nothing the second time.
--
-- ⚠️  CHANGE THIS if you sign in with a different address. It appears once,
--     here, and everything below reads it from this table.
-- ============================================================================

CREATE TEMP TABLE _setup_me AS SELECT 'evtolracing@gmail.com'::TEXT AS email;


-- ═══════════════════════════════════════════════════════════════════════════
-- 20260917010000_accounts.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================
-- MY WISE — Multi-tenant Phase 1: the account layer
-- 20260917010000_accounts.sql
--
-- Adds accounts + account_members and stamps account_id onto every
-- user-scoped table. RLS still enforces auth.uid() = user_id; account_id
-- is populated but not yet the live tenant key. When teams ship, the
-- policies change and nothing else has to move.
-- ============================================================

-- ── Tables ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS accounts_owner_idx ON accounts(owner_user_id);

CREATE TABLE IF NOT EXISTS account_members (
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','admin','member')),
  joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, user_id)
);

CREATE INDEX IF NOT EXISTS account_members_user_idx ON account_members(user_id);

DROP TRIGGER IF EXISTS set_updated_at ON accounts;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── Lookup helpers ────────────────────────────────────────────────────────────
-- SECURITY DEFINER so RLS on account_members cannot recurse when these are
-- called from inside a policy on another table.

CREATE OR REPLACE FUNCTION public.current_account_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT account_id
  FROM account_members
  WHERE user_id = auth.uid()
  ORDER BY joined_at
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_account_member(target_account UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM account_members
    WHERE account_id = target_account AND user_id = auth.uid()
  );
$$;

-- account_id for a user, used by edge functions holding the service role key
CREATE OR REPLACE FUNCTION public.account_id_for_user(target_user UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT account_id
  FROM account_members
  WHERE user_id = target_user
  ORDER BY joined_at
  LIMIT 1;
$$;

-- ── Backfill: one personal account per existing user ──────────────────────────

INSERT INTO accounts (owner_user_id, name)
SELECT u.id, COALESCE(p.name, u.email, 'Personal')
FROM auth.users u
LEFT JOIN profiles p ON p.id = u.id
WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.owner_user_id = u.id);

INSERT INTO account_members (account_id, user_id, role)
SELECT a.id, a.owner_user_id, 'owner'
FROM accounts a
WHERE NOT EXISTS (
  SELECT 1 FROM account_members m
  WHERE m.account_id = a.id AND m.user_id = a.owner_user_id
);

-- ── Pre-existing bug: life_areas cannot be updated at all ─────────────────────
-- The initial schema attaches the set_updated_at BEFORE UPDATE trigger to nine
-- tables including life_areas, but life_areas has no updated_at column. Any
-- UPDATE to it therefore fails with "record new has no field updated_at". The
-- app only inserts and reads life areas, so nobody has hit it — renaming one in
-- the UI would have. The backfill below is an UPDATE, so it hits it at once.
--
-- Add the missing column rather than dropping the trigger: every sibling table
-- has updated_at, and the trigger is what the schema clearly intended.

ALTER TABLE life_areas
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- ── Stamp account_id onto every user-scoped table ─────────────────────────────
-- profiles is keyed by id rather than user_id and is handled separately.
-- agent_templates is a global catalog with no owner and is skipped.

DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'life_areas','tasks','goals','events','agents','agent_runs',
    'conversations','messages','journal_entries','habits','habit_logs',
    'integrations','notifications','goal_milestones','task_notes',
    'calendar_sync','notification_preferences','webhooks','reminders',
    'documents','wise_memories'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    -- Skip tables that do not exist in this database yet
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      RAISE NOTICE 'skipping missing table %', t;
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE', t
    );

    EXECUTE format(
      'UPDATE public.%I x SET account_id = m.account_id
         FROM account_members m
        WHERE m.user_id = x.user_id AND x.account_id IS NULL', t
    );

    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I(account_id)', t || '_account_idx', t
    );
  END LOOP;
END $$;

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;

UPDATE profiles p
   SET account_id = m.account_id
  FROM account_members m
 WHERE m.user_id = p.id AND p.account_id IS NULL;

-- ── Trigger: keep account_id in sync on insert ────────────────────────────────
-- The app does not have to send account_id. Rows written by the client or by an
-- edge function get stamped from the row's own user_id.

CREATE OR REPLACE FUNCTION public.stamp_account_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.account_id IS NULL THEN
    SELECT account_id INTO NEW.account_id
    FROM account_members
    WHERE user_id = NEW.user_id
    ORDER BY joined_at
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'life_areas','tasks','goals','events','agents','agent_runs',
    'conversations','messages','journal_entries','habits','habit_logs',
    'integrations','notifications','goal_milestones','task_notes',
    'calendar_sync','notification_preferences','webhooks','reminders',
    'documents','wise_memories'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      CONTINUE;
    END IF;

    EXECUTE format('
      DROP TRIGGER IF EXISTS stamp_account_id ON public.%I;
      CREATE TRIGGER stamp_account_id
        BEFORE INSERT ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.stamp_account_id();
    ', t, t);
  END LOOP;
END $$;

-- ── RLS ───────────────────────────────────────────────────────────────────────

ALTER TABLE accounts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS accounts_member_read ON accounts;
CREATE POLICY accounts_member_read ON accounts
  FOR SELECT USING (public.is_account_member(id));

DROP POLICY IF EXISTS accounts_owner_update ON accounts;
CREATE POLICY accounts_owner_update ON accounts
  FOR UPDATE USING (owner_user_id = auth.uid())
  WITH CHECK (owner_user_id = auth.uid());

-- No client-side INSERT or DELETE on accounts: the signup trigger creates them.

DROP POLICY IF EXISTS account_members_read ON account_members;
CREATE POLICY account_members_read ON account_members
  FOR SELECT USING (public.is_account_member(account_id));

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260917020000_entitlements.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260917030000_usage_counters.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================
-- MY WISE — Multi-tenant Phase 3: metering
-- 20260917030000_usage_counters.sql
--
-- Measure before you price. Every Anthropic call records input and output
-- tokens against the account's current period, and quota checks happen
-- BEFORE the call, not after.
-- ============================================================

CREATE TABLE IF NOT EXISTS usage_counters (
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period_start  DATE NOT NULL,
  metric        TEXT NOT NULL,
  value         BIGINT NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, period_start, metric)
);

CREATE INDEX IF NOT EXISTS usage_counters_account_idx
  ON usage_counters(account_id, period_start);

-- Metrics in use:
--   chat_messages           user turns sent to WISE          monthly
--   chat_input_tokens       Anthropic input tokens           monthly
--   chat_output_tokens      Anthropic output tokens          monthly
--   agent_runs              agent executions                 daily
--   agent_input_tokens                                       monthly
--   agent_output_tokens                                      monthly
--   document_imports        documents parsed                 monthly

-- Period boundaries. Monthly metrics reset on the 1st; daily ones every day.
CREATE OR REPLACE FUNCTION public.usage_period_start(metric TEXT)
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN metric IN ('agent_runs') THEN CURRENT_DATE
    ELSE DATE_TRUNC('month', CURRENT_DATE)::DATE
  END;
$$;

-- Atomic increment. Returns the new total so a caller can log it.
CREATE OR REPLACE FUNCTION public.record_usage(
  target_account UUID,
  metric_name    TEXT,
  amount         BIGINT DEFAULT 1
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_value BIGINT;
BEGIN
  INSERT INTO usage_counters (account_id, period_start, metric, value)
  VALUES (target_account, public.usage_period_start(metric_name), metric_name, amount)
  ON CONFLICT (account_id, period_start, metric)
  DO UPDATE SET value = usage_counters.value + EXCLUDED.value,
                updated_at = NOW()
  RETURNING value INTO new_value;

  RETURN new_value;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_usage(
  target_account UUID,
  metric_name    TEXT
)
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT value FROM usage_counters
      WHERE account_id = target_account
        AND period_start = public.usage_period_start(metric_name)
        AND metric = metric_name),
    0
  );
$$;

-- The pre-flight check an edge function calls before spending money.
-- Returns allowed / limit / used so the caller can build a useful error.
CREATE OR REPLACE FUNCTION public.check_quota(
  target_account UUID,
  metric_name    TEXT,
  limit_key      TEXT
)
RETURNS TABLE (allowed BOOLEAN, used BIGINT, quota BIGINT, plan TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ent        RECORD;
  quota_val  BIGINT;
  used_val   BIGINT;
BEGIN
  SELECT * INTO ent FROM public.effective_entitlement(target_account);

  -- A missing key or a JSON null means unlimited.
  IF ent.limits -> limit_key IS NULL OR jsonb_typeof(ent.limits -> limit_key) = 'null' THEN
    quota_val := NULL;
  ELSE
    quota_val := (ent.limits ->> limit_key)::BIGINT;
  END IF;

  used_val := public.current_usage(target_account, metric_name);

  RETURN QUERY SELECT
    (quota_val IS NULL OR used_val < quota_val),
    used_val,
    quota_val,
    ent.plan;
END;
$$;

-- Client-readable rollup of this period's usage.
CREATE OR REPLACE VIEW my_usage
WITH (security_invoker = true) AS
SELECT
  u.account_id,
  u.metric,
  u.value,
  u.period_start,
  u.updated_at
FROM usage_counters u
WHERE public.is_account_member(u.account_id)
  AND u.period_start = public.usage_period_start(u.metric);

ALTER TABLE usage_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS usage_counters_member_read ON usage_counters;
CREATE POLICY usage_counters_member_read ON usage_counters
  FOR SELECT USING (public.is_account_member(account_id));
-- Writes are service-role only, via record_usage().

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260917040000_billing.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260917050000_gating.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================
-- MY WISE — Multi-tenant Phase 5: gating at the database
-- 20260917050000_gating.sql
--
-- The UI layer shows locks and the edge functions refuse before spending
-- money, but neither is security: a determined user with the anon key can call
-- PostgREST directly. Anything that must be true has to be true here.
-- ============================================================

-- ── Agents are Pro-only, and capped ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.enforce_agent_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct      UUID;
  max_agents INT;
  have      INT;
BEGIN
  acct := COALESCE(NEW.account_id, public.account_id_for_user(NEW.user_id));

  IF acct IS NULL THEN
    RAISE EXCEPTION 'No account for user %', NEW.user_id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT NULLIF(limits ->> 'agents_max', '')::INT
    INTO max_agents
    FROM public.effective_entitlement(acct);

  -- NULL means unlimited.
  IF max_agents IS NULL THEN
    RETURN NEW;
  END IF;

  IF max_agents = 0 THEN
    RAISE EXCEPTION 'Agents are available on MY WISE Pro'
      USING ERRCODE = 'check_violation', HINT = 'upgrade_required';
  END IF;

  SELECT COUNT(*) INTO have FROM public.agents WHERE account_id = acct;

  IF have >= max_agents THEN
    RAISE EXCEPTION 'Your plan allows % agents', max_agents
      USING ERRCODE = 'check_violation', HINT = 'upgrade_required';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_agent_limit ON agents;
CREATE TRIGGER enforce_agent_limit
  BEFORE INSERT ON agents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_agent_limit();

-- ── Webhooks are Pro-only ─────────────────────────────────────────────────────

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

DROP TRIGGER IF EXISTS enforce_webhook_plan ON webhooks;
CREATE TRIGGER enforce_webhook_plan
  BEFORE INSERT ON webhooks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_webhook_plan();

-- ── Google Calendar sync is Pro-only ──────────────────────────────────────────
-- Connecting the account is free; turning on sync is not.

CREATE OR REPLACE FUNCTION public.enforce_sync_plan()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acct    UUID;
  allowed BOOLEAN;
BEGIN
  IF NEW.sync_enabled IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.sync_enabled IS TRUE THEN
    RETURN NEW;
  END IF;

  acct := COALESCE(NEW.account_id, public.account_id_for_user(NEW.user_id));

  SELECT COALESCE((limits ->> 'google_calendar_sync')::BOOLEAN, FALSE)
    INTO allowed
    FROM public.effective_entitlement(acct);

  IF NOT allowed THEN
    RAISE EXCEPTION 'Calendar sync is available on MY WISE Pro'
      USING ERRCODE = 'check_violation', HINT = 'upgrade_required';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_sync_plan ON integrations;
CREATE TRIGGER enforce_sync_plan
  BEFORE INSERT OR UPDATE OF sync_enabled ON integrations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_sync_plan();

-- ── Admin write policies ──────────────────────────────────────────────────────
-- Admins reach grants through the admin edge function, which re-checks
-- is_admin() server-side. These policies exist so a direct PostgREST call from
-- an admin's own session behaves the same way.

DROP POLICY IF EXISTS admin_grants_admin_write ON admin_grants;
CREATE POLICY admin_grants_admin_write ON admin_grants
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS entitlements_admin_read ON entitlements;
CREATE POLICY entitlements_admin_read ON entitlements
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS accounts_admin_read ON accounts;
CREATE POLICY accounts_admin_read ON accounts
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS usage_counters_admin_read ON usage_counters;
CREATE POLICY usage_counters_admin_read ON usage_counters
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS subscriptions_admin_read ON subscriptions;
CREATE POLICY subscriptions_admin_read ON subscriptions
  FOR SELECT USING (public.is_admin());

-- ── Admin overview ────────────────────────────────────────────────────────────
-- One row per account with plan, usage this period and billing state.

CREATE OR REPLACE VIEW admin_accounts
WITH (security_invoker = true) AS
SELECT
  a.id                AS account_id,
  a.name,
  a.created_at,
  u.email,
  e.plan,
  e.source,
  e.status,
  e.expires_at,
  s.stripe_customer_id,
  s.current_period_end,
  s.cancel_at_period_end,
  COALESCE(uc.chat_messages, 0)      AS chat_messages,
  COALESCE(uc.chat_input_tokens, 0)  AS chat_input_tokens,
  COALESCE(uc.chat_output_tokens, 0) AS chat_output_tokens,
  COALESCE(uc.agent_runs, 0)         AS agent_runs
FROM accounts a
JOIN auth.users u ON u.id = a.owner_user_id
CROSS JOIN LATERAL public.effective_entitlement(a.id) e
LEFT JOIN subscriptions s ON s.account_id = a.id
LEFT JOIN LATERAL (
  SELECT
    MAX(value) FILTER (WHERE metric = 'chat_messages')      AS chat_messages,
    MAX(value) FILTER (WHERE metric = 'chat_input_tokens')  AS chat_input_tokens,
    MAX(value) FILTER (WHERE metric = 'chat_output_tokens') AS chat_output_tokens,
    MAX(value) FILTER (WHERE metric = 'agent_runs')         AS agent_runs
  FROM usage_counters c
  WHERE c.account_id = a.id
    AND c.period_start = public.usage_period_start(c.metric)
) uc ON TRUE
WHERE public.is_admin();



-- ═══════════════════════════════════════════════════════════════════════════
-- 20260917060000_admin_view_fix.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================
-- MY WISE — fix: admin_accounts returned nothing to the admin function
-- 20260917060000_admin_view_fix.sql
--
-- admin_accounts was defined with security_invoker = true and a literal
-- WHERE public.is_admin(). The admin edge function queries it with the
-- SERVICE ROLE key, where auth.uid() is NULL, so is_admin() was always false
-- and the view always returned zero rows. The accounts list came back empty
-- and a grant to an existing account never auto-applied.
--
-- The fix: drop the in-view filter and make the view run as its owner, then
-- revoke it from the browser roles. Access control moves to where it was
-- already being enforced properly — the edge function checks is_admin() on
-- every call before it touches this view.
-- ============================================================

DROP VIEW IF EXISTS admin_accounts;

CREATE VIEW admin_accounts
WITH (security_invoker = false) AS
SELECT
  a.id                AS account_id,
  a.name,
  a.created_at,
  u.email,
  e.plan,
  e.source,
  e.status,
  e.expires_at,
  s.stripe_customer_id,
  s.current_period_end,
  s.cancel_at_period_end,
  COALESCE(uc.chat_messages, 0)      AS chat_messages,
  COALESCE(uc.chat_input_tokens, 0)  AS chat_input_tokens,
  COALESCE(uc.chat_output_tokens, 0) AS chat_output_tokens,
  COALESCE(uc.agent_runs, 0)         AS agent_runs
FROM accounts a
JOIN auth.users u ON u.id = a.owner_user_id
CROSS JOIN LATERAL public.effective_entitlement(a.id) e
LEFT JOIN subscriptions s ON s.account_id = a.id
LEFT JOIN LATERAL (
  SELECT
    MAX(value) FILTER (WHERE metric = 'chat_messages')      AS chat_messages,
    MAX(value) FILTER (WHERE metric = 'chat_input_tokens')  AS chat_input_tokens,
    MAX(value) FILTER (WHERE metric = 'chat_output_tokens') AS chat_output_tokens,
    MAX(value) FILTER (WHERE metric = 'agent_runs')         AS agent_runs
  FROM usage_counters c
  WHERE c.account_id = a.id
    AND c.period_start = public.usage_period_start(c.metric)
) uc ON TRUE;

-- This view exposes every account's email and usage. It is reachable only by
-- the service role, i.e. only from inside an edge function that has already
-- verified the caller is an admin.
REVOKE ALL ON admin_accounts FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON admin_accounts FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON admin_accounts FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT ON admin_accounts TO service_role';
  END IF;
END $$;

-- ── Same problem, second instance ─────────────────────────────────────────────
-- The admin_grants policy uses is_admin(), which is correct for a browser
-- session but means nothing under the service role (which bypasses RLS anyway).
-- No change needed there — noting it so the asymmetry is not read as a bug.

-- ── Helper so the admin function does not depend on the view for lookups ──────
CREATE OR REPLACE FUNCTION public.account_id_for_email(target_email TEXT)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id
  FROM accounts a
  JOIN auth.users u ON u.id = a.owner_user_id
  WHERE LOWER(u.email) = LOWER(target_email)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.account_id_for_email(TEXT) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.account_id_for_email(TEXT) TO service_role';
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- YOU: admin rights + forever pass
-- ═══════════════════════════════════════════════════════════════════════════

-- Make sure you have an account row even if you signed up before all this
-- existed (the signup trigger only fires on new users).
INSERT INTO accounts (owner_user_id, name)
SELECT u.id, COALESCE(p.name, u.email)
FROM auth.users u
LEFT JOIN profiles p ON p.id = u.id
WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.owner_user_id = u.id)
ON CONFLICT (owner_user_id) DO NOTHING;

INSERT INTO account_members (account_id, user_id, role)
SELECT a.id, a.owner_user_id, 'owner'
FROM accounts a
ON CONFLICT DO NOTHING;

INSERT INTO entitlements (account_id, plan, source, status)
SELECT a.id, 'free', 'free', 'active' FROM accounts a
ON CONFLICT (account_id, source) DO NOTHING;

-- Admin rights.
INSERT INTO admin_users (user_id, note)
SELECT u.id, 'owner'
FROM auth.users u, _setup_me m
WHERE LOWER(u.email) = LOWER(m.email)
ON CONFLICT (user_id) DO NOTHING;

-- Your forever pass: Pro, no subscription, no expiry.
INSERT INTO entitlements (account_id, plan, source, status, note)
SELECT a.id, 'pro', 'admin_grant', 'active', 'owner — founding forever pass'
FROM accounts a
JOIN auth.users u ON u.id = a.owner_user_id, _setup_me m
WHERE LOWER(u.email) = LOWER(m.email)
ON CONFLICT (account_id, source) DO UPDATE
  SET plan = 'pro', status = 'active', expires_at = NULL;

-- Record it as a granted pass too, so it shows in the Admin page's list.
INSERT INTO admin_grants (email, account_id, plan, note, claimed_at)
SELECT u.email, a.id, 'pro', 'owner — founding forever pass', NOW()
FROM auth.users u
JOIN accounts a ON a.owner_user_id = u.id, _setup_me m
WHERE LOWER(u.email) = LOWER(m.email)
ON CONFLICT DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════════════
-- Tell the Supabase CLI these migrations are already applied, so a later
-- `supabase db push` skips them instead of re-running them.
-- ═══════════════════════════════════════════════════════════════════════════

DO $setup$
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    INSERT INTO supabase_migrations.schema_migrations (version)
    SELECT v FROM (VALUES
      ('20260917010000'), ('20260917020000'), ('20260917030000'),
      ('20260917040000'), ('20260917050000'), ('20260917060000')
    ) AS t(v)
    WHERE NOT EXISTS (
      SELECT 1 FROM supabase_migrations.schema_migrations s WHERE s.version = t.v
    );
  END IF;
END $setup$;

-- ═══════════════════════════════════════════════════════════════════════════
-- Did it work?
-- ═══════════════════════════════════════════════════════════════════════════

SELECT '1. tables created' AS check,
       CASE WHEN to_regclass('public.admin_users') IS NOT NULL
            AND to_regclass('public.entitlements') IS NOT NULL
            AND to_regclass('public.subscriptions') IS NOT NULL
            THEN 'yes' ELSE 'NO' END AS result
UNION ALL
SELECT '2. your auth user',
       COALESCE((SELECT 'yes' FROM auth.users u, _setup_me m
                  WHERE LOWER(u.email) = LOWER(m.email)),
                'NO — that email has never signed in. Sign up first, then re-run this file.')
UNION ALL
SELECT '3. you are an admin',
       COALESCE((SELECT 'yes — Admin appears in the sidebar'
                   FROM admin_users au JOIN auth.users u ON u.id = au.user_id, _setup_me m
                  WHERE LOWER(u.email) = LOWER(m.email)),
                'NO — check 2 failed')
UNION ALL
SELECT '4. your plan',
       COALESCE((SELECT e.plan || ' (from ' || e.source || ')'
                   FROM accounts a JOIN auth.users u ON u.id = a.owner_user_id, _setup_me m
                   CROSS JOIN LATERAL public.effective_entitlement(a.id) e
                  WHERE LOWER(u.email) = LOWER(m.email)),
                'NO account row')
UNION ALL
SELECT '5. total accounts', (SELECT COUNT(*)::TEXT FROM accounts)
ORDER BY 1;
