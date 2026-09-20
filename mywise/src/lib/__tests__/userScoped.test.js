// Acting for one person with a key that can see everyone.
//
// The agent runner is handed a client built from the signed-in person's JWT,
// so row-level security scopes it and the queries never say whose tasks they
// want. The scheduler has no JWT — nobody is signed in at 7am — so it runs on
// the service key, which bypasses RLS and can read every account in the
// system.
//
// Handed that client unchanged, thirteen unscoped queries in the runner
// become thirteen ways to put a stranger's tasks into somebody's morning
// briefing. This wrapper is what stands between those two facts, so it is
// worth testing properly.

import { describe, it, expect } from 'vitest'
import { userScoped } from '../../../../supabase/functions/_shared/userScoped.ts'

const USER = 'user-1'

/** Records every call so a test can assert on the filters that were applied. */
function spyClient() {
  const calls = []
  const builder = (table, verb, payload) => {
    const record = { table, verb, payload, filters: [] }
    calls.push(record)
    const self = {
      eq: (col, val) => { record.filters.push([col, val]); return self },
      order: () => self,
      limit: () => self,
      single: () => self,
      neq: () => self,
      gte: () => self,
      select: () => self,
    }
    return self
  }
  return {
    calls,
    admin: {
      from: (table) => ({
        select: (...args) => builder(table, 'select', args),
        insert: (rows) => builder(table, 'insert', rows),
        update: (patch) => builder(table, 'update', patch),
        upsert: (rows, options) => builder(table, 'upsert', { rows, options }),
        delete: () => builder(table, 'delete', null),
      }),
    },
  }
}

describe('reads', () => {
  it('are filtered to the one person', () => {
    const { admin, calls } = spyClient()
    userScoped(admin, USER).from('tasks').select('id,title')
    expect(calls[0].filters).toEqual([['user_id', USER]])
  })

  it('keep working with the rest of the builder', () => {
    // The filter is applied and the REAL builder handed back, so order,
    // limit, neq and the rest are untouched — this file does not have to
    // keep up with supabase-js.
    const { admin, calls } = spyClient()
    const q = userScoped(admin, USER)
      .from('tasks')
      .select('title')
      .neq('status', 'done')
      .order('due_date')
      .limit(15)
    expect(q).toBeTruthy()
    expect(calls[0].filters).toEqual([['user_id', USER]])
  })
})

describe('writes', () => {
  it('stamp the owner onto an insert', () => {
    const { admin, calls } = spyClient()
    userScoped(admin, USER).from('notifications').insert({ title: 'Morning' })
    expect(calls[0].payload).toEqual({ title: 'Morning', user_id: USER })
  })

  it('stamp every row of a batch', () => {
    const { admin, calls } = spyClient()
    userScoped(admin, USER).from('tasks').insert([{ title: 'a' }, { title: 'b' }])
    expect(calls[0].payload).toEqual([
      { title: 'a', user_id: USER },
      { title: 'b', user_id: USER },
    ])
  })

  it('override an owner the caller supplied', () => {
    // The point: a bug elsewhere must not be able to file a row under
    // somebody else's name.
    const { admin, calls } = spyClient()
    userScoped(admin, USER).from('tasks').insert({ title: 'a', user_id: 'someone-else' })
    expect(calls[0].payload.user_id).toBe(USER)
  })

  it('filter updates and deletes', () => {
    const { admin, calls } = spyClient()
    const c = userScoped(admin, USER)
    c.from('agent_runs').update({ status: 'success' }).eq('id', 'run-1')
    c.from('tasks').delete().eq('id', 'task-1')
    expect(calls[0].filters).toEqual([['user_id', USER], ['id', 'run-1']])
    expect(calls[1].filters).toEqual([['user_id', USER], ['id', 'task-1']])
  })

  it('stamp an upsert and pass its options through', () => {
    const { admin, calls } = spyClient()
    userScoped(admin, USER).from('habit_logs')
      .upsert({ habit_id: 'h1' }, { onConflict: 'habit_id,logged_date' })
    expect(calls[0].payload.rows).toEqual({ habit_id: 'h1', user_id: USER })
    expect(calls[0].payload.options).toEqual({ onConflict: 'habit_id,logged_date' })
  })
})

describe('what it refuses', () => {
  it('will not build without a user', () => {
    const { admin } = spyClient()
    expect(() => userScoped(admin, '')).toThrow()
    expect(() => userScoped(admin, undefined)).toThrow()
    expect(() => userScoped(admin, null)).toThrow()
  })

  it('has no verbs beyond the five it covers', () => {
    // Deliberately not a general-purpose proxy: an unscoped call should be a
    // TypeError at the first use, not a silent read of everybody's rows.
    const { admin } = spyClient()
    const table = userScoped(admin, USER).from('tasks')
    expect(table.rpc).toBeUndefined()
    expect(Object.keys(table).sort()).toEqual(['delete', 'insert', 'select', 'update', 'upsert'])
  })
})
