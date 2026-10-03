// supabase/functions/_shared/proposals.ts
//
// Turning what a model said into something safe to write down.
//
// Everything here is pure. That is deliberate: this is the part most likely to
// be wrong, because it is the part handling output from something that does
// not have to follow the rules. Keeping it free of Deno, Supabase and fetch
// means the whole of it can be tested from the repo's normal vitest run
// instead of only inside a container with an API key.
//
// The governing assumption: a model will eventually return a priority of
// "moderate", a due date of "next Tuesday", a title that is four thousand
// characters of apology, an empty array, and the same task eight times. None
// of those should reach the database and none of them should cost the person
// the rest of a good proposal.

import { pickFolder, type NamedRow } from './folder.ts'

export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export interface ProposedTask {
  title: string
  description: string | null
  priority: Priority
  due_date: string | null
  estimated_minutes: number | null
}

const PRIORITIES: Priority[] = ['low', 'medium', 'high', 'urgent']

/** Titles longer than this are a paragraph, not a task. Matches the DB cap. */
export const MAX_TITLE = 500
export const MAX_DESCRIPTION = 4000
/** A single breakdown should be a handful of steps, not a project plan. */
export const MAX_TASKS_PER_PROPOSAL = 12
/** One LLM pass drafts at most this many subjects, to bound cost per scan. */
export const MAX_SUGGESTIONS_PER_SCAN = 3

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * A calendar date, or null.
 *
 * Checks the shape AND that the date exists: '2026-02-31' matches the pattern
 * and is not a day. Date.parse would roll it forward to March, silently giving
 * someone a due date they never agreed to.
 */
export function cleanDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const s = value.trim()
  if (!ISO_DATE.test(s)) return null

  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null
  }
  return s
}

export function cleanPriority(value: unknown): Priority {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return (PRIORITIES as string[]).includes(s) ? (s as Priority) : 'medium'
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  // Collapse whitespace before measuring: a title padded with newlines is not
  // a long title, and trimming after truncation would cut a word for nothing.
  const s = value.replace(/\s+/g, ' ').trim()
  if (!s) return null
  return s.length > max ? s.slice(0, max).trimEnd() : s
}

function cleanMinutes(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0) return null
  // A day of work is the most a single task should claim. Anything above it is
  // a model guessing, and an estimate nobody believes is worse than none.
  return Math.min(Math.round(n), 480)
}

/** One proposed task, or null if there is nothing usable in it. */
export function normaliseTask(raw: unknown): ProposedTask | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>

  const title = cleanText(r.title, MAX_TITLE)
  if (!title) return null

  return {
    title,
    description: cleanText(r.description, MAX_DESCRIPTION),
    priority: cleanPriority(r.priority),
    due_date: cleanDate(r.due_date),
    estimated_minutes: cleanMinutes(r.estimated_minutes),
  }
}

/**
 * A whole proposal: drop the unusable, de-duplicate, and cap the length.
 *
 * De-duplication is on a squashed title rather than the exact string, because
 * the repeat that actually happens is "Draft the outline" / "Draft the
 * outline." — same task, different punctuation, and two rows in the list.
 */
export function normaliseTasks(raw: unknown, max = MAX_TASKS_PER_PROPOSAL): ProposedTask[] {
  if (!Array.isArray(raw)) return []

  const seen = new Set<string>()
  const out: ProposedTask[] = []

  for (const item of raw) {
    const task = normaliseTask(item)
    if (!task) continue

    const key = task.title.toLowerCase().replace(/[^a-z0-9]+/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)

    out.push(task)
    if (out.length >= max) break
  }

  return out
}

// ── Which folder the work belongs in ─────────────────────────────────────────
//
// A breakdown that lands eight loose tasks in the middle of a list is work the
// person then has to file by hand — which is the job they asked the assistant
// to do. So the proposal carries a folder, chosen by the model from the
// folders that actually exist, with a sentence saying why.
//
// Two rules, and they are the whole of it:
//
//   NOTHING IS CREATED HERE. This returns a suggestion. The folder is made,
//   if it is made at all, when the person presses Add in the review sheet —
//   the same gate the tasks themselves go through. An assistant that silently
//   creates a folder while you are reading a list of tasks has added a thing
//   to your sidebar that you never agreed to.
//
//   A NAME THAT ALMOST MATCHES IS THE EXISTING FOLDER. "kitchen remodel" and
//   "Kitchen Remodel" are one folder to a person. Treating a case difference
//   as a new folder is how somebody ends up with two.

/** As long a folder name as the form lets a person type. */
export const MAX_FOLDER_NAME = 60

