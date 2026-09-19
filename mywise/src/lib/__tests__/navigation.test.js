import { describe, it, expect } from 'vitest'

import {
  NAV_GROUPS, PHONE_TABS, ALL_ITEMS, phoneTabs, moreGroups,
  activeKeyForPath, isTabPath, itemByKey,
} from '@/lib/navigation'

describe('the nav list itself', () => {
  it('has no duplicate keys or paths', () => {
    const keys = ALL_ITEMS.map((i) => i.key)
    const paths = ALL_ITEMS.map((i) => i.path)
    expect(new Set(keys).size).toBe(keys.length)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('gives every item a short label for the tab bar', () => {
    // A tab is about 70px wide. "Spiritual Journey" does not fit, and an
    // ellipsis in a five-item bar makes the whole row unreadable.
    for (const item of ALL_ITEMS) {
      expect(item.short, item.key).toBeTruthy()
      expect(item.short.length, `${item.key} short label`).toBeLessThanOrEqual(8)
    }
  })

  it('puts four on the bar, leaving the fifth slot for More', () => {
    expect(PHONE_TABS).toHaveLength(4)
    expect(phoneTabs().map((t) => t.key)).toEqual(PHONE_TABS)
  })

  it('only names tabs that actually exist', () => {
    // The failure this catches: renaming a page's key and leaving PHONE_TABS
    // pointing at the old one, which silently drops a tab from the bar.
    for (const key of PHONE_TABS) expect(itemByKey(key), key).not.toBeNull()
  })
})

describe('moreGroups', () => {
  it('holds everything that is not on the bar', () => {
    const onBar = new Set(PHONE_TABS)
    const inMore = moreGroups({ isAdmin: true }).flatMap((g) => g.items.map((i) => i.key))

    // Derived by subtraction, so nothing can be missing: add a page and it
    // appears under More without anyone remembering to put it there.
    const expected = ALL_ITEMS.map((i) => i.key).filter((k) => !onBar.has(k))
    expect(inMore.sort()).toEqual(expected.sort())
  })

  it('hides admin from people who are not admins', () => {
    const keys = moreGroups({ isAdmin: false }).flatMap((g) => g.items.map((i) => i.key))
    expect(keys).not.toContain('admin')
    expect(moreGroups({ isAdmin: true }).flatMap((g) => g.items.map((i) => i.key)))
      .toContain('admin')
  })

  it('drops a group that ends up empty', () => {
    for (const g of moreGroups()) expect(g.items.length).toBeGreaterThan(0)
  })

  it('reaches every destination between the bar and More', () => {
    const reachable = new Set([
      ...phoneTabs().map((i) => i.key),
      ...moreGroups({ isAdmin: true }).flatMap((g) => g.items.map((i) => i.key)),
    ])
    // The point of the whole file: a page nobody can reach on a phone is a
    // page most of the people using this app do not have.
    for (const item of ALL_ITEMS) expect(reachable.has(item.key), item.key).toBe(true)
  })
})

describe('activeKeyForPath', () => {
  it('matches the obvious cases', () => {
    expect(activeKeyForPath('/')).toBe('dashboard')
    expect(activeKeyForPath('/chat')).toBe('chat')
    expect(activeKeyForPath('/journey')).toBe('journey')
  })

  it('keeps a child route on its parent', () => {
    expect(activeKeyForPath('/journey/paths/123')).toBe('journey')
    expect(activeKeyForPath('/tasks/abc')).toBe('tasks')
  })

  it('does not light up Home on every screen', () => {
    // '/' is a prefix of every path, so a naive startsWith leaves Dashboard
    // highlighted everywhere and the bar stops telling you where you are.
    expect(activeKeyForPath('/settings')).toBe('settings')
    expect(activeKeyForPath('/settings')).not.toBe('dashboard')
  })

  it('returns nothing for a route that is not in the nav', () => {
    expect(activeKeyForPath('/shared/some-token')).toBeNull()
    expect(activeKeyForPath('/login')).toBeNull()
  })
})

describe('isTabPath', () => {
  it('knows when the current page is one of the four', () => {
    expect(isTabPath('/chat')).toBe(true)
    expect(isTabPath('/journey/day/3')).toBe(true)
    // Not on the bar, so More should be the one lit up instead.
    expect(isTabPath('/settings')).toBe(false)
    expect(isTabPath('/tasks')).toBe(false)
  })
})

describe('NAV_GROUPS shape', () => {
  it('is what the sidebar expects', () => {
    for (const group of NAV_GROUPS) {
      expect(group.key).toBeTruthy()
      expect(Array.isArray(group.items)).toBe(true)
      for (const item of group.items) {
        expect(item.path.startsWith('/')).toBe(true)
        expect(item.label).toBeTruthy()
      }
    }
  })
})
