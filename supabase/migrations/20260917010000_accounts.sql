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
