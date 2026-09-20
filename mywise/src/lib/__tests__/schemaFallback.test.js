// Writing a column the database may not have yet.
//
// PostgREST does not skip an unknown column — it rejects the whole statement.
// That already cost this app one outage: a new column added to a `select()`
// before its migration ran took the Goals page down entirely, and one optional
// display field lost the whole screen.
//
// On the edge functions the same mistake is worse. A missing column in a
// SELECT loses a display field; a missing column in an INSERT loses the row.
// `create_task` now writes milestone_id, goal_id and origin, all of which
// arrived in 20260919020000 — so against a database that has not run it,
// unguarded, creating a task from chat would fail outright. Creating tasks
// from chat is the feature.
//
// The bargain: write the full shape, and if the schema is behind, write what
// it understands and SAY what was dropped. A task that exists but is not yet
// linked beats no task; a task that silently claims to be linked and is not
// is worse than both.

import { describe, it, expect } from 'vitest'
import {
  isMissingSchema, insertWithOptional, updateWithOptional,
} from '../../../../supabase/functions/_shared/schemaFallback.ts'

const MISSING_COLUMN = { code: 'PGRST204', message: "Could not find the 'milestone_id' column of 'tasks' in the schema cache" }
const PERMISSION = { code: '42501', message: 'new row violates row-level security policy' }

describe('isMissingSchema', () => {
  it('knows the SQLSTATEs', () => {
    expect(isMissingSchema({ code: '42703' })).toBe(true)  // undefined_column
    expect(isMissingSchema({ code: '42P01' })).toBe(true)  // undefined_table
  })

  it('knows PostgREST\'s own codes', () => {
    expect(isMissingSchema({ code: 'PGRST204' })).toBe(true)
    expect(isMissingSchema({ code: 'PGRST205' })).toBe(true)
  })

  it('falls back to the message when a client flattened the error', () => {
    expect(isMissingSchema({ message: 'column tasks.origin does not exist' })).toBe(true)
    expect(isMissingSchema({ message: "Could not find the 'goal_id' column of 'tasks' in the schema cache" })).toBe(true)
  })

  it('is not fooled by other failures', () => {
    // The one that matters: a permission error retried as a narrower write
    // would sometimes SUCCEED, writing a half-row and reporting success.
    expect(isMissingSchema(PERMISSION)).toBe(false)
    expect(isMissingSchema({ code: '23505', message: 'duplicate key value' })).toBe(false)
    expect(isMissingSchema({ message: 'fetch failed' })).toBe(false)
    expect(isMissingSchema(null)).toBe(false)
    expect(isMissingSchema(undefined)).toBe(false)
  })
})

/**
 * A table that rejects any statement mentioning a column it does not have.
 *
 * Each call gets a fresh builder, the way supabase-js does — and the way the
 * helper must treat it, since a builder is spent once awaited.
 */
function fakeTable({ known, failWith = MISSING_COLUMN }) {
  const attempts = []
  const make = () => {
    let payload = null
    const self = {
      insert(row) { payload = row; return self },
      update(patch) { payload = patch; return self },
      eq() { return self },
      select() { return self },
      single() {
        attempts.push(payload)
        const unknown = Object.keys(payload).filter((k) => !known.includes(k))
        if (unknown.length) return Promise.resolve({ data: null, error: failWith })
        return Promise.resolve({ data: { id: 'row-1', ...payload }, error: null })
      },
    }
    return self
  }
  return { make, attempts }
}

const FULL_ROW = { title: 'Write the docs', status: 'todo', milestone_id: 'ms-1', goal_id: 'goal-1', origin: 'wise_chat' }
const OPTIONAL = ['milestone_id', 'goal_id', 'origin']

