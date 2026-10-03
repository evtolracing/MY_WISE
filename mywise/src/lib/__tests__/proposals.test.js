import { describe, it, expect } from 'vitest'

import {
  cleanDate, cleanPriority, normaliseTask, normaliseTasks,
  pickCandidates, dedupeKey, coverageToPrompt,
  normaliseFolderSuggestion, foldersToPrompt, NO_FOLDER,
  MAX_TITLE, MAX_TASKS_PER_PROPOSAL, MAX_FOLDER_NAME,
} from '../../../../supabase/functions/_shared/proposals.ts'

// ─── Taking a model at its word ───────────────────────────────────────────────
//
// Everything below is a thing a language model will eventually return. None of
// it should reach the database, and none of it should cost the person the rest
// of an otherwise good proposal — a bad date is worth losing a date over, not
// eight tasks.

describe('cleanDate', () => {
  it('accepts a real ISO date', () => {
    expect(cleanDate('2026-10-01')).toBe('2026-10-01')
  })

  it('rejects the prose a model actually returns', () => {
    for (const bad of ['next Tuesday', 'tomorrow', 'Q3', '', 'soon', '2026']) {
      expect(cleanDate(bad)).toBeNull()
    }
  })

  it('rejects a date that matches the shape but is not a day', () => {
    // The important one. '2026-02-31' passes any regex you would write, and
    // Date.parse rolls it forward to March — silently giving somebody a due
    // date they never agreed to, a month after the one they were shown.
    expect(cleanDate('2026-02-31')).toBeNull()
    expect(cleanDate('2026-13-01')).toBeNull()
    expect(cleanDate('2026-00-10')).toBeNull()
  })

  it('accepts a real leap day and rejects a fake one', () => {
    expect(cleanDate('2028-02-29')).toBe('2028-02-29')
    expect(cleanDate('2027-02-29')).toBeNull()
  })

  it('is not fooled by a non-string', () => {
    for (const bad of [null, undefined, 20261001, {}, ['2026-10-01']]) {
      expect(cleanDate(bad)).toBeNull()
    }
  })
})

describe('cleanPriority', () => {
  it('passes the four it knows', () => {
    for (const p of ['low', 'medium', 'high', 'urgent']) {
      expect(cleanPriority(p)).toBe(p)
    }
  })

  it('normalises case and spacing', () => {
    expect(cleanPriority('  HIGH ')).toBe('high')
  })

  it('falls back to medium rather than failing the insert', () => {
    // The database has a CHECK on this column. A model answering "moderate"
    // should cost the priority, not the task.
    for (const bad of ['moderate', 'P1', '', null, 3, 'critical']) {
      expect(cleanPriority(bad)).toBe('medium')
    }
  })
})

describe('normaliseTask', () => {
  it('keeps a good one intact', () => {
    expect(normaliseTask({
      title: 'Draft the outline',
      description: 'Two pages, no more',
      priority: 'high',
      due_date: '2026-10-01',
      estimated_minutes: 45,
    })).toEqual({
      title: 'Draft the outline',
      description: 'Two pages, no more',
      priority: 'high',
      due_date: '2026-10-01',
      estimated_minutes: 45,
    })
  })

  it('is null without a usable title — a task with no title is not a task', () => {
    expect(normaliseTask({ title: '   ' })).toBeNull()
    expect(normaliseTask({ title: '' })).toBeNull()
    expect(normaliseTask({ description: 'no title' })).toBeNull()
    expect(normaliseTask(null)).toBeNull()
    expect(normaliseTask('Draft the outline')).toBeNull()
  })

  it('collapses whitespace before measuring, not after', () => {
    // A title padded with newlines is not a long title, and truncating first
    // would cut a word off for nothing.
    expect(normaliseTask({ title: '  Draft\n\n  the   outline  ' }).title)
      .toBe('Draft the outline')
  })

  it('truncates a title that is a paragraph', () => {
    const t = normaliseTask({ title: 'x'.repeat(MAX_TITLE + 200) })
    expect(t.title.length).toBe(MAX_TITLE)
  })

  it('drops a bad date and a bad priority without losing the task', () => {
    const t = normaliseTask({ title: 'Call the venue', due_date: 'next week', priority: 'ASAP' })
    expect(t.title).toBe('Call the venue')
    expect(t.due_date).toBeNull()
    expect(t.priority).toBe('medium')
  })

  it('caps an estimate at a working day and rejects nonsense', () => {
    expect(normaliseTask({ title: 'a', estimated_minutes: 99999 }).estimated_minutes).toBe(480)
    expect(normaliseTask({ title: 'a', estimated_minutes: -5 }).estimated_minutes).toBeNull()
    expect(normaliseTask({ title: 'a', estimated_minutes: 'ages' }).estimated_minutes).toBeNull()
    expect(normaliseTask({ title: 'a', estimated_minutes: 30.4 }).estimated_minutes).toBe(30)
  })
})

