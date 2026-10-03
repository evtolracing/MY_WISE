-- scripts/test-proposal-folders.sql
--
-- 20260920050000_proposal_folders.sql, against a real Postgres.
--
-- apply_task_proposals() writes between two and eight rows in one call, which
-- is what makes its folder checks worth testing properly: every way of getting
-- this wrong writes several tasks somewhere nobody chose, and there is no undo
-- anywhere in this app.
--
-- Four things are asserted, and the last is the one that would be tempting to
-- skip:
--
--   1. the folder and section land on every task;
--   2. a folder that is not yours, or is archived, is REFUSED rather than
--      quietly dropped;
--   3. a section from a different folder is refused;
--   4. nothing is half-written when it is refused.

\set ON_ERROR_STOP on

BEGIN;

-- ── Fixtures ──────────────────────────────────────────────────────────────────
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-0000-0000-00000000f001'),
  ('bbbbbbbb-0000-0000-0000-00000000f002')
ON CONFLICT DO NOTHING;

SET request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-00000000f001';

INSERT INTO goals (id, user_id, title)
VALUES ('60a1aaaa-0000-0000-0000-00000000f001',
        'aaaaaaaa-0000-0000-0000-00000000f001', 'Redo the kitchen');

INSERT INTO goal_milestones (id, goal_id, user_id, title, sort_order)
VALUES ('11110000-0000-0000-0000-00000000f001',
        '60a1aaaa-0000-0000-0000-00000000f001',
        'aaaaaaaa-0000-0000-0000-00000000f001', 'Plumbing rough-in', 0);

INSERT INTO projects (id, user_id, name, status) VALUES
  ('91000000-0000-0000-0000-00000000f001',
   'aaaaaaaa-0000-0000-0000-00000000f001', 'Kitchen remodel', 'active'),
  ('91000000-0000-0000-0000-00000000f002',
   'aaaaaaaa-0000-0000-0000-00000000f001', 'Q4 launch', 'active'),
  ('91000000-0000-0000-0000-00000000f003',
   'aaaaaaaa-0000-0000-0000-00000000f001', 'Last summer''s move', 'archived');

INSERT INTO task_sections (id, user_id, project_id, name, sort_order) VALUES
  ('92000000-0000-0000-0000-00000000f001',
   'aaaaaaaa-0000-0000-0000-00000000f001',
   '91000000-0000-0000-0000-00000000f001', 'Plumbing', 0),
  ('92000000-0000-0000-0000-00000000f002',
   'aaaaaaaa-0000-0000-0000-00000000f001',
   '91000000-0000-0000-0000-00000000f002', 'Planning', 0);

-- ── 1. The folder and section reach every task ───────────────────────────────
DO $$
DECLARE n INTEGER; filed INTEGER;
BEGIN
  SELECT COUNT(*) INTO n FROM apply_task_proposals(
    '[{"title":"Cap the old supply"},{"title":"Move the stack"}]'::jsonb,
    NULL,
    '11110000-0000-0000-0000-00000000f001',
    NULL,
    'wise_breakdown',
    '91000000-0000-0000-0000-00000000f001',
    '92000000-0000-0000-0000-00000000f001'
  );
  ASSERT n = 2, format('two tasks should have been created, got %s', n);

  SELECT COUNT(*) INTO filed FROM tasks
   WHERE user_id = 'aaaaaaaa-0000-0000-0000-00000000f001'
     AND project_id = '91000000-0000-0000-0000-00000000f001'
     AND section_id = '92000000-0000-0000-0000-00000000f001';
  ASSERT filed = 2,
    format('both tasks should be in the folder AND the section, got %s', filed);
END $$;

-- Omitting the folder still works, unchanged. The whole feature is optional.
DO $$
DECLARE n INTEGER; loose INTEGER;
BEGIN
  SELECT COUNT(*) INTO n FROM apply_task_proposals(
    '[{"title":"Something with no home"}]'::jsonb
  );
  ASSERT n = 1, 'a proposal with no folder should still apply';

  SELECT COUNT(*) INTO loose FROM tasks
   WHERE title = 'Something with no home' AND project_id IS NULL;
  ASSERT loose = 1, 'a proposal with no folder should leave the task unfiled';
END $$;

-- ── 2. A folder that is not yours ────────────────────────────────────────────
INSERT INTO projects (id, user_id, name) VALUES
  ('91000000-0000-0000-0000-00000000f020',
   'bbbbbbbb-0000-0000-0000-00000000f002', 'Not yours');

