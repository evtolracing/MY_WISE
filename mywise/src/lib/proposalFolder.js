// src/lib/proposalFolder.js
//
// Which folder a proposal's tasks land in.
//
// WISE picks one and says why; the person in front of the review sheet has the
// last word. Everything about that choice is here rather than in the sheet,
// because three of the rules are the sort that go wrong silently:
//
//   - a suggestion can be a FORTNIGHT OLD. The inbox holds proposals for
//     fourteen days, and the folder it named may have been archived, renamed
//     or deleted since. A stale id sent to the database is a task that fails
//     to save, or worse, saves somewhere nobody chose.
//   - changing the folder MUST clear the section. A section belongs to exactly
//     one folder, and the database refuses a task whose section is in a
//     different folder from its own — so a section left behind by a folder
//     change is a save that fails at the last step.
//   - "New folder…" with an empty name is not a folder. Left to reach the
//     write, it is either a blank-named row or a silent drop of the whole
//     choice.
//
// Pure, so each of those is a test rather than something found in use.

/** The sentinel a select uses for "make a new one, named below". */
export const NEW = 'new'
/** The sentinel for "none". Empty string, because that is what a Select wants. */
export const NONE = ''

/**
 * The sheet's starting state, given what WISE suggested and what exists now.
 *
 * `suggestion` is the `folder` block the edge function returned. The ids in it
 * are re-checked against the live lists rather than trusted: by the time
 * somebody opens a suggestion from the inbox, the folder it names may be gone.
 * When the id has gone but the NAME still matches a folder, that folder is
 * used — a rename should not throw away a correct answer.
 */
export function initialChoice(suggestion, projects = [], sections = []) {
  const blank = { folder: NONE, folderName: '', section: NONE, sectionName: '' }
  if (!suggestion) return blank

  const byId = new Map(projects.map((p) => [p.id, p]))
  const wantedName = (suggestion.project_name ?? '').trim()

  let folder = NONE
  let folderName = ''

  if (suggestion.project_id && byId.has(suggestion.project_id)) {
    folder = suggestion.project_id
  } else if (wantedName) {
    const same = projects.find(
      (p) => p.name.trim().toLowerCase() === wantedName.toLowerCase(),
    )
    if (same) {
      folder = same.id
    } else {
      // Either WISE proposed a new folder, or the one it picked has since been
      // deleted and nothing answers to the name. Both land here, and both are
      // the same offer: make it, once the person has looked at it.
      folder = NEW
      folderName = wantedName
    }
  }

  if (folder === NONE) return blank

  const wantedSection = (suggestion.section_name ?? '').trim()
  if (!wantedSection) return { folder, folderName, section: NONE, sectionName: '' }

  if (folder === NEW) {
    return { folder, folderName, section: NEW, sectionName: wantedSection }
  }

  const inFolder = sections.filter((s) => s.project_id === folder)
  const hit = suggestion.section_id
    ? inFolder.find((s) => s.id === suggestion.section_id)
    : null
  if (hit) return { folder, folderName, section: hit.id, sectionName: '' }

  const byName = inFolder.find(
    (s) => s.name.trim().toLowerCase() === wantedSection.toLowerCase(),
  )
  if (byName) return { folder, folderName, section: byName.id, sectionName: '' }

  return { folder, folderName, section: NEW, sectionName: wantedSection }
}

/**
 * Change the folder.
 *
 * The section always goes with it. Keeping a section id across a folder change
 * means sending the database a task whose section belongs to a folder it is
 * not in, which is refused outright — and a typed new-section name is about
 * the old folder too, so it goes as well.
 */
export function withFolder(choice, value) {
  if (value === choice.folder) return choice
  return {
    ...choice,
    folder: value,
    // A name typed for a new folder is kept while the select is on NEW and
    // thrown away otherwise, so switching to an existing folder and back does
    // not resurrect a half-typed name from two minutes ago.
    folderName: value === NEW ? choice.folderName : '',
    section: NONE,
    sectionName: '',
  }
}

export function withSection(choice, value) {
  return {
    ...choice,
    section: value,
    sectionName: value === NEW ? choice.sectionName : '',
  }
}

/**
 * What is wrong with this choice, in words, or null.
 *
 * Used to disable Add rather than to explain a failure afterwards. A proposal
 * that fails on save has already closed over the person's edits.
 */
export function choiceError(choice) {
  if (!choice) return null
  if (choice.folder === NEW && !choice.folderName.trim()) return 'A folder needs a name.'
  if (choice.section === NEW && !choice.sectionName.trim()) return 'A section needs a name.'
  return null
}

/**
 * The choice as the apply path wants it.
 *
 * Returns ids to use and names to create. A section is dropped outright when
 * there is no folder — not as a validation nicety, but because `tasks` refuses
 * a section on an unfiled task, and dropping it here is the difference between
 * "no section" and "none of your tasks saved".
 */
export function resolveChoice(choice) {
  const empty = { projectId: null, sectionId: null, newFolderName: null, newSectionName: null }
  if (!choice || choice.folder === NONE) return empty

  const newFolderName = choice.folder === NEW ? choice.folderName.trim() : null
  const projectId = choice.folder === NEW ? null : choice.folder

  // Guarded rather than assumed: choiceError() disables the button, but this
  // function is also what a keyboard-submitted form reaches.
  if (choice.folder === NEW && !newFolderName) return empty

  if (choice.section === NONE) return { ...empty, projectId, newFolderName }

  const newSectionName = choice.section === NEW ? choice.sectionName.trim() : null
  const sectionId = choice.section === NEW ? null : choice.section

  if (choice.section === NEW && !newSectionName) {
    return { ...empty, projectId, newFolderName }
  }

  return { projectId, sectionId, newFolderName, newSectionName }
}

/**
 * Is this still the choice WISE made?
 *
 * The reason beside the picker is WISE's, about the folder WISE picked. Left
 * on screen after somebody changes the folder it becomes an argument for a
 * decision they have just overruled — "these are all kitchen-remodel jobs"
 * under a select reading "Q4 launch". So the sentence goes when the choice
 * stops being the one it was written about.
 */
export function sameChoice(a, b) {
  if (!a || !b) return false
  return a.folder === b.folder
    && a.section === b.section
    && a.folderName.trim() === b.folderName.trim()
    && a.sectionName.trim() === b.sectionName.trim()
}

/**
 * One line describing where these tasks are going, for the sheet's caption.
 *
 * Says "New folder" out loud. Somebody skimming a review sheet should not have
 * to notice that the name in the box is not one of theirs.
 */
export function describeChoice(choice, projects = [], sections = []) {
  if (!choice || choice.folder === NONE) return 'No folder'

  const folderPart = choice.folder === NEW
    ? `New folder “${choice.folderName.trim() || '…'}”`
    : (projects.find((p) => p.id === choice.folder)?.name ?? 'Folder')

  if (choice.section === NONE) return folderPart

  const sectionPart = choice.section === NEW
    ? `new section “${choice.sectionName.trim() || '…'}”`
    : (sections.find((s) => s.id === choice.section)?.name ?? 'section')

  return `${folderPart} › ${sectionPart}`
}
