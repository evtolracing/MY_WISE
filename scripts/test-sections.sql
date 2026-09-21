-- scripts/test-sections.sql
--
-- 20260920040000_task_sections.sql, against a real Postgres.
--
-- The whole feature rests on one invariant — a task's section belongs to the
-- task's own folder — and on that invariant being enforced in a way that does
-- not break dragging a task between folders. Those two pull in opposite
-- directions, which is what makes this worth testing properly.

\set ON_ERROR_STOP on

BEGIN;

-- ── Fixtures ──────────────────────────────────────────────────────────────────
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-0000-0000-00000000e001'),
  ('bbbbbbbb-0000-0000-0000-00000000e002')
ON CONFLICT DO NOTHING;

SET request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-00000000e001';

INSERT INTO projects (id, user_id, name) VALUES
  ('91000000-0000-0000-0000-00000000e001',
   'aaaaaaaa-0000-0000-0000-00000000e001', 'Kitchen remodel'),
  ('91000000-0000-0000-0000-00000000e002',
   'aaaaaaaa-0000-0000-0000-00000000e001', 'Q4 launch');

INSERT INTO task_sections (id, user_id, project_id, name, sort_order) VALUES
  ('92000000-0000-0000-0000-00000000e001',
   'aaaaaaaa-0000-0000-0000-00000000e001', '91000000-0000-0000-0000-00000000e001', 'Demolition', 0),
  ('92000000-0000-0000-0000-00000000e002',
   'aaaaaaaa-0000-0000-0000-00000000e001', '91000000-0000-0000-0000-00000000e001', 'Plumbing', 1),
  ('92000000-0000-0000-0000-00000000e010',
   'aaaaaaaa-0000-0000-0000-00000000e001', '91000000-0000-0000-0000-00000000e002', 'Planning', 0);

-- ── 1. A section belongs to the task's own folder ────────────────────────────
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  -- The good case first, so a later failure cannot be blamed on the fixture.
  INSERT INTO tasks (id, user_id, title, project_id, section_id) VALUES
    ('7a600000-0000-0000-0000-00000000e001',
     'aaaaaaaa-0000-0000-0000-00000000e001', 'Pull the old units',
     '91000000-0000-0000-0000-00000000e001', '92000000-0000-0000-0000-00000000e001');

  -- A section from ANOTHER folder, named outright, is a mistake and is
  -- refused. Silently clearing it would file the task nowhere while telling
  -- the caller it worked.
  BEGIN
    INSERT INTO tasks (user_id, title, project_id, section_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001', 'Wrong section',
            '91000000-0000-0000-0000-00000000e001', '92000000-0000-0000-0000-00000000e010');
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task took a section belonging to a different folder';

  -- And the same through an update.
  filed := FALSE;
  BEGIN
    UPDATE tasks SET section_id = '92000000-0000-0000-0000-00000000e010'
     WHERE id = '7a600000-0000-0000-0000-00000000e001';
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task was MOVED into a section of a different folder';
END $$;

-- A task with no folder cannot hold a section either.
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    INSERT INTO tasks (user_id, title, section_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001', 'Loose but sectioned',
            '92000000-0000-0000-0000-00000000e001');
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task with no folder was given a section';
END $$;

-- ── 2. Moving a task between folders CLEARS its section ──────────────────────
-- This is the case that must not raise. Dragging a task onto another folder's
-- chip is an everyday gesture; refusing it because the task still carries a
-- section from where it used to live would make dragging useless.
DO $$
DECLARE sect UUID; proj UUID;
BEGIN
  UPDATE tasks SET project_id = '91000000-0000-0000-0000-00000000e002'
   WHERE id = '7a600000-0000-0000-0000-00000000e001';

  SELECT project_id, section_id INTO proj, sect FROM tasks
   WHERE id = '7a600000-0000-0000-0000-00000000e001';

  ASSERT proj = '91000000-0000-0000-0000-00000000e002', 'the move itself did not happen';
  ASSERT sect IS NULL, 'the task kept a section belonging to the folder it left';
END $$;

