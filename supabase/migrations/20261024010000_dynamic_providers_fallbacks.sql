-- Providers and fallbacks are admin data, not migrations.
--
-- Two changes:
--
--   1. An admin can register a provider from the Models tab. The host allowlist
--      in enforce_provider_base_url() existed so that a credential could only be
--      sent to hosts someone had reviewed. That protection is kept for the
--      built-in providers; a provider added through the admin gets a different
--      one, below, because the allowlist is exactly what stops it being dynamic.
--
--   2. Each surface gets an ordered list of models to try when its model cannot
--      answer. Primary stays in billing_settings; this table holds positions 1+.

-- ── 1. Custom providers ──────────────────────────────────────────────────────

ALTER TABLE providers ADD COLUMN IF NOT EXISTS custom BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.enforce_provider_base_url()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Whether a row may point anywhere is decided when it is created. If an
  -- UPDATE could flip it, the allowlist below would protect nothing.
  IF TG_OP = 'UPDATE' AND NEW.custom IS DISTINCT FROM OLD.custom THEN
    RAISE EXCEPTION 'providers.custom cannot be changed'
      USING HINT = 'custom_immutable';
  END IF;

  IF NEW.base_url IS NULL THEN RETURN NEW; END IF;

  IF NEW.base_url !~ '^https://' THEN
    RAISE EXCEPTION 'provider base_url must be https'
      USING HINT = 'insecure_base_url';
  END IF;

  IF NEW.custom THEN
    -- A real public domain name: no credentials in the URL, no port, no IP
    -- literal, no single-label or internal-looking host.
    IF NEW.base_url !~* '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(/[A-Za-z0-9._~%:+/-]*)?$'
       OR NEW.base_url ~* '^https://[^/]*\.(local|localhost|internal|lan|home|corp|intranet)(/|$)' THEN
      RAISE EXCEPTION 'provider base_url % is not a public https domain', NEW.base_url
        USING HINT = 'base_url_not_allowed';
    END IF;

    -- The point of the allowlist was that a key only goes to hosts someone
    -- chose. A custom provider reads the secret it names, so that secret must
    -- be its own: sharing ANTHROPIC_API_KEY with an arbitrary host would send
    -- the Anthropic key there. A fresh secret can only have been created by
    -- someone with access to the function secrets, which an admin session alone
    -- is not.
    IF EXISTS (
      SELECT 1 FROM providers p
      WHERE p.secret_name = NEW.secret_name AND p.id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'secret % is already used by another provider', NEW.secret_name
        USING HINT = 'secret_name_in_use';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.base_url !~ '^https://(api\.anthropic\.com|api\.openai\.com|openrouter\.ai|api\.deepseek\.com|api\.groq\.com|api\.together\.xyz|api\.mistral\.ai)(/|$)' THEN
    RAISE EXCEPTION 'provider base_url host % is not on the allowlist', NEW.base_url
      USING HINT = 'base_url_not_allowed';
  END IF;

  RETURN NEW;
END;
$$;

-- ── 2. Fallback order per surface ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS surface_fallbacks (
  surface    TEXT NOT NULL CHECK (surface IN ('chat', 'agent')),
  position   INT  NOT NULL CHECK (position BETWEEN 1 AND 10),
  model      TEXT NOT NULL REFERENCES model_prices(model)
               ON UPDATE CASCADE ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (surface, position),
  UNIQUE (surface, model)
);

ALTER TABLE surface_fallbacks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS surface_fallbacks_admin ON surface_fallbacks;
CREATE POLICY surface_fallbacks_admin ON surface_fallbacks
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Same eligibility rules as model_for_surface: a fallback that is switched off,
-- retired, quarantined, or on a disabled provider is not a fallback.
CREATE OR REPLACE FUNCTION public.fallbacks_for_surface(surface TEXT)
RETURNS TABLE (model TEXT, provider_id TEXT, adapter TEXT, base_url TEXT,
               secret_name TEXT, supports_tools BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT mp.model, p.id, p.adapter, p.base_url, p.secret_name, mp.supports_tools
  FROM surface_fallbacks sf
  JOIN model_prices mp ON mp.model = sf.model
  JOIN providers p ON p.id = mp.provider_id
  WHERE sf.surface = fallbacks_for_surface.surface
    AND mp.active
    AND p.enabled
    AND mp.unavailable_since IS NULL
    AND (mp.retired_at IS NULL OR mp.retired_at > CURRENT_DATE)
  ORDER BY sf.position;
$$;

REVOKE ALL ON FUNCTION public.fallbacks_for_surface(TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.fallbacks_for_surface(TEXT) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.fallbacks_for_surface(TEXT) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.fallbacks_for_surface(TEXT) TO service_role';
  END IF;
END $$;
