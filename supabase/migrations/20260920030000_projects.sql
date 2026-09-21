-- ============================================================
-- MY WISE — folders for work
-- 20260920030000_projects.sql
--
-- Until now a task could be filed in exactly one way: a life area. Six of
-- them, seeded at signup, and no screen anywhere to rename or add one. That is
-- a reasonable set of permanent buckets — Work, Health, Family — and a hopeless
-- way to hold "the kitchen remodel", which is not a part of your life, it is a
-- thing that ends.
--
-- So this adds the second axis rather than replacing the first:
--
--   life_area_id  where in your life this sits.   Permanent. Six-ish. Shared
--                 with goals, habits, events and every analytics rollup.
--   project_id    which piece of work this is part of. Finite. Archived when
--                 it is finished. Tasks only.
--
-- A task can have both, either, or neither, and nothing requires one. The most
-- common shape is a project that belongs to a life area — "Kitchen remodel"
-- under Family — and tasks inheriting the area from the project when they are
-- created inside it, which the app does in the form rather than here: a
-- database trigger that silently rewrites life_area_id would fight anyone who
-- deliberately filed one task elsewhere.
--
-- ── The one decision worth arguing about ─────────────────────────────────────
--
-- tasks.project_id is ON DELETE SET NULL, not CASCADE.
--
-- Deleting a folder must never delete the work inside it. A folder is a way of
-- looking at tasks; it is not the tasks. Someone who tidies up by removing an
-- old project and finds forty tasks gone with it has lost real data to a
-- housekeeping gesture, and there is no undo anywhere in this app. Emptying
-- the folder leaves the tasks loose in the list, which is recoverable and
-- obvious. The UI says so before it deletes, and archiving is offered first.
-- ============================================================

