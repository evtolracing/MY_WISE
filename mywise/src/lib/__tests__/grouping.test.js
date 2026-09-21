import { describe, it, expect } from 'vitest'
import {
  groupTasks, dueBucket, filterByTag, tagsInUse, localDayString,
  splitCompleted, splitGroups, visibleIds, splitBySection,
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

describe('finished work moves to the bottom of its section', () => {
  const done = (over = {}) => task({ status: 'done', ...over })

  it('splits open from done', () => {
    const list = [done(), task(), done(), task({ status: 'in_progress' })]
    const { open, done: finished } = splitCompleted(list)
    expect(open).toHaveLength(2)
    expect(finished).toHaveLength(2)
  })

  it('does not treat a paused task as finished', () => {
    // A delayed task is still work you owe somebody. Filed with the finished
    // ones it is never seen again.
    const { open, done: finished } = splitCompleted([task({ status: 'delayed' })])
    expect(open).toHaveLength(1)
    expect(finished).toHaveLength(0)
  })

  it('puts the most recently finished first', () => {
    const list = [
      done({ title: 'old',   completed_at: '2026-09-01T10:00:00Z' }),
      done({ title: 'new',   completed_at: '2026-09-17T10:00:00Z' }),
      done({ title: 'mid',   completed_at: '2026-09-10T10:00:00Z' }),
    ]
    expect(splitCompleted(list).done.map((t) => t.title)).toEqual(['new', 'mid', 'old'])
  })

  it('sorts rows with no completed_at last rather than to the top', () => {
    // A NaN comparison would leave them wherever they happened to be, which
    // in practice means a row finished two years ago heading the list.
    const list = [
      done({ title: 'unknown' }),
      done({ title: 'known', completed_at: '2026-09-17T10:00:00Z' }),
    ]
    expect(splitCompleted(list).done.map((t) => t.title)).toEqual(['known', 'unknown'])
  })

  it('survives nothing at all', () => {
    expect(splitCompleted(undefined)).toEqual({ open: [], done: [] })
  })

  it('loses nothing', () => {
    const list = [done(), task(), done(), task(), task({ status: 'delayed' })]
    const { open, done: finished } = splitCompleted(list)
    expect(open.length + finished.length).toBe(list.length)
  })
})

describe('splitGroups', () => {
  it('splits every section', () => {
    const groups = groupTasks(
      [task({ project_id: 'p1' }), task({ project_id: 'p1', status: 'done' })],
      'project', { projects },
    )
    const [section] = splitGroups(groups)
    expect(section.open).toHaveLength(1)
    expect(section.done).toHaveLength(1)
    expect(section.label).toBe('Kitchen remodel')
  })

  it('leaves them whole when asked not to split', () => {
    // Filtering to Done and then being handed a Completed band containing the
    // entire page is one more click for nothing.
    const groups = groupTasks([task({ status: 'done' })], 'none', {})
    const [section] = splitGroups(groups, false)
    expect(section.open).toHaveLength(1)
    expect(section.done).toHaveLength(0)
  })
})

describe('visibleIds', () => {
  const sections = [
    { key: 'a', open: [{ id: 'a1' }, { id: 'a2' }], done: [{ id: 'a3' }] },
    { key: 'b', open: [{ id: 'b1' }], done: [{ id: 'b2' }] },
  ]

  it('is what the eye sees, in that order', () => {
    expect(visibleIds(sections, { collapsedSections: new Set(), expandedDone: new Set() }))
      .toEqual(['a1', 'a2', 'b1'])
  })

  it('includes a Completed band once it is opened', () => {
    expect(visibleIds(sections, { collapsedSections: new Set(), expandedDone: new Set(['a']) }))
      .toEqual(['a1', 'a2', 'a3', 'b1'])
  })

  it('skips a rolled-up section entirely', () => {
    // Shift-clicking a range that spans a collapsed section must not select
    // the rows inside it — you cannot see what you would be acting on.
    expect(visibleIds(sections, { collapsedSections: new Set(['a']), expandedDone: new Set(['a']) }))
      .toEqual(['b1'])
  })

  it('survives being handed nothing', () => {
    expect(visibleIds()).toEqual([])
    expect(visibleIds([{ key: 'a' }], {})).toEqual([])
  })
})

describe('sections inside a folder', () => {
  const sections = [
    { id: 's1', name: 'Demolition', project_id: 'p1' },
    { id: 's2', name: 'Plumbing',   project_id: 'p1' },
  ]

  it('returns null when the folder has no sections', () => {
    // So the caller can render a plain list rather than a single heading
    // called "Unsectioned" over everything.
    expect(splitBySection([task()], [])).toBeNull()
    expect(splitBySection([task()], undefined)).toBeNull()
  })

  it('files each task under its section, in the order they were arranged', () => {
    const list = [
      task({ section_id: 's2', title: 'pipe' }),
      task({ section_id: 's1', title: 'smash' }),
    ]
    const parts = splitBySection(list, sections)
    expect(parts.map((p) => p.name)).toEqual(['Demolition', 'Plumbing'])
    expect(parts[0].tasks[0].title).toBe('smash')
  })

  it('keeps a section that is empty', () => {
    // The opposite of how folders behave, on purpose: a section is a heading
    // you just made and are about to drag things into. One that disappears
    // the moment it is empty cannot be created at all.
    const parts = splitBySection([task({ section_id: 's1' })], sections)
    expect(parts.map((p) => p.name)).toEqual(['Demolition', 'Plumbing'])
    expect(parts[1].tasks).toHaveLength(0)
  })

  it('puts anything unfiled in an Unsectioned bucket, last', () => {
    const parts = splitBySection([task({ section_id: null }), task({ section_id: 's1' })], sections)
    expect(parts.map((p) => p.name)).toEqual(['Demolition', 'Plumbing', 'Unsectioned'])
  })

  it('leaves out Unsectioned when everything is filed', () => {
    const parts = splitBySection([task({ section_id: 's1' })], sections)
    expect(parts.map((p) => p.name)).not.toContain('Unsectioned')
  })

  it('treats a task pointing at a section of another folder as unsectioned', () => {
    // The database forbids this, but a stale row in the cache during a move
    // must still render somewhere rather than falling off the page.
    const parts = splitBySection([task({ section_id: 'gone' })], sections)
    expect(parts.find((p) => p.name === 'Unsectioned').tasks).toHaveLength(1)
  })

  it('loses nothing', () => {
    const list = [
      task({ section_id: 's1' }), task({ section_id: 's2' }),
      task({ section_id: null }), task({ section_id: 'gone' }),
    ]
    const total = splitBySection(list, sections).reduce((n, p) => n + p.tasks.length, 0)
    expect(total).toBe(4)
  })

  it('survives being handed no tasks', () => {
    const parts = splitBySection(undefined, sections)
    expect(parts).toHaveLength(2)
    expect(parts.every((p) => p.tasks.length === 0)).toBe(true)
  })
})

describe('visibleIds with sections', () => {
  const sections = [{
    key: 'p1',
    open: [{ id: 'x' }, { id: 'y' }, { id: 'z' }],
    done: [{ id: 'd' }],
  }]

  it('walks the parts in their own order, not the fetch order', () => {
    // The rows are rendered part by part, so a shift-drag down the screen
    // has to measure against that order or it selects rows from elsewhere.
    const partsOf = () => [
      { tasks: [{ id: 'z' }] },
      { tasks: [{ id: 'x' }, { id: 'y' }] },
    ]
    expect(visibleIds(sections, { partsOf })).toEqual(['z', 'x', 'y'])
  })

  it('falls back to the plain open list when there are no parts', () => {
    expect(visibleIds(sections, { partsOf: () => null })).toEqual(['x', 'y', 'z'])
  })

  it('still appends the Completed band when it is open', () => {
    expect(visibleIds(sections, { partsOf: () => null, expandedDone: new Set(['p1']) }))
      .toEqual(['x', 'y', 'z', 'd'])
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
