// src/lib/grouping.js
//
// Splitting a task list into sections.
//
// Pure on purpose. Grouping is the kind of logic that looks obviously right in
// a component and is quietly wrong at the edges — a task due today landing in
// "Overdue" because a date-only string got read as UTC midnight, an empty
// folder taking up a heading, "No folder" sorting into the middle of the list
// because its key happens to start with N. Out here it can be tested.

/** A date-only column (YYYY-MM-DD) as a local calendar day, not UTC midnight. */
export function localDayString(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function addDays(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  d.setDate(d.getDate() + n)
  return d
}

export const DUE_BUCKETS = [
  { key: 'overdue',  label: 'Overdue'    },
  { key: 'today',    label: 'Today'      },
  { key: 'tomorrow', label: 'Tomorrow'   },
  { key: 'week',     label: 'This week'  },
  { key: 'later',    label: 'Later'      },
  { key: 'none',     label: 'No date'    },
]

/**
 * Which bucket a due date falls in.
 *
 * Compared as YYYY-MM-DD strings, which sort correctly and never involve a
 * timezone. `new Date('2026-09-20') < new Date()` is the bug this avoids:
 * that parses as UTC midnight, so west of Greenwich a task due today reads as
 * overdue for the whole working day.
 *
 * Completed work is never overdue. A folder or a list shouting "3 overdue" at
 * something that is finished is how people stop reading the badges.
 */
export function dueBucket(task, now = new Date()) {
  if (task?.status === 'done') return task?.due_date ? 'later' : 'none'
  const due = task?.due_date
  if (!due) return 'none'

  const today    = localDayString(now)
  const tomorrow = localDayString(addDays(now, 1))
  const weekEnd  = localDayString(addDays(now, 7))

  if (due < today)     return 'overdue'
  if (due === today)   return 'today'
  if (due === tomorrow) return 'tomorrow'
  if (due <= weekEnd)  return 'week'
  return 'later'
}

export const PRIORITY_ORDER = ['urgent', 'high', 'medium', 'low']

export const GROUP_MODES = [
  { key: 'none',     label: 'No grouping' },
  { key: 'project',  label: 'Folder'      },
  { key: 'lifeArea', label: 'Life area'   },
  { key: 'priority', label: 'Priority'    },
  { key: 'due',      label: 'Due'         },
]

export function isGroupMode(key) {
  return GROUP_MODES.some((m) => m.key === key)
}

/**
 * Split tasks into ordered sections.
 *
 * Returns `[{ key, label, color, icon, tasks }]`. One section with key 'all'
 * when mode is 'none' or unrecognised, so the caller renders sections and
 * never has two code paths.
 *
 * Sections follow the order of the thing being grouped by — the person's own
 * folder order, their life-area order, urgent-first for priority — rather than
 * alphabetically, which would scatter a deliberate arrangement. The
 * "unfiled" section is always last regardless of what it is called.
 *
 * Empty sections are dropped. A folder you are not currently looking at
 * contributes a heading and nothing under it, which reads as a bug.
 */
export function groupTasks(tasks, mode, { projects = [], lifeAreas = [], now = new Date() } = {}) {
  const list = Array.isArray(tasks) ? tasks : []

  if (!isGroupMode(mode) || mode === 'none') {
    return [{ key: 'all', label: null, tasks: list }]
  }

  /** Build sections from an ordered list of definitions plus a key function. */
  const build = (defs, keyOf, unfiled) => {
    const byKey = new Map(defs.map((d) => [d.key, { ...d, tasks: [] }]))
    const loose = { ...unfiled, tasks: [] }

    for (const task of list) {
      const key = keyOf(task)
      const section = key == null ? null : byKey.get(key)
      if (section) section.tasks.push(task)
      else loose.tasks.push(task)
    }

    const sections = [...byKey.values()].filter((s) => s.tasks.length > 0)
    if (loose.tasks.length > 0) sections.push(loose)
    return sections
  }

  if (mode === 'project') {
    return build(
      projects.map((p) => ({
        key: p.id, label: p.name, color: p.color, icon: p.icon,
      })),
      (t) => t.project_id ?? null,
      { key: '__none', label: 'No folder' },
    )
  }

  if (mode === 'lifeArea') {
    return build(
      lifeAreas.map((a) => ({
        key: a.id, label: a.name, color: a.color, icon: a.icon,
      })),
      (t) => t.life_area_id ?? null,
      { key: '__none', label: 'No life area' },
    )
  }

  if (mode === 'priority') {
    return build(
      PRIORITY_ORDER.map((p) => ({
        key: p, label: p.charAt(0).toUpperCase() + p.slice(1),
      })),
      (t) => t.priority ?? null,
      { key: '__none', label: 'No priority' },
    )
  }

  // 'due'. The bucket function always returns one of the known keys, so the
  // unfiled section here can never collect anything — which is correct: a task
  // with no date belongs in "No date", a real bucket, not in a leftovers pile.
  return build(
    DUE_BUCKETS.map((b) => ({ key: b.key, label: b.label })),
    (t) => dueBucket(t, now),
    { key: '__none', label: 'Unsorted' },
  )
}

/**
 * Filters applied in the browser rather than in the query.
 *
 * Status, priority, life area, folder and search are all columns and go to
 * Postgres. Tags do not: `tags` is a TEXT[] and PostgREST's array containment
 * operator takes a literal that has to be escaped by hand, which is a parsing
 * job on user input for a list that is already loaded. Done here instead.
 */
export function filterByTag(tasks, tag) {
  if (!tag) return tasks
  return (tasks ?? []).filter((t) => Array.isArray(t.tags) && t.tags.includes(tag))
}

/** Every tag in use, most-used first, then alphabetically for a stable order. */
export function tagsInUse(tasks) {
  const counts = new Map()
  for (const t of tasks ?? []) {
    for (const tag of t.tags ?? []) {
      if (typeof tag !== 'string' || !tag) continue
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, count }))
}