DO $$
DECLARE filed BOOLEAN := FALSE; leftover INTEGER;
BEGIN
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Sneaky one"},{"title":"Sneaky two"}]'::jsonb,
      NULL, NULL, NULL, 'wise_breakdown',
      '91000000-0000-0000-0000-00000000f020'
    );
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'tasks were filed into another account''s folder';

  -- And nothing was written on the way to the refusal. The check is before the
  -- loop for exactly this reason: a check inside it would leave the first task
  -- written and the second not, with the caller told only that it failed.
  SELECT COUNT(*) INTO leftover FROM tasks WHERE title LIKE 'Sneaky%';
  ASSERT leftover = 0, format('%s tasks were left behind by a refused apply', leftover);
END $$;

-- A folder id that is nobody's fails the same way.
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Phantom"}]'::jsonb,
      NULL, NULL, NULL, 'wise_breakdown',
      '91000000-0000-0000-0000-0000000000ff'
    );
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'tasks were filed into a folder that is not there';
END $$;

-- ── 3. An archived folder is refused, not silently used ──────────────────────
-- Filing new work into work that finished last year is almost never meant, and
-- the review sheet only ever offers active folders — so an archived id here is
-- a stale payload, not a choice.
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Into the past"}]'::jsonb,
      NULL, NULL, NULL, 'wise_breakdown',
      '91000000-0000-0000-0000-00000000f003'
    );
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'tasks were filed into an archived folder';
END $$;

-- ── 4. The section must belong to the folder ─────────────────────────────────
DO $$
DECLARE filed BOOLEAN := FALSE; leftover INTEGER;
BEGIN
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Wrong section one"},{"title":"Wrong section two"}]'::jsonb,
      NULL, NULL, NULL, 'wise_breakdown',
      '91000000-0000-0000-0000-00000000f001',   -- Kitchen remodel
      '92000000-0000-0000-0000-00000000f002'    -- a section of Q4 launch
    );
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a section from another folder was accepted';

  SELECT COUNT(*) INTO leftover FROM tasks WHERE title LIKE 'Wrong section%';
  ASSERT leftover = 0, 'a refused section left tasks behind';
END $$;

-- A section with no folder at all.
--
-- The MESSAGE is asserted, not only the refusal. The trigger on `tasks`
-- refuses this case too — with "That section belongs to a different folder",
-- which is true and useless when the truth is that no folder was named. So
-- this assertion is what proves the function's own check ran at all; without
-- it the whole section block could be deleted and this suite would still
-- pass, which is how a guard nobody depends on survives in a file.
DO $$
DECLARE filed BOOLEAN := FALSE; said TEXT := '';
BEGIN
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Sectioned but loose"}]'::jsonb,
      NULL, NULL, NULL, 'wise_breakdown',
      NULL,
      '92000000-0000-0000-0000-00000000f001'
    );
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN said := SQLERRM;
  END;
  ASSERT NOT filed, 'a section was accepted without a folder';
  ASSERT said LIKE '%Name the folder too%',
    format('the refusal should say what to do about it, got: %s', said);
END $$;

-- Somebody else's section, named against your own folder.
DO $$
DECLARE filed BOOLEAN := FALSE;
BEGIN
  INSERT INTO task_sections (id, user_id, project_id, name)
  VALUES ('92000000-0000-0000-0000-00000000f020',
          'bbbbbbbb-0000-0000-0000-00000000f002',
          '91000000-0000-0000-0000-00000000f020', 'Theirs');

  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Borrowed heading"}]'::jsonb,
      NULL, NULL, NULL, 'wise_breakdown',
      '91000000-0000-0000-0000-00000000f001',
      '92000000-0000-0000-0000-00000000f020'
    );
    filed := TRUE;
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  ASSERT NOT filed, 'a section from another account was accepted';
END $$;

-- ── 5. The old five-argument call still works ────────────────────────────────
-- A browser running yesterday's bundle calls this with five arguments. Every
-- new one is defaulted so that call keeps working — if it did not, applying a
-- proposal would break for everyone between the migration and the deploy.
DO $$
DECLARE n INTEGER;
BEGIN
  SELECT COUNT(*) INTO n FROM apply_task_proposals(
    '[{"title":"From an old bundle"}]'::jsonb,
    NULL,
    '11110000-0000-0000-0000-00000000f001',
    NULL,
    'wise_breakdown'
  );
  ASSERT n = 1, 'the five-argument call must still apply';
END $$;

-- And there is exactly ONE function by this name. Two overloads is what
-- CREATE OR REPLACE would have left behind, and PostgREST answers an
-- ambiguous call with PGRST203 rather than choosing — every proposal in the
-- app stops applying, from a migration that reported success.
DO $$
DECLARE n INTEGER;
BEGIN
  SELECT COUNT(*) INTO n
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
  WHERE ns.nspname = 'public' AND p.proname = 'apply_task_proposals';
  ASSERT n = 1, format('expected one apply_task_proposals, found %s', n);
END $$;

ROLLBACK;

\echo 'proposal folders: OK'
