-- ============================================================================
-- Paste this whole file into the Supabase SQL Editor and run it.
-- It changes nothing. It tells you exactly which pieces are live.
--
-- If you sign in with a different address, replace every occurrence of
-- evtolracing@gmail.com below (there are five).
-- ============================================================================

WITH me AS (SELECT 'evtolracing@gmail.com'::TEXT AS email)

-- 1. Did the migrations run at all?
SELECT
  '1. migrations applied' AS check,
  CASE WHEN to_regclass('public.admin_users') IS NULL
       THEN 'NO — run: supabase db push'
       ELSE 'yes' END AS result
UNION ALL

SELECT
  '2. billing tables',
  CASE WHEN to_regclass('public.subscriptions') IS NULL
       THEN 'NO — the billing migration has not run'
       ELSE 'yes' END
UNION ALL

SELECT
  '3. admin view fix',
  CASE
    WHEN to_regclass('public.admin_accounts') IS NULL THEN 'NO — gating migration has not run'
    WHEN EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'admin_accounts'
        AND COALESCE(
              (SELECT option_value FROM pg_options_to_table(c.reloptions)
                WHERE option_name = 'security_invoker'), 'false') = 'true'
    ) THEN 'NO — still the broken version, apply 20260917060000_admin_view_fix.sql'
    ELSE 'yes' END
UNION ALL

-- 4. Does your user exist?
SELECT
  '4. your auth user',
  COALESCE(
    (SELECT 'yes — ' || id::TEXT FROM auth.users, me WHERE LOWER(auth.users.email) = LOWER(me.email)),
    'NO — no account with that email has ever signed in')
UNION ALL

-- 5. THE ONE THAT MATTERS: are you an admin?
SELECT
  '5. you are an admin',
  CASE
    WHEN to_regclass('public.admin_users') IS NULL THEN 'cannot tell — migrations have not run'
    WHEN EXISTS (
      SELECT 1 FROM admin_users au
      JOIN auth.users u ON u.id = au.user_id, me
      WHERE LOWER(u.email) = LOWER(me.email)
    ) THEN 'yes — the Admin link should appear in the sidebar'
    ELSE 'NO — run the INSERT at the bottom of this file'
  END
UNION ALL

-- 6. Your own plan
SELECT
  '6. your plan',
  COALESCE(
    (SELECT e.plan || ' (from ' || e.source || ')'
       FROM accounts a
       JOIN auth.users u ON u.id = a.owner_user_id, me
       CROSS JOIN LATERAL public.effective_entitlement(a.id) e
      WHERE LOWER(u.email) = LOWER(me.email)),
    'no account row — the signup trigger has not run for you')
UNION ALL

SELECT '7. total accounts', COALESCE((SELECT COUNT(*)::TEXT FROM accounts), 'n/a')
UNION ALL
SELECT '8. live forever passes',
  COALESCE((SELECT COUNT(*)::TEXT FROM admin_grants WHERE revoked_at IS NULL), 'n/a');


-- ============================================================================
-- If check 5 said NO, run this. The bootstrap INSERT in the gating migration
-- only worked if your auth.users row already existed when it ran.
-- ============================================================================

-- INSERT INTO admin_users (user_id, note)
-- SELECT id, 'owner'
-- FROM auth.users
-- WHERE LOWER(email) = LOWER('evtolracing@gmail.com')
-- ON CONFLICT (user_id) DO NOTHING;


-- ============================================================================
-- And to give yourself a forever pass without using the UI at all:
-- ============================================================================

-- INSERT INTO entitlements (account_id, plan, source, status, note)
-- SELECT a.id, 'pro', 'admin_grant', 'active', 'owner'
-- FROM accounts a
-- JOIN auth.users u ON u.id = a.owner_user_id
-- WHERE LOWER(u.email) = LOWER('evtolracing@gmail.com')
-- ON CONFLICT (account_id, source) DO UPDATE
--   SET plan = 'pro', status = 'active', expires_at = NULL;
