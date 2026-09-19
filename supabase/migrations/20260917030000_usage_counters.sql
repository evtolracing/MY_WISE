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
