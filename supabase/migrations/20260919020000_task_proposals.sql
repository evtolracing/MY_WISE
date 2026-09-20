-- ============================================================
-- MY WISE — tasks that know what they are for
-- 20260919020000_task_proposals.sql
--
-- A goal has milestones and the app has tasks, and until now there was no
-- relationship between them at all: no column on either side. You could write
-- "Ship the beta" as a milestone and "Write the release notes" as a task and
-- nothing in the system knew they had anything to do with each other. Progress
-- on a goal only moved when somebody remembered to tick a milestone by hand.
--
-- This migration adds three things.
--
-- 1. THE LINK. tasks.milestone_id and tasks.goal_id, plus an `origin` that
--    records where a task came from — typed by hand, broken out of a
--    milestone, proposed by the assistant, created by an agent. The existing
--    `ai_generated` boolean only ever answered "was a machine involved", which
--    stops being a useful question once four different machines can be.
--
-- 2. ROLL-UP. When every task under a milestone is done, the milestone
--    completes itself, and the trigger that already recomputes goals.progress
--    from its milestones does the rest. Finishing work moves the goal, which
--    is what people assume is happening anyway.
--
--    The hard part of this is not the arithmetic, it is not fighting the user.
--    Someone who ticks a milestone by hand while two of its tasks are still
--    open has said something, and a trigger that immediately unticks it is
--    worse than no trigger at all. So `auto_completed` records who decided,
--    and the trigger will only ever undo its OWN decision.
--
-- 3. THE INBOX. wise_suggestions, where proposals wait to be looked at. The
--    assistant may notice a goal with no tasks under it at three in the
--    morning; that is not a reason to interrupt anyone or to start writing to
--    their task list. It is a reason to leave a note.
--
--    Nothing here creates a task. Suggestions hold a PROPOSAL — the tasks that
--    would be created — and turn into real rows only through
--    apply_task_proposals(), which a person triggers after reading them.
-- ============================================================

-- ── 1. The link ───────────────────────────────────────────────────────────────

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS milestone_id UUID
    REFERENCES goal_milestones(id) ON DELETE SET NULL,
  -- Denormalised deliberately. A task can belong to a goal WITHOUT belonging
  -- to any one milestone ("general admin for the house move"), so this is not
  -- derivable from milestone_id. It also survives the milestone being deleted,
  -- which is the case where you least want to lose the association.
  ADD COLUMN IF NOT EXISTS goal_id UUID
    REFERENCES goals(id) ON DELETE SET NULL,
  -- Where this task came from. Free text with a CHECK rather than an enum
  -- type, matching every other status-ish column in this schema — an enum
  -- needs ALTER TYPE to extend and cannot be changed inside a transaction on
  -- older Postgres, which is a poor trade for a list that will grow.
  ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'manual';

