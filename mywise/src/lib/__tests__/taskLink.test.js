// Attaching a task to the thing it is actually for.
//
// This is what "break my goal into tasks" has to produce to mean anything: a
// task that counts towards a milestone, so finishing the last one ticks the
// milestone and moves the goal. A task created without the link is a chore
// that advances no progress bar, which is the complaint this whole round of
// work started from.
//
// The rule worth defending here is the unhappy path. Asked to attach a task
// to "my fitness goal" when no such goal exists, the tempting behaviour is to
// create the task anyway, unlinked — nothing errors and a task appears. But
// then WISE reports work done against a goal that never moves, and the person
// only finds out weeks later. So a name that matches nothing REFUSES.

import { describe, it, expect } from 'vitest'
import { resolveTaskLink } from '../../../../supabase/functions/_shared/taskLink.ts'

/**
 * A supabase-js stand-in.
 *
 * Every chained method returns the same object and records the call, so a
 * test can assert on the filters that were applied as well as the result.
 * `.limit()` resolves, which matches how the real builder is awaited.
 */
function fakeClient(tables) {
  const calls = []
  const builder = (table) => {
    const state = { table, filters: [] }
    const self = {
      select() { return self },
      ilike(col, val) { state.filters.push(['ilike', col, val]); return self },
      eq(col, val) { state.filters.push(['eq', col, val]); return self },
      limit() {
        calls.push(state)
        const rows = tables[table]
        return Promise.resolve({
          data: typeof rows === 'function' ? rows(state.filters) : (rows ?? []),
          error: null,
        })
      },
    }
    return self
  }
  return { client: { from: builder }, calls }
}

const GOAL = { id: 'goal-1', title: 'Ship the beta' }
const MILESTONE = { id: 'ms-1', title: 'Write the docs', goal_id: 'goal-1' }

describe('a task that is just a task', () => {
  it('asks the database nothing', async () => {
    const { client, calls } = fakeClient({})
    const link = await resolveTaskLink(client, { title: 'Buy milk' })
    expect(link).toEqual({ milestoneId: null, goalId: null, label: null })
    expect(calls, 'no round trip for a task with no goal named').toHaveLength(0)
  })

  it('treats a missing input object the same way', async () => {
    const { client } = fakeClient({})
    expect(await resolveTaskLink(client, undefined)).toEqual({ milestoneId: null, goalId: null, label: null })
  })
})

describe('attaching to a goal', () => {
  it('resolves the goal and labels it', async () => {
    const { client } = fakeClient({ goals: [GOAL] })
    const link = await resolveTaskLink(client, { goal_name: 'beta' })
    expect(link.goalId).toBe('goal-1')
    expect(link.milestoneId).toBeNull()
    expect(link.label).toBe('goal "Ship the beta"')
  })

  it('refuses when the goal does not exist', async () => {
    // The important one. Creating the task unlinked would have WISE report
    // progress on something that never moves.
    const { client } = fakeClient({ goals: [] })
    const link = await resolveTaskLink(client, { goal_name: 'fitness' })
    expect(link.error).toBe('No goal found matching "fitness"')
    expect(link.goalId).toBeNull()
  })
})

describe('attaching to a milestone', () => {
  it('fills the goal in from the milestone', async () => {
    // Even when the goal was never named. Otherwise the roll-up works and the
    // task still does not show under its goal.
    const { client } = fakeClient({ goal_milestones: [MILESTONE] })
    const link = await resolveTaskLink(client, { milestone_title: 'docs' })
    expect(link.milestoneId).toBe('ms-1')
    expect(link.goalId).toBe('goal-1')
    expect(link.label).toBe('milestone "Write the docs"')
  })

  it('scopes the search to the goal when both are given', async () => {
    // Two goals can both have a milestone called "Research". Without the
    // scope the task lands on whichever the database returns first.
    const { client, calls } = fakeClient({
      goals: [GOAL],
      goal_milestones: (filters) =>
        filters.some(([op, col]) => op === 'eq' && col === 'goal_id') ? [MILESTONE] : [],
    })
    const link = await resolveTaskLink(client, { goal_name: 'beta', milestone_title: 'Research' })
    expect(link.milestoneId).toBe('ms-1')

    const milestoneQuery = calls.find((c) => c.table === 'goal_milestones')
    expect(milestoneQuery.filters).toContainEqual(['eq', 'goal_id', 'goal-1'])
  })

  it('refuses when the milestone is not on that goal', async () => {
    const { client } = fakeClient({ goals: [GOAL], goal_milestones: [] })
    const link = await resolveTaskLink(client, { goal_name: 'beta', milestone_title: 'Launch party' })
    expect(link.error).toBe('No milestone matching "Launch party" on goal "Ship the beta"')
  })

  it('says so differently when no goal was named', async () => {
    const { client } = fakeClient({ goal_milestones: [] })
    const link = await resolveTaskLink(client, { milestone_title: 'Launch party' })
    expect(link.error).toBe('No milestone found matching "Launch party"')
  })

  it('does not look for a milestone once the goal has already failed', async () => {
    const { client, calls } = fakeClient({ goals: [], goal_milestones: [MILESTONE] })
    const link = await resolveTaskLink(client, { goal_name: 'nope', milestone_title: 'docs' })
    expect(link.error).toMatch(/No goal found/)
    expect(calls.map((c) => c.table)).toEqual(['goals'])
  })
})

describe('a milestone with no goal of its own', () => {
  it('falls back to the goal that was named', async () => {
    // goal_id is nullable in principle; the link should still carry the goal
    // the caller asked for rather than dropping to null.
    const { client } = fakeClient({
      goals: [GOAL],
      goal_milestones: [{ id: 'ms-2', title: 'Orphan', goal_id: null }],
    })
    const link = await resolveTaskLink(client, { goal_name: 'beta', milestone_title: 'Orphan' })
    expect(link.goalId).toBe('goal-1')
  })
})
