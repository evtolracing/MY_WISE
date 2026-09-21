-- scripts/test-projects.sql
--
-- 20260920030000_projects.sql, against a real Postgres.
--
-- Four things are worth proving here, and they are the four that are easy to
-- get wrong and invisible when you do:
--
--   1. Deleting a folder empties it. It does not delete the work.
--   2. A folder name is taken only while the folder is active.
--   3. You cannot file your task inside somebody else's folder.
--   4. The progress view counts what is actually open.

\set ON_ERROR_STOP on

BEGIN;

-- ── Fixtures ──────────────────────────────────────────────────────────────────
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-0000-0000-00000000f001'),
  ('bbbbbbbb-0000-0000-0000-00000000f002')
ON CONFLICT DO NOTHING;

SET request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-00000000f001';

INSERT INTO projects (id, user_id, name) VALUES
  ('90000000-0000-0000-0000-00000000f001',
   'aaaaaaaa-0000-0000-0000-00000000f001', 'Kitchen remodel');

-- ── 1. Deleting a folder must not delete the work ────────────────────────────
DO $$
DECLARE left_behind INT; still_filed INT;
BEGIN
  INSERT INTO tasks (id, user_id, title, project_id) VALUES
    ('7a500000-0000-0000-0000-00000000f001',
     'aaaaaaaa-0000-0000-0000-00000000f001', 'Measure the worktop',
     '90000000-0000-0000-0000-00000000f001'),
    ('7a500000-0000-0000-0000-00000000f002',
     'aaaaaaaa-0000-0000-0000-00000000f001', 'Get three quotes',
     '90000000-0000-0000-0000-00000000f001');

  SELECT COUNT(*) INTO still_filed FROM tasks
   WHERE project_id = '90000000-0000-0000-0000-00000000f001';
  ASSERT still_filed = 2, 'both tasks should be in the folder';

  DELETE FROM projects WHERE id = '90000000-0000-0000-0000-00000000f001';

  SELECT COUNT(*) INTO left_behind FROM tasks
   WHERE id IN ('7a500000-0000-0000-0000-00000000f001',
                '7a500000-0000-0000-0000-00000000f002');
  ASSERT left_behind = 2,
    'deleting a folder deleted the tasks inside it — project_id must be ON DELETE SET NULL';

  SELECT COUNT(*) INTO still_filed FROM tasks
   WHERE id = '7a500000-0000-0000-0000-00000000f001' AND project_id IS NULL;
  ASSERT still_filed = 1, 'the tasks should be loose, not still pointing at a dead folder';
END $$;

-- ── 2. Names: unique while active, free once archived ────────────────────────
INSERT INTO projects (id, user_id, name) VALUES
  ('90000000-0000-0000-0000-00000000f010',
   'aaaaaaaa-0000-0000-0000-00000000f001', 'Q4 launch');

DO $$
DECLARE took BOOLEAN := FALSE;
BEGIN
  BEGIN
    INSERT INTO projects (user_id, name)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000f001', 'q4 LAUNCH');
    took := TRUE;
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT NOT took, 'two active folders differing only in case must not both exist';
END $$;

DO $$
DECLARE stamped TIMESTAMPTZ;
BEGIN
  UPDATE projects SET status = 'archived'
   WHERE id = '90000000-0000-0000-0000-00000000f010';

  SELECT archived_at INTO stamped FROM projects
   WHERE id = '90000000-0000-0000-0000-00000000f010';
  ASSERT stamped IS NOT NULL, 'archiving should stamp archived_at without being asked';

  -- The name is free again now the old one is filed away.
  INSERT INTO projects (id, user_id, name) VALUES
    ('90000000-0000-0000-0000-00000000f011',
     'aaaaaaaa-0000-0000-0000-00000000f001', 'Q4 launch');

  -- And un-archiving clears the stamp rather than leaving a stale one.
  UPDATE projects SET status = 'active'
   WHERE id = '90000000-0000-0000-0000-00000000f011';
  SELECT archived_at INTO stamped FROM projects
   WHERE id = '90000000-0000-0000-0000-00000000f011';
  ASSERT stamped IS NULL, 'an active folder must not carry an archived_at';
END $$;

-- Restoring the first one would now collide with the second, and should fail
-- rather than quietly leaving two folders with the same name.
DO $$
DECLARE restored BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE projects SET status = 'active'
     WHERE id = '90000000-0000-0000-0000-00000000f010';
    restored := TRUE;
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT NOT restored, 'un-archiving onto a name that is taken must fail';
END $$;

-- ── 3. A task may not point at somebody else's folder ────────────────────────
INSERT INTO projects (id, user_id, name) VALUES
  ('90000000-0000-0000-0000-00000000f020',
   'bbbbbbbb-0000-0000-0000-00000000f002', 'Not yours');

DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    INSERT INTO tasks (user_id, title, project_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000f001', 'Sneaky',
            '90000000-0000-0000-0000-00000000f020');
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task was filed into another account''s folder';

  -- And the same through an update, which is the route RLS leaves open.
  filed := FALSE;
  BEGIN
    UPDATE tasks SET project_id = '90000000-0000-0000-0000-00000000f020'
     WHERE id = '7a500000-0000-0000-0000-00000000f001';
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task was MOVED into another account''s folder';
END $$;