describe('normaliseTasks', () => {
  it('drops the unusable and keeps the rest', () => {
    const out = normaliseTasks([
      { title: 'Book the hall' },
      { title: '  ' },
      null,
      'not an object',
      { title: 'Send invitations' },
    ])
    expect(out.map((t) => t.title)).toEqual(['Book the hall', 'Send invitations'])
  })

  it('de-duplicates on the squashed title, not the exact string', () => {
    // The repeat that actually happens is punctuation and case, not an exact
    // copy — two rows in the list that read identically.
    const out = normaliseTasks([
      { title: 'Draft the outline' },
      { title: 'draft the outline.' },
      { title: 'Draft  The   Outline!' },
      { title: 'Draft the summary' },
    ])
    expect(out).toHaveLength(2)
  })

  it('caps the length, because a list of twenty is not read', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i}` }))
    expect(normaliseTasks(many)).toHaveLength(MAX_TASKS_PER_PROPOSAL)
  })

  it('returns an empty array for anything that is not one', () => {
    for (const bad of [null, undefined, {}, 'tasks', 7]) {
      expect(normaliseTasks(bad)).toEqual([])
    }
  })
})

// ─── Choosing what to say ─────────────────────────────────────────────────────
//
// Deterministic on purpose: "this goal has no tasks" is a fact about the
// database, and asking a model to notice it would be slower, dearer and less
// reliable than a filter. These tests are what let the model be trusted with
// only the part it is good at.

const row = (o) => ({
  goal_id: 'g1', goal_title: 'Ship the beta', target_date: null,
  milestone_id: null, milestone_title: null, milestone_done: false,
  open_tasks: 0, done_tasks: 0, ...o,
})

describe('pickCandidates', () => {
  it('spots a goal with nothing under it', () => {
    const out = pickCandidates([row({})], new Set())
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('break_down_goal')
    expect(out[0].dedupe_key).toBe('break_down_goal:g1')
  })

  it('spots an empty milestone', () => {
    const out = pickCandidates(
      [row({ milestone_id: 'm1', milestone_title: 'Finish the editor' })], new Set())
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('break_down_milestone')
    expect(out[0].milestone_id).toBe('m1')
  })

  it('says nothing about work that is already under way', () => {
    expect(pickCandidates([row({ open_tasks: 3 })], new Set())).toEqual([])
    expect(pickCandidates([row({ done_tasks: 2 })], new Set())).toEqual([])
    expect(pickCandidates(
      [row({ milestone_id: 'm1', milestone_title: 'x', open_tasks: 1 })], new Set())).toEqual([])
  })

  it('says nothing about a milestone already ticked', () => {
    expect(pickCandidates(
      [row({ milestone_id: 'm1', milestone_title: 'x', milestone_done: true })],
      new Set(),
    )).toEqual([])
  })

  it('respects the suppression set', () => {
    // Anything already waiting in the inbox, and anything dismissed recently.
    // Re-raising something the moment it is cleared is the fastest way to make
    // somebody stop opening the inbox.
    const out = pickCandidates([row({})], new Set(['break_down_goal:g1']))
    expect(out).toEqual([])
  })

  it('raises at most one note per goal', () => {
    // Three suggestions about the same goal are not three times as useful.
    const out = pickCandidates([
      row({ milestone_id: 'm1', milestone_title: 'One' }),
      row({ milestone_id: 'm2', milestone_title: 'Two' }),
      row({ milestone_id: 'm3', milestone_title: 'Three' }),
    ], new Set())
    expect(out).toHaveLength(1)
  })

  it('honours the cap', () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      row({ goal_id: `g${i}`, goal_title: `Goal ${i}` }))
    expect(pickCandidates(rows, new Set(), 2)).toHaveLength(2)
    expect(pickCandidates(rows, new Set())).toHaveLength(3)
  })

  it('spends a limited scan on what is due soonest', () => {
    const rows = [
      row({ goal_id: 'later', goal_title: 'Later', target_date: '2027-01-01' }),
      row({ goal_id: 'none', goal_title: 'Undated', target_date: null }),
      row({ goal_id: 'soon', goal_title: 'Soon', target_date: '2026-10-01' }),
    ]
    const out = pickCandidates(rows, new Set(), 2)
    expect(out.map((c) => c.goal_id)).toEqual(['soon', 'later'])
  })

  it('does not mutate the rows it was given', () => {
    const rows = [row({ goal_id: 'b', target_date: '2027-01-01' }),
                  row({ goal_id: 'a', target_date: '2026-01-01' })]
    const before = rows.map((r) => r.goal_id)
    pickCandidates(rows, new Set())
    expect(rows.map((r) => r.goal_id)).toEqual(before)
  })
})

describe('dedupeKey', () => {
  it('is stable for the same subject', () => {
    expect(dedupeKey('break_down_goal', 'g1')).toBe(dedupeKey('break_down_goal', 'g1'))
  })

  it('separates kinds so two sorts of note about one goal can coexist', () => {
    expect(dedupeKey('break_down_goal', 'g1')).not.toBe(dedupeKey('stalled_goal', 'g1'))
  })
})

describe('coverageToPrompt', () => {
  it('says so plainly when there is nothing', () => {
    expect(coverageToPrompt([], '2026-09-19')).toBe('No active goals.')
  })

  it('groups milestones under their goal', () => {
    const text = coverageToPrompt([
      row({ milestone_id: 'm1', milestone_title: 'Finish the editor', open_tasks: 2 }),
      row({ milestone_id: 'm2', milestone_title: 'Write the docs', milestone_done: true }),
    ], '2026-09-19')

    expect(text).toContain('Today is 2026-09-19.')
    expect(text).toContain('GOAL: Ship the beta')
    expect(text).toContain('Finish the editor')
    expect(text).toContain('Write the docs [done]')
    // One heading, not one per milestone.
    expect(text.match(/GOAL:/g)).toHaveLength(1)
  })

  it('names a goal with no milestones and no tasks as exactly that', () => {
    expect(coverageToPrompt([row({})], '2026-09-19'))
      .toContain('no milestones, no tasks')
  })

  it('includes the target date when there is one', () => {
    expect(coverageToPrompt([row({ target_date: '2026-12-01' })], '2026-09-19'))
      .toContain('(due 2026-12-01)')
  })
})

// ─── Which folder the work belongs in ────────────────────────────────────────
//
// The model is handed the person's folder list and asked to echo one name
// back. Everything below is a way that goes wrong, and the governing rule is
// the same as the rest of this file: an answer that cannot be acted on is
// dropped, never guessed at. Two of these would otherwise put a second
// "Kitchen Remodel" in somebody's sidebar.

const FOLDERS = [
  { id: 'p-kitchen', name: 'Kitchen remodel', description: 'The downstairs one' },
  { id: 'p-launch', name: 'Q4 launch', life_area: 'Work' },
  { id: 'p-launchprep', name: 'Q4 launch prep' },
]

const SECTIONS = [
  { id: 's-demo', project_id: 'p-kitchen', name: 'Demolition' },
  { id: 's-plumb', project_id: 'p-kitchen', name: 'Plumbing' },
  { id: 's-plan', project_id: 'p-launch', name: 'Planning' },
]

describe('normaliseFolderSuggestion', () => {
  it('resolves an exact name to the folder it names', () => {
    const s = normaliseFolderSuggestion({ folder: 'Kitchen remodel' }, FOLDERS, SECTIONS)
    expect(s.project_id).toBe('p-kitchen')
    expect(s.new_folder).toBe(false)
  })

  // The one that would quietly duplicate a folder. "kitchen remodel" and
  // "Kitchen remodel" are one folder to a person.
  it('does not treat a case difference as a new folder', () => {
    const s = normaliseFolderSuggestion({ folder: 'KITCHEN REMODEL' }, FOLDERS, SECTIONS)
    expect(s.project_id).toBe('p-kitchen')
    expect(s.new_folder).toBe(false)
    expect(s.project_name).toBe('Kitchen remodel')
  })

  it('offers a name nobody has as a new folder', () => {
    const s = normaliseFolderSuggestion({ folder: 'House move' }, FOLDERS, SECTIONS)
    expect(s.project_id).toBeNull()
    expect(s.new_folder).toBe(true)
    expect(s.project_name).toBe('House move')
  })

  // Ambiguity is not an invitation to create a third. The model was given the
  // list, so a name matching two of them is one nobody can act on.
  it('drops an ambiguous name rather than creating a folder', () => {
    const s = normaliseFolderSuggestion({ folder: 'Q4' }, FOLDERS, SECTIONS)
    expect(s.project_id).toBeNull()
    expect(s.new_folder).toBe(false)
    expect(s.project_name).toBeNull()
  })

  it('still prefers an exact match over a longer name containing it', () => {
    const s = normaliseFolderSuggestion({ folder: 'Q4 launch' }, FOLDERS, SECTIONS)
    expect(s.project_id).toBe('p-launch')
  })

  it('keeps the reason even when no folder could be resolved', () => {
    const s = normaliseFolderSuggestion(
      { folder: 'Q4', folder_reason: 'These are launch tasks.' }, FOLDERS, SECTIONS,
    )
    expect(s.project_id).toBeNull()
    expect(s.reason).toBe('These are launch tasks.')
  })

  it('files nothing when the model named no folder', () => {
    const s = normaliseFolderSuggestion({ tasks: [] }, FOLDERS, SECTIONS)
    expect(s).toEqual(NO_FOLDER)
  })

  it('resolves a section inside the folder it chose', () => {
    const s = normaliseFolderSuggestion(
      { folder: 'Kitchen remodel', section: 'Plumbing' }, FOLDERS, SECTIONS,
    )
    expect(s.section_id).toBe('s-plumb')
    expect(s.new_section).toBe(false)
  })

  // A section belongs to exactly one folder, so one named from a DIFFERENT
  // folder is not a section at all here. Accepting it would send the database
  // a pair it refuses outright, failing the whole apply.
  it('will not borrow a section from another folder', () => {
    const s = normaliseFolderSuggestion(
      { folder: 'Kitchen remodel', section: 'Planning' }, FOLDERS, SECTIONS,
    )
    expect(s.project_id).toBe('p-kitchen')
    expect(s.section_id).toBeNull()
    expect(s.new_section).toBe(true)
    expect(s.section_name).toBe('Planning')
  })

  it('offers a section the folder does not have as a new one', () => {
    const s = normaliseFolderSuggestion(
      { folder: 'Kitchen remodel', section: 'Tiling' }, FOLDERS, SECTIONS,
    )
    expect(s.new_section).toBe(true)
    expect(s.section_name).toBe('Tiling')
  })

  it('makes a section of a brand-new folder new as well', () => {
    const s = normaliseFolderSuggestion(
      { folder: 'House move', section: 'Packing' }, FOLDERS, SECTIONS,
    )
    expect(s.new_folder).toBe(true)
    expect(s.new_section).toBe(true)
    expect(s.section_id).toBeNull()
  })

  it('ignores a section when no folder was chosen', () => {
    const s = normaliseFolderSuggestion({ section: 'Plumbing' }, FOLDERS, SECTIONS)
    expect(s.section_name).toBeNull()
  })

  it('survives a model that answered with nothing usable', () => {
    expect(normaliseFolderSuggestion(null, FOLDERS, SECTIONS)).toEqual(NO_FOLDER)
    expect(normaliseFolderSuggestion({ folder: 42 }, FOLDERS, SECTIONS)).toEqual(NO_FOLDER)
    expect(normaliseFolderSuggestion({ folder: '   ' }, FOLDERS, SECTIONS)).toEqual(NO_FOLDER)
  })

  it('caps a new folder name at what the form would let someone type', () => {
    const s = normaliseFolderSuggestion({ folder: 'x'.repeat(200) }, [], [])
    expect(s.project_name.length).toBe(MAX_FOLDER_NAME)
  })
})

describe('foldersToPrompt', () => {
  it('lists every folder by its exact name', () => {
    const text = foldersToPrompt(FOLDERS, SECTIONS)
    expect(text).toContain('- Kitchen remodel')
    expect(text).toContain('- Q4 launch')
  })

  it('puts a folder’s sections under it', () => {
    expect(foldersToPrompt(FOLDERS, SECTIONS))
      .toContain('sections: Demolition, Plumbing')
  })

  it('names the life area when there is one', () => {
    expect(foldersToPrompt(FOLDERS, SECTIONS)).toContain('Q4 launch (Work)')
  })

  // Nothing at all rather than a heading over an empty list: a prompt that
  // says "THEIR FOLDERS:" and then stops invites the model to invent some.
  it('says nothing when there are no folders', () => {
    expect(foldersToPrompt([], [])).toBe('')
  })

  it('truncates a four-paragraph folder description', () => {
    const text = foldersToPrompt(
      [{ id: 'p', name: 'Big', description: 'y'.repeat(400) }], [],
    )
    expect(text.length).toBeLessThan(200)
  })
})
