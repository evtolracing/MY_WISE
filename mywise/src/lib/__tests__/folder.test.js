// Resolving "put that under the kitchen remodel" to a folder id.
//
// The rule worth defending is the same one taskLink.test.js defends: a name
// that cannot be resolved REFUSES rather than filing the task nowhere and
// reporting success. A task the assistant says it put in a folder, which is
// not in that folder, is a lie the person discovers a week later.
//
// The second rule is about ambiguity. Two folders matching means asking, not
// picking — but an exact name must never be called ambiguous just because it
// is also a prefix of something else.

import { describe, it, expect } from 'vitest'
import {
  resolveFolder, findFolderByExactName, escapeLike,
} from '../../../../supabase/functions/_shared/folder.ts'

/**
 * A supabase-js stand-in. Every chained method returns the same object and
 * records the call; `.limit()` resolves, which is how the real builder is
 * awaited.
 *
 * `.eq()` genuinely filters, so a test asserting that archived folders are
 * excluded is testing the filter rather than the fake's generosity. `.ilike()`
 * only records — the point of several tests below is that the code must not
 * trust what the database pattern returned.
 */
function fakeClient(rows, { error = null } = {}) {
  const calls = []
  const state = { filters: [], eq: [] }
  const self = {
    select() { return self },
    ilike(col, val) { state.filters.push([col, val]); return self },
    eq(col, val) { state.filters.push([col, val]); state.eq.push([col, val]); return self },
    order() { return self },
    limit() {
      calls.push({ filters: [...state.filters], eq: [...state.eq] })
      const kept = (rows ?? []).filter((r) => state.eq.every(([col, val]) => r[col] === val))
      state.filters.length = 0
      state.eq.length = 0
      return Promise.resolve({ data: error ? null : kept, error })
    },
  }
  return { from: () => self, calls }
}

const folder = (name, status = 'active') => ({ id: `id-${name}`, name, status })

describe('nothing asked for', () => {
  it('resolves to no folder rather than an error', async () => {
    const c = fakeClient([])
    expect(await resolveFolder(c, undefined)).toEqual({ projectId: null, name: null })
    expect(await resolveFolder(c, null)).toEqual({ projectId: null, name: null })
    expect(await resolveFolder(c, '')).toEqual({ projectId: null, name: null })
  })

  it('does not even query the database for it', async () => {
    const c = fakeClient([])
    await resolveFolder(c, undefined)
    expect(c.calls).toHaveLength(0)
  })

  it('refuses a name that is not text', async () => {
    const c = fakeClient([])
    const r = await resolveFolder(c, { name: 'sneaky' })
    expect(r.error).toMatch(/has to be text/)
    expect(r.projectId).toBeNull()
  })
})

describe('finding the folder', () => {
  it('matches one folder', async () => {
    const c = fakeClient([folder('Kitchen remodel')])
    const r = await resolveFolder(c, 'kitchen remodel')
    expect(r).toEqual({ projectId: 'id-Kitchen remodel', name: 'Kitchen remodel' })
  })

  it('matches on a fragment', async () => {
    const c = fakeClient([folder('Kitchen remodel')])
    expect((await resolveFolder(c, 'kitchen')).projectId).toBe('id-Kitchen remodel')
  })

  it('ignores case and surrounding whitespace', async () => {
    const c = fakeClient([folder('Q4 launch')])
    expect((await resolveFolder(c, '  Q4 LAUNCH  ')).projectId).toBe('id-Q4 launch')
  })

  it('prefers the exact name over a longer one that also contains it', async () => {
    // The case that makes a naive "two matches means ambiguous" rule wrong:
    // somebody with "Launch" and "Launch prep" who says "Launch" means Launch.
    const c = fakeClient([folder('Launch'), folder('Launch prep')])
    const r = await resolveFolder(c, 'Launch')
    expect(r.projectId).toBe('id-Launch')
    expect(r.error).toBeUndefined()
  })
})

