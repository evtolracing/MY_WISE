import { describe, it, expect, vi } from 'vitest'
import { isMissingSchema, withSchemaFallback } from '@/lib/pendingMigration'

// This file exists because of an outage. `auto_completed` was added to the
// milestone select in the same change as the migration that creates it —
// PostgREST does not skip a column it has never heard of, it rejects the
// ENTIRE query with a 400, and the Goals page rendered nothing until the
// migration ran. One optional label took out the whole screen.

describe('isMissingSchema', () => {
  it('recognises a missing column', () => {
    expect(isMissingSchema({ code: '42703', message: 'column goal_milestones.auto_completed does not exist' }))
      .toBe(true)
  })

  it('recognises a missing table', () => {
    expect(isMissingSchema({ code: '42P01', message: 'relation "wise_suggestions" does not exist' }))
      .toBe(true)
  })

  it('recognises PostgREST\'s own schema-cache codes', () => {
    // What comes back in the window after a migration, before PostgREST has
    // reloaded its cached view of the schema.
    expect(isMissingSchema({ code: 'PGRST204' })).toBe(true)
    expect(isMissingSchema({ code: 'PGRST205' })).toBe(true)
  })

  it('falls back to the message when there is no code', () => {
    expect(isMissingSchema({ message: "Could not find the 'auto_completed' column of 'goal_milestones' in the schema cache" }))
      .toBe(true)
  })

  it('does NOT swallow anything else', () => {
    // The important half. A permission failure or a dropped connection
    // reported as "an older schema" would hide a real problem behind a
    // silently reduced feature set.
    for (const other of [
      { code: '42501', message: 'permission denied for table goals' },
      { code: 'PGRST301', message: 'JWT expired' },
      { code: '23505', message: 'duplicate key value violates unique constraint' },
      { message: 'Failed to fetch' },
      {},
      null,
      undefined,
    ]) {
      expect(isMissingSchema(other), JSON.stringify(other)).toBe(false)
    }
  })
})

describe('withSchemaFallback', () => {
  const ok = (data) => Promise.resolve({ data, error: null })
  const fail = (error) => Promise.resolve({ data: null, error })

  it('uses the preferred query when it works, and never calls the fallback', async () => {
    const fallback = vi.fn(() => ok(['old']))
    const res = await withSchemaFallback({ preferred: () => ok(['new']), fallback })
    expect(res.data).toEqual(['new'])
    expect(fallback).not.toHaveBeenCalled()
  })

  it('falls back when the schema has not caught up', async () => {
    const res = await withSchemaFallback({
      preferred: () => fail({ code: '42703', message: 'does not exist' }),
      fallback: () => ok(['old']),
    })
    expect(res.data).toEqual(['old'])
  })

  it('tells the caller once, so a refetch does not spam the console', async () => {
    const onFallback = vi.fn()
    await withSchemaFallback({
      preferred: () => fail({ code: '42703' }),
      fallback: () => ok([]),
      onFallback,
    })
    expect(onFallback).toHaveBeenCalledTimes(1)
  })

  it('rethrows anything that is not a schema gap', async () => {
    const fallback = vi.fn(() => ok([]))
    await expect(withSchemaFallback({
      preferred: () => fail({ code: '42501', message: 'permission denied' }),
      fallback,
    })).rejects.toMatchObject({ code: '42501' })
    // And crucially does not quietly serve reduced data instead.
    expect(fallback).not.toHaveBeenCalled()
  })

  it('throws if the fallback fails too, rather than returning an error object', async () => {
    await expect(withSchemaFallback({
      preferred: () => fail({ code: '42703' }),
      fallback: () => fail({ code: '42501', message: 'permission denied' }),
    })).rejects.toMatchObject({ code: '42501' })
  })
})