-- Added separately: ADD COLUMN ... CHECK in the same statement fails on a
-- re-run once the column exists, and these migrations have to be idempotent.
DO $$
BEGIN
  ALTER TABLE tasks ADD CONSTRAINT tasks_origin_check
    CHECK (origin IN ('manual','wise_chat','wise_breakdown','wise_suggestion','agent','import'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- "What is left for this milestone" is the question the whole feature exists
-- to answer, so it gets an index. Partial, because the overwhelming majority
-- of tasks are not attached to one and there is no sense indexing NULLs.
CREATE INDEX IF NOT EXISTS tasks_milestone_idx
  ON tasks(milestone_id) WHERE milestone_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS tasks_goal_idx
  ON tasks(goal_id) WHERE goal_id IS NOT NULL;

-- ── 2. Roll-up ────────────────────────────────────────────────────────────────

ALTER TABLE goal_milestones
  -- TRUE when the trigger below completed this milestone, FALSE when a person
  -- did. The trigger only ever reverses its own work: see the header.
  ADD COLUMN IF NOT EXISTS auto_completed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.sync_milestone_from_tasks(p_milestone_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  live_count INTEGER;
  done_count INTEGER;
  m          goal_milestones%ROWTYPE;
BEGIN
  IF p_milestone_id IS NULL THEN RETURN; END IF;

  SELECT * INTO m FROM goal_milestones WHERE id = p_milestone_id;
  IF NOT FOUND THEN RETURN; END IF;

  -- Cancelled tasks are not counted at all, in either total or done. A
  -- cancelled task is one that turned out not to be needed, so it should
  -- neither block the milestone nor count as progress towards it. Counting it
  -- as done would let someone finish a milestone by cancelling everything
  -- under it, which is the kind of scoring a system should not reward.
  SELECT COUNT(*), COUNT(*) FILTER (WHERE status = 'done')
  INTO live_count, done_count
  FROM tasks
  WHERE milestone_id = p_milestone_id
    AND status <> 'cancelled';

  IF live_count = 0 THEN
    -- No tasks to judge by. A milestone that never had any is the user's to
    -- tick; one whose tasks were all just deleted should not silently revert
    -- a completion that may have been earned. Leave it exactly as it is.
    RETURN;
  END IF;

  IF done_count = live_count AND NOT m.completed THEN
    UPDATE goal_milestones
    SET completed = TRUE, completed_at = NOW(), auto_completed = TRUE
    WHERE id = p_milestone_id;

  ELSIF done_count < live_count AND m.completed AND m.auto_completed THEN
    -- Reopened, and this trigger is the one that closed it. A milestone the
    -- PERSON ticked stays ticked — they know something the task list does not.
    UPDATE goal_milestones
    SET completed = FALSE, completed_at = NULL, auto_completed = FALSE
    WHERE id = p_milestone_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_milestone_from_tasks(UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.on_task_change_sync_milestone()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Both sides on an update, because moving a task from one milestone to
  -- another changes the answer for both of them. IS DISTINCT FROM rather than
  -- <>, so a move to or from NULL is still seen as a change.
  IF TG_OP = 'UPDATE' AND OLD.milestone_id IS DISTINCT FROM NEW.milestone_id THEN
    PERFORM sync_milestone_from_tasks(OLD.milestone_id);
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM sync_milestone_from_tasks(OLD.milestone_id);
    RETURN OLD;
  END IF;

  PERFORM sync_milestone_from_tasks(NEW.milestone_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.on_task_change_sync_milestone() FROM PUBLIC;

DROP TRIGGER IF EXISTS on_task_change_sync_milestone ON tasks;
CREATE TRIGGER on_task_change_sync_milestone
  AFTER INSERT OR UPDATE OF status, milestone_id OR DELETE ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.on_task_change_sync_milestone();

-- ── 3. The suggestions inbox ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS wise_suggestions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id   UUID REFERENCES accounts(id) ON DELETE CASCADE,

  kind         TEXT NOT NULL CHECK (kind IN (
                 'break_down_goal',      -- a goal with no tasks under it
                 'break_down_milestone', -- a milestone with no tasks under it
                 'stalled_goal',         -- nothing has moved in a long time
                 'overdue_tasks',        -- a pile-up worth triaging
                 'slipping_task',        -- delayed more than once
                 'general'               -- anything the assistant noticed
               )),

  title        TEXT NOT NULL,
  -- Why this is being suggested, in the assistant's words. Shown under the
  -- title. A suggestion nobody understands is a suggestion nobody accepts.
  rationale    TEXT,

  -- The proposed tasks, exactly as they would be created:
  --   { "tasks": [ { title, description, priority, due_date, estimated_minutes } ] }
  -- Held as data rather than written to `tasks` because a suggestion is not a
  -- decision. Nothing here exists until somebody says so.
  payload      JSONB NOT NULL DEFAULT '{}'::jsonb,

  goal_id      UUID REFERENCES goals(id) ON DELETE CASCADE,
  milestone_id UUID REFERENCES goal_milestones(id) ON DELETE CASCADE,

  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','accepted','dismissed','superseded')),

  -- What this suggestion is ABOUT, as a stable string — 'break_down_goal:<id>'.
  -- Two things depend on it: not stacking up five identical notes about the
  -- same empty goal, and not re-raising something that was dismissed last
  -- week. See the partial unique index below.
  dedupe_key   TEXT NOT NULL,

  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at  TIMESTAMPTZ,
  -- Advice goes stale. A suggestion to triage four overdue tasks means nothing
  -- a month later, and an inbox that never empties is an inbox nobody opens.
  expires_at   TIMESTAMPTZ
);

-- One PENDING suggestion per subject. Partial rather than a plain unique
-- constraint, so the history of what was accepted and dismissed is kept —
-- that history is what stops the assistant suggesting the same thing forever.
CREATE UNIQUE INDEX IF NOT EXISTS wise_suggestions_pending_key_idx
  ON wise_suggestions(user_id, dedupe_key)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS wise_suggestions_inbox_idx
  ON wise_suggestions(user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS wise_suggestions_goal_idx
  ON wise_suggestions(goal_id) WHERE goal_id IS NOT NULL;

ALTER TABLE wise_suggestions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Read and resolve your own. INSERT is deliberately NOT granted: suggestions
  -- come from the wise-actions function, which runs server-side and is where
  -- the credit for generating them is charged. A browser that could write its
  -- own rows here could also fabricate a proposal and hand it to the apply
  -- function below.
  CREATE POLICY "wise_suggestions_select_own" ON wise_suggestions
    FOR SELECT TO authenticated USING (user_id = auth.uid());
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  -- Dismissing is the one change a person makes directly. The WITH CHECK keeps
  -- it to their own rows; moving a row to 'accepted' is left to the apply
  -- function so that accepting and creating the tasks cannot come apart.
  CREATE POLICY "wise_suggestions_update_own" ON wise_suggestions
    FOR UPDATE TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── Applying a proposal ───────────────────────────────────────────────────────
--
-- One call, one transaction. The alternative — the browser looping over the
-- accepted rows with an insert each — gets half the tasks in and then hits a
-- network error, and there is no way to tell afterwards which half.

CREATE OR REPLACE FUNCTION public.apply_task_proposals(
  p_tasks         JSONB,
  p_goal_id       UUID DEFAULT NULL,
  p_milestone_id  UUID DEFAULT NULL,
  p_suggestion_id UUID DEFAULT NULL,
  p_origin        TEXT DEFAULT 'wise_breakdown'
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
      goal_id, milestone_id, origin, ai_generated, sort_order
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
REVOKE ALL ON FUNCTION public.apply_task_proposals(JSONB, UUID, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_task_proposals(JSONB, UUID, UUID, UUID, TEXT) TO authenticated;

-- ── What is still open, for the assistant to look at ──────────────────────────
--
-- Read-only, and shaped for the prompt rather than for the UI: the questions
-- the suggestion pass asks are "which goals have nothing under them" and
-- "what is slipping". Doing it in SQL keeps the edge function from pulling
-- every task and goal across the wire to work it out in JavaScript.

CREATE OR REPLACE FUNCTION public.goal_task_coverage()
RETURNS TABLE (
  goal_id         UUID,
  goal_title      TEXT,
  goal_status     TEXT,
  target_date     DATE,
  milestone_id    UUID,
  milestone_title TEXT,
  milestone_done  BOOLEAN,
  open_tasks      BIGINT,
  done_tasks      BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    g.id, g.title, g.status, g.target_date,
    m.id, m.title, m.completed,
    COUNT(t.id) FILTER (WHERE t.status NOT IN ('done','cancelled')),
    COUNT(t.id) FILTER (WHERE t.status = 'done')
  FROM goals g
  LEFT JOIN goal_milestones m ON m.goal_id = g.id
  -- The join is on the milestone when there is one and on the goal when there
  -- is not, so a goal with no milestones still reports the tasks hung directly
  -- off it rather than showing zero.
  LEFT JOIN tasks t
    ON (m.id IS NOT NULL AND t.milestone_id = m.id)
    OR (m.id IS NULL AND t.goal_id = g.id)
  WHERE g.user_id = auth.uid()
    AND g.status = 'active'
  GROUP BY g.id, g.title, g.status, g.target_date, m.id, m.title, m.completed, m.sort_order
  ORDER BY g.target_date NULLS LAST, g.created_at, m.sort_order;
$$;

REVOKE ALL ON FUNCTION public.goal_task_coverage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.goal_task_coverage() TO authenticated;
