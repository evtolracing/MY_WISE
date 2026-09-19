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

-- ── Bootstrap: make yourself an admin ─────────────────────────────────────────
-- Replace the address, then run this once. It is a no-op if the user does not
-- exist yet — run it again after signing up.

INSERT INTO admin_users (user_id, note)
SELECT id, 'bootstrap admin'
FROM auth.users
WHERE LOWER(email) = LOWER('evtolracing@gmail.com')
ON CONFLICT (user_id) DO NOTHING;