describe('insertWithOptional', () => {
  it('writes everything when the schema is current', async () => {
    const { make, attempts } = fakeTable({ known: Object.keys(FULL_ROW) })
    const res = await insertWithOptional(make, FULL_ROW, OPTIONAL)

    expect(res.error).toBeNull()
    expect(res.degraded).toEqual([])
    expect(attempts, 'one statement, no retry').toHaveLength(1)
    expect(res.data.milestone_id).toBe('ms-1')
  })

  it('drops the new columns and retries when the schema is behind', async () => {
    const { make, attempts } = fakeTable({ known: ['title', 'status'] })
    const res = await insertWithOptional(make, FULL_ROW, OPTIONAL)

    expect(res.error).toBeNull()
    expect(res.data.title).toBe('Write the docs')
    expect(attempts).toHaveLength(2)
    expect(attempts[1], 'the retry carries none of them').toEqual({ title: 'Write the docs', status: 'todo' })
  })

  it('reports exactly which links were lost', async () => {
    // So the caller can tell the model, and the model can tell the person.
    // Reporting "created under milestone X" when the link did not happen is
    // the failure this field exists to prevent.
    const { make } = fakeTable({ known: ['title', 'status'] })
    const res = await insertWithOptional(make, FULL_ROW, OPTIONAL)
    expect(res.degraded.sort()).toEqual(['goal_id', 'milestone_id', 'origin'])
  })

  it('only reports the optional columns that were actually being written', async () => {
    const { make } = fakeTable({ known: ['title', 'status'] })
    const row = { title: 'Buy milk', status: 'todo', milestone_id: null, goal_id: null, origin: 'wise_chat' }
    const res = await insertWithOptional(make, row, OPTIONAL)
    expect(res.degraded, 'nulls were not links').toEqual(['origin'])
  })

  it('does not retry a statement that was not writing anything optional', async () => {
    // Then the missing column is one we cannot do without, and a retry sends
    // an identical statement that fails identically.
    const { make, attempts } = fakeTable({ known: ['status'] })
    const res = await insertWithOptional(make, { title: 'x', status: 'todo' }, OPTIONAL)
    expect(res.error).toBe(MISSING_COLUMN)
    expect(attempts).toHaveLength(1)
  })

  it('passes a permission failure straight back', async () => {
    const { make, attempts } = fakeTable({ known: ['title', 'status'], failWith: PERMISSION })
    const res = await insertWithOptional(make, FULL_ROW, OPTIONAL)
    expect(res.error).toBe(PERMISSION)
    expect(res.degraded).toEqual([])
    expect(attempts, 'a refused write is not retried narrower').toHaveLength(1)
  })

  it('reports nothing as degraded if the retry also fails', async () => {
    const { make } = fakeTable({ known: [] })
    const res = await insertWithOptional(make, FULL_ROW, OPTIONAL)
    expect(res.error).toBeTruthy()
    expect(res.degraded, 'nothing was written, so nothing was degraded').toEqual([])
  })
})

describe('updateWithOptional', () => {
  it('applies the caller\'s filters on both attempts', async () => {
    // A retry that forgets the .eq() updates every row in the table.
    const seen = []
    const make = () => {
      let payload = null
      const self = {
        update(patch) { payload = patch; return self },
        eq(col, val) { self._filtered = true; seen.push([col, val]); return self },
        select() { return self },
        single() {
          if (!self._filtered) throw new Error('unfiltered update — this would hit every row')
          const unknown = Object.keys(payload).filter((k) => !['title', 'updated_at'].includes(k))
          return Promise.resolve(unknown.length
            ? { data: null, error: MISSING_COLUMN }
            : { data: { id: 'row-1', ...payload }, error: null })
        },
      }
      return self
    }

    const res = await updateWithOptional(
      make,
      { title: 'Renamed', updated_at: 'now', milestone_id: 'ms-1' },
      ['milestone_id'],
      (q) => q.eq('id', 'row-1'),
    )

    expect(res.error).toBeNull()
    expect(res.degraded).toEqual(['milestone_id'])
    expect(seen, 'filtered on both attempts').toEqual([['id', 'row-1'], ['id', 'row-1']])
  })
})
