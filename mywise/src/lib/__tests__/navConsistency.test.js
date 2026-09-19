import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ALL_ITEMS } from '@/lib/navigation'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * The desktop sidebar still holds its own array of links, because rewriting a
 * working 300-line component to consume the shared list is a change with more
 * risk than reward today. This test is the thing that stops the two drifting
 * in the meantime.
 *
 * The drift it catches is specific and silent: a page added to the sidebar and
 * not to navigation.js is unreachable on a phone, and a phone is where most of
 * this app is used. Nothing errors — the page simply is not there.
 */
describe('the sidebar and the shared nav list agree', () => {
  const sidebar = readFileSync(resolve(SRC, 'components/layout/Sidebar.jsx'), 'utf8')

  const sidebarPaths = [...sidebar.matchAll(/path:\s*'([^']+)'/g)]
    .map((m) => m[1])
    .filter((p) => p.startsWith('/'))

  it('finds the sidebar links at all', () => {
    // If this fails the sidebar was restructured and the rest of this file is
    // testing nothing — which is worse than failing.
    expect(sidebarPaths.length).toBeGreaterThan(8)
  })

  it('has no sidebar destination missing from navigation.js', () => {
    const known = new Set(ALL_ITEMS.map((i) => i.path))
    const missing = sidebarPaths.filter((p) => !known.has(p))
    expect(missing, 'add these to src/lib/navigation.js, or a phone cannot reach them').toEqual([])
  })

  it('has nothing in navigation.js the sidebar has dropped', () => {
    const inSidebar = new Set(sidebarPaths)
    const stale = ALL_ITEMS.map((i) => i.path).filter((p) => !inSidebar.has(p))
    expect(stale, 'these are in navigation.js but no longer in the sidebar').toEqual([])
  })
})
