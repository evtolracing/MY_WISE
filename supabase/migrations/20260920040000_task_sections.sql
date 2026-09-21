-- ============================================================
-- MY WISE — sections inside a folder
-- 20260920040000_task_sections.sql
--
-- A folder holds one finite piece of work. Anything bigger than a weekend has
-- stages inside it — a kitchen remodel is demolition, then plumbing, then
-- tiling, then the bits at the end nobody enjoys — and a folder with thirty
-- loose tasks in it is a list you stop reading.
--
-- So: named sections, belonging to a folder, ordered the way you arrange them.
--
--   life_area_id  where in your life this sits.     Permanent.
--   project_id    which piece of work.              Finite.
--   section_id    which part of that piece of work. Finite, and INSIDE it.
--
-- Deliberately NOT nested folders. A section cannot hold another section, it
-- cannot move between folders, and it does not appear in the sidebar. It is a
-- heading inside one folder's list, which is the whole job.
--
-- ── Two delete rules, and they differ on purpose ─────────────────────────────
--
--   task_sections.project_id  ON DELETE CASCADE   — a section without its
--                                                   folder means nothing.
--   tasks.section_id          ON DELETE SET NULL  — the work survives.
--
-- Together those give the behaviour you want when a folder is deleted: the
-- sections go, and every task inside them is left loose in the task list,
-- exactly as it already was for the folder itself. Nothing the person wrote
-- down is ever destroyed by removing a container.
-- ============================================================

CREATE TABLE IF NOT EXISTS task_sections (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id  UUID REFERENCES accounts(id) ON DELETE CASCADE,
  -- NOT NULL: a section is part of a folder, not a thing in its own right.
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  ALTER TABLE task_sections ADD CONSTRAINT task_sections_name_not_blank
    CHECK (length(btrim(name)) > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Unique within one folder, case-insensitively. Two folders may both have a
-- "Planning"; one folder may not have two.
CREATE UNIQUE INDEX IF NOT EXISTS task_sections_project_name_idx
  ON task_sections(project_id, lower(name));

CREATE INDEX IF NOT EXISTS task_sections_project_idx
  ON task_sections(project_id, sort_order);

-- ── Triggers ──────────────────────────────────────────────────────────────────

DROP TRIGGER IF EXISTS set_updated_at ON task_sections;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON task_sections
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

DROP TRIGGER IF EXISTS stamp_account_id ON task_sections;
CREATE TRIGGER stamp_account_id
  BEFORE INSERT ON task_sections
  FOR EACH ROW EXECUTE FUNCTION public.stamp_account_id();

-- Trimmed on the way in, for the same reason folders are: the unique index
-- compares lower(name) and every reader compares it trimmed, so without this
-- "Plumbing" and "Plumbing " are two rows to Postgres and one name to a
-- person — which then reads as permanently ambiguous with no way to fix it.
CREATE OR REPLACE FUNCTION public.normalise_task_section()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.name := btrim(NEW.name);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS normalise_task_section ON task_sections;
CREATE TRIGGER normalise_task_section
  BEFORE INSERT OR UPDATE ON task_sections
  FOR EACH ROW EXECUTE FUNCTION public.normalise_task_section();

-- A section may not be moved to another folder.
--
-- Every task pointing at it would instantly be in a section belonging to a
-- folder it is not in, and the invariant below has no way to tell that from a
-- fresh mistake. Refusing is the only honest answer; make a new section and
-- move the tasks.
CREATE OR REPLACE FUNCTION public.freeze_task_section_project()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'A section belongs to its folder and cannot be moved'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS freeze_task_section_project ON task_sections;
CREATE TRIGGER freeze_task_section_project
  BEFORE UPDATE OF project_id ON task_sections
  FOR EACH ROW EXECUTE FUNCTION public.freeze_task_section_project();

-- ── RLS ───────────────────────────────────────────────────────────────────────

ALTER TABLE task_sections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own task sections" ON task_sections;
CREATE POLICY "Users manage own task sections"
  ON task_sections FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ── The link on tasks ─────────────────────────────────────────────────────────

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS section_id UUID
    REFERENCES task_sections(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS tasks_section_idx
  ON tasks(section_id) WHERE section_id IS NOT NULL;

-- ── The invariant that matters ────────────────────────────────────────────────
--
-- A task's section must belong to the task's own folder. Without this you get
-- a task in "Kitchen remodel" sitting under a heading that only exists inside
-- "Q4 launch", and the list renders it in a folder it is not in.
--
-- The hard part is that two different things both violate it, and they want
-- opposite answers:
--
--   1. The task is being MOVED to another folder and still carries its old
--      section. That is not a mistake, it is a drag onto a folder chip, and
--      it happens constantly. The section is simply no longer applicable, so
--      it is CLEARED. Rejecting would break dragging between folders.
--
--   2. Somebody is SETTING section_id to a section of a different folder.
--      That is a mistake — a bad tool call, a stale id in a form — and
--      clearing it would file the task nowhere while reporting success,
--      which is the failure this codebase keeps coming back to. It is
--      REFUSED.
--
-- The two are told apart by whether section_id itself changed in this
-- statement. On INSERT there is no OLD to compare against, so anything that
-- does not match is case 2.
--
-- The message avoids the words "does not exist": _shared/schemaFallback.ts
-- reads that phrase as "the migration has not run yet" and would answer a
-- genuine rejection by dropping the column and retrying.
CREATE OR REPLACE FUNCTION public.check_task_section()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sect_project UUID;
  sect_owner   UUID;
  set_here     BOOLEAN;
BEGIN
  IF NEW.section_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT project_id, user_id INTO sect_project, sect_owner
    FROM task_sections WHERE id = NEW.section_id;

  set_here := (TG_OP = 'INSERT') OR (NEW.section_id IS DISTINCT FROM OLD.section_id);

  -- Not yours, or not there at all. Never silently cleared: somebody asked
  -- for something specific and did not get it.
  IF sect_owner IS NULL OR sect_owner <> NEW.user_id THEN
    RAISE EXCEPTION 'No such section on this account'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF sect_project IS DISTINCT FROM NEW.project_id THEN
    IF set_here THEN
      RAISE EXCEPTION 'That section belongs to a different folder'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    -- Case 1: the task moved folders and left its section behind.
    NEW.section_id := NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_task_section() FROM PUBLIC;

DROP TRIGGER IF EXISTS check_task_section ON tasks;
CREATE TRIGGER check_task_section
  BEFORE INSERT OR UPDATE OF section_id, project_id, user_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.check_task_section();

-- ── How full is each section ──────────────────────────────────────────────────
--
-- Same reasoning as project_progress: the browser's task list is filtered, so
-- it cannot be counted for a heading that claims to describe the section.
CREATE OR REPLACE VIEW section_progress
WITH (security_invoker = true) AS
SELECT
  s.id                                          AS section_id,
  s.project_id,
  s.user_id,
  COUNT(t.id)                                   AS total,
  COUNT(t.id) FILTER (WHERE t.status = 'done')  AS done,
  COUNT(t.id) FILTER (WHERE t.status <> 'done') AS open
FROM task_sections s
LEFT JOIN tasks t
  ON t.section_id = s.id
 AND t.status <> 'cancelled'
GROUP BY s.id, s.project_id, s.user_id;

GRANT SELECT ON section_progress TO authenticated;

-- ── Realtime ──────────────────────────────────────────────────────────────────

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE task_sections;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
