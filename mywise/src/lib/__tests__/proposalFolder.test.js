// Which folder WISE's tasks land in.
//
// Three failures are worth a test each, and none of them is loud when it
// happens:
//
//   - a suggestion older than the folder it names. The inbox holds proposals
//     for fourteen days; the folder may have been archived, renamed or
//     deleted since, and a stale id is either a failed save or a save
//     somewhere nobody chose.
//   - a section that outlives a folder change. A section belongs to exactly
//     one folder and the database refuses the mismatch, so the whole apply
//     fails at the last step — after the person pressed Add.
//   - "New folder…" left unnamed, which is a blank-named row or a silently
//     dropped choice depending on where it reaches.

import { describe, it, expect } from 'vitest'
import {
  NEW, NONE, initialChoice, withFolder, withSection, choiceError,
  resolveChoice, describeChoice, sameChoice,
} from '../proposalFolder'

const PROJECTS = [
  { id: 'p-kitchen', name: 'Kitchen remodel' },
  { id: 'p-launch', name: 'Q4 launch' },
]

const SECTIONS = [
  { id: 's-demo', project_id: 'p-kitchen', name: 'Demolition' },
  { id: 's-plumb', project_id: 'p-kitchen', name: 'Plumbing' },
  { id: 's-plan', project_id: 'p-launch', name: 'Planning' },
]

describe('initialChoice', () => {
  it('preselects the folder WISE picked', () => {
    const c = initialChoice(
      { project_id: 'p-kitchen', project_name: 'Kitchen remodel' }, PROJECTS, SECTIONS,
    )
    expect(c.folder).toBe('p-kitchen')
    expect(c.section).toBe(NONE)
  })

  it('preselects the section too', () => {
    const c = initialChoice({
      project_id: 'p-kitchen', project_name: 'Kitchen remodel',
      section_id: 's-plumb', section_name: 'Plumbing',
    }, PROJECTS, SECTIONS)
    expect(c.folder).toBe('p-kitchen')
    expect(c.section).toBe('s-plumb')
  })

  it('offers to create the new folder WISE named', () => {
    const c = initialChoice(
      { project_id: null, project_name: 'House move', new_folder: true }, PROJECTS, SECTIONS,
    )
    expect(c.folder).toBe(NEW)
    expect(c.folderName).toBe('House move')
  })

  // The case that decides whether this is safe to leave in an inbox.
  it('falls back to the NAME when the id has gone', () => {
    const c = initialChoice(
      { project_id: 'p-deleted', project_name: 'Kitchen remodel' }, PROJECTS, SECTIONS,
    )
    expect(c.folder).toBe('p-kitchen')
  })

  it('offers to recreate a folder that has gone entirely', () => {
    const c = initialChoice(
      { project_id: 'p-deleted', project_name: 'Old thing' }, PROJECTS, SECTIONS,
    )
    expect(c.folder).toBe(NEW)
    expect(c.folderName).toBe('Old thing')
  })

  it('matches a section by name when its id has gone', () => {
    const c = initialChoice({
      project_id: 'p-kitchen', project_name: 'Kitchen remodel',
      section_id: 's-gone', section_name: 'plumbing',
    }, PROJECTS, SECTIONS)
    expect(c.section).toBe('s-plumb')
  })

  // A section id belonging to ANOTHER folder must never be preselected: the
  // database refuses the pair outright.
  it('ignores a section from a different folder', () => {
    const c = initialChoice({
      project_id: 'p-kitchen', project_name: 'Kitchen remodel',
      section_id: 's-plan', section_name: 'Planning',
    }, PROJECTS, SECTIONS)
    expect(c.section).toBe(NEW)
    expect(c.sectionName).toBe('Planning')
  })

  it('is empty when there is no suggestion at all', () => {
    expect(initialChoice(null, PROJECTS, SECTIONS)).toEqual(
      { folder: NONE, folderName: '', section: NONE, sectionName: '' },
    )
  })

  // Before the folder query resolves there is nothing to match against, so a
  // real folder would read as one to create. The sheet waits for the lists —
  // this only records what the function does when handed nothing.
  it('has no folder to match against when the lists are empty', () => {
    const c = initialChoice(
      { project_id: 'p-kitchen', project_name: 'Kitchen remodel' }, [], [],
    )
    expect(c.folder).toBe(NEW)
  })
})

describe('withFolder', () => {
  it('clears the section when the folder changes', () => {
    const c = withFolder(
      { folder: 'p-kitchen', folderName: '', section: 's-plumb', sectionName: '' },
      'p-launch',
    )
    expect(c.section).toBe(NONE)
    expect(c.sectionName).toBe('')
  })

  it('clears a typed new-section name too', () => {
    const c = withFolder(
      { folder: 'p-kitchen', folderName: '', section: NEW, sectionName: 'Tiling' },
      NONE,
    )
    expect(c.sectionName).toBe('')
  })

  it('keeps a new-folder name only while the folder is still new', () => {
    const typed = { folder: NEW, folderName: 'House move', section: NONE, sectionName: '' }
    expect(withFolder(typed, 'p-kitchen').folderName).toBe('')
  })

  it('leaves the choice alone when nothing changed', () => {
    const c = { folder: 'p-kitchen', folderName: '', section: 's-plumb', sectionName: '' }
    expect(withFolder(c, 'p-kitchen')).toBe(c)
  })
})