-- Taking a task out of every folder clears it too.
DO $$
DECLARE sect UUID;
BEGIN
  UPDATE tasks SET project_id = '91000000-0000-0000-0000-00000000e001',
                   section_id = '92000000-0000-0000-0000-00000000e002'
   WHERE id = '7a600000-0000-0000-0000-00000000e001';

  UPDATE tasks SET project_id = NULL
   WHERE id = '7a600000-0000-0000-0000-00000000e001';

  SELECT section_id INTO sect FROM tasks
   WHERE id = '7a600000-0000-0000-0000-00000000e001';
  ASSERT sect IS NULL, 'a task with no folder is still holding a section';
END $$;

-- ── 3. Sections cannot be borrowed across accounts ───────────────────────────
INSERT INTO projects (id, user_id, name) VALUES
  ('91000000-0000-0000-0000-00000000e020',
   'bbbbbbbb-0000-0000-0000-00000000e002', 'Not yours');
INSERT INTO task_sections (id, user_id, project_id, name) VALUES
  ('92000000-0000-0000-0000-00000000e020',
   'bbbbbbbb-0000-0000-0000-00000000e002', '91000000-0000-0000-0000-00000000e020', 'Theirs');

DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    INSERT INTO tasks (user_id, title, project_id, section_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001', 'Sneaky',
            '91000000-0000-0000-0000-00000000e001', '92000000-0000-0000-0000-00000000e020');
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task took a section from another account';
END $$;

-- A section id that does not exist at all fails the same way.
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    INSERT INTO tasks (user_id, title, project_id, section_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001', 'Phantom',
            '91000000-0000-0000-0000-00000000e001', '92000000-0000-0000-0000-0000000000ff');
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task pointed at a section that does not exist';
END $$;

-- ── 4. A section stays in its folder for good ────────────────────────────────
DO $$
DECLARE moved BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE task_sections SET project_id = '91000000-0000-0000-0000-00000000e002'
     WHERE id = '92000000-0000-0000-0000-00000000e001';
    moved := TRUE;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT moved, 'a section was moved to another folder, stranding every task in it';

  -- Renaming and reordering are of course fine.
  UPDATE task_sections SET name = 'Strip out', sort_order = 5
   WHERE id = '92000000-0000-0000-0000-00000000e001';
END $$;

-- ── 5. Names are unique within a folder, trimmed, and not blank ──────────────
DO $$
DECLARE took BOOLEAN := FALSE; stored TEXT;
BEGIN
  BEGIN
    INSERT INTO task_sections (user_id, project_id, name)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001',
            '91000000-0000-0000-0000-00000000e001', 'plumbing');
    took := TRUE;
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT NOT took, 'two sections in one folder differing only in case';

  -- The same name in a DIFFERENT folder is fine — that is the point.
  INSERT INTO task_sections (user_id, project_id, name)
  VALUES ('aaaaaaaa-0000-0000-0000-00000000e001',
          '91000000-0000-0000-0000-00000000e002', 'Plumbing');

  INSERT INTO task_sections (id, user_id, project_id, name) VALUES
    ('92000000-0000-0000-0000-00000000e030',
     'aaaaaaaa-0000-0000-0000-00000000e001',
     '91000000-0000-0000-0000-00000000e001', '  Tiling  ');
  SELECT name INTO stored FROM task_sections
   WHERE id = '92000000-0000-0000-0000-00000000e030';
  ASSERT stored = 'Tiling', format('name was stored as %L', stored);

  took := FALSE;
  BEGIN
    INSERT INTO task_sections (user_id, project_id, name)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001',
            '91000000-0000-0000-0000-00000000e001', '   ');
    took := TRUE;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT took, 'a section with a blank name was accepted';
END $$;

