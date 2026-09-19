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
