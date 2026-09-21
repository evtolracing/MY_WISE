import { describe, it, expect } from 'vitest'
import {
  groupTasks, dueBucket, filterByTag, tagsInUse, localDayString,
  GROUP_MODES, isGroupMode,
} from '../grouping'

const projects = [
  { id: 'p1', name: 'Kitchen remodel', color: '#aaa', icon: '🔨' },
  { id: 'p2', name: 'Q4 launch',       color: '#bbb', icon: '🚀' },
]
const lifeAreas = [
  { id: 'a1', name: 'Work',   color: '#111', icon: '💼' },
  { id: 'a2', name: 'Family', color: '#222', icon: '🏡' },
]

const task = (over = {}) => ({
  id: Math.random().toString(36).slice(2),
  title: 'x', status: 'todo', priority: 'medium',
  project_id: null, life_area_id: null, due_date: null, tags: [],
  ...over,
})

describe('grouping by folder', () => {
  it('puts each task under its folder, in the folder order given', () => {
    const tasks = [
      task({ project_id: 'p2', title: 'launch thing' }),
      task({ project_id: 'p1', title: 'measure' }),
    ]
    const groups = groupTasks(tasks, 'project', { projects })
    // p1 first even though its task came second — the sections follow the
    // person's own folder order, not the order the rows arrived in.
    expect(groups.map((g) => g.label)).toEqual(['Kitchen remodel', 'Q4 launch'])
  })

  it('carries the folder colour and icon onto the section', () => {
    const groups = groupTasks([task({ project_id: 'p1' })], 'project', { projects })
    expect(groups[0]).toMatchObject({ color: '#aaa', icon: '🔨' })
  })

  it('drops folders with nothing in them', () => {
    const groups = groupTasks([task({ project_id: 'p1' })], 'project', { projects })
    expect(groups).toHaveLength(1)
  })

  it('puts loose tasks last, under No folder', () => {
    const tasks = [task({ project_id: null }), task({ project_id: 'p1' })]
    const groups = groupTasks(tasks, 'project', { projects })
    expect(groups.map((g) => g.label)).toEqual(['Kitchen remodel', 'No folder'])
  })

  it('treats a task pointing at a folder that is not loaded as loose', () => {
    // An archived folder is not in the list. Its tasks must still appear
    // somewhere rather than falling out of the page entirely.
    const groups = groupTasks([task({ project_id: 'gone' })], 'project', { projects })
    expect(groups.map((g) => g.label)).toEqual(['No folder'])
    expect(groups[0].tasks).toHaveLength(1)
  })

  it('loses no task, whatever the grouping', () => {
    const tasks = [
      task({ project_id: 'p1', life_area_id: 'a1', priority: 'urgent', due_date: '2026-01-01' }),
      task({ project_id: null, life_area_id: null, priority: 'low' }),
      task({ project_id: 'gone', life_area_id: 'a2', priority: 'high', due_date: '2099-01-01' }),
    ]
    for (const mode of GROUP_MODES.map((m) => m.key)) {
      const total = groupTasks(tasks, mode, { projects, lifeAreas })
        .reduce((n, g) => n + g.tasks.length, 0)
      expect(total, `${mode} dropped a task`).toBe(3)
    }
  })
})

describe('grouping by life area and priority', () => {
  it('groups by life area with the unassigned last', () => {
    const tasks = [task({ life_area_id: null }), task({ life_area_id: 'a2' })]
    const groups = groupTasks(tasks, 'lifeArea', { lifeAreas })
    expect(groups.map((g) => g.label)).toEqual(['Family', 'No life area'])
  })

  it('orders priority urgent-first, not alphabetically', () => {
    const tasks = ['low', 'urgent', 'medium', 'high'].map((p) => task({ priority: p }))
    const groups = groupTasks(tasks, 'priority', {})
    expect(groups.map((g) => g.label)).toEqual(['Urgent', 'High', 'Medium', 'Low'])
  })
})