-- ── 6. Deleting takes the container, never the work ──────────────────────────
DO $$
DECLARE left_behind INT; sect UUID; sections_left INT;
BEGIN
  INSERT INTO tasks (id, user_id, title, project_id, section_id) VALUES
    ('7a600000-0000-0000-0000-00000000e010',
     'aaaaaaaa-0000-0000-0000-00000000e001', 'Rip out the tiles',
     '91000000-0000-0000-0000-00000000e001', '92000000-0000-0000-0000-00000000e030');

  -- Deleting the SECTION leaves the task in the folder, just unsectioned.
  DELETE FROM task_sections WHERE id = '92000000-0000-0000-0000-00000000e030';

  SELECT COUNT(*) INTO left_behind FROM tasks
   WHERE id = '7a600000-0000-0000-0000-00000000e010';
  ASSERT left_behind = 1, 'deleting a section deleted the task inside it';

  SELECT section_id INTO sect FROM tasks
   WHERE id = '7a600000-0000-0000-0000-00000000e010';
  ASSERT sect IS NULL, 'the task still points at a section that is gone';

  SELECT COUNT(*) INTO left_behind FROM tasks
   WHERE id = '7a600000-0000-0000-0000-00000000e010'
     AND project_id = '91000000-0000-0000-0000-00000000e001';
  ASSERT left_behind = 1, 'deleting a section took the task out of its folder too';

  -- Deleting the FOLDER takes its sections with it, and still leaves the work.
  DELETE FROM projects WHERE id = '91000000-0000-0000-0000-00000000e001';

  SELECT COUNT(*) INTO sections_left FROM task_sections
   WHERE project_id = '91000000-0000-0000-0000-00000000e001';
  ASSERT sections_left = 0, 'a deleted folder left its sections behind';

  SELECT COUNT(*) INTO left_behind FROM tasks
   WHERE id = '7a600000-0000-0000-0000-00000000e010';
  ASSERT left_behind = 1, 'deleting a folder deleted the tasks inside its sections';
END $$;

-- ── 7. section_progress counts what is open ──────────────────────────────────
INSERT INTO task_sections (id, user_id, project_id, name) VALUES
  ('92000000-0000-0000-0000-00000000e040',
   'aaaaaaaa-0000-0000-0000-00000000e001', '91000000-0000-0000-0000-00000000e002', 'Counting');

INSERT INTO tasks (user_id, title, project_id, section_id, status) VALUES
  ('aaaaaaaa-0000-0000-0000-00000000e001', 'a', '91000000-0000-0000-0000-00000000e002', '92000000-0000-0000-0000-00000000e040', 'todo'),
  ('aaaaaaaa-0000-0000-0000-00000000e001', 'b', '91000000-0000-0000-0000-00000000e002', '92000000-0000-0000-0000-00000000e040', 'done'),
  ('aaaaaaaa-0000-0000-0000-00000000e001', 'c', '91000000-0000-0000-0000-00000000e002', '92000000-0000-0000-0000-00000000e040', 'cancelled');

DO $$
DECLARE r RECORD; n INT;
BEGIN
  SELECT * INTO r FROM section_progress
   WHERE section_id = '92000000-0000-0000-0000-00000000e040';
  ASSERT r.total = 2, format('cancelled work should not count, got %s', r.total);
  ASSERT r.open = 1, format('expected 1 open, got %s', r.open);
  ASSERT r.done = 1, format('expected 1 done, got %s', r.done);

  -- An empty section is still a row, or a freshly made heading renders as
  -- nothing at all.
  SELECT COUNT(*) INTO n FROM section_progress
   WHERE section_id = '92000000-0000-0000-0000-00000000e010';
  ASSERT n = 1, 'an empty section fell out of section_progress';
END $$;

-- ── Housekeeping ─────────────────────────────────────────────────────────────
DO $$
DECLARE n INT;
BEGIN
  SELECT COUNT(*) INTO n FROM pg_class
   WHERE relname = 'task_sections' AND relrowsecurity;
  ASSERT n = 1, 'row level security is not enabled on task_sections';

  SELECT COUNT(*) INTO n FROM pg_class
   WHERE relname = 'section_progress'
     AND reloptions @> ARRAY['security_invoker=true'];
  ASSERT n = 1, 'section_progress must be security_invoker';
END $$;

DO $$
DECLARE anon_can BOOLEAN;
BEGIN
  SELECT has_function_privilege('anon', 'public.check_task_section()', 'EXECUTE')
    INTO anon_can;
  ASSERT NOT anon_can, 'a SECURITY DEFINER trigger function must not be callable by anon';
END $$;

-- The rejection must not read as a pending migration to schemaFallback.ts.
DO $$
DECLARE msg TEXT;
BEGIN
  BEGIN
    INSERT INTO tasks (user_id, title, project_id, section_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000e001', 'Nope',
            '91000000-0000-0000-0000-00000000e002', '92000000-0000-0000-0000-0000000000ff');
    ASSERT FALSE, 'the section check did not fire';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
  END;
  ASSERT msg NOT ILIKE '%does not exist%',
    format('the rejection would be mistaken for a pending migration: %L', msg);
END $$;

ROLLBACK;

\echo 'task sections: OK'