describe('refusing rather than guessing', () => {
  it('refuses a name that matches nothing', async () => {
    const c = fakeClient([])
    const r = await resolveFolder(c, 'Loft conversion')
    expect(r.projectId).toBeNull()
    expect(r.error).toMatch(/No folder called "Loft conversion"/)
  })

  it('refuses when two folders match, and names them', async () => {
    const c = fakeClient([folder('Launch prep'), folder('Launch party')])
    const r = await resolveFolder(c, 'launch')
    expect(r.projectId).toBeNull()
    expect(r.error).toMatch(/more than one folder/)
    expect(r.error).toContain('Launch prep')
    expect(r.error).toContain('Launch party')
  })

  it('does not quietly file into an archived folder', async () => {
    const c = fakeClient([folder('Q4 launch', 'archived')])
    const r = await resolveFolder(c, 'Q4 launch')
    expect(r.projectId).toBeNull()
    expect(r.error).toMatch(/archived/)
  })

  it('uses the active folder when an archived one also matches', async () => {
    const c = fakeClient([folder('Launch', 'archived'), folder('Launch', 'active')])
    const r = await resolveFolder(c, 'Launch')
    expect(r.projectId).toBe('id-Launch')
    expect(r.error).toBeUndefined()
  })

  it('says something useful when the table is not there yet', async () => {
    // A database where the projects migration has not run. The person needs a
    // sentence, not a SQLSTATE.
    const c = fakeClient(null, { error: { code: '42P01', message: 'relation "projects" does not exist' } })
    const r = await resolveFolder(c, 'Anything')
    expect(r.projectId).toBeNull()
    expect(r.error).toMatch(/not set up/)
    expect(r.error).not.toMatch(/42P01|relation/)
  })
})

describe('a name the database over-matched is still filtered here', () => {
  // PostgREST turns `*` into `%` in a like value before it reaches SQL, and
  // there is no escape for it at that layer. The database query is therefore
  // a convenience, not the authority — without the second filter, a folder
  // name of "*" on an account with one folder would file the task into it.
  it('does not accept a row whose name does not actually contain the term', async () => {
    const c = fakeClient([folder('Kitchen remodel')])
    const r = await resolveFolder(c, '*')
    expect(r.projectId).toBeNull()
    expect(r.error).toMatch(/No folder called/)
  })

  it('still finds a real fragment', async () => {
    const c = fakeClient([folder('Kitchen remodel'), folder('Garden')])
    expect((await resolveFolder(c, 'kitchen')).projectId).toBe('id-Kitchen remodel')
  })
})

describe('findFolderByExactName', () => {
  // Used to decide whether to CREATE a folder, where fragment matching is
  // exactly wrong: "Launch" must not be answered with "Product launch", or
  // the new folder is never made and its tasks all land in the old one.
  it('does not match a fragment', async () => {
    const c = fakeClient([folder('Product launch')])
    expect(await findFolderByExactName(c, 'Launch')).toEqual({ projectId: null, name: null })
  })

  it('matches the exact name, ignoring case and spacing', async () => {
    const c = fakeClient([folder('Product launch')])
    const r = await findFolderByExactName(c, '  product LAUNCH ')
    expect(r.projectId).toBe('id-Product launch')
  })

  it('only looks at active folders', async () => {
    // An archived folder must not stop a new one being created — archiving is
    // what frees the name again.
    const c = fakeClient([folder('Q4 launch', 'archived')])
    expect(await findFolderByExactName(c, 'Q4 launch')).toEqual({ projectId: null, name: null })
    expect(c.calls[0].eq).toContainEqual(['status', 'active'])
  })

  it('treats an empty name as no folder rather than querying', async () => {
    const c = fakeClient([])
    expect(await findFolderByExactName(c, '   ')).toEqual({ projectId: null, name: null })
    expect(c.calls).toHaveLength(0)
  })
})

describe('escapeLike', () => {
  // A folder called "50% week" must not match everything, and one called
  // "a_b" must not match "axb".
  it('escapes the LIKE wildcards', () => {
    expect(escapeLike('50% week')).toBe('50\\% week')
    expect(escapeLike('a_b')).toBe('a\\_b')
  })

  it('escapes backslashes first, so it cannot escape its own escapes', () => {
    expect(escapeLike('a\\%b')).toBe('a\\\\\\%b')
  })

  it('leaves ordinary names alone', () => {
    expect(escapeLike('Kitchen remodel')).toBe('Kitchen remodel')
  })

  it('is applied to the pattern that reaches the database', async () => {
    const c = fakeClient([])
    await resolveFolder(c, '100%')
    const [, pattern] = c.calls[0].filters[0]
    expect(pattern).toBe('%100\\%%')
  })

  it('defuses the asterisk PostgREST would turn into a wildcard', () => {
    // `\\*` is not an escape at the PostgREST layer, so the only safe move is
    // to stop it being a `%`. A single-character wildcard over-matches a
    // little; the caller's own filter decides what actually counts.
    expect(escapeLike('*')).toBe('_')
    expect(escapeLike('a*b')).toBe('a_b')
  })
})