describe('grouping by due date', () => {
  // A Thursday, in local time.
  const now = new Date(2026, 8, 17, 9, 0, 0)

  it('reads a date-only column as a local day', () => {
    // The bug this guards: new Date('2026-09-17') is UTC midnight, which is
    // the 16th anywhere west of Greenwich, so today's work shows as overdue.
    expect(dueBucket(task({ due_date: '2026-09-17' }), now)).toBe('today')
  })

  it.each([
    ['2026-09-16', 'overdue'],
    ['2026-09-17', 'today'],
    ['2026-09-18', 'tomorrow'],
    ['2026-09-24', 'week'],     // exactly seven days out is still this week
    ['2026-09-25', 'later'],
    [null,         'none'],
  ])('%s → %s', (due, bucket) => {
    expect(dueBucket(task({ due_date: due }), now)).toBe(bucket)
  })

  it('never calls finished work overdue', () => {
    const done = task({ due_date: '2020-01-01', status: 'done' })
    expect(dueBucket(done, now)).not.toBe('overdue')
  })

  it('orders the sections soonest-first', () => {
    const tasks = [
      task({ due_date: null }),
      task({ due_date: '2026-09-25' }),
      task({ due_date: '2026-09-16' }),
      task({ due_date: '2026-09-17' }),
    ]
    const groups = groupTasks(tasks, 'due', { now })
    expect(groups.map((g) => g.label)).toEqual(['Overdue', 'Today', 'Later', 'No date'])
  })

  it('never produces the leftovers section — every task has a real bucket', () => {
    const tasks = [task({ due_date: null }), task({ due_date: '2026-09-17' })]
    const groups = groupTasks(tasks, 'due', { now })
    expect(groups.map((g) => g.key)).not.toContain('__none')
  })

  it('works across a month and a year boundary', () => {
    const nye = new Date(2026, 11, 31, 22, 0, 0)
    expect(dueBucket(task({ due_date: '2027-01-01' }), nye)).toBe('tomorrow')
    expect(dueBucket(task({ due_date: '2026-12-30' }), nye)).toBe('overdue')
  })
})

describe('no grouping', () => {
  it('returns one section holding everything', () => {
    const tasks = [task(), task(), task()]
    const groups = groupTasks(tasks, 'none', {})
    expect(groups).toHaveLength(1)
    expect(groups[0].label).toBeNull()
    expect(groups[0].tasks).toHaveLength(3)
  })

  it('falls back to one section for a mode it does not know', () => {
    // A stale value in localStorage must not blank the page.
    const groups = groupTasks([task()], 'by-vibes', {})
    expect(groups).toHaveLength(1)
    expect(groups[0].tasks).toHaveLength(1)
  })

  it('survives being handed nothing', () => {
    // No tasks means no sections — not one empty section with a heading over
    // it. The page shows its own empty state instead.
    expect(groupTasks(undefined, 'project', { projects })).toEqual([])
    expect(groupTasks(null, 'none', {})).toEqual([{ key: 'all', label: null, tasks: [] }])
  })

  it('knows which modes exist', () => {
    expect(isGroupMode('project')).toBe(true)
    expect(isGroupMode('by-vibes')).toBe(false)
  })
})

describe('tags', () => {
  it('filters to tasks carrying the tag', () => {
    const tasks = [task({ tags: ['errand'] }), task({ tags: ['work', 'errand'] }), task()]
    expect(filterByTag(tasks, 'errand')).toHaveLength(2)
  })

  it('matches whole tags, not substrings', () => {
    const tasks = [task({ tags: ['errands'] })]
    expect(filterByTag(tasks, 'errand')).toHaveLength(0)
  })

  it('passes everything through when no tag is chosen', () => {
    const tasks = [task(), task()]
    expect(filterByTag(tasks, null)).toHaveLength(2)
  })

  it('counts tags most-used first, ties alphabetical', () => {
    const tasks = [
      task({ tags: ['b', 'a'] }),
      task({ tags: ['a'] }),
      task({ tags: ['c'] }),
    ]
    expect(tagsInUse(tasks)).toEqual([
      { tag: 'a', count: 2 },
      { tag: 'b', count: 1 },
      { tag: 'c', count: 1 },
    ])
  })

  it('ignores a task with no tags column at all', () => {
    expect(tagsInUse([{ id: 1 }])).toEqual([])
  })
})

describe('localDayString', () => {
  it('zero-pads', () => {
    expect(localDayString(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  it('uses the local day, not UTC', () => {
    // 23:30 local on the 17th is the 18th in UTC for much of the world; the
    // string must still say the 17th.
    const d = new Date(2026, 8, 17, 23, 30)
    expect(localDayString(d)).toBe('2026-09-17')
  })
})
