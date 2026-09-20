// "Are you sure?" has to survive the agentic loop.
//
// The chat function runs up to twelve tool calls inside ONE request, with no
// person in between. So a gate that only looks at `toolInput.confirmed` is
// not a gate: the model calls delete_goal, reads the refusal, and calls it
// again with confirmed: true on the very next iteration — streaming "that
// would delete Get fit and its 4 milestones, go ahead?" at the same moment
// the goal disappears. The only thing in the way would be a sentence in the
// system prompt, which is not a control.
//
// The property this file defends: a confirmation asked for in a request
// cannot be answered in that same request. Saying yes therefore requires a
// second request, which requires a person to have typed something.

import { describe, it, expect } from 'vitest'
import {
  requireConfirmation, plural, CONFIRMED_PROPERTY,
} from '../../../../supabase/functions/_shared/confirmation.ts'

const newSession = () => ({ asked: new Set() })
const SCOPE = 'this will delete the goal "Get fit" and its 4 milestones'

describe('the first call', () => {
  it('refuses and hands back the scope', () => {
    const res = requireConfirmation({ goal_name: 'fit' }, SCOPE, newSession(), 'delete_goal')
    expect(res).not.toBeNull()
    expect(res.needs_confirmation).toBe(true)
    expect(res.success).toBe(false)
    expect(res.scope).toBe(SCOPE)
  })

  it('tells the model to stop rather than to try again', () => {
    const res = requireConfirmation({}, SCOPE, newSession(), 'delete_goal')
    expect(res.message).toMatch(/STOP/)
    expect(res.message, 'the numbers must reach the person unchanged').toContain(SCOPE)
  })

  it('records the ask on the session', () => {
    const session = newSession()
    requireConfirmation({}, SCOPE, session, 'delete_goal')
    expect(session.asked.size).toBe(1)
  })
})

describe('answering yourself in the same turn', () => {
  it('is refused', () => {
    // THE test in this file.
    const session = newSession()
    requireConfirmation({ goal_name: 'fit' }, SCOPE, session, 'delete_goal')

    const second = requireConfirmation({ goal_name: 'fit', confirmed: true }, SCOPE, session, 'delete_goal')
    expect(second, 'the model cannot answer its own question').not.toBeNull()
    expect(second.needs_confirmation).toBe(true)
    expect(second.message).toMatch(/same turn/)
  })

  it('stays refused however many times it tries', () => {
    const session = newSession()
    requireConfirmation({}, SCOPE, session, 'delete_goal')

    for (let i = 0; i < 5; i++) {
      const res = requireConfirmation({ confirmed: true }, SCOPE, session, 'delete_goal')
      expect(res, `attempt ${i + 1}`).not.toBeNull()
    }
  })

  it('is refused for the tool that asked, not for every tool', () => {
    // Asking about a goal must not lock a task delete the person separately
    // agreed to in an earlier turn.
    const session = newSession()
    requireConfirmation({}, SCOPE, session, 'delete_goal')

    const other = requireConfirmation(
      { confirmed: true },
      'this will permanently delete the task "Call the dentist"',
      session,
      'delete_task',
    )
    expect(other).toBeNull()
  })

  it('is refused per scope, so a different count asks again', () => {
    // If the scope changed between the ask and the answer, they agreed to a
    // different sentence.
    const session = newSession()
    requireConfirmation({}, 'this will move 6 tasks', session, 'reschedule_all_tasks')

    const changed = requireConfirmation({ confirmed: true }, 'this will move 9 tasks', session, 'reschedule_all_tasks')
    expect(changed, 'a scope this request never asked about is a genuine second turn').toBeNull()
  })
})

describe('the next turn', () => {
  it('goes through', () => {
    // A fresh session is a fresh HTTP request, which is a person having
    // typed something.
    const turnOne = newSession()
    requireConfirmation({}, SCOPE, turnOne, 'delete_goal')

    const turnTwo = newSession()
    expect(requireConfirmation({ confirmed: true }, SCOPE, turnTwo, 'delete_goal')).toBeNull()
  })
})

describe('the flag itself', () => {
  it('is only honoured when it is exactly true', () => {
    const cases = ['true', 1, 'yes', {}, [], null, undefined]
    for (const value of cases) {
      const res = requireConfirmation({ confirmed: value }, SCOPE, newSession(), 'delete_goal')
      expect(res, `confirmed: ${JSON.stringify(value)} must not pass`).not.toBeNull()
    }
  })

  it('survives being called with no input at all', () => {
    expect(requireConfirmation(undefined, SCOPE, newSession(), 'delete_goal')).not.toBeNull()
    expect(requireConfirmation(null, SCOPE)).not.toBeNull()
  })

  it('is advertised to the model', () => {
    // Without the schema property the model cannot answer and the operation
    // can never happen.
    expect(CONFIRMED_PROPERTY.confirmed.type).toBe('boolean')
    expect(CONFIRMED_PROPERTY.confirmed.description).toMatch(/only after/i)
  })
})

describe('plural', () => {
  it('counts', () => {
    expect(plural(1, 'task')).toBe('1 task')
    expect(plural(2, 'task')).toBe('2 tasks')
    expect(plural(0, 'task')).toBe('0 tasks')
  })

  it('takes an irregular form', () => {
    expect(plural(1, 'entry', 'entries')).toBe('1 entry')
    expect(plural(3, 'entry', 'entries')).toBe('3 entries')
  })
})
