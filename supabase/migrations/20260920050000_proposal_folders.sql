-- ============================================================
-- MY WISE — a proposal knows where it is going
-- 20260920050000_proposal_folders.sql
--
-- WISE breaks a milestone into tasks and the tasks land loose in the list. The
-- person then files them by hand — which is most of the work they asked the
-- assistant to do. So the proposal now carries a folder, and this is the write
-- end of it: apply_task_proposals() takes p_project_id and p_section_id.
--
-- WHY THE FUNCTION IS DROPPED FIRST. Adding defaulted arguments with CREATE OR
-- REPLACE does not replace anything — it creates a SECOND function with a new
-- signature and leaves the five-argument one beside it. PostgREST then has two
-- candidates for `apply_task_proposals` and answers a call with PGRST203,
-- "could not choose the best candidate function". Every proposal in the app
-- stops applying, and the migration that caused it looks like it succeeded.
--
-- Dropping and recreating is safe in the other direction too: every new
-- argument has a DEFAULT, so a browser still running yesterday's bundle calls
-- it with five named arguments and gets the old behaviour.
-- ============================================================

DROP FUNCTION IF EXISTS public.apply_task_proposals(JSONB, UUID, UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.apply_task_proposals(
  p_tasks         JSONB,
  p_goal_id       UUID DEFAULT NULL,
  p_milestone_id  UUID DEFAULT NULL,
  p_suggestion_id UUID DEFAULT NULL,
  p_origin        TEXT DEFAULT 'wise_breakdown',
  -- The folder every task in this proposal goes into, and optionally which
  -- part of it. One folder for the whole proposal rather than one per task:
  -- a milestone's tasks are one piece of work, and a task that belongs
  -- somewhere else is a tick and a menu away once it is on the list.
  p_project_id    UUID DEFAULT NULL,
  p_section_id    UUID DEFAULT NULL
)
RETURNS SETOF UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid        UUID := auth.uid();
  item       JSONB;
  next_sort  INTEGER;
  new_id     UUID;
  m_goal_id  UUID;
  sect_proj  UUID;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF p_origin NOT IN ('wise_breakdown','wise_suggestion','wise_chat') THEN
    RAISE EXCEPTION 'apply_task_proposals: unexpected origin %', p_origin;
  END IF;

  -- Ownership, checked here rather than trusted from the caller. This function
  -- is SECURITY DEFINER, so it runs past row-level security; without these two
  -- checks it would happily hang tasks off another account's goal.
  IF p_goal_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM goals WHERE id = p_goal_id AND user_id = uid) THEN
    RAISE EXCEPTION 'apply_task_proposals: goal % is not yours', p_goal_id;
  END IF;

  IF p_milestone_id IS NOT NULL THEN
    SELECT goal_id INTO m_goal_id
    FROM goal_milestones WHERE id = p_milestone_id AND user_id = uid;

    IF m_goal_id IS NULL THEN
      RAISE EXCEPTION 'apply_task_proposals: milestone % is not yours', p_milestone_id;
    END IF;

    -- A milestone implies its goal. Taking it from the milestone rather than
    -- the argument means the two can never disagree.
    p_goal_id := m_goal_id;
  END IF;

  IF p_suggestion_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM wise_suggestions
                     WHERE id = p_suggestion_id AND user_id = uid) THEN
    RAISE EXCEPTION 'apply_task_proposals: suggestion % is not yours', p_suggestion_id;
  END IF;

  -- ── The folder ─────────────────────────────────────────────────────────────
  --
  -- WHAT IS ACTUALLY NEW HERE IS THE ARCHIVED RULE. Ownership of the folder
  -- and of the section is already enforced on every insert by
  -- check_task_project_owner() and check_task_section() — a foreign id raises
  -- from the trigger whether or not these lines exist, and scripts/
  -- test-proposal-folders.sql passes those cases with this block deleted.
  -- Said plainly because a guard that looks load-bearing and is not is worse
  -- than no guard: the next person to touch this will weaken the trigger,
  -- trusting a check that never fired.
  --
  -- The two things this block does add:
  --
  --   1. an ARCHIVED folder is refused. No trigger covers that — `tasks` is
  --      happy to point at a folder that finished last year, and the review
  --      sheet only ever offers active ones, so an archived id arriving here
  --      is a stale payload rather than a choice.
  --   2. messages somebody can read. 'That section belongs to a different
  --      folder' is true and unhelpful when what happened is that no folder
  --      was named at all.
  --
  -- Refused rather than cleared, either way. Filing a batch of tasks NOWHERE
  -- while reporting that they were filed is the failure this codebase keeps
  -- coming back to, and this call creates between two and eight rows at once.
  --
  -- The wording avoids "does not exist" deliberately. _shared/schemaFallback.ts
  -- reads that phrase as "the migration has not run" and would answer a
  -- genuine ownership rejection by retrying without the folder — quietly
  -- filing the tasks loose and blaming the database.
  IF p_project_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM projects
      WHERE id = p_project_id AND user_id = uid AND status = 'active'
    ) THEN
      RAISE EXCEPTION 'No such folder on this account, or it is archived'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  IF p_section_id IS NOT NULL THEN
    -- A section names a part of one folder. Without a folder there is nothing
    -- for it to be part of, and the trigger on `tasks` would refuse the row
    -- anyway — one row in, seven rows already written, and no way to say which.
    IF p_project_id IS NULL THEN
      RAISE EXCEPTION 'A section belongs to a folder. Name the folder too.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    SELECT project_id INTO sect_proj
    FROM task_sections WHERE id = p_section_id AND user_id = uid;

    IF sect_proj IS NULL THEN
      RAISE EXCEPTION 'No such section on this account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF sect_proj <> p_project_id THEN
      RAISE EXCEPTION 'That section belongs to a different folder'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  -- New tasks go after everything already there. Read once, incremented in the
  -- loop: re-reading MAX per row would cost a scan each time and still be
  -- wrong under a concurrent insert.
  SELECT COALESCE(MAX(sort_order), 0) INTO next_sort
  FROM tasks WHERE user_id = uid;

  FOR item IN SELECT * FROM jsonb_array_elements(COALESCE(p_tasks, '[]'::jsonb))
  LOOP
    -- A proposal with no title is not a task. Skipped rather than fatal: one
    -- malformed row out of eight should not cost the person the other seven.
    CONTINUE WHEN COALESCE(TRIM(item->>'title'), '') = '';

    next_sort := next_sort + 1;

    INSERT INTO tasks (
      user_id, title, description, status, priority,
      due_date, estimated_minutes, life_area_id,
      goal_id, milestone_id, project_id, section_id,
      origin, ai_generated, sort_order
    )
    VALUES (
      uid,
      LEFT(TRIM(item->>'title'), 500),
      NULLIF(TRIM(COALESCE(item->>'description', '')), ''),
      'todo',
      -- Anything unrecognised becomes 'medium' rather than failing the insert
      -- against the CHECK. The model is asked for one of four words; this is
      -- what happens on the day it answers "moderate".
      CASE WHEN item->>'priority' IN ('low','medium','high','urgent')
           THEN item->>'priority' ELSE 'medium' END,
      -- Same reasoning for the date: a bad string should cost that one field,
      -- not the whole task.
      CASE WHEN (item->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$'
           THEN (item->>'due_date')::DATE ELSE NULL END,
      CASE WHEN jsonb_typeof(item->'estimated_minutes') = 'number'
           THEN LEAST(GREATEST((item->>'estimated_minutes')::INT, 0), 100000)
           ELSE NULL END,
      -- Only accept a life area that is actually theirs.
      (SELECT id FROM life_areas
        WHERE id = NULLIF(item->>'life_area_id', '')::UUID AND user_id = uid),
      p_goal_id,
      p_milestone_id,
      p_project_id,
      p_section_id,
      p_origin,
      TRUE,
      next_sort
    )
    RETURNING id INTO new_id;

    RETURN NEXT new_id;
  END LOOP;

  IF p_suggestion_id IS NOT NULL THEN
    UPDATE wise_suggestions
    SET status = 'accepted', resolved_at = NOW()
    WHERE id = p_suggestion_id AND user_id = uid;
  END IF;
END;
$$;

-- SECURITY DEFINER functions are granted to PUBLIC by default, which would
-- expose this to the anon role. Only a signed-in caller may apply anything.
REVOKE ALL ON FUNCTION public.apply_task_proposals(JSONB, UUID, UUID, UUID, TEXT, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_task_proposals(JSONB, UUID, UUID, UUID, TEXT, UUID, UUID) TO authenticated;
