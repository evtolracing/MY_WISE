import { atom } from 'jotai'

// ─── Selected entity atoms ────────────────────────────────────────────────────
// These are component-level atoms for "what is currently selected/open"
// Use Zustand for global app state; Jotai for derived/local shared state

export const selectedTaskAtom    = atom(null)   // Task object or null
export const selectedAgentAtom   = atom(null)   // Agent object or null
export const selectedGoalAtom    = atom(null)   // Goal object or null
export const selectedEventAtom   = atom(null)   // Event object or null

// ─── Task drawer state ────────────────────────────────────────────────────────
export const taskDrawerOpenAtom  = atom(false)
export const taskDrawerModeAtom  = atom('view')   // 'view' | 'edit' | 'create'

// ─── Agent builder state ──────────────────────────────────────────────────────
export const agentBuilderOpenAtom = atom(false)

// ─── Kanban view state ────────────────────────────────────────────────────────
export const taskViewModeAtom = atom('list')    // 'list' | 'kanban'
export const taskFiltersAtom  = atom({
  status:     null,
  priority:   null,
  lifeArea:   null,
  // A folder id. Set by the sidebar, by the folder strip, and by ?project= in
  // the URL, which is what makes a folder link shareable and bookmarkable.
  project:    null,
  // A section id, from ?section=. Always alongside a project — a section
  // only exists inside its folder, and the two are set and cleared together.
  section:    null,
  // A tag string. Filtered in the browser rather than the query — tags is a
  // TEXT[] and PostgREST array containment needs hand-escaped user input.
  tag:        null,
  search:     '',
})

/** How the list is split into sections. See lib/grouping.js. */
export const taskGroupByAtom = atom('none')

// ─── Derived: filtered task count ────────────────────────────────────────────
// Grouping is deliberately NOT counted. It changes how the list is arranged,
// not what is in it, and a Clear button that silently un-groups the page is a
// Clear button people stop pressing.
export const activeFilterCountAtom = atom((get) => {
  const f = get(taskFiltersAtom)
  // `section` is NOT counted separately: it can only be set with a folder,
  // so counting both would make one choice read as two filters and the
  // "2 filters" badge would never match what is on the bar.
  return [f.status, f.priority, f.lifeArea, f.project, f.tag, f.search].filter(Boolean).length
})

/** Every filter off. One definition, so Clear can never miss a new one. */
export const NO_TASK_FILTERS = Object.freeze({
  status: null, priority: null, lifeArea: null,
  project: null, section: null, tag: null, search: '',
})