export interface FolderSuggestion {
  /** Set when it resolved to a folder that already exists. */
  project_id: string | null
  /** The folder's real name, or the new one being proposed. */
  project_name: string | null
  /** True when `project_name` does not exist yet and is being offered. */
  new_folder: boolean
  section_id: string | null
  section_name: string | null
  new_section: boolean
  /** One sentence on why, in the model's words. Shown above the picker. */
  reason: string | null
}

export const NO_FOLDER: FolderSuggestion = {
  project_id: null,
  project_name: null,
  new_folder: false,
  section_id: null,
  section_name: null,
  new_section: false,
  reason: null,
}

/**
 * Turn the model's folder answer into something the review sheet can show.
 *
 * `folders` and `sections` are the rows this user actually has — the same rows
 * that went into the prompt, so a name that came back is nearly always one of
 * them.
 *
 * An unmatched name becomes an offer to create it. An AMBIGUOUS one does not:
 * the model was handed the list, so a name matching two of them is a name
 * nobody can act on, and offering to create a third folder with that name is
 * the worst of the three possible answers. Dropped, and the person picks.
 */
export function normaliseFolderSuggestion(
  raw: unknown,
  folders: NamedRow[],
  sections: Array<NamedRow & { project_id: string }>,
): FolderSuggestion {
  if (!raw || typeof raw !== 'object') return NO_FOLDER
  const r = raw as Record<string, unknown>

  const reason = cleanText(r.folder_reason, 280)
  const wantedFolder = cleanText(r.folder, MAX_FOLDER_NAME)
  if (!wantedFolder) return { ...NO_FOLDER, reason }

  const hit = pickFolder(folders, wantedFolder)

  // Ambiguous, archived, or unusable: no folder, and no offer to make one.
  if (!hit.projectId && hit.reason !== 'none') return { ...NO_FOLDER, reason }

  const projectId = hit.projectId
  const projectName = hit.projectId ? hit.name : wantedFolder

  const wantedSection = cleanText(r.section, MAX_FOLDER_NAME)
  if (!wantedSection) {
    return {
      ...NO_FOLDER,
      project_id: projectId,
      project_name: projectName,
      new_folder: !projectId,
      reason,
    }
  }

  // A folder that does not exist yet has no sections, so anything named for it
  // can only be a new one. No lookup, because there is nothing to look in.
  if (!projectId) {
    return {
      project_id: null,
      project_name: projectName,
      new_folder: true,
      section_id: null,
      section_name: wantedSection,
      new_section: true,
      reason,
    }
  }

  const mine = sections.filter((s) => s.project_id === projectId)
  const sect = pickFolder(mine, wantedSection, 'section')

  if (!sect.projectId && sect.reason !== 'none') {
    return {
      ...NO_FOLDER,
      project_id: projectId,
      project_name: projectName,
      reason,
    }
  }

  return {
    project_id: projectId,
    project_name: projectName,
    new_folder: false,
    section_id: sect.projectId,
    section_name: sect.projectId ? sect.name : wantedSection,
    new_section: !sect.projectId,
    reason,
  }
}

export interface FolderRow extends NamedRow {
  description?: string | null
  life_area?: string | null
}

export interface SectionRow extends NamedRow {
  project_id: string
}

/**
 * The person's folders, as something to put in a prompt.
 *
 * Names are given verbatim and the model is told to echo one back exactly,
 * because the matcher on the way home is forgiving about case and partial
 * names and nothing else. A folder list is also the only way the model can
 * tell that "Kitchen remodel" already exists — without it, every breakdown
 * proposes a new folder for work that already has one.
 *
 * Empty when there are none, and the caller then leaves the whole folder
 * section out of the prompt rather than printing a heading over nothing.
 */
export function foldersToPrompt(folders: FolderRow[], sections: SectionRow[]): string {
  if (folders.length === 0) return ''

  const byProject = new Map<string, SectionRow[]>()
  for (const s of sections) {
    const list = byProject.get(s.project_id) ?? []
    list.push(s)
    byProject.set(s.project_id, list)
  }

  const lines = folders.map((f) => {
    const bits = [`- ${f.name}`]
    if (f.life_area) bits.push(` (${f.life_area})`)
    // Truncated hard: a folder description is free text and one person's is
    // four paragraphs. The first clause is what says what the folder is for.
    const desc = cleanText(f.description, 120)
    if (desc) bits.push(` — ${desc}`)
    const own = byProject.get(f.id) ?? []
    if (own.length) bits.push(`\n    sections: ${own.map((s) => s.name).join(', ')}`)
    return bits.join('')
  })

  return `THEIR FOLDERS (a folder is one finite piece of work):\n${lines.join('\n')}`
}

// ── Deciding what is worth suggesting ────────────────────────────────────────
//
// Deterministic, and separate from the model on purpose. "This goal has no
// tasks under it" is a fact about the database — asking a language model to
// notice it would be slower, more expensive and less reliable than a filter.
// The model is only asked for the part it is good at: what the tasks should
// say. That also means a scan that finds nothing costs nothing.

