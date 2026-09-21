// src/lib/toolMeta.js
//
// One table describing every tool WISE can call: what to show while it runs,
// and what goes stale when it finishes.
//
// WHY ONE TABLE. Both facts used to live in two different hand-maintained
// lists, in two files, and both had drifted:
//
//   * MessageBubble's TOOL_CONFIG named 8 of the 22 tools. The other 14 fell
//     through to the raw tool name, so the chat showed a grey chip reading
//     `bulk_reschedule_tasks` while it worked.
//
//   * useChat invalidated caches from a chain of `if (event.name === … ||
//     event.name === …)`. `save_memory` was not in it — so saving a memory
//     from chat left the Memory page showing the old list until a reload, the
//     exact "memory does nothing" symptom that started this work. The path
//     and mission tools were missing too.
//
// A chain of string comparisons is not a place anyone remembers to add a
// line. A table is, and more to the point a table can be TESTED against the
// edge function's actual tool list — which is what toolMeta.test.js does, in
// both directions. Add a tool to the function without adding it here and the
// suite fails naming it.
//
// COLOUR. The tones are read through palette() because `buildTheme(mode)`
// rewrites the shared `tokens` object in place: a colour captured at module
// scope holds whichever palette happened to be loaded first, and stays dark
// forever in light mode. See lib/palette.js.

import {
  AutoAwesomeRounded, BuildRounded, TaskAltRounded, CalendarTodayRounded,
  AutoStoriesRounded, SearchRounded, DeleteOutlineRounded, EditRounded,
  PsychologyRounded, MenuBookRounded, NotificationsActiveRounded,
  FlagRounded, ScheduleRounded, RepeatRounded,
  LoopRounded, LocalFireDepartmentRounded,
  FolderRounded, CreateNewFolderRounded, DriveFileMoveRounded,
  SegmentRounded,
} from '@mui/icons-material'
import { palette } from '@/lib/palette'
import { tokens } from '@/theme'

/** Named tones, resolved against the live theme on every read. */
const TONES = palette(() => ({
  gold:    tokens.gold[400],
  sage:    tokens.sage[400],
  ice:     tokens.ice[400],
  success: tokens.status.success,
  warning: tokens.status.warning,
  error:   tokens.status.error,
  muted:   tokens.text.muted,
}))

/**
 * name → { label, tone, icon, invalidates, writes }
 *
 * `label`       present tense, shown while the call is in flight
 * `invalidates` react-query key roots that are stale once it succeeds
 * `writes`      true if the tool changes the user's data. Drives the "what
 *               changed" line on the answer card.
 * `confirms`    true if the edge function refuses this tool's first call and
 *               hands back a scope to put to the person. Deletes, and the two
 *               bulk moves. Absent means it just runs.
 *
 * `confirms` is checked against the edge function's own tool schemas in
 * toolMeta.test.js: a tool that gates server-side but is not marked here
 * would have its confirmation turn look, on screen, like the assistant
 * failing to do what it was asked.
 */
