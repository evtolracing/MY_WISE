-- scripts/test-task-proposals.sql
--
-- 20260919020000_task_proposals.sql, against a real Postgres.
--
-- The interesting cases are all about the roll-up trigger refusing to be
-- clever: not counting cancelled work as progress, not unticking something a
-- person ticked, not guessing about a milestone with nothing under it.

\set ON_ERROR_STOP on

BEGIN;

-- ── Fixtures ──────────────────────────────────────────────────────────────────
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002')
ON CONFLICT DO NOTHING;

SET request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

INSERT INTO goals (id, user_id, title)
VALUES ('60a1aaaa-0000-0000-0000-000000000001',
        'aaaaaaaa-0000-0000-0000-000000000001', 'Ship the beta');

INSERT INTO goal_milestones (id, goal_id, user_id, title, sort_order) VALUES
  ('11110000-0000-0000-0000-000000000001', '60a1aaaa-0000-0000-0000-000000000001',
   'aaaaaaaa-0000-0000-0000-000000000001', 'Finish the editor', 0),
  ('11110000-0000-0000-0000-000000000002', '60a1aaaa-0000-0000-0000-000000000001',
   'aaaaaaaa-0000-0000-0000-000000000001', 'Write the docs', 1);

-- ── A milestone with no tasks is left alone ──────────────────────────────────
DO $$
DECLARE done BOOLEAN;
BEGIN
  PERFORM sync_milestone_from_tasks('11110000-0000-0000-0000-000000000001');
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = FALSE, 'an empty milestone must not complete itself';
END $$;

-- ── All tasks done completes the milestone, and the goal follows ─────────────
INSERT INTO tasks (id, user_id, title, status, milestone_id, goal_id) VALUES
  ('7a510000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001',
   'Fix the toolbar', 'todo',
   '11110000-0000-0000-0000-000000000001', '60a1aaaa-0000-0000-0000-000000000001'),
  ('7a510000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001',
   'Ship autosave', 'todo',
   '11110000-0000-0000-0000-000000000001', '60a1aaaa-0000-0000-0000-000000000001');

DO $$
DECLARE done BOOLEAN; prog INTEGER;
BEGIN
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = FALSE, 'two open tasks must not complete the milestone';

  UPDATE tasks SET status = 'done' WHERE id = '7a510000-0000-0000-0000-000000000001';
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = FALSE, 'one of two done must not complete the milestone';

  UPDATE tasks SET status = 'done' WHERE id = '7a510000-0000-0000-0000-000000000002';
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = TRUE, 'all tasks done should complete the milestone';

  SELECT auto_completed::INT INTO prog FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT prog = 1, 'the trigger should mark its own completion as automatic';

  -- One of two milestones done → 50%, via the pre-existing goal trigger.
  SELECT progress INTO prog FROM goals
   WHERE id = '60a1aaaa-0000-0000-0000-000000000001';
  ASSERT prog = 50, format('goal progress should roll up to 50, got %s', prog);
END $$;

-- ── Reopening a task reopens a milestone the trigger closed ──────────────────
DO $$
DECLARE done BOOLEAN; prog INTEGER;
BEGIN
  UPDATE tasks SET status = 'todo' WHERE id = '7a510000-0000-0000-0000-000000000001';
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = FALSE, 'reopening a task should reopen the milestone it closed';

  SELECT progress INTO prog FROM goals
   WHERE id = '60a1aaaa-0000-0000-0000-000000000001';
  ASSERT prog = 0, format('goal progress should fall back to 0, got %s', prog);
END $$;

-- ── A milestone a PERSON ticked is never unticked by the trigger ─────────────
-- The whole point of auto_completed. Someone who marks a milestone done while
-- work remains has said something the task list does not know.
DO $$
DECLARE done BOOLEAN;
BEGIN
  UPDATE goal_milestones
     SET completed = TRUE, completed_at = NOW(), auto_completed = FALSE
   WHERE id = '11110000-0000-0000-0000-000000000002';

  INSERT INTO tasks (user_id, title, status, milestone_id)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Write the API reference', 'todo',
          '11110000-0000-0000-0000-000000000002');

  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000002';
  ASSERT done = TRUE, 'a manually completed milestone must survive a new open task';
END $$;

-- ── Cancelled tasks count for nothing ────────────────────────────────────────
-- Neither as progress nor as a blocker: you cannot finish a milestone by
-- cancelling everything under it, and a cancelled task cannot hold one open.
DO $$
DECLARE done BOOLEAN;
BEGIN
  UPDATE tasks SET status = 'cancelled' WHERE id = '7a510000-0000-0000-0000-000000000001';
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = TRUE,
    'with the only open task cancelled, the remaining done task should complete it';

  UPDATE tasks SET status = 'cancelled' WHERE id = '7a510000-0000-0000-0000-000000000002';
  SELECT completed INTO done FROM goal_milestones
   WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT done = TRUE,
    'cancelling every task must leave the milestone as it was, not reopen it';
