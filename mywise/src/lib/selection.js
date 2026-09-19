// src/lib/selection.js
//
// Multi-select logic, kept out of the component so it can be tested. Selection
// bugs are the quiet kind — a shift-click that grabs one row too few, a filter
// change that leaves invisible rows selected and then deletes them. Both are
// covered here.
//
// Selection is a Set of task ids. Every function returns a NEW Set; nothing
// mutates in place, so React sees the change.

/** Add or remove one id. */
export function toggleId(selected, id) {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/**
 * Shift-click: select everything between the anchor and the target, inclusive,
 * in the order the rows are currently displayed. Existing selection is kept —
 * that is what people expect from a file list.
 *
 * If either end is not in the visible list (filtered away mid-interaction),
 * this falls back to selecting just the target rather than selecting nothing.
 */
export function selectRange(selected, orderedIds, anchorId, targetId) {
  const next = new Set(selected)
  const a = orderedIds.indexOf(anchorId)
  const b = orderedIds.indexOf(targetId)

  if (a === -1 || b === -1) {
    next.add(targetId)
    return next
  }

  const [from, to] = a <= b ? [a, b] : [b, a]
  for (let i = from; i <= to; i++) next.add(orderedIds[i])
  return next
}

export function selectAll(orderedIds) {
  return new Set(orderedIds)
}

export function clearSelection() {
  return new Set()
}

/**
 * Drop anything no longer on screen. Called when filters or search change:
 * acting on rows the user can no longer see is how bulk delete becomes a
 * support ticket.
 */
export function pruneSelection(selected, orderedIds) {
  const visible = new Set(orderedIds)
  const next = new Set()
  for (const id of selected) if (visible.has(id)) next.add(id)
  return next
}

/** none | some | all — drives the header checkbox's indeterminate state. */
export function selectionState(selected, orderedIds) {
  if (orderedIds.length === 0 || selected.size === 0) return 'none'
  const visibleSelected = orderedIds.filter((id) => selected.has(id)).length
  if (visibleSelected === 0) return 'none'
  return visibleSelected === orderedIds.length ? 'all' : 'some'
}

/**
 * Which bulk actions make sense for this selection, so the bar never offers a
 * no-op. Returns { start, pause, complete, reopen, delete } booleans.
 */
export function availableActions(tasks) {
  if (!tasks?.length) {
    return { start: false, pause: false, complete: false, reopen: false, delete: false }
  }
  return {
    // "Start" only if at least one isn't already in progress or done.
    start:    tasks.some((t) => t.status !== 'in_progress' && t.status !== 'done'),
    // "Pause" only for things that are actually running or pending.
    pause:    tasks.some((t) => t.status !== 'delayed' && t.status !== 'done'),
    complete: tasks.some((t) => t.status !== 'done'),
    reopen:   tasks.some((t) => t.status === 'done'),
    delete:   true,
  }
}

/** The ids a bulk action should actually touch — skipping rows already there. */
export function idsNeeding(tasks, action) {
  const keep = {
    start:    (t) => t.status !== 'in_progress' && t.status !== 'done',
    pause:    (t) => t.status !== 'delayed' && t.status !== 'done',
    complete: (t) => t.status !== 'done',
    reopen:   (t) => t.status === 'done',
    delete:   () => true,
  }[action]

  if (!keep) return []
  return (tasks ?? []).filter(keep).map((t) => t.id)
}

/** "3 tasks" / "1 task" — used in the bar and the delete confirmation. */
export function countLabel(n, noun = 'task') {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}