-- ── The table ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS projects (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id   UUID REFERENCES accounts(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT,
  color        TEXT NOT NULL DEFAULT '#D4AF52',
  icon         TEXT NOT NULL DEFAULT '📁',
  -- Optional. A folder that sits in a life area lets the whole folder be
  -- filtered with that area; one that does not is simply uncategorised, which
  -- is a legitimate state and not worth forcing a choice over at creation.
  life_area_id UUID REFERENCES life_areas(id) ON DELETE SET NULL,
  -- Two states, deliberately. 'done' as a third would immediately raise the
  -- question of what a done folder with open tasks in it means, and there is
  -- no good answer. Archived means off the list; the tasks are untouched.
  status       TEXT NOT NULL DEFAULT 'active'
               CHECK (status IN ('active','archived')),
  target_date  DATE,
  sort_order   INT NOT NULL DEFAULT 0,
  archived_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A folder called '   ' is indistinguishable from a bug in the sidebar.
DO $$
BEGIN
  ALTER TABLE projects ADD CONSTRAINT projects_name_not_blank
    CHECK (length(btrim(name)) > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Unique among ACTIVE folders only, case-insensitively.
--
-- Case-insensitive because "Kitchen Remodel" and "kitchen remodel" are one
-- folder to a person and two to Postgres, and because the assistant resolves
-- folders the user names out loud — an ambiguous name is a wrong answer.
--
-- Active-only because a name should become free again once the work is
-- finished and filed away: "Q4 launch" comes round every year, and refusing it
-- because a two-year-old archived folder holds the name is the kind of rule
-- that makes people put a 2 on the end for ever.
CREATE UNIQUE INDEX IF NOT EXISTS projects_user_active_name_idx
  ON projects(user_id, lower(name))
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS projects_user_idx
  ON projects(user_id, status, sort_order);

CREATE INDEX IF NOT EXISTS projects_life_area_idx
  ON projects(life_area_id) WHERE life_area_id IS NOT NULL;

-- ── Triggers ──────────────────────────────────────────────────────────────────

-- Both of these already exist and are applied by name to every user-scoped
-- table; projects was created after that loop ran, so it gets them here.
DROP TRIGGER IF EXISTS set_updated_at ON projects;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

DROP TRIGGER IF EXISTS stamp_account_id ON projects;
CREATE TRIGGER stamp_account_id
  BEFORE INSERT ON projects
  FOR EACH ROW EXECUTE FUNCTION public.stamp_account_id();

-- Two things the writer should not have to remember.
--
-- `archived_at` follows status rather than being sent. Three clients write
-- projects — the browser, the chat function and an agent — and a timestamp
-- only two of them remember to set is a timestamp you cannot sort by.
--
-- `name` is trimmed HERE rather than trusted from the caller, because the
-- unique index below compares lower(name) and everything that reads a folder
-- by name compares it trimmed. Without this, "Kitchen remodel" and "Kitchen
-- remodel " are two rows to the index and one name to every human and to the
-- assistant — which reports them as ambiguous for ever, and no amount of
-- typing more precisely can separate them.
CREATE OR REPLACE FUNCTION public.normalise_project()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.name := btrim(NEW.name);

  IF NEW.status = 'archived' AND NEW.archived_at IS NULL THEN
    NEW.archived_at := NOW();
  ELSIF NEW.status <> 'archived' THEN
    NEW.archived_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- The old name, from the first draft of this migration: dropped so a database
-- that ran that draft does not keep running it alongside the new one.
DROP TRIGGER IF EXISTS sync_project_archived_at ON projects;
DROP FUNCTION IF EXISTS public.sync_project_archived_at();

DROP TRIGGER IF EXISTS normalise_project ON projects;
CREATE TRIGGER normalise_project
  BEFORE INSERT OR UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION public.normalise_project();

-- ── RLS ───────────────────────────────────────────────────────────────────────

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own projects" ON projects;
CREATE POLICY "Users manage own projects"
  ON projects FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ── The link on tasks ─────────────────────────────────────────────────────────

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS project_id UUID
    REFERENCES projects(id) ON DELETE SET NULL;   -- see the header

-- Partial: most tasks are loose, and indexing several thousand NULLs per
-- account buys nothing. The query this serves — "everything in this folder" —
-- always has a project_id.
CREATE INDEX IF NOT EXISTS tasks_project_idx
  ON tasks(project_id) WHERE project_id IS NOT NULL;

-- A task may only point at a folder its own owner holds.
--
-- RLS does not cover this. The policy on tasks checks that the TASK belongs to
-- you; it says nothing about the id in project_id, so a crafted PATCH could
-- file your task inside a stranger's folder. Nothing leaks — every read of
-- that folder still goes through its own policy — but the row is a lie, and
-- "it is only wrong, not dangerous" is how the dangerous version arrives
-- later. A composite foreign key plus ON DELETE SET NULL (project_id) would
-- express this natively and is available on the Postgres this runs on; it is
-- a trigger instead because the trigger can say something a person can read,
-- and because a rule with its own name is a rule you can find again.
--
-- The message deliberately avoids the words "does not exist".
-- _shared/schemaFallback.ts classifies an error as "the migration has not run
-- yet" partly on that phrase, and would answer a genuine ownership rejection
-- by dropping the column and retrying — which would create the task with its
-- goal link silently stripped and tell the user the database is out of date.
CREATE OR REPLACE FUNCTION public.check_task_project_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  owner UUID;
BEGIN
  IF NEW.project_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT user_id INTO owner FROM projects WHERE id = NEW.project_id;

  IF owner IS NULL OR owner <> NEW.user_id THEN
    RAISE EXCEPTION 'No such folder on this account'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_task_project_owner() FROM PUBLIC;

DROP TRIGGER IF EXISTS check_task_project_owner ON tasks;
CREATE TRIGGER check_task_project_owner
  BEFORE INSERT OR UPDATE OF project_id, user_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.check_task_project_owner();

-- ── How full is each folder ───────────────────────────────────────────────────
--
-- The sidebar shows a count beside every folder and the folder header shows a
-- progress bar, which is one query for the lot rather than one per folder.
-- PostgREST cannot GROUP BY, so it is a view.
--
-- security_invoker: the counts are computed under the caller's own row-level
-- security, so this view can be granted broadly and still only ever describe
-- the caller's tasks. A SECURITY DEFINER view here would happily tell you how
-- many tasks are in somebody else's folder.
CREATE OR REPLACE VIEW project_progress
WITH (security_invoker = true) AS
SELECT
  p.id                                                   AS project_id,
  p.user_id,
  COUNT(t.id)                                            AS total,
  COUNT(t.id) FILTER (WHERE t.status = 'done')           AS done,
  COUNT(t.id) FILTER (WHERE t.status <> 'done')          AS open,
  COUNT(t.id) FILTER (
    WHERE t.status <> 'done' AND t.due_date < CURRENT_DATE
  )                                                      AS overdue
FROM projects p
LEFT JOIN tasks t
  ON t.project_id = p.id
 AND t.status <> 'cancelled'
GROUP BY p.id, p.user_id;

GRANT SELECT ON project_progress TO authenticated;

-- ── Realtime ──────────────────────────────────────────────────────────────────

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE projects;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