END $$;

-- ── Moving a task between milestones updates both ────────────────────────────
DO $$
DECLARE a BOOLEAN; b BOOLEAN;
BEGIN
  DELETE FROM tasks WHERE milestone_id IN (
    '11110000-0000-0000-0000-000000000001', '11110000-0000-0000-0000-000000000002');
  UPDATE goal_milestones SET completed = FALSE, auto_completed = FALSE
   WHERE goal_id = '60a1aaaa-0000-0000-0000-000000000001';

  INSERT INTO tasks (id, user_id, title, status, milestone_id)
  VALUES ('7a510000-0000-0000-0000-000000000009',
          'aaaaaaaa-0000-0000-0000-000000000001', 'Movable', 'done',
          '11110000-0000-0000-0000-000000000001');

  SELECT completed INTO a FROM goal_milestones WHERE id = '11110000-0000-0000-0000-000000000001';
  ASSERT a = TRUE, 'the one done task should complete its milestone';

  UPDATE tasks SET milestone_id = '11110000-0000-0000-0000-000000000002'
   WHERE id = '7a510000-0000-0000-0000-000000000009';

  SELECT completed INTO a FROM goal_milestones WHERE id = '11110000-0000-0000-0000-000000000001';
  SELECT completed INTO b FROM goal_milestones WHERE id = '11110000-0000-0000-0000-000000000002';
  -- The source keeps its completion: it is now empty, and an empty milestone
  -- is left exactly as it was rather than being silently reverted.
  ASSERT a = TRUE,  'the milestone it left should be untouched, not reopened';
  ASSERT b = TRUE,  'the milestone it arrived at should now be complete';
END $$;

-- ── apply_task_proposals ─────────────────────────────────────────────────────
DO $$
DECLARE n INTEGER; t RECORD;
BEGIN
  DELETE FROM tasks WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001';

  SELECT COUNT(*) INTO n FROM apply_task_proposals(
    '[{"title":"Draft the outline","priority":"high","due_date":"2026-10-01","estimated_minutes":45},
      {"title":"  ","priority":"low"},
      {"title":"Review with Sam","priority":"nonsense","due_date":"next tuesday"}]'::jsonb,
    NULL,
    '11110000-0000-0000-0000-000000000001'
  );
  ASSERT n = 2, format('the blank title should be skipped, expected 2 got %s', n);

  SELECT * INTO t FROM tasks WHERE title = 'Draft the outline';
  ASSERT t.priority = 'high',                'priority should carry through';
  ASSERT t.due_date = DATE '2026-10-01',     'a valid date should carry through';
  ASSERT t.estimated_minutes = 45,           'estimate should carry through';
  ASSERT t.origin = 'wise_breakdown',        'origin should default to the breakdown';
  ASSERT t.ai_generated = TRUE,              'applied proposals are AI generated';
  ASSERT t.milestone_id = '11110000-0000-0000-0000-000000000001', 'milestone should be set';
  -- The goal is taken from the milestone rather than the argument, so the two
  -- cannot disagree.
  ASSERT t.goal_id = '60a1aaaa-0000-0000-0000-000000000001',
    'the goal should be inferred from the milestone';

  SELECT * INTO t FROM tasks WHERE title = 'Review with Sam';
  ASSERT t.priority = 'medium', 'an unrecognised priority should fall back to medium';
  ASSERT t.due_date IS NULL,    'an unparseable date should be dropped, not fatal';

  SELECT COUNT(DISTINCT sort_order) INTO n FROM tasks
   WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  ASSERT n = 2, 'each applied task should get its own sort_order';
END $$;

-- ── Ownership is checked, not trusted ────────────────────────────────────────
-- apply_task_proposals is SECURITY DEFINER, so it runs past row-level
-- security. Without these checks it would hang tasks off anyone's goal.
DO $$
DECLARE failed BOOLEAN := FALSE;
BEGIN
  SET LOCAL request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Sneaked in"}]'::jsonb,
      '60a1aaaa-0000-0000-0000-000000000001'   -- someone else's goal
    );
  EXCEPTION WHEN OTHERS THEN failed := TRUE;
  END;
  ASSERT failed, 'applying against another user''s goal must be refused';
END $$;

DO $$
DECLARE failed BOOLEAN := FALSE;
BEGIN
  SET LOCAL request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
  BEGIN
    PERFORM apply_task_proposals(
      '[{"title":"Sneaked in"}]'::jsonb, NULL,
      '11110000-0000-0000-0000-000000000001'   -- someone else's milestone
    );
  EXCEPTION WHEN OTHERS THEN failed := TRUE;
  END;
  ASSERT failed, 'applying against another user''s milestone must be refused';
END $$;

