// The selection bar has to offer a folder even when there are none.
//
// This file exists because of a real dead end. `Move to…` returned null when
// `projects.length === 0`, on the reasonable-sounding theory that an empty
// menu is a dead control. It is backwards: the first thing anybody does with
// folders is tick a handful of tasks they already have and go looking for
// somewhere to put them. With the button hidden in exactly that state, the
// whole feature reads as missing — which is how it was reported.
//
// These are source-text assertions, the same technique navConsistency.test.js
// and styleAudit.test.js use. They cannot prove the menu renders; they can
// prove nobody has quietly put the early return back.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p) => readFileSync(resolve(SRC, p), 'utf8')

const bar = read('components/tasks/BulkActionBar.jsx')
const page = read('pages/Tasks/index.jsx')

describe('moving the selection into a folder', () => {
  it('the control exists at all', () => {
    expect(bar).toMatch(/label="Move to/)
  })

  it('is not hidden when there are no folders yet', () => {
    // The exact regression: `if (!projects?.length) return null`.
    expect(bar).not.toMatch(/if\s*\(\s*!projects\??\.?length\s*\)\s*return null/)
  })

  it('offers making one from inside the menu', () => {
    // Without this the empty state IS a dead end — the menu opens on nothing
    // and the only way forward is to guess that folders are made elsewhere.
    expect(bar).toMatch(/New folder/)
    expect(bar).toMatch(/onCreate/)
  })

  it('says what a folder is when you have none', () => {
    expect(bar).toMatch(/No folders yet/)
  })

  it('only offers "Remove from folder" when something is in one', () => {
    expect(bar).toMatch(/anyFiled/)
    expect(bar).toMatch(/selectedTasks\.some\(\(t\) => t\.project_id\)/)
  })
})

describe('a folder made from the selection files the selection', () => {
  it('the page passes the selection through', () => {
    expect(page).toMatch(/onCreateFolderForSelection=\{\(\) => openFolderCreate\(\[\.\.\.selected\]\)\}/)
  })

  it('and moves them once the folder actually exists', () => {
    // Awaited, not fire-and-forget: a bulkUpdate against an id that does not
    // exist yet writes nothing and reports success.
    expect(page).toMatch(/const made = await createProjectAsync/)
    expect(page).toMatch(/awaitingFolder\?\.length && made\?\.id/)
    expect(page).toMatch(/project_id: made\.id/)
  })

  it('clears what was waiting when the form is abandoned', () => {
    // Otherwise the next folder made from anywhere swallows a selection the
    // person gave up on.
    expect(page).toMatch(/setAwaitingFolder\(null\); setDrawerOpen\(false\)/)
  })
})

describe('dragging a task onto a folder', () => {
  const folderBar = read('components/projects/FolderBar.jsx')

  it('the rows are draggable', () => {
    expect(page).toMatch(/useDraggable/)
    expect(page).toMatch(/DraggableTaskRow/)
  })

  it('every list path goes through one row renderer', () => {
    // Four render paths now — grouped, ungrouped, virtualised, and the
    // Completed bands. Written out four times, one of them ends up missing
    // `folder` or `onSelectChange` and only misbehaves past sixty tasks or
    // only when grouped, which is the kind of thing nobody reports properly.
    expect([...page.matchAll(/<TaskRow\b/g)].length,
      'TaskRow should only be rendered by DraggableTaskRow').toBe(1)
    expect([...page.matchAll(/<DraggableTaskRow\b/g)].length,
      'there should be exactly one DraggableTaskRow, inside renderRow').toBe(1)
    expect(page).toMatch(/const renderRow = useCallback/)
    // And every path actually uses it.
    expect([...page.matchAll(/\brenderRow\b/g)].length).toBeGreaterThanOrEqual(6)
  })

  it('needs 8px of travel, so clicks still work', () => {
    // Without an activation constraint the checkbox, the complete toggle and
    // the ▶ / ⏸ buttons all stop responding — a press becomes a drag.
    expect(page).toMatch(/activationConstraint:\s*\{\s*distance:\s*8\s*\}/)
  })

  it('the folder chips are drop targets that answer back', () => {
    expect(folderBar).toMatch(/useDroppable/)
    expect(folderBar).toMatch(/isOver/)
    // Something has to visibly change, or dropping is a guess.
    expect(folderBar).toMatch(/transform: isOver/)
  })

  it('offers somewhere to drop that takes it OUT of a folder', () => {
    expect(folderBar).toMatch(/UNFILE_DROP_ID/)
    expect(folderBar).toMatch(/Out of any folder/)
  })

  it('a drop on something that is not a folder does nothing', () => {
    // `projectId: null` is a real instruction (unfile). Its ABSENCE is not.
    expect(page).toMatch(/'projectId' in target/)
  })

  it('drags the whole selection only when the row was part of it', () => {
    expect(page).toMatch(/selected\.has\(dragTask\.id\) \? \[\.\.\.selected\] : \[dragTask\.id\]/)
  })

  it('does not make rows draggable when there is nowhere to drop them', () => {
    expect(page).toMatch(/const noFolders = projects\.length === 0/)
    expect(page).toMatch(/disabled=\{noFolders\}/)
  })

  it('leaves vertical scrolling to the browser on a touchscreen', () => {
    expect(page).toMatch(/touchAction: 'pan-y'/)
  })
})

describe('finished tasks collect in a Completed band', () => {
  it('there is a band, and it is shut until you open it', () => {
    expect(page).toMatch(/function CompletedBand/)
    // `doneOpen` holds what is EXPANDED, so the default — an empty set —
    // is rolled up without anything having to seed it.
    expect(page).toMatch(/const \[doneOpen, setDoneOpen\] = useState\(\(\) => new Set\(\)\)/)
  })

  it('shows nothing at all when a section has no finished work', () => {
    // "Completed 0" on every folder is a row of noughts you learn to skip.
    expect(page).toMatch(/if \(count === 0\) return null/)
  })

  it('applies everywhere, not only inside folders', () => {
    // The grouped path and the plain list both split.
    expect(page).toMatch(/section\.done\.length/)
    expect(page).toMatch(/count=\{doneTasks\.length\}/)
  })

  it('the section heading counts what is still open', () => {
    // Counting the finished ones too makes a folder of forty done tasks
    // read as forty things left to do.
    expect(page).toMatch(/\{section\.open\.length\}/)
  })

  it('does not split when the person asked for Done', () => {
    expect(page).toMatch(/splitGroups\(groups, filters\.status !== 'done'\)/)
  })

  it('selection ranges follow what is on screen', () => {
    // Shift-click measured against the unsorted fetch order selects rows the
    // person never dragged over — and rows inside a rolled-up band are not
    // on screen at all.
    expect(page).toMatch(/visibleIds\(sections/)
    expect(page).toMatch(/expandedDone: doneOpen/)
  })
})

describe('sections inside a folder', () => {
  const manager = read('components/projects/SectionManager.jsx')
  const form = read('components/tasks/TaskForm.jsx')

  it('renders a heading per section, and it is a drop target', () => {
    expect(page).toMatch(/function SectionHeading/)
    expect(page).toMatch(/useDroppable\(\{\s*\n?\s*id: `section:/)
    expect(page).toMatch(/background: isOver/)
  })

  it('shows them when you are simply inside a folder, not only when grouping', () => {
    // Clicking a folder chip is the commonest way to be in a folder. If
    // sections only appeared under `Group by ▸ Folder` they would look
    // broken to everyone who never touches that row.
    expect(page).toMatch(/if \(groupBy === 'none'\) \{\s*\n\s*return urlProject \? splitBySection/)
  })

  it('does not subdivide a grouping that is not folders', () => {
    // "Demolition" under "Urgent" describes nothing.
    expect(page).toMatch(/if \(groupBy !== 'project'\) return null/)
  })

  it('tells a section drop from a folder drop by the key, not the value', () => {
    // null is a real instruction for both — out of the section, out of the
    // folder — so the test has to be for presence.
    expect(page).toMatch(/'sectionId' in target/)
    expect(page).toMatch(/'projectId' in target/)
  })

  it('never sends a section belonging to a different folder', () => {
    // The database refuses it outright, and one bad row fails the whole bulk
    // update — so none of them would move.
    expect(page).toMatch(/t\.project_id === section\.project_id/)
  })

  it('clears the section on the form when the folder changes', () => {
    expect(form).toMatch(/const setProject = \(id\) =>/)
    expect(form).toMatch(/section_id: ''/)
  })

  it('only offers a section picker once the folder has sections', () => {
    expect(form).toMatch(/sections\.length > 0 && \(/)
  })

  it('the manager asks before removing one, and says the tasks survive', () => {
    expect(manager).toMatch(/<ConfirmDialog/)
    expect(manager).toMatch(/will NOT be deleted/)
    // The prop name is the contract: this component confirms, the caller
    // just deletes.
    expect(manager).toMatch(/onConfirmedDelete/)
    expect(manager).not.toMatch(/onDelete=\{delete/)
  })

  it('reorders by rewriting the whole folder, not swapping two rows', () => {
    // Sections made before ordering mattered all sit at sort_order 0, and
    // swapping two zeroes changes nothing — the arrow would just not work.
    const hook = read('hooks/useSections.js')
    expect(hook).toMatch(/for \(let i = 0; i < ordered\.length; i\+\+\)/)
  })
})

describe('a database without the migration says so', () => {
  const projects = read('hooks/useProjects.js')
  const tasks = read('hooks/useTasks.js')

  it('when making a folder', () => {
    // 'relation "projects" does not exist' is true and useless. This is the
    // error on the very first folder anybody makes if the code ships ahead of
    // the migration, which is the normal order.
    expect(projects).toMatch(/isMissingSchema/)
    expect(projects).toMatch(/20260920030000_projects\.sql/)
  })

  it('when moving a selection into one', () => {
    expect(tasks).toMatch(/isMissingSchema\(err\) && 'project_id' in/)
  })

  it('and says it on the page itself, not only in a toast', () => {
    // "No folders yet" and "folders do not exist on this database" look
    // identical, and guessing wrong costs somebody an afternoon making a
    // folder that cannot save.
    expect(projects).toMatch(/needsMigration/)
    expect(read('components/projects/FolderBar.jsx')).toMatch(/needsMigration/)
  })
})