export const TOOL_META = {
  // ── Tasks ────────────────────────────────────────────────────────────────
  create_task:           { label: 'Creating task',          tone: 'gold',    icon: TaskAltRounded,           invalidates: ['tasks'],  writes: true },
  get_tasks:             { label: 'Checking tasks',         tone: 'gold',    icon: TaskAltRounded,           invalidates: ['tasks'],  writes: false },
  update_task:           { label: 'Updating task',          tone: 'gold',    icon: EditRounded,              invalidates: ['tasks'],  writes: true },
  delete_task:           { label: 'Deleting task',          tone: 'error',   icon: DeleteOutlineRounded,     invalidates: ['tasks'],  writes: true, confirms: true },
  bulk_reschedule_tasks: { label: 'Rescheduling tasks',     tone: 'gold',    icon: ScheduleRounded,          invalidates: ['tasks'],  writes: true, confirms: true },
  reschedule_all_tasks:  { label: 'Rescheduling everything', tone: 'gold',   icon: ScheduleRounded,          invalidates: ['tasks'],  writes: true, confirms: true },

  // ── Folders ──────────────────────────────────────────────────────────────
  // Creating or moving invalidates BOTH: the folder list because its open
  // count changed, and the task list because a chip on a row did.
  list_folders:          { label: 'Checking folders',       tone: 'gold',    icon: FolderRounded,            invalidates: ['projects'], writes: false },
  create_folder:         { label: 'Making a folder',        tone: 'gold',    icon: CreateNewFolderRounded,   invalidates: ['projects'], writes: true },
  move_tasks_to_folder:  { label: 'Filing tasks',           tone: 'gold',    icon: DriveFileMoveRounded,     invalidates: ['tasks', 'projects'], writes: true },
  // Invalidates the task lists too: a new heading changes how the folder is
  // drawn, not just what sections exist.
  create_section:        { label: 'Adding a section',       tone: 'gold',    icon: SegmentRounded,           invalidates: ['task_sections', 'tasks'], writes: true },

  // ── Calendar ─────────────────────────────────────────────────────────────
  create_event:          { label: 'Adding to calendar',     tone: 'ice',     icon: CalendarTodayRounded,     invalidates: ['events'], writes: true },
  get_events:            { label: 'Checking calendar',      tone: 'ice',     icon: CalendarTodayRounded,     invalidates: ['events'], writes: false },
  update_event:          { label: 'Moving event',           tone: 'ice',     icon: EditRounded,              invalidates: ['events'], writes: true },
  delete_event:          { label: 'Deleting event',         tone: 'error',   icon: DeleteOutlineRounded,     invalidates: ['events'], writes: true, confirms: true },

  // ── Goals ────────────────────────────────────────────────────────────────
  create_goal:           { label: 'Creating goal',          tone: 'success', icon: FlagRounded,              invalidates: ['goals'],  writes: true },
  get_goals:             { label: 'Checking goals',         tone: 'success', icon: FlagRounded,              invalidates: ['goals'],  writes: false },
  update_goal:           { label: 'Updating goal',          tone: 'success', icon: EditRounded,              invalidates: ['goals'],  writes: true },
  // Also invalidates tasks: deleting a goal sets goal_id to NULL on the tasks
  // that pointed at it (ON DELETE SET NULL), so a task list showing what each
  // one is for is stale too.
  delete_goal:           { label: 'Deleting goal',          tone: 'error',   icon: DeleteOutlineRounded,     invalidates: ['goals', 'tasks'], writes: true, confirms: true },
  create_milestone:      { label: 'Adding milestone',       tone: 'success', icon: FlagRounded,              invalidates: ['goals'],  writes: true },
  // Ticking a milestone recomputes goals.progress in a trigger, so the goal
  // rows change even though this wrote to goal_milestones.
  update_milestone:      { label: 'Updating milestone',     tone: 'success', icon: FlagRounded,              invalidates: ['goals'],  writes: true },
  update_goal_progress:  { label: 'Updating goal',          tone: 'success', icon: AutoAwesomeRounded,       invalidates: ['goals'],  writes: true },

  // ── Habits ───────────────────────────────────────────────────────────────
  create_habit:          { label: 'Starting to track that', tone: 'sage',    icon: LoopRounded,              invalidates: ['habits'], writes: true },
  get_habits:            { label: 'Checking habits',        tone: 'sage',    icon: LoopRounded,              invalidates: ['habits'], writes: false },
  log_habit:             { label: 'Logging habit',          tone: 'warning', icon: LocalFireDepartmentRounded, invalidates: ['habits'], writes: true },
  delete_habit:          { label: 'Deleting habit',         tone: 'error',   icon: DeleteOutlineRounded,     invalidates: ['habits'], writes: true, confirms: true },

  // ── Journal ──────────────────────────────────────────────────────────────
  create_journal_entry:  { label: 'Saving to journal',      tone: 'sage',    icon: AutoStoriesRounded,       invalidates: ['journal'], writes: true },
  get_journal:           { label: 'Reading your journal',   tone: 'sage',    icon: AutoStoriesRounded,       invalidates: ['journal'], writes: false },

  // ── Memory ───────────────────────────────────────────────────────────────
  // 'memories' is memoryKeys.all. This is the invalidation that was missing.
  save_memory:           { label: 'Remembering that',       tone: 'sage',    icon: PsychologyRounded,        invalidates: ['memories'], writes: true },
  search_memory:         { label: 'Searching memory',       tone: 'sage',    icon: PsychologyRounded,        invalidates: [],         writes: false },

  // ── Reference ────────────────────────────────────────────────────────────
  search_web:            { label: 'Searching the web',      tone: 'ice',     icon: SearchRounded,            invalidates: [],         writes: false },
  // Read-only against their own imported library.
  search_knowledge_base: { label: 'Reading your library',   tone: 'sage',    icon: MenuBookRounded,          invalidates: [],         writes: false },

  // ── Reminders ────────────────────────────────────────────────────────────
  // Writes to `reminders`, which no react-query key covers — the reminder
  // surfaces later as a notification rather than in a list on screen.
  set_reminder:          { label: 'Setting reminder',       tone: 'warning', icon: NotificationsActiveRounded, invalidates: [],       writes: true },

  // ── Journey ──────────────────────────────────────────────────────────────
  create_spiritual_path: { label: 'Building your path',     tone: 'sage',    icon: RepeatRounded,            invalidates: ['paths'],    writes: true },
  create_mission:        { label: 'Setting up a challenge', tone: 'sage',    icon: FlagRounded,              invalidates: ['missions'], writes: true },
}

/** Display config for a tool, with a sane fallback for one we do not know. */
export function toolDisplay(name) {
  const meta = TOOL_META[name]
  return {
    label: meta?.label ?? humanise(name),
    icon: meta?.icon ?? BuildRounded,
    color: TONES[meta?.tone ?? 'muted'],
  }
}

/**
 * The query-key roots to invalidate after a tool succeeds.
 *
 * An unknown tool returns [] rather than throwing: a tool shipped to the edge
 * function ahead of the client should leave the cache alone, not break the
 * stream that is mid-flight.
 */
export function invalidationsFor(name) {
  return TOOL_META[name]?.invalidates ?? []
}

/** True if this tool changes the user's data. Unknown tools are treated as writes. */
export function toolWrites(name) {
  return TOOL_META[name]?.writes ?? true
}

/** True if this tool asks before acting. */
export function toolConfirms(name) {
  return TOOL_META[name]?.confirms === true
}

/** `bulk_reschedule_tasks` → `Bulk reschedule tasks`, for a tool we have no entry for. */
function humanise(name) {
  const spaced = String(name).replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