DO $$
DECLARE failed BOOLEAN := FALSE;
BEGIN
  BEGIN
    PERFORM apply_task_proposals('[{"title":"x"}]'::jsonb, NULL, NULL, NULL, 'manual');
  EXCEPTION WHEN OTHERS THEN failed := TRUE;
  END;
  ASSERT failed, 'an origin outside the AI set must be refused';
END $$;

-- Back to the first user.
--
-- SET LOCAL inside a DO block is local to the TRANSACTION, not to the block,
-- so the impersonation above outlives it. Without this line every test below
-- runs as the second user and fails the ownership check — which is how this
-- was found.
SET request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

-- ── The suggestions inbox ────────────────────────────────────────────────────
DO $$
DECLARE failed BOOLEAN := FALSE; n INTEGER;
BEGIN
  INSERT INTO wise_suggestions (user_id, kind, title, dedupe_key, goal_id, payload)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'break_down_goal',
          'Ship the beta has no tasks', 'break_down_goal:60a1aaaa-0000-0000-0000-000000000001',
          '60a1aaaa-0000-0000-0000-000000000001',
          '{"tasks":[{"title":"Plan the launch"}]}'::jsonb);

  -- The same subject must not stack up while one is still waiting.
  BEGIN
    INSERT INTO wise_suggestions (user_id, kind, title, dedupe_key)
    VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'break_down_goal',
            'Ship the beta has no tasks',
            'break_down_goal:60a1aaaa-0000-0000-0000-000000000001');
  EXCEPTION WHEN unique_violation THEN failed := TRUE;
  END;
  ASSERT failed, 'a second pending suggestion for the same subject must be refused';

  -- Once resolved, the subject is free again — and the old row stays, which is
  -- what lets the assistant know not to keep raising it.
  UPDATE wise_suggestions SET status = 'dismissed', resolved_at = NOW()
   WHERE dedupe_key = 'break_down_goal:60a1aaaa-0000-0000-0000-000000000001';

  INSERT INTO wise_suggestions (user_id, kind, title, dedupe_key)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'break_down_goal',
          'Ship the beta still has no tasks',
          'break_down_goal:60a1aaaa-0000-0000-0000-000000000001');

  SELECT COUNT(*) INTO n FROM wise_suggestions
   WHERE dedupe_key = 'break_down_goal:60a1aaaa-0000-0000-0000-000000000001';
  ASSERT n = 2, format('the dismissed row should be kept as history, got %s', n);
END $$;

-- ── Accepting a suggestion resolves it in the same transaction ───────────────
DO $$
DECLARE sug UUID; st TEXT; n INTEGER;
BEGIN
  SELECT id INTO sug FROM wise_suggestions
   WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' AND status = 'pending'
   LIMIT 1;

  SELECT COUNT(*) INTO n FROM apply_task_proposals(
    '[{"title":"Plan the launch"}]'::jsonb,
    '60a1aaaa-0000-0000-0000-000000000001', NULL, sug, 'wise_suggestion');
  ASSERT n = 1, 'the proposed task should be created';

  SELECT status INTO st FROM wise_suggestions WHERE id = sug;
  ASSERT st = 'accepted', format('the suggestion should be accepted, is %s', st);

  SELECT COUNT(*) INTO n FROM tasks WHERE origin = 'wise_suggestion';
  ASSERT n = 1, 'the created task should record where it came from';
END $$;

-- ── goal_task_coverage ───────────────────────────────────────────────────────
DO $$
DECLARE r RECORD; rows INTEGER;
BEGIN
  SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
  SELECT COUNT(*) INTO rows FROM goal_task_coverage();
  ASSERT rows >= 2, format('coverage should report a row per milestone, got %s', rows);

  -- Another user sees nothing of it.
  SET LOCAL request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
  SELECT COUNT(*) INTO rows FROM goal_task_coverage();
  ASSERT rows = 0, 'coverage must be scoped to the caller';
END $$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- SECURITY DEFINER functions are granted to PUBLIC by default. Both of these
-- read and write on behalf of auth.uid(), so an anonymous caller must not be
-- able to reach them at all.
DO $$
DECLARE anon_can BOOLEAN;
BEGIN
  -- Named by its full signature, which gained p_project_id and p_section_id
  -- in 20260920050000. Written out rather than looked up loosely so that a
  -- future argument cannot slip a newly-granted overload past this check.
  SELECT has_function_privilege(
           'anon',
           'public.apply_task_proposals(jsonb,uuid,uuid,uuid,text,uuid,uuid)',
           'EXECUTE')
    INTO anon_can;
  ASSERT NOT anon_can, 'anon must not be able to apply task proposals';

  SELECT has_function_privilege('anon', 'public.goal_task_coverage()', 'EXECUTE')
    INTO anon_can;
  ASSERT NOT anon_can, 'anon must not be able to read goal coverage';
END $$;

ROLLBACK;

\echo 'task proposals: OK'
