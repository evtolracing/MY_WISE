-- ============================================================
-- MY WISE — scheduled agents that actually run
-- 20260920010000_agent_schedule.sql
--
-- The Agents page has offered schedules since March. You can pick "Every
-- morning 7am", the card displays it, the Dashboard counts it under
-- "N scheduled" — and nothing has ever run one. `agents.next_run_at` has
-- existed in the schema since the first migration and not one line of code in
-- the product has ever written to it. The only caller of the agent runner is
-- the Run Now button.
--
-- ── Why the trigger is not in here ──
--
-- The obvious build is pg_cron + pg_net posting to the edge function. That
-- needs the service-role key reachable from SQL, and the service-role key
-- bypasses row-level security entirely — it is the one credential in this
-- system that can read every account's data. This project's rule is that API
-- keys live in function secrets and never in the database, and a key in a
-- vault row or a database setting is still in the database.
--
-- So the work is split at the security boundary:
--
--   * SQL decides WHO is due and hands them over, atomically. No HTTP, no
--     secrets, nothing here that a leaked database gives an attacker.
--   * An edge function does the running. It holds the key, it is reached with
--     a shared secret, and it is poked on a schedule from outside.
--
-- Cron parsing is not in here either, for a different reason: it is the part
-- most likely to be subtly wrong, and in plpgsql it is untestable. It lives
-- in _shared/cron.ts with a test file, and the scheduler writes the answer
-- back into next_run_at.
-- ============================================================

-- ── Who is due ────────────────────────────────────────────────────────────────

-- Partial, because the overwhelming majority of agents are manual and there is
-- no sense indexing their NULLs.
CREATE INDEX IF NOT EXISTS agents_due_idx
  ON agents (next_run_at)
  WHERE active AND trigger_type = 'schedule' AND next_run_at IS NOT NULL;

-- How long a claimed agent is held before another sweep may pick it up again.
-- Long enough that a slow run is not started twice, short enough that a
-- scheduler that dies mid-batch does not strand an agent until somebody
-- notices. A crashed run costs one late briefing, not a silent stop.
--
-- Expressed as a function rather than a constant so the value has one home.
CREATE OR REPLACE FUNCTION public.agent_run_lease()
RETURNS INTERVAL
LANGUAGE sql IMMUTABLE
AS $$ SELECT INTERVAL '30 minutes' $$;

/*
 * Claim the agents that are due, and hand them over exactly once.
 *
 * The UPDATE ... RETURNING is the whole point: selecting a batch and then
 * marking it in a second statement leaves a window where two sweeps overlap
 * and both run the same agent. One statement, one claim.
 *
 * Claiming pushes next_run_at forward by the lease rather than clearing it.
 * Clearing it would mean an agent whose scheduler crashed mid-run never
 * becomes due again — the stranded-forever failure, which is indistinguishable
 * from the bug this migration exists to fix.
 *
 * The caller replaces next_run_at with the true next occurrence once the run
 * finishes. If it never does, the lease expires and the agent is retried.
 */
CREATE OR REPLACE FUNCTION public.claim_due_agents(p_limit INT DEFAULT 20)
RETURNS TABLE (
  id              UUID,
  user_id         UUID,
  name            TEXT,
  schedule_cron   TEXT,
  timezone        TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT a.id
      FROM agents a
     WHERE a.active
       AND a.trigger_type = 'schedule'
       AND a.schedule_cron IS NOT NULL
       AND a.next_run_at IS NOT NULL
       AND a.next_run_at <= NOW()
     ORDER BY a.next_run_at
     -- SKIP LOCKED so two sweeps running at once take different rows rather
     -- than one waiting on the other's transaction.
     FOR UPDATE SKIP LOCKED
     LIMIT GREATEST(1, LEAST(p_limit, 100))
  )
  UPDATE agents a
     SET next_run_at = NOW() + agent_run_lease()
    FROM due
   WHERE a.id = due.id
  RETURNING a.id, a.user_id, a.name, a.schedule_cron,
            (SELECT p.timezone FROM profiles p WHERE p.id = a.user_id);
END;
$$;

-- SECURITY DEFINER functions are granted to PUBLIC by default, which would let
-- any signed-in browser claim every account's agents. Only the service role
-- has any business calling this.
REVOKE ALL ON FUNCTION public.claim_due_agents(INT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.claim_due_agents(INT) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.claim_due_agents(INT) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.claim_due_agents(INT) TO service_role';
  END IF;
END $$;

-- ── Keeping next_run_at honest ────────────────────────────────────────────────

/*
 * An agent that is switched off, or moved off a schedule, must stop being due.
 * An agent that is switched back on must become due again without anyone
 * having to edit it.
 *
 * NULL here means "not scheduled". The scheduler treats an active, scheduled
 * agent with a NULL next_run_at as needing its first time computed, which is
 * how a newly created or newly re-enabled agent joins the queue.
 */
CREATE OR REPLACE FUNCTION public.sync_agent_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.trigger_type IS DISTINCT FROM 'schedule'
     OR NOT COALESCE(NEW.active, FALSE)
     OR NEW.schedule_cron IS NULL
  THEN
    NEW.next_run_at := NULL;
    RETURN NEW;
  END IF;

  -- Newly scheduled, newly re-enabled, or the expression changed: hand it to
  -- the scheduler to time. NOW() rather than NULL so an agent whose cron was
  -- edited does not have to wait for a sweep that only looks at non-NULL rows.
  IF TG_OP = 'INSERT'
     OR OLD.trigger_type IS DISTINCT FROM NEW.trigger_type
     OR OLD.schedule_cron IS DISTINCT FROM NEW.schedule_cron
     OR COALESCE(OLD.active, FALSE) IS DISTINCT FROM COALESCE(NEW.active, FALSE)
  THEN
    NEW.next_run_at := NOW();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_agent_schedule_change ON agents;
CREATE TRIGGER on_agent_schedule_change
  BEFORE INSERT OR UPDATE OF trigger_type, schedule_cron, active ON agents
  FOR EACH ROW EXECUTE FUNCTION public.sync_agent_schedule();

-- Existing scheduled agents have a NULL next_run_at, because nothing has ever
-- written one. Hand them all to the scheduler to time on its first sweep.
UPDATE agents
   SET next_run_at = NOW()
 WHERE active
   AND trigger_type = 'schedule'
   AND schedule_cron IS NOT NULL
   AND next_run_at IS NULL;

-- ── What ran, and whether it should have ──────────────────────────────────────

-- Records the sweeps themselves, so "my agent did not run this morning" is a
-- question with an answer rather than a shrug.
CREATE TABLE IF NOT EXISTS agent_sweeps (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  claimed     INT NOT NULL DEFAULT 0,
  succeeded   INT NOT NULL DEFAULT 0,
  failed      INT NOT NULL DEFAULT 0,
  detail      JSONB NOT NULL DEFAULT '[]'::jsonb
);

ALTER TABLE agent_sweeps ENABLE ROW LEVEL SECURITY;
-- No policy, deliberately: this is operational, not user data, and with RLS on
-- and no policy the browser roles see nothing. The service role bypasses RLS.

CREATE INDEX IF NOT EXISTS agent_sweeps_started_idx ON agent_sweeps (started_at DESC);