describe('withSection', () => {
  it('forgets a typed name when an existing section is picked', () => {
    const c = withSection(
      { folder: 'p-kitchen', folderName: '', section: NEW, sectionName: 'Tiling' },
      's-plumb',
    )
    expect(c.sectionName).toBe('')
  })
})

describe('choiceError', () => {
  it('objects to an unnamed new folder', () => {
    expect(choiceError({ folder: NEW, folderName: '  ', section: NONE, sectionName: '' }))
      .toMatch(/folder needs a name/i)
  })

  it('objects to an unnamed new section', () => {
    expect(choiceError({ folder: 'p-kitchen', folderName: '', section: NEW, sectionName: '' }))
      .toMatch(/section needs a name/i)
  })

  it('is happy with no folder at all', () => {
    expect(choiceError({ folder: NONE, folderName: '', section: NONE, sectionName: '' }))
      .toBeNull()
  })
})

describe('resolveChoice', () => {
  it('passes an existing folder and section straight through', () => {
    expect(resolveChoice({
      folder: 'p-kitchen', folderName: '', section: 's-plumb', sectionName: '',
    })).toEqual({
      projectId: 'p-kitchen', sectionId: 's-plumb',
      newFolderName: null, newSectionName: null,
    })
  })

  it('asks for the new folder to be made', () => {
    expect(resolveChoice({
      folder: NEW, folderName: '  House move ', section: NONE, sectionName: '',
    })).toEqual({
      projectId: null, sectionId: null,
      newFolderName: 'House move', newSectionName: null,
    })
  })

  it('asks for a new section inside a new folder', () => {
    expect(resolveChoice({
      folder: NEW, folderName: 'House move', section: NEW, sectionName: 'Packing',
    })).toEqual({
      projectId: null, sectionId: null,
      newFolderName: 'House move', newSectionName: 'Packing',
    })
  })

  // Belt and braces: the button is disabled on this, but a form submitted by
  // keyboard reaches here too, and a blank name would be a blank-named row.
  it('gives up the whole choice rather than making a nameless folder', () => {
    expect(resolveChoice({ folder: NEW, folderName: '   ', section: NONE, sectionName: '' }))
      .toEqual({ projectId: null, sectionId: null, newFolderName: null, newSectionName: null })
  })

  it('drops a nameless new section but keeps the folder', () => {
    expect(resolveChoice({
      folder: 'p-kitchen', folderName: '', section: NEW, sectionName: ' ',
    })).toEqual({
      projectId: 'p-kitchen', sectionId: null, newFolderName: null, newSectionName: null,
    })
  })

  it('files nothing when no folder was chosen', () => {
    expect(resolveChoice({ folder: NONE, folderName: '', section: 's-plumb', sectionName: '' }))
      .toEqual({ projectId: null, sectionId: null, newFolderName: null, newSectionName: null })
  })
})

describe('describeChoice', () => {
  it('says when a folder is a new one', () => {
    expect(describeChoice(
      { folder: NEW, folderName: 'House move', section: NONE, sectionName: '' },
      PROJECTS, SECTIONS,
    )).toMatch(/^New folder/)
  })

  it('reads as a trail when there is a section', () => {
    expect(describeChoice(
      { folder: 'p-kitchen', folderName: '', section: 's-plumb', sectionName: '' },
      PROJECTS, SECTIONS,
    )).toBe('Kitchen remodel › Plumbing')
  })

  it('says so plainly when nothing was chosen', () => {
    expect(describeChoice(
      { folder: NONE, folderName: '', section: NONE, sectionName: '' }, PROJECTS, SECTIONS,
    )).toBe('No folder')
  })
})

describe('sameChoice', () => {
  const seeded = { folder: 'p-kitchen', folderName: '', section: 's-plumb', sectionName: '' }

  it('holds while nothing has been changed', () => {
    expect(sameChoice({ ...seeded }, seeded)).toBe(true)
  })

  // WISE's sentence argues for WISE's folder. Under a folder the person has
  // just picked instead, it argues for a decision they overruled.
  it('breaks the moment the folder is changed', () => {
    expect(sameChoice(withFolder(seeded, 'p-launch'), seeded)).toBe(false)
  })

  it('breaks when only the section is changed', () => {
    expect(sameChoice({ ...seeded, section: NONE }, seeded)).toBe(false)
  })

  it('ignores whitespace around a typed name', () => {
    const a = { folder: NEW, folderName: 'House move', section: NONE, sectionName: '' }
    expect(sameChoice({ ...a, folderName: ' House move ' }, a)).toBe(true)
  })

  it('is false before anything has been seeded', () => {
    expect(sameChoice(seeded, null)).toBe(false)
  })
})
