// supabase/functions/_shared/taskLink.ts
//
// Working out what a task is FOR.
//
// This is the piece that makes "break my goal into tasks" mean something.
// Before 20260919020000 there was no relationship between a goal's milestones
// and the task list at all, so an assistant asked to turn a goal into work
// produced a list of chores that moved no progress bar — which is the
// complaint that started this.
//
// Lives out here rather than inside chat/index.ts so it can be tested. The
// client is injected; nothing in this file knows about Deno, the request, or
// the model. The same reasoning as _shared/proposals.ts.

export interface TaskLink {
  milestoneId: string | null
  goalId: string | null
  /** For the confirmation message: `milestone "Ship the beta"`. */
  label: string | null
  /** Set instead of the others when a name matched nothing. */
  error?: string
}

/**
 * Resolve `goal_name` / `milestone_title` into ids.
 *
 * Neither given → an empty link, which is the ordinary case for a task that
 * is just a task.
 *
 * A name that matches NOTHING is an error rather than an empty link. The
 * model asked to attach this task to something; quietly not attaching it
 * would have it report work against a goal whose progress never moves, which
 * is worse than refusing.
 */
export async function resolveTaskLink(supabaseClient: any, toolInput: any): Promise<TaskLink> {
  const goalName = toolInput?.goal_name
  const milestoneTitle = toolInput?.milestone_title
  if (!goalName && !milestoneTitle) return { milestoneId: null, goalId: null, label: null }

  // Narrow to one goal first when both were given, so a milestone called
  // "Research" cannot match one on a different goal. Everything here is
  // already scoped to this user by row-level security.
  let goalId: string | null = null
  let goalTitle: string | null = null
  if (goalName) {
    const { data: goals } = await supabaseClient
      .from('goals')
      .select('id, title')
      .ilike('title', `%${goalName}%`)
      .limit(1)
    if (!goals?.length) {
      return { milestoneId: null, goalId: null, label: null, error: `No goal found matching "${goalName}"` }
    }
    goalId = goals[0].id
    goalTitle = goals[0].title
  }

  if (!milestoneTitle) {
    return { milestoneId: null, goalId, label: `goal "${goalTitle}"` }
  }

  let q = supabaseClient
    .from('goal_milestones')
    .select('id, title, goal_id')
    .ilike('title', `%${milestoneTitle}%`)
  if (goalId) q = q.eq('goal_id', goalId)

  const { data: milestones } = await q.limit(1)
  if (!milestones?.length) {
    return {
      milestoneId: null,
      goalId: null,
      label: null,
      error: goalTitle
        ? `No milestone matching "${milestoneTitle}" on goal "${goalTitle}"`
        : `No milestone found matching "${milestoneTitle}"`,
    }
  }

  return {
    milestoneId: milestones[0].id,
    // Filled in from the milestone even when the goal was not named, so the
    // task rolls up whether or not the model bothered to say which goal it
    // belongs to.
    goalId: milestones[0].goal_id ?? goalId,
    label: `milestone "${milestones[0].title}"`,
  }
}
