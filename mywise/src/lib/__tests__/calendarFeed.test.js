import { describe, it, expect, beforeEach, vi } from 'vitest'

import {
  feedRowToCalItem, feedItemRoute, readLayers, writeLayers,
  DEFAULT_LAYERS, FEED_KINDS,
} from '@/lib/calendarFeed'

const row = (over = {}) => ({
  kind: 'habit',
  source_id: '11111111-1111-1111-1111-111111111111',
  occurrence_date: '2026-09-18',
  at_time: null,
  title: 'Morning pages',
  subtitle: null,
  colour: '#D4AF52',
  icon: '⚡',
  done: false,
  flexible: false,
  count: 1,
  ...over,
})

describe('feedRowToCalItem', () => {
  it('produces the shape the calendar grid already renders', () => {
    // Matching the existing item shape rather than teaching the grid a new one
    // is the whole reason this feature did not need the grid rewritten.
    const item = feedRowToCalItem(row())
    expect(item).toMatchObject({
      _calType: 'habit',
      _feed: true,
      title: 'Morning pages',
      all_day: true,
      color: '#D4AF52',
      start_at: '2026-09-18T00:00:00',
      end_at: '2026-09-18T23:59:59',
    })
  })

  it('keeps the hour when there is one', () => {
    const item = feedRowToCalItem(row({ kind: 'rhythm', at_time: '06:30:00' }))
    expect(item.all_day).toBe(false)
    expect(item.start_at).toBe('2026-09-18T06:30:00')
  })

  it('builds dates as local strings, never through UTC', () => {
    // The bug this prevents: `new Date('2026-09-18')` is UTC midnight, so a
    // habit would render on the 17th for everyone in the Americas. Keeping the
    // string local means the grid parses it in the viewer's own timezone.
    const item = feedRowToCalItem(row())
    expect(item.start_at).not.toMatch(/Z$/)
    expect(item.start_at.slice(0, 10)).toBe('2026-09-18')
  })

  it('gives aggregated rows a stable id even with no source', () => {
    // Reviews and the prayer list are counted, not listed, so they have no
    // single source id — without the date in the key, React would see two
    // days' review entries as the same element.
    const a = feedRowToCalItem(row({ kind: 'review', source_id: null, occurrence_date: '2026-09-18' }))
    const b = feedRowToCalItem(row({ kind: 'review', source_id: null, occurrence_date: '2026-09-19' }))
    expect(a.id).not.toBe(b.id)
    expect(a.id).toContain('2026-09-18')
  })

  it('carries done, flexible and the count through', () => {
    const item = feedRowToCalItem(row({ done: true, flexible: true, count: 12 }))
    expect(item._done).toBe(true)
    expect(item._flexible).toBe(true)
    expect(item._count).toBe(12)
  })
})

describe('feedItemRoute', () => {
  it('sends each kind to the page that owns it', () => {
    expect(feedItemRoute({ _calType: 'habit' })).toBe('/habits')
    expect(feedItemRoute({ _calType: 'path_step' })).toBe('/journey')
    expect(feedItemRoute({ _calType: 'reading' })).toBe('/journey')
    expect(feedItemRoute({ _calType: 'review' })).toBe('/journey')
  })

  it('returns nothing for a kind with nowhere to go', () => {
    // A reminder is a notification, not a place. Navigating somewhere arbitrary
    // would be worse than doing nothing.
    expect(feedItemRoute({ _calType: 'reminder' })).toBeNull()
    expect(feedItemRoute({ _calType: 'event' })).toBeNull()
  })
})

describe('layers', () => {
  beforeEach(() => {
    const store = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    })
  })

  it('starts with everything on', () => {
    expect(readLayers()).toEqual(DEFAULT_LAYERS)
    expect(Object.keys(DEFAULT_LAYERS).sort()).toEqual(Object.keys(FEED_KINDS).sort())
  })

  it('remembers what was turned off', () => {
    writeLayers({ ...DEFAULT_LAYERS, habit: false })
    expect(readLayers().habit).toBe(false)
    expect(readLayers().mission).toBe(true)
  })

  it('turns a newly added layer on for people who already have a saved setting', () => {
    // Saved settings are MERGED over the defaults, not used in their place.
    // Replacing would mean every layer added in a later version is silently
    // missing for everyone who ever touched this setting — and missing without
    // an error is how a feature gets reported as "not working".
    localStorage.setItem('mywise:calendar-layers', JSON.stringify({ habit: false }))
    const layers = readLayers()
    expect(layers.habit).toBe(false)
    expect(layers.reading).toBe(true)
    expect(Object.keys(layers).sort()).toEqual(Object.keys(FEED_KINDS).sort())
  })

  it('copes with storage holding rubbish', () => {
    localStorage.setItem('mywise:calendar-layers', 'not json')
    expect(readLayers()).toEqual(DEFAULT_LAYERS)
  })

  it('does not throw when storage is blocked entirely', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
    })
    expect(readLayers()).toEqual(DEFAULT_LAYERS)
    expect(() => writeLayers({ habit: false })).not.toThrow()
  })
})
