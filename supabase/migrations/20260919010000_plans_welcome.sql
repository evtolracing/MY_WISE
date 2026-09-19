-- ============================================================
-- MY WISE — remembering that someone has seen the plans
-- 20260919010000_plans_welcome.sql
--
-- A new account lands on the plans page once: everyone starts on Free, and
-- being put on a plan without ever being shown what the others do is how
-- people conclude an app is thinner than it is.
--
-- Once. Which means the fact has to be stored somewhere that follows the
-- person rather than the browser. localStorage would show it again on their
-- phone, again after clearing cookies, and again on a second laptop — and a
-- pricing page you cannot get rid of reads as a nag screen.
-- ============================================================

ALTER TABLE profiles
  -- When they saw it, not whether. A timestamp answers "has this been shown"
  -- exactly as well as a boolean and also answers "when", which is the
  -- question anyone looking at conversion will ask within a week.
  ADD COLUMN IF NOT EXISTS plans_seen_at TIMESTAMPTZ;

/**
 * Mark the plans page as seen.
 *
 * A function rather than a client-side update so it cannot be used to write
 * anything else on the row, and so "seen" always means NOW() on the server —
 * a client-supplied timestamp is a client-supplied timestamp.
 *
 * Deliberately idempotent-ish: calling it again does nothing, because the
 * first time is the one that matters and overwriting it would lose the only
 * interesting fact in the column.
 */
CREATE OR REPLACE FUNCTION public.mark_plans_seen()
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid UUID := auth.uid();
  seen TIMESTAMPTZ;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  UPDATE profiles
     SET plans_seen_at = COALESCE(plans_seen_at, NOW())
   WHERE id = uid
   RETURNING plans_seen_at INTO seen;

  -- No profile row yet: a brand-new signup can reach this before the trigger
  -- that creates one has run. Saying nothing is right — they will be shown the
  -- page, which is the safe direction to fail in.
  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN seen;
END;
$$;

-- ── Grants ───────────────────────────────────────────────────────────────────
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mark_plans_seen() FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mark_plans_seen() FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mark_plans_seen() TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mark_plans_seen() TO service_role';
  END IF;
END $$;

-- Existing accounts have already been using the app; showing them a welcome
-- screen now would be a regression dressed as a feature.
UPDATE profiles SET plans_seen_at = COALESCE(plans_seen_at, created_at, NOW())
 WHERE plans_seen_at IS NULL;