export interface CoverageRow {
  goal_id: string
  goal_title: string
  target_date: string | null
  milestone_id: string | null
  milestone_title: string | null
  milestone_done: boolean
  open_tasks: number
  done_tasks: number
}

export type SuggestionKind =
  | 'break_down_goal'
  | 'break_down_milestone'
  | 'stalled_goal'
  | 'overdue_tasks'
  | 'slipping_task'
  | 'general'

export interface Candidate {
  kind: SuggestionKind
  goal_id: string
  goal_title: string
  milestone_id: string | null
  milestone_title: string | null
  target_date: string | null
  dedupe_key: string
}

/** The stable name for what a suggestion is about. */
export function dedupeKey(kind: SuggestionKind, subjectId: string): string {
  return `${kind}:${subjectId}`
}

/**
 * Which goals and milestones are worth writing a note about.
 *
 * Ordered by how soon the thing is due, so a scan that only has budget for
 * three of them spends it on the three that matter next.
 *
 * `suppressed` is the set of dedupe keys that must not be raised — anything
 * already waiting in the inbox, and anything dismissed recently. Without it
 * the assistant re-raises a suggestion the moment the person clears it, which
 * is the fastest way to make somebody stop opening the inbox.
 */
export function pickCandidates(
  rows: CoverageRow[],
  suppressed: Set<string>,
  max = MAX_SUGGESTIONS_PER_SCAN,
): Candidate[] {
  const out: Candidate[] = []
  // A goal is only worth one note per scan. Three suggestions about the same
  // goal is not three times as useful.
  const goalsSeen = new Set<string>()

  const ordered = [...rows].sort((a, b) => {
    // Undated goals last: a goal with a target date is the one with a deadline
    // approaching, and it is the one to spend the scan on.
    if (a.target_date && b.target_date) return a.target_date < b.target_date ? -1 : 1
    if (a.target_date) return -1
    if (b.target_date) return 1
    return 0
  })

  for (const row of ordered) {
    if (out.length >= max) break

    // An open milestone with nothing under it is the clearest case there is.
    if (row.milestone_id && !row.milestone_done && row.open_tasks === 0 && row.done_tasks === 0) {
      const key = dedupeKey('break_down_milestone', row.milestone_id)
      if (suppressed.has(key) || goalsSeen.has(row.goal_id)) continue
      goalsSeen.add(row.goal_id)
      out.push({
        kind: 'break_down_milestone',
        goal_id: row.goal_id,
        goal_title: row.goal_title,
        milestone_id: row.milestone_id,
        milestone_title: row.milestone_title,
        target_date: row.target_date,
        dedupe_key: key,
      })
      continue
    }

    // A goal with no milestones and no tasks: nothing has been broken down at
    // all. `milestone_id === null` is how goal_task_coverage reports that.
    if (!row.milestone_id && row.open_tasks === 0 && row.done_tasks === 0) {
      const key = dedupeKey('break_down_goal', row.goal_id)
      if (suppressed.has(key) || goalsSeen.has(row.goal_id)) continue
      goalsSeen.add(row.goal_id)
      out.push({
        kind: 'break_down_goal',
        goal_id: row.goal_id,
        goal_title: row.goal_title,
        milestone_id: null,
        milestone_title: null,
        target_date: row.target_date,
        dedupe_key: key,
      })
    }
  }

  return out
}

/**
 * The coverage table, as something to put in a prompt.
 *
 * Compact on purpose — this goes into every suggestion call, and a tidy
 * indented tree costs tokens on every line for readability nobody needs.
 */
export function coverageToPrompt(rows: CoverageRow[], today: string): string {
  if (rows.length === 0) return 'No active goals.'

  const byGoal = new Map<string, CoverageRow[]>()
  for (const r of rows) {
    const list = byGoal.get(r.goal_id) ?? []
    list.push(r)
    byGoal.set(r.goal_id, list)
  }

  const lines: string[] = [`Today is ${today}.`, '']

  for (const [, group] of byGoal) {
    const g = group[0]
    const due = g.target_date ? ` (due ${g.target_date})` : ''
    lines.push(`GOAL: ${g.goal_title}${due}`)

    for (const r of group) {
      if (!r.milestone_id) {
        if (r.open_tasks || r.done_tasks) {
          lines.push(`  - direct tasks: ${r.done_tasks} done, ${r.open_tasks} open`)
        } else {
          lines.push('  - no milestones, no tasks')
        }
        continue
      }
      const state = r.milestone_done ? 'done' : `${r.done_tasks} done / ${r.open_tasks} open`
      lines.push(`  - milestone: ${r.milestone_title} [${state}]`)
    }
    lines.push('')
  }

  return lines.join('\n').trim()
}