-- A folder id that does not exist at all fails the same way, rather than
-- storing a dangling reference.
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    UPDATE tasks SET project_id = '90000000-0000-0000-0000-0000000000ff'
     WHERE id = '7a500000-0000-0000-0000-00000000f001';
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a task pointed at a folder that does not exist';
END $$;

-- ── 4. project_progress counts the right things ──────────────────────────────
INSERT INTO projects (id, user_id, name) VALUES
  ('90000000-0000-0000-0000-00000000f030',
   'aaaaaaaa-0000-0000-0000-00000000f001', 'Counting');

INSERT INTO tasks (user_id, title, project_id, status, due_date) VALUES
  ('aaaaaaaa-0000-0000-0000-00000000f001', 'open',      '90000000-0000-0000-0000-00000000f030', 'todo',      NULL),
  ('aaaaaaaa-0000-0000-0000-00000000f001', 'started',   '90000000-0000-0000-0000-00000000f030', 'in_progress', NULL),
  ('aaaaaaaa-0000-0000-0000-00000000f001', 'late',      '90000000-0000-0000-0000-00000000f030', 'todo',      CURRENT_DATE - 3),
  ('aaaaaaaa-0000-0000-0000-00000000f001', 'finished',  '90000000-0000-0000-0000-00000000f030', 'done',      CURRENT_DATE - 9),
  ('aaaaaaaa-0000-0000-0000-00000000f001', 'abandoned', '90000000-0000-0000-0000-00000000f030', 'cancelled', CURRENT_DATE - 9);

DO $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM project_progress
   WHERE project_id = '90000000-0000-0000-0000-00000000f030';

  ASSERT r.total = 4, format('cancelled work should not be counted at all, got total %s', r.total);
  ASSERT r.done  = 1, format('expected 1 done, got %s', r.done);
  ASSERT r.open  = 3, format('expected 3 open, got %s', r.open);
  -- The finished one is nine days past its date and must NOT read as overdue:
  -- a folder showing "1 overdue" for work that is done is a folder nobody
  -- trusts again.
  ASSERT r.overdue = 1, format('expected 1 overdue, got %s', r.overdue);
END $$;

-- An empty folder appears in the view with zeroes rather than vanishing — the
-- sidebar renders straight off this, and a missing row would render nothing.
DO $$
DECLARE r RECORD;
BEGIN
  INSERT INTO projects (id, user_id, name) VALUES
    ('90000000-0000-0000-0000-00000000f031',
     'aaaaaaaa-0000-0000-0000-00000000f001', 'Empty');

  SELECT * INTO r FROM project_progress
   WHERE project_id = '90000000-0000-0000-0000-00000000f031';

  ASSERT r.project_id IS NOT NULL, 'an empty folder fell out of project_progress';
  ASSERT r.total = 0 AND r.open = 0, 'an empty folder should count zero';
END $$;

-- ── Names are trimmed on the way in ──────────────────────────────────────────
-- Otherwise "Kitchen remodel" and "Kitchen remodel " are two rows to the
-- unique index and one name to every human and to the assistant, which then
-- reports them as ambiguous for ever.
DO $$
DECLARE stored TEXT; doubled BOOLEAN := FALSE;
BEGIN
  INSERT INTO projects (id, user_id, name) VALUES
    ('90000000-0000-0000-0000-00000000f040',
     'aaaaaaaa-0000-0000-0000-00000000f001', '  Loft conversion  ');

  SELECT name INTO stored FROM projects
   WHERE id = '90000000-0000-0000-0000-00000000f040';
  ASSERT stored = 'Loft conversion', format('name was stored as %L', stored);

  BEGIN
    INSERT INTO projects (user_id, name)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000f001', 'Loft conversion ');
    doubled := TRUE;
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT NOT doubled, 'a trailing space let the same folder name be used twice';
END $$;

-- ── The ownership rejection must not read as a missing column ────────────────
-- schemaFallback.ts treats "does not exist" as "the migration has not run",
-- and would answer this by dropping the column and retrying — creating the
-- task with its links silently stripped.
DO $$
DECLARE msg TEXT;
BEGIN
  BEGIN
    INSERT INTO tasks (user_id, title, project_id)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000f001', 'Nope',
            '90000000-0000-0000-0000-00000000f020');
    ASSERT FALSE, 'the ownership trigger did not fire';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
  END;
  ASSERT msg NOT ILIKE '%does not exist%',
    format('the rejection message would be mistaken for a pending migration: %L', msg);
END $$;

-- ── Housekeeping the schema promises elsewhere ───────────────────────────────
DO $$
DECLARE blank BOOLEAN := FALSE; n INT;
BEGIN
  BEGIN
    INSERT INTO projects (user_id, name)
    VALUES ('aaaaaaaa-0000-0000-0000-00000000f001', '   ');
    blank := TRUE;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT blank, 'a folder with a blank name should be refused';

  -- RLS is on, or every policy in this file is decoration.
  SELECT COUNT(*) INTO n FROM pg_class
   WHERE relname = 'projects' AND relrowsecurity;
  ASSERT n = 1, 'row level security is not enabled on projects';

  -- The view must be security_invoker, or it reports other accounts' counts.
  SELECT COUNT(*) INTO n FROM pg_class
   WHERE relname = 'project_progress'
     AND reloptions @> ARRAY['security_invoker=true'];
  ASSERT n = 1, 'project_progress must be security_invoker';
END $$;

ROLLBACK;

\echo 'projects: OK'
