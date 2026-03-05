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
  search:     '',
})

// ─── Derived: filtered task count ────────────────────────────────────────────
export const activeFilterCountAtom = atom((get) => {
  const f = get(taskFiltersAtom)
  return [f.status, f.priority, f.lifeArea, f.search].filter(Boolean).length
})
