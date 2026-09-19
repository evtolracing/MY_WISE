import { describe, it, expect } from 'vitest'
import {
  toggleId, selectRange, selectAll, clearSelection, pruneSelection,
  selectionState, availableActions, idsNeeding, countLabel,
} from '../selection'

const ids = ['a', 'b', 'c', 'd', 'e']
const S = (...xs) => new Set(xs)
const arr = (set) => [...set].sort()

describe('toggleId', () => {
  it('adds then removes', () => {
    expect(arr(toggleId(S(), 'a'))).toEqual(['a'])
    expect(arr(toggleId(S('a'), 'a'))).toEqual([])
  })

  it('never mutates the set it was given', () => {
    const original = S('a')
    toggleId(original, 'b')
    expect(arr(original)).toEqual(['a'])
  })
})

describe('selectRange', () => {
  it('selects inclusively between the two rows', () => {
    expect(arr(selectRange(S(), ids, 'b', 'd'))).toEqual(['b', 'c', 'd'])
  })

  it('works when dragging upward', () => {
    expect(arr(selectRange(S(), ids, 'd', 'b'))).toEqual(['b', 'c', 'd'])
  })

  it('keeps what was already selected', () => {
    expect(arr(selectRange(S('e'), ids, 'a', 'b'))).toEqual(['a', 'b', 'e'])
  })

  it('handles anchor and target being the same row', () => {
    expect(arr(selectRange(S(), ids, 'c', 'c'))).toEqual(['c'])
  })

  it('falls back to the target when an end is no longer visible', () => {
    // Filters can change between the anchor click and the shift-click.
    // Selecting nothing would feel broken; selecting the target is honest.
    expect(arr(selectRange(S(), ids, 'zz', 'c'))).toEqual(['c'])
  })
})

describe('pruneSelection', () => {
  it('drops ids that are no longer on screen', () => {
    // The important one: a filter change must not leave invisible rows armed
    // for a bulk delete.
    expect(arr(pruneSelection(S('a', 'z'), ids))).toEqual(['a'])
  })

  it('empties the selection when nothing is visible', () => {
    expect(arr(pruneSelection(S('a', 'b'), []))).toEqual([])
  })

  it('leaves a fully visible selection alone', () => {
    expect(arr(pruneSelection(S('a', 'b'), ids))).toEqual(['a', 'b'])
  })
})

describe('selectionState', () => {
  it('is none when nothing is picked', () => {
    expect(selectionState(S(), ids)).toBe('none')
  })

  it('is some for a partial selection', () => {
    expect(selectionState(S('a', 'b'), ids)).toBe('some')
  })

  it('is all only when every visible row is picked', () => {
    expect(selectionState(S(...ids), ids)).toBe('all')
  })

  it('is none when the list is empty, whatever is in the set', () => {
    expect(selectionState(S('a'), [])).toBe('none')
  })

  it('ignores selected ids that are not visible', () => {
    // 'z' is selected but filtered away — the header box must not read "all".
    expect(selectionState(S('a', 'z'), ids)).toBe('some')
  })
})

describe('selectAll / clearSelection', () => {
  it('selects exactly the visible rows', () => {
    expect(arr(selectAll(ids))).toEqual([...ids].sort())
  })

  it('clears to empty', () => {
    expect(clearSelection().size).toBe(0)
  })
})

describe('availableActions', () => {
  it('offers nothing for an empty selection', () => {
    const a = availableActions([])
    expect(Object.values(a).every((v) => v === false)).toBe(true)
  })

  it('does not offer Start when everything is already in progress', () => {
    const a = availableActions([{ status: 'in_progress' }, { status: 'in_progress' }])
    expect(a.start).toBe(false)
    expect(a.pause).toBe(true)
  })

  it('does not offer Complete when everything is done', () => {
    const a = availableActions([{ status: 'done' }])
    expect(a.complete).toBe(false)
    expect(a.reopen).toBe(true)
    expect(a.start).toBe(false)
    expect(a.pause).toBe(false)
  })

  it('offers an action if even one task needs it', () => {
    const a = availableActions([{ status: 'done' }, { status: 'todo' }])
    expect(a.complete).toBe(true)
    expect(a.reopen).toBe(true)
  })

  it('always allows delete', () => {
    expect(availableActions([{ status: 'done' }]).delete).toBe(true)
  })
})

describe('idsNeeding', () => {
  const tasks = [
    { id: '1', status: 'todo' },
    { id: '2', status: 'in_progress' },
    { id: '3', status: 'done' },
    { id: '4', status: 'delayed' },
  ]

  it('skips tasks already in the target state', () => {
    // No point writing in_progress over in_progress — it just churns rows.
    expect(idsNeeding(tasks, 'start')).toEqual(['1', '4'])
  })

  it('never starts or pauses a completed task', () => {
    expect(idsNeeding(tasks, 'start')).not.toContain('3')
    expect(idsNeeding(tasks, 'pause')).not.toContain('3')
  })

  it('completes everything not already done', () => {
    expect(idsNeeding(tasks, 'complete')).toEqual(['1', '2', '4'])
  })

  it('reopens only the done ones', () => {
    expect(idsNeeding(tasks, 'reopen')).toEqual(['3'])
  })

  it('deletes everything selected', () => {
    expect(idsNeeding(tasks, 'delete')).toEqual(['1', '2', '3', '4'])
  })

  it('returns nothing for an unknown action rather than everything', () => {
    expect(idsNeeding(tasks, 'nonsense')).toEqual([])
  })

  it('copes with no tasks', () => {
    expect(idsNeeding(null, 'delete')).toEqual([])
  })
})

describe('countLabel', () => {
  it('pluralises', () => {
    expect(countLabel(1)).toBe('1 task')
    expect(countLabel(3)).toBe('3 tasks')
    expect(countLabel(0)).toBe('0 tasks')
  })
})
