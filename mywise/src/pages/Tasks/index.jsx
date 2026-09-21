import { useState, useCallback, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAtom } from 'jotai'
import {
  Box, Typography, Button, ToggleButton, ToggleButtonGroup,
  TextField, InputAdornment, Chip, alpha, IconButton, Skeleton, Checkbox,
  Tooltip,
} from '@mui/material'
import {
  SearchRounded, AddRounded, ViewListRounded, ViewKanbanRounded,
  CalendarTodayRounded, CheckCircleOutlineRounded,
  RadioButtonUncheckedRounded,
  PauseCircleOutlineRounded, PlayArrowRounded,
  ScheduleRounded, UnfoldLessRounded, UnfoldMoreRounded,
  ExpandMoreRounded, DragIndicatorRounded,
} from '@mui/icons-material'
import QuickAddRow from '@/components/tasks/QuickAddRow'
import { format, isPast, isToday } from 'date-fns'
import { tokens } from '@/theme'

// Parse date-only string as local midnight (not UTC)
function parseDateLocal(dateStr) {
  if (!dateStr) return new Date(NaN)
  if (dateStr.length === 10 && dateStr[4] === '-') {
    const [y, m, d] = dateStr.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  return new Date(dateStr)
}
import {
  taskViewModeAtom, taskFiltersAtom, activeFilterCountAtom,
  taskGroupByAtom, NO_TASK_FILTERS,
  selectedTaskAtom, taskDrawerOpenAtom,
} from '@/store/atoms'
import { useTasks } from '@/hooks/useTasks'
import { useProjects } from '@/hooks/useProjects'
import { useLifeAreas } from '@/hooks/useLifeAreas'
import {
  DndContext, DragOverlay, PointerSensor, KeyboardSensor,
  useSensor, useSensors, useDraggable, useDroppable, pointerWithin,
} from '@dnd-kit/core'
import FolderBar from '@/components/projects/FolderBar'
import ProjectForm from '@/components/projects/ProjectForm'
import ArchivedFolders from '@/components/projects/ArchivedFolders'
import SectionManager from '@/components/projects/SectionManager'
import { useSections } from '@/hooks/useSections'
import {
  groupTasks, filterByTag, tagsInUse, dueBucket,
  splitGroups, visibleIds, splitBySection, GROUP_MODES,
} from '@/lib/grouping'
import KanbanBoard from '@/components/tasks/KanbanBoard'
import TaskForm from '@/components/tasks/TaskForm'
import TaskDetail from '@/components/tasks/TaskDetail'
import TaskActionsMenu from '@/components/tasks/TaskActionsMenu'
import ConfirmDialog from '@/components/common/ConfirmDialog'
import BulkActionBar from '@/components/tasks/BulkActionBar'
import {
  toggleId, selectRange, selectAll, clearSelection, pruneSelection, idsNeeding, countLabel,
} from '@/lib/selection'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import AnimatedList from '@/components/common/AnimatedList'
import { VirtualList } from '@/components/common/VirtualList'
import { SpringProgress } from '@/components/common/SpringAnimations'
import { WiseTooltip } from '@/components/common/WiseTooltip'
import { useStaggerAnimation } from '@/lib/entrance'
import DocumentUploadButton from '@/components/documents/DocumentUploadButton'
import { palette } from '@/lib/palette'
import { useOpenOnArrival } from '@/hooks/useOpenOnArrival'

// Never mutated; shared so a memo does not get a new object each render.
const EMPTY_SET = new Set()
const EMPTY_LIST = []

const PRIORITY_COLORS = palette(() => ({
  urgent: tokens.status.error,
  high:   '#FF8C42',
  medium: tokens.status.warning,
  low:    tokens.text.muted,
}))

// ─── Delay reason popover ─────────────────────────────────────────────────────
function DelayPopover({ anchorEl, onClose, onConfirm }) {
  const [reason, setReason] = useState('')
  return (
    <Box
      sx={{
        position: 'fixed',
        top: 0, left: 0, right: 0, bottom: 0,
        zIndex: 1300,
        display: anchorEl ? 'block' : 'none',
      }}
      onClick={onClose}
    >
      {anchorEl && (
        <Box
          onClick={(e) => e.stopPropagation()}
          sx={{
            position: 'absolute',
            top: anchorEl.getBoundingClientRect().bottom + 4,
            left: Math.min(anchorEl.getBoundingClientRect().left, window.innerWidth - 280),
            width: 260,
            p: 1.5,
            borderRadius: '10px',
            background: tokens.bg.surface,
            border: `1px solid ${tokens.border.default}`,
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            zIndex: 1301,
          }}
        >
          <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.text.primary, mb: 1 }}>
            Delay Reason
          </Typography>
          <TextField
            size="small" fullWidth autoFocus
            placeholder="Why is this delayed?\u2026"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { onConfirm(reason); setReason('') } if (e.key === 'Escape') onClose() }}
            sx={{ mb: 1, '& .MuiOutlinedInput-root': { fontSize: '0.82rem' } }}
          />
          <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end' }}>
            <Button size="small" variant="outlined" onClick={onClose} sx={{ fontSize: '0.72rem' }}>Cancel</Button>
            <Button size="small" variant="contained" onClick={() => { onConfirm(reason); setReason('') }}
              sx={{ fontSize: '0.72rem', bgcolor: tokens.status.warning, '&:hover': { bgcolor: alpha(tokens.status.warning, 0.85) } }}
            >Delay</Button>
          </Box>
        </Box>
      )}
    </Box>
  )
}

// ─── Single task row ──────────────────────────────────────────────────────────
function TaskRow({ task, folder, onSelect, onToggle, onDelay, onMoveToProgress, onEdit, onDelete,
                   selected = false, selectionActive = false, onSelectChange }) {
  const [delayAnchor, setDelayAnchor] = useState(null)
  const dueDateLocal = task.due_date ? parseDateLocal(task.due_date) : null
  const isOverdue  = dueDateLocal && isPast(dueDateLocal) && !isToday(dueDateLocal) && task.status !== 'done'
  const isDueToday = dueDateLocal && isToday(dueDateLocal)
  const dotColor   = PRIORITY_COLORS[task.priority] ?? tokens.text.muted
  const subtaskCount = task.subtasks?.length ?? 0
  const doneSubtasks = task.subtasks?.filter((s) => s.status === 'done').length ?? 0

  return (
    <Box sx={{
      display: 'flex', alignItems: 'center', gap: 1.5,
      px: 2.5, py: 1.4,
      borderBottom: `1px solid ${tokens.border.subtle}`,
      transition: 'background 0.1s',
      background: selected ? alpha(tokens.gold[400], 0.07) : 'transparent',
      '&:hover': { background: selected ? alpha(tokens.gold[400], 0.09) : alpha(tokens.gold[400], 0.025) },
      '&:last-child': { borderBottom: 'none' },
      // The checkbox is hidden until hover, unless something is already
      // selected — then every row shows one so the set is easy to extend.
      '& .row-check': { opacity: selected || selectionActive ? 1 : 0 },
      '&:hover .row-check': { opacity: 1 },
      '@media (hover: none)': { '& .row-check': { opacity: 1 } },
    }}>
      {/* Multi-select */}
      <Checkbox
        className="row-check"
        checked={selected}
        size="small"
        onClick={(e) => { e.stopPropagation(); onSelectChange?.(task.id, e.shiftKey) }}
        sx={{
          p: 0.25, flexShrink: 0, transition: 'opacity 0.15s',
          color: tokens.text.muted,
          '&.Mui-checked': { color: tokens.gold[400] },
        }}
        inputProps={{ 'aria-label': `Select ${task.title}` }}
      />

      {/* Complete toggle */}
      <Box
        onClick={(e) => { e.stopPropagation(); onToggle({ id: task.id, currentStatus: task.status }) }}
        sx={{ flexShrink: 0, cursor: 'pointer', color: tokens.text.muted, '&:hover': { color: tokens.gold[400] }, display: 'flex' }}
      >
        {task.status === 'done'
          ? <CheckCircleOutlineRounded sx={{ fontSize: 17, color: tokens.status.success }} />
          : <RadioButtonUncheckedRounded sx={{ fontSize: 17 }} />
        }
      </Box>

      {/* Priority dot */}
      <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: dotColor, flexShrink: 0 }} />

      {/* Title + subtask bar */}
      <Box sx={{ flex: 1, overflow: 'hidden', cursor: 'pointer' }} onClick={() => onSelect(task)}>
        <Typography sx={{
          fontSize: '0.875rem',
          color: task.status === 'done' ? tokens.text.muted : tokens.text.primary,
          textDecoration: task.status === 'done' ? 'line-through' : 'none',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {task.title}
        </Typography>
        {subtaskCount > 0 && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.3 }}>
            <Box sx={{ flex: 1, maxWidth: 80, height: 2, borderRadius: 1, bgcolor: tokens.border.subtle, overflow: 'hidden' }}>
              <Box sx={{ height: '100%', width: `${(doneSubtasks / subtaskCount) * 100}%`, bgcolor: tokens.sage[400], borderRadius: 1 }} />
            </Box>
            <Typography sx={{ fontSize: '0.68rem', color: tokens.text.muted }}>{doneSubtasks}/{subtaskCount}</Typography>
          </Box>
        )}
      </Box>

      {/* Tags */}
      <Box sx={{ display: { xs: 'none', sm: 'flex' }, gap: 0.5 }}>
        {task.tags?.slice(0, 2).map((tag) => (
          <Chip key={tag} label={tag} size="small" sx={{ height: 18, fontSize: '0.62rem', opacity: 0.6 }} />
        ))}
      </Box>

      {/* Folder. Resolved from the folder list the page already holds rather
          than embedded on the task, so renaming a folder updates every row at
          once instead of leaving stale copies in the query cache. */}
      {folder && (
        <Chip
          label={`${folder.icon ?? '\uD83D\uDCC1'} ${folder.name}`}
          size="small"
          sx={{
            height: 20, fontSize: '0.68rem', flexShrink: 0,
            maxWidth: 140,
            display: { xs: 'none', sm: 'flex' },
            bgcolor: alpha(folder.color || tokens.gold[400], 0.12),
            color: folder.color || tokens.gold[400],
            border: `1px solid ${alpha(folder.color || tokens.gold[400], 0.3)}`,
            '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' },
          }}
        />
      )}

      {/* Life area */}
      {task.life_areas && (
        <Chip label={task.life_areas.name} size="small"
          sx={{ height: 20, fontSize: '0.68rem', flexShrink: 0, display: { xs: 'none', md: 'flex' } }} />
      )}

      {/* Scheduled time */}
      {task.scheduled_at && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4, flexShrink: 0 }}>
          <ScheduleRounded sx={{ fontSize: 11, color: tokens.gold[400] }} />
          <Typography sx={{ fontSize: '0.72rem', fontWeight: 600, color: tokens.gold[400] }}>
            {new Date(task.scheduled_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
          </Typography>
        </Box>
      )}

      {/* Due date */}
      {task.due_date && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0, minWidth: 68 }}>
          <CalendarTodayRounded sx={{
            fontSize: 11,
            color: isOverdue ? tokens.status.error : isDueToday ? tokens.status.warning : tokens.text.muted,
          }} />
          <Typography sx={{
            fontSize: '0.72rem', fontWeight: isOverdue || isDueToday ? 600 : 400,
            color: isOverdue ? tokens.status.error : isDueToday ? tokens.status.warning : tokens.text.muted,
          }}>
            {isDueToday ? 'Today' : format(dueDateLocal, 'MMM d')}
          </Typography>
        </Box>
      )}

      {/* Delayed indicator */}
      {task.status === 'delayed' && (
        <Chip
          icon={<ScheduleRounded sx={{ fontSize: 11 }} />}
          label={task.delay_reason || 'Delayed'}
          size="small"
          sx={{
            height: 20, fontSize: '0.66rem', maxWidth: 120,
            bgcolor: alpha(tokens.status.warning, 0.1),
            color: tokens.status.warning,
            border: `1px solid ${alpha(tokens.status.warning, 0.25)}`,
            '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' },
          }}
        />
      )}

      {/* Quick action buttons */}
      <Box sx={{ display: 'flex', gap: 0.25, flexShrink: 0, opacity: 0.5, '&:hover': { opacity: 1 }, transition: 'opacity 0.15s' }}>
        {task.status !== 'in_progress' && task.status !== 'done' && (
          <WiseTooltip content="Start">
            <IconButton size="small" onClick={(e) => { e.stopPropagation(); onMoveToProgress(task.id) }}
              sx={{ color: tokens.gold[400], p: 0.4 }}>
              <PlayArrowRounded sx={{ fontSize: 16 }} />
            </IconButton>
          </WiseTooltip>
        )}
        {task.status !== 'delayed' && task.status !== 'done' && (
          <WiseTooltip content="Delay">
            <IconButton size="small" onClick={(e) => { e.stopPropagation(); setDelayAnchor(e.currentTarget) }}
              sx={{ color: tokens.status.warning, p: 0.4 }}>
              <PauseCircleOutlineRounded sx={{ fontSize: 15 }} />
            </IconButton>
          </WiseTooltip>
        )}

        {/* Edit and delete without having to open the task first. */}
        <TaskActionsMenu
          task={task}
          onOpen={onSelect}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </Box>

      <DelayPopover
        anchorEl={delayAnchor}
        onClose={() => setDelayAnchor(null)}
        onConfirm={(reason) => { onDelay({ id: task.id, reason }); setDelayAnchor(null) }}
      />
    </Box>
  )
}

/**
 * A task row you can pick up and drop on a folder.
 *
 * The drag lives out here rather than inside TaskRow so the row itself stays
 * a presentational component that the kanban view and anything else can keep
 * rendering without a DndContext above it.
 *
 * `distance: 8` on the sensor is what keeps every existing click working —
 * the checkbox, the complete toggle, the ▶ and ⏸ buttons and the row itself
 * all still fire, because a press that does not travel eight pixels is never
 * a drag.
 */
function DraggableTaskRow({ task, disabled, ...rest }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: task.id,
    disabled,
    data: { task },
  })

  return (
    <Box
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      // The row is a listitem, not a button. dnd-kit's attributes set
      // role="button", which would announce every task as a button and
      // swallow the real controls inside it.
      role={undefined}
      tabIndex={disabled ? undefined : 0}
      sx={{
        // The original stays put and fades while the overlay follows the
        // cursor; a row that vanishes makes the list jump under your hand.
        opacity: isDragging ? 0.35 : 1,
        outline: 'none',
        '&:focus-visible': { boxShadow: `inset 0 0 0 2px ${alpha(tokens.gold[400], 0.6)}` },
        // Vertical scrolling still belongs to the browser on a touchscreen.
        // Dragging to a folder is a mouse gesture; on a phone the checkbox
        // and `Move to…` are the path, which is why that menu is always there.
        touchAction: 'pan-y',
        cursor: disabled ? 'default' : 'grab',
      }}
    >
      <TaskRow task={task} {...rest} />
    </Box>
  )
}

/**
 * A named part of a folder, and a place to drop a task into it.
 *
 * `useDroppable` unconditionally: dnd-kit only ever reports a target as
 * `over` while something is actually being dragged, so there is no state to
 * thread through for "is a drag happening".
 */
function SectionHeading({
  id, name, count, accent, indent = 3,
  collapsed, onToggle, onOpen, onAdd,
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `section:${id ?? 'none'}`,
    data: { sectionId: id ?? null },
  })
  const colour = accent || tokens.gold[400]

  return (
    <Box
      ref={setNodeRef}
      sx={{
        display: 'flex', alignItems: 'center', gap: 0.5,
        px: 2.5, pl: indent, py: 0.6,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        background: isOver ? alpha(colour, 0.14) : 'transparent',
        boxShadow: isOver ? `inset 3px 0 0 ${colour}` : `inset 2px 0 0 ${alpha(colour, 0.35)}`,
        transition: 'background 0.12s, box-shadow 0.12s',
        '& .section-tools': { opacity: 0.55 },
        '&:hover .section-tools': { opacity: 1 },
      }}
    >
      {/* Roll the section up. Separate from the name, because clicking the
          name means "show me only this", and one control cannot mean both. */}
      <IconButton
        size="small"
        onClick={onToggle}
        aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`}
        aria-expanded={!collapsed}
        sx={{ p: 0.3, color: tokens.text.muted, flexShrink: 0 }}
      >
        <ExpandMoreRounded sx={{
          fontSize: 16,
          transform: collapsed ? 'rotate(-90deg)' : 'none',
          transition: 'transform 0.18s ease',
        }} />
      </IconButton>

      {/* The name opens the section on its own — the list narrows to just
          this part of the folder, and the address bar says so. */}
      <Box
        component="button"
        type="button"
        onClick={onOpen}
        sx={{
          display: 'flex', alignItems: 'center', gap: 1,
          background: 'none', border: 0, font: 'inherit',
          cursor: onOpen ? 'pointer' : 'default',
          textAlign: 'left', px: 0.25, py: 0.25,
          borderRadius: '6px',
          '&:hover': onOpen ? { background: alpha(colour, 0.12) } : undefined,
        }}
      >
        <Typography sx={{
          fontSize: '0.74rem', fontWeight: 600, letterSpacing: '0.03em',
          color: isOver ? colour : tokens.text.secondary,
        }}>
          {name}
        </Typography>
        <Typography sx={{
          fontSize: '0.7rem', color: tokens.text.muted,
          fontVariantNumeric: 'tabular-nums',
        }}>
          {count}
        </Typography>
      </Box>

      <Box sx={{ flex: 1 }} />

      {/* Add a task straight into this section. The whole point of naming a
          part of a folder is to put work in it; without this the only route
          was to create the task somewhere else and drag it here. */}
      {onAdd && (
        <Tooltip title={`Add a task to ${name}`}>
          <IconButton
            className="section-tools"
            size="small"
            onClick={onAdd}
            aria-label={`Add a task to ${name}`}
            sx={{
              p: 0.3, color: colour, flexShrink: 0,
              transition: 'opacity 0.15s',
              // Never a hover-reveal: there is no hover on a phone, and this
              // would be the only way to add a task to a section.
              '@media (hover: none)': { opacity: 1 },
            }}
          >
            <AddRounded sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  )
}

/**
 * The rolled-up band of finished work at the foot of a section.
 *
 * Shut by default — the whole point is that ticking something gets it out of
 * the way. Hidden entirely when there is nothing in it, because a "Completed
 * 0" on every folder is a row of noughts you learn to skip past.
 */
function CompletedBand({ count, open, indented, accent, onToggle }) {
  if (count === 0) return null
  return (
    <Box
      component="button"
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      sx={{
        display: 'flex', alignItems: 'center', gap: 1,
        width: '100%', textAlign: 'left',
        background: 'none', border: 0,
        borderTop: `1px solid ${tokens.border.subtle}`,
        font: 'inherit', cursor: 'pointer',
        px: 2.5, py: 1,
        pl: indented ? 4.5 : 2.5,
        color: tokens.text.muted,
        '&:hover': { background: alpha(tokens.status.success, 0.05) },
      }}
    >
      <CheckCircleOutlineRounded sx={{ fontSize: 15, color: tokens.status.success, flexShrink: 0 }} />
      <Typography sx={{
        fontSize: '0.76rem', fontWeight: 600, letterSpacing: '0.04em',
        textTransform: 'uppercase', color: accent ?? tokens.text.muted,
      }}>
        Completed
      </Typography>
      <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, fontVariantNumeric: 'tabular-nums' }}>
        {count}
      </Typography>
      <Box sx={{ flex: 1 }} />
      <ExpandMoreRounded sx={{
        fontSize: 17, color: tokens.text.muted,
        transform: open ? 'none' : 'rotate(-90deg)',
        transition: 'transform 0.18s ease',
      }} />
    </Box>
  )
}

// ─── Loading skeleton ─────────────────────────────────────────────────────────
function TaskSkeleton() {
  return (
    <Box sx={{ px: 2.5, py: 1.4, borderBottom: `1px solid ${tokens.border.subtle}` }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <Skeleton variant="circular" width={17} height={17} />
        <Skeleton variant="circular" width={6} height={6} />
        <Skeleton variant="text" sx={{ flex: 1 }} height={20} />
        <Skeleton variant="rounded" width={60} height={18} />
        <Skeleton variant="rounded" width={48} height={16} />
      </Box>
    </Box>
  )
}

// ─── Main Tasks page ──────────────────────────────────────────────────────────
export default function TasksPage() {
  const [viewMode, setViewMode]       = useAtom(taskViewModeAtom)
  const [filters, setFilters]         = useAtom(taskFiltersAtom)
  const [filterCount]                 = useAtom(activeFilterCountAtom)
  const [groupBy, setGroupBy]         = useAtom(taskGroupByAtom)
  const [selectedTask, setSelectedTask] = useAtom(selectedTaskAtom)
  const [drawerOpen, setDrawerOpen]   = useAtom(taskDrawerOpenAtom)
  // 'detail' | 'create' | 'edit' | 'folder-create' | 'folder-edit' | 'folder-archive'
  const [drawerMode, setDrawerMode]   = useState('detail')
  const [editingFolder, setEditingFolder] = useState(null)
  // Task ids captured when "New folder…" is chosen from the selection bar.
  // They are filed into the folder the moment it exists, so making a folder
  // for work you already have is one step rather than three.
  const [awaitingFolder, setAwaitingFolder] = useState(null)
  const [collapsed, setCollapsed]     = useState(() => new Set())
  // Task queued for deletion, awaiting confirmation. Deleting is a hard
  // DELETE that cascades to subtasks and notes, with no undo anywhere.
  const [pendingDelete, setPendingDelete] = useState(null)
  const [pendingFolderDelete, setPendingFolderDelete] = useState(null)
  // Multi-select. `anchor` is the last row clicked without shift, which is
  // where a shift-click measures its range from.
  const [selected, setSelected] = useState(() => new Set())
  const [anchor, setAnchor]     = useState(null)
  const [bulkConfirm, setBulkConfirm] = useState(false)

  const [searchParams, setSearchParams] = useSearchParams()
  const {
    projects, progressById, isLoading: foldersLoading,
    createProjectAsync, updateProjectAsync, archiveProject, deleteProject, isSaving,
    needsMigration,
  } = useProjects()
  const { projects: allProjects } = useProjects({ includeArchived: true })
  const {
    byProject: sectionsByProject, byId: sectionsById,
    needsMigration: sectionsMissing,
    createSection, updateSection, reorderSection, deleteSection,
  } = useSections()
  const { lifeAreas } = useLifeAreas()

  // Resolution uses EVERY folder, archived included. A task filed in a
  // folder that was later archived is still in it — showing that row with no
  // chip, and grouping it under "No folder", is simply false.
  const projectsById = useMemo(
    () => new Map(allProjects.map((p) => [p.id, p])),
    [allProjects],
  )
  const archived = useMemo(
    () => allProjects.filter((p) => p.status === 'archived'),
    [allProjects],
  )
  // Active first, so the sections follow the order of the folder bar and
  // finished work sinks to the bottom where it belongs.
  const groupProjects = useMemo(() => [...projects, ...archived], [projects, archived])

  // ── ?project= is the folder filter ──────────────────────────────────────
  // The URL is the source of truth, so a folder can be linked to, bookmarked
  // and reached with the back button.
  //
  // Read straight into the query below rather than copied into the atom by an
  // effect. Through an effect, the first render after arriving at
  // /tasks?project=X still holds the OLD folder — and with keepPreviousData
  // that paints the previous list, complete with the new folder's chip
  // already highlighted, before collapsing to the right one a moment later.
  // One wasted round trip per folder click, and a visible flash of the wrong
  // tasks. The atom is kept in step for the rest of the page, one render
  // later, which is soon enough for a chip's colour.
  const urlProject = searchParams.get('project') || null
  // A section is only ever meaningful inside its folder, so it is ignored
  // unless a folder is open. That also means a stale ?section= left in a
  // bookmark cannot silently empty the page.
  const urlSection = (urlProject && searchParams.get('section')) || null

  useEffect(() => {
    setFilters((f) => (
      f.project === urlProject && f.section === urlSection
        ? f
        : { ...f, project: urlProject, section: urlSection }
    ))
  }, [urlProject, urlSection, setFilters])

  const setFolder = useCallback((id) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (id) next.set('project', id)
      else next.delete('project')
      // Changing folder always drops the section — the old one belongs to
      // the folder you just left, and leaving it in the URL would filter the
      // new folder by a section it does not have, showing nothing.
      next.delete('section')
      return next
    }, { replace: true })
  }, [setSearchParams])

  /** Open one section of a folder, or step back up to the whole folder. */
  const setSection = useCallback((projectId, sectionId) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (projectId) next.set('project', projectId)
      if (sectionId) next.set('section', sectionId)
      else next.delete('section')
      return next
    }, { replace: true })
  }, [setSearchParams])

  // What actually goes to Postgres. `tag` is missing on purpose — it is
  // applied in the browser (see lib/grouping.js), and including it here would
  // change the query key and refetch every time a tag chip is pressed.
  const queryFilters = useMemo(() => ({
    status:     filters.status,
    priority:   filters.priority,
    lifeAreaId: filters.lifeArea,
    // From the URL, not the atom — see above.
    projectId:  urlProject,
    sectionId:  urlSection,
    search:     filters.search,
  }), [filters.status, filters.priority, filters.lifeArea, urlProject, urlSection, filters.search])

  const { tasks: fetched, isLoading, createTask, updateTask, toggleTask, moveTask, delayTask, deleteTask,
          bulkUpdate, bulkDelete, isBulkBusy } = useTasks(queryFilters)

  const tasks = useMemo(() => filterByTag(fetched, filters.tag), [fetched, filters.tag])

  // Offered tags come from the unfiltered-by-tag set, so choosing one does not
  // immediately delete every other chip from the row and strand you.
  const tags = useMemo(() => tagsInUse(fetched).slice(0, 12), [fetched])

  const groups = useMemo(
    () => groupTasks(tasks, groupBy, { projects: groupProjects, lifeAreas }),
    [tasks, groupBy, groupProjects, lifeAreas],
  )

  // ── Finished work goes to the bottom of its own section ─────────────────
  // Every section of the list ends with a rolled-up "Completed" band. The
  // task has not moved anywhere — it is still in its folder, still carries
  // its chip, and unticking it puts it straight back among the open ones,
  // because which half it lands in is read off `status` rather than stored.
  //
  // Not when the person has filtered to Done: a Completed band holding the
  // entire page with nothing above it is one more click for nothing.
  const sections = useMemo(
    () => splitGroups(groups, filters.status !== 'done'),
    [groups, filters.status],
  )

  // Expanded, not collapsed: the default is rolled up, so the set starts
  // empty and nothing has to be seeded when a new folder appears.
  const [doneOpen, setDoneOpen] = useState(() => new Set())

  /**
   * A folder's open tasks, broken into its named sections.
   *
   * Only when the section on screen IS a folder — grouping by priority and
   * then subdividing by a folder's sections would put "Demolition" under
   * "Urgent", which describes nothing. Null when the folder has no sections,
   * which is most of them, and the list renders plainly.
   */
  const partsOf = useCallback((section) => {
    if (!section) return null

    // Ungrouped, but filtered to one folder: the whole list IS that folder,
    // so it splits by that folder's sections. This is the commonest way to
    // be inside a folder — you click its chip — and leaving it out would
    // mean sections only appeared when you also happened to be grouping.
    if (groupBy === 'none') {
      // Already narrowed to ONE section: splitting it again would draw that
      // section's own heading over the whole list and an empty
      // "Unsectioned" under it. The breadcrumb says where you are instead.
      if (urlSection) return null
      return urlProject ? splitBySection(section.open, sectionsByProject.get(urlProject)) : null
    }

    // Grouped by folder: each group is a folder, so each splits by its own.
    if (groupBy !== 'project') return null
    if (!section.key || section.key === '__none') return null
    return splitBySection(section.open, sectionsByProject.get(section.key))
  }, [groupBy, urlProject, urlSection, sectionsByProject])

  // Which section's inline add row is open, keyed the same way the parts
  // are: a section id, or '__unsectioned', or '__folder' for the whole thing.
  const [addingIn, setAddingIn] = useState(null)

  // Sections rolled up. Separate from `collapsed`, which is for the outer
  // groups — a folder and a section inside it can share a key only by
  // coincidence, and sharing the set would collapse both.
  const [shutSections, setShutSections] = useState(() => new Set())

  const toggleSectionPart = useCallback((key) => {
    setShutSections((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  /**
   * Create a task exactly where the row that made it is sitting.
   *
   * The folder and section are not asked for — they are known from the place
   * the + was pressed, which is the entire point of an inline add.
   */
  const quickAdd = useCallback((title, { projectId, sectionId }) => {
    createTask({
      title,
      project_id: projectId ?? null,
      section_id: (projectId && sectionId) || null,
      // Inherited from the folder when it has one. Somebody who files their
      // remodel under Family expects its tasks to count as Family in the
      // analytics without setting it on every single one.
      life_area_id: projectId
        ? (projectsById.get(projectId)?.life_area_id ?? null)
        : null,
    })
  }, [createTask, projectsById])

  const toggleDone = useCallback((key) => {
    setDoneOpen((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  // ── 4. Collapsed sections belong to one grouping ────────────────────────
  // Carried across a change of grouping they are nonsense: five folders
  // collapsed, switch to Priority, and `collapsed.size >= groups.length` says
  // "Expand all" over three sections that are already open — a dead control
  // you have to click once before Collapse all becomes reachable. Worse, the
  // three "nothing here" sections share the key '__none', so collapsing
  // "No folder" silently collapses "No life area" too.
  useEffect(() => { setCollapsed(new Set()) }, [groupBy])

  // Run stagger animation after tasks finish loading (not on mount when nothing is rendered)
  const containerRef = useStaggerAnimation('[data-stagger]', [isLoading])

  const stats = {
    total:  tasks.length,
    done:   tasks.filter((t) => t.status === 'done').length,
    delayed: tasks.filter((t) => t.status === 'delayed').length,
    urgent: tasks.filter((t) => t.priority === 'urgent' && t.status !== 'done').length,
    // Via dueBucket rather than `isPast(new Date(due_date))`, which was
    // wrong twice over: a date-only column parses as UTC midnight, so west of
    // Greenwich everything due today read as overdue all day, and there was
    // no "but not today" guard either — so the header said "2 overdue" while
    // the rows themselves said "Today" in amber. One definition now.
    overdue: tasks.filter((t) => dueBucket(t) === 'overdue').length,
  }

  const completionPct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0

  const openCreate = () => { setDrawerMode('create'); setDrawerOpen(true) }

  // "New …" from the ⌘K box arrives as ?new=1; consumed once, then stripped.
  useOpenOnArrival('new', openCreate)

  const openDetail = useCallback((task) => {
    setSelectedTask(task)
    setDrawerMode('detail')
    setDrawerOpen(true)
  }, [setSelectedTask, setDrawerOpen])

  const openEdit = useCallback((task) => {
    setSelectedTask(task)
    setDrawerMode('edit')
    setDrawerOpen(true)
  }, [setSelectedTask, setDrawerOpen])

  // ── Selection ───────────────────────────────────────────────────────────
  // What is actually on screen, in the order it appears: sections in order,
  // open rows then the completed ones, nothing from a section that is rolled
  // up. Shift-click measures a range against this, so a list that says
  // anything else selects rows the person never dragged over.
  const orderedIds = useMemo(
    () => visibleIds(sections, {
      collapsedSections: groupBy === 'none' ? EMPTY_SET : collapsed,
      expandedDone: doneOpen,
      partsOf,
    }),
    [sections, collapsed, doneOpen, groupBy, partsOf],
  )

  // Filters and search change what is on screen. Anything selected but now
  // hidden must be dropped — bulk-deleting rows the user cannot see is the
  // worst possible outcome here.
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev
      const pruned = pruneSelection(prev, orderedIds)
      return pruned.size === prev.size ? prev : pruned
    })
  }, [orderedIds])

  const handleSelectChange = useCallback((id, shiftKey) => {
    setSelected((prev) => {
      if (shiftKey && anchor) return selectRange(prev, orderedIds, anchor, id)
      return toggleId(prev, id)
    })
    if (!shiftKey) setAnchor(id)
  }, [anchor, orderedIds])

  const clearSelected = useCallback(() => {
    setSelected(clearSelection())
    setAnchor(null)
  }, [])

  // Esc clears, the way it does in every file manager.
  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (e) => { if (e.key === 'Escape') clearSelected() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size, clearSelected])

  const selectedTasks = useMemo(
    () => tasks.filter((t) => selected.has(t.id)),
    [tasks, selected],
  )

  const runBulk = (action) => {
    const ids = idsNeeding(selectedTasks, action)
    if (ids.length === 0) { clearSelected(); return }

    const updates = {
      start:    { status: 'in_progress', delay_reason: null, delayed_at: null },
      pause:    { status: 'delayed', delayed_at: new Date().toISOString() },
      complete: { status: 'done', completed_at: new Date().toISOString() },
      reopen:   { status: 'todo', completed_at: null },
    }[action]

    bulkUpdate({
      ids,
      updates,
      successMessage: `${countLabel(ids.length)} ${
        { start: 'started', pause: 'paused', complete: 'completed', reopen: 'reopened' }[action]
      }`,
    })
    clearSelected()
  }

  const confirmBulkDelete = () => {
    bulkDelete([...selected])
    setBulkConfirm(false)
    clearSelected()
  }

  const handleCreate = (data) => {
    createTask(data)
    setDrawerOpen(false)
  }

  const handleUpdate = (data) => {
    updateTask({ id: selectedTask.id, ...data })
    setDrawerOpen(false)
  }

  // ── Folders ─────────────────────────────────────────────────────────────
  const openFolderCreate = useCallback((forTaskIds = null) => {
    setEditingFolder(null)
    setAwaitingFolder(forTaskIds)
    setDrawerMode('folder-create')
    setDrawerOpen(true)
  }, [setDrawerOpen])

  const openFolderEdit = useCallback((folder) => {
    setEditingFolder(folder)
    setDrawerMode('folder-edit')
    setDrawerOpen(true)
  }, [setDrawerOpen])

  // Awaited, and the drawer stays open if it fails.
  //
  // The drawer unmounts its children on close, so closing first threw the
  // whole form away — and the commonest failure here is a duplicate name,
  // which means the person saw a toast explaining the problem and had to
  // retype the name, description, icon, colour, life area and date from
  // scratch. The mutation's own onError shows the toast; this only has to
  // avoid closing.
  const saveFolder = async (data) => {
    try {
      if (editingFolder) {
        await updateProjectAsync({ id: editingFolder.id, ...data })
      } else {
        const made = await createProjectAsync(data)
        // Made for a selection: file it now. Awaited above, so this only runs
        // once the folder genuinely exists and has an id.
        if (awaitingFolder?.length && made?.id) {
          bulkUpdate({
            ids: awaitingFolder,
            updates: { project_id: made.id },
            successMessage: `${countLabel(awaitingFolder.length)} moved to ${made.name}`,
          })
          clearSelected()
        }
      }
      setAwaitingFolder(null)
      setDrawerOpen(false)
    } catch {
      // Reported by the mutation. Leaving the form up — with everything still
      // typed into it — is the whole point.
    }
  }

  const confirmFolderDelete = () => {
    if (!pendingFolderDelete) return
    // If we are standing inside the folder being removed, step out first —
    // otherwise the page is left filtered to an id that no longer exists and
    // shows an empty list with no obvious way back.
    if (filters.project === pendingFolderDelete.id) setFolder(null)
    deleteProject(pendingFolderDelete.id)
    setPendingFolderDelete(null)
  }

  // "New folder" from the sidebar arrives as ?new-folder=1, consumed once and
  // stripped — the same handoff the ⌘K box uses for ?new=1. Declared after
  // openFolderCreate because the hook reads it during that first render.
  useOpenOnArrival('new-folder', openFolderCreate)

  // ── Dragging a task onto a folder ───────────────────────────────────────
  const [dragTask, setDragTask] = useState(null)

  // A press has to travel 8px before it becomes a drag, which is what leaves
  // every click on a row — the checkbox, the tick, ▶, ⏸, the ⋮ menu — working
  // exactly as it did.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor),
  )

  // Dragging a row that is part of the selection moves the whole selection;
  // dragging one that is not moves just that row and leaves the selection
  // alone. Anything else surprises somebody: picking up an unticked row and
  // having six ticked ones come with it is not what the gesture said.
  const draggedIds = useMemo(() => {
    if (!dragTask) return []
    return selected.has(dragTask.id) ? [...selected] : [dragTask.id]
  }, [dragTask, selected])

  // With nothing to drop onto, dragging is a gesture with no destination —
  // so the rows are not draggable at all rather than picking up and going
  // nowhere. A folder counts, and so does a section heading.
  const noFolders = projects.length === 0

  const draggedFiled = useMemo(
    () => tasks.some((t) => draggedIds.includes(t.id) && t.project_id),
    [tasks, draggedIds],
  )

  const moveToFolder = useCallback((ids, projectId) => {
    // Rows already in the target are skipped, so dropping six tasks on the
    // folder five of them are already in reports "1 task moved", not six.
    const needed = tasks
      .filter((t) => ids.includes(t.id) && (t.project_id ?? null) !== projectId)
      .map((t) => t.id)
    if (needed.length === 0) return

    const name = projects.find((p) => p.id === projectId)?.name
    bulkUpdate({
      ids: needed,
      updates: { project_id: projectId },
      successMessage: projectId
        ? `${countLabel(needed.length)} moved to ${name}`
        : `${countLabel(needed.length)} taken out of their folder`,
    })
  }, [tasks, projects, bulkUpdate])

  const moveToSection = useCallback((ids, sectionId) => {
    // A task can only take a section of the folder it is already in, and the
    // database refuses anything else outright. Rows in a different folder are
    // therefore skipped rather than sent and rejected — one bad row would
    // fail the whole bulk update and move none of them.
    const section = sectionId ? sectionsById.get(sectionId) : null
    const needed = tasks
      .filter((t) => ids.includes(t.id)
        && (t.section_id ?? null) !== sectionId
        && (!section || t.project_id === section.project_id))
      .map((t) => t.id)
    if (needed.length === 0) return

    bulkUpdate({
      ids: needed,
      updates: { section_id: sectionId },
      successMessage: section
        ? `${countLabel(needed.length)} moved to ${section.name}`
        : `${countLabel(needed.length)} taken out of their section`,
    })
  }, [tasks, sectionsById, bulkUpdate])

  const handleDragEnd = useCallback(({ over }) => {
    const dropped = dragTask
    const ids = draggedIds
    setDragTask(null)
    if (!over || !dropped) return

    const target = over.data?.current
    if (!target) return

    // Two kinds of target, told apart by which key they carry. `null` is a
    // real instruction in both cases — "out of any folder", "out of any
    // section" — so the test is for the key's PRESENCE, never its value.
    if ('sectionId' in target) moveToSection(ids, target.sectionId)
    else if ('projectId' in target) moveToFolder(ids, target.projectId)
    else return

    // The selection came along for the ride; it has done its job.
    if (selected.size > 0 && selected.has(dropped.id)) clearSelected()
  }, [dragTask, draggedIds, moveToFolder, moveToSection, selected, clearSelected])

  const toggleSection = useCallback((key) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const requestDelete = useCallback((task) => setPendingDelete(task), [])

  const confirmDelete = () => {
    if (!pendingDelete) return
    deleteTask(pendingDelete.id)
    // Close the drawer if it was showing the task we just removed.
    if (selectedTask?.id === pendingDelete.id) setDrawerOpen(false)
    setPendingDelete(null)
  }

  // One row renderer for every path — grouped, ungrouped, virtualised and
  // the Completed bands. Four copies of this prop list is how one of them
  // ends up missing `folder` or `onSelectChange` and only misbehaves past
  // sixty tasks.
  const renderRow = useCallback((task) => (
    <DraggableTaskRow
      key={task.id}
      task={task}
      disabled={noFolders}
      folder={projectsById.get(task.project_id)}
      onSelect={openDetail}
      onToggle={toggleTask}
      onEdit={openEdit}
      onDelete={requestDelete}
      selected={selected.has(task.id)}
      selectionActive={selected.size > 0}
      onSelectChange={handleSelectChange}
      onDelay={delayTask}
      onMoveToProgress={(id) => moveTask({ id, status: 'in_progress' })}
    />
  ), [noFolders, projectsById, openDetail, toggleTask, openEdit, requestDelete,
      selected, handleSelectChange, delayTask, moveTask])

  // How much is in each section, for the manager's counts and its delete
  // confirmation. Derived from the loaded task list rather than a second
  // query: the manager is only ever open on the folder you are looking at,
  // and an approximate number in a confirmation is worse than none — so the
  // wording there says "its N tasks" only about what it can actually see.
  const sectionCounts = useMemo(() => {
    const map = new Map()
    for (const t of tasks) {
      if (!t.section_id) continue
      const row = map.get(t.section_id) ?? { total: 0, open: 0 }
      row.total += 1
      if (t.status !== 'done') row.open += 1
      map.set(t.section_id, row)
    }
    return map
  }, [tasks])

  // The ungrouped list is one section, so it splits the same way.
  const openTasks = sections[0]?.open ?? EMPTY_LIST
  const doneTasks = sections[0]?.done ?? EMPTY_LIST

  // The one folder every selected task is already in, or null when the
  // selection straddles two. A section belongs to exactly one folder, so
  // offering sections for a mixed selection would be offering a move the
  // database refuses — and half the rows would silently not move.
  const commonFolder = useMemo(() => {
    if (selectedTasks.length === 0) return null
    const first = selectedTasks[0].project_id ?? null
    if (!first) return null
    return selectedTasks.every((t) => (t.project_id ?? null) === first) ? first : null
  }, [selectedTasks])

  const selectionSections = useMemo(
    () => (commonFolder ? sectionsByProject.get(commonFolder) ?? EMPTY_LIST : EMPTY_LIST),
    [commonFolder, sectionsByProject],
  )

  const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768

  // How much is inside the folder queued for deletion, for the dialog's
  // wording. Read here rather than inside the JSX so the optional chaining
  // does not have to be repeated three times.
  const folderContents = pendingFolderDelete
    ? progressById.get(pendingFolderDelete.id)?.total ?? 0
    : 0

  return (
    <DndContext
      sensors={sensors}
      // pointerWithin, not the default: the folder chips are small and sit
      // well above the list, and rectangle-intersection picks whichever
      // target overlaps the dragged ROW most — which for a full-width task
      // row is never the chip you are pointing at.
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => setDragTask(active.data?.current?.task ?? null)}
      onDragCancel={() => setDragTask(null)}
      onDragEnd={handleDragEnd}
    >
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1200, mx: 'auto' }}>

      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>
            Tasks
          </Typography>
          <Box sx={{ display: 'flex', gap: 2, mt: 0.75, flexWrap: 'wrap' }}>
            <Typography sx={{ fontSize: '0.82rem', color: tokens.text.muted }}>{stats.total} total</Typography>
            <Typography sx={{ fontSize: '0.82rem', color: tokens.status.success, fontWeight: 500 }}>{stats.done} done</Typography>
            {stats.urgent > 0 && (
              <Typography sx={{ fontSize: '0.82rem', color: tokens.status.error, fontWeight: 600 }}>{stats.urgent} urgent</Typography>
            )}
            {stats.overdue > 0 && (
              <Typography sx={{ fontSize: '0.82rem', color: tokens.status.error, fontWeight: 600 }}>{stats.overdue} overdue</Typography>
            )}
            {stats.delayed > 0 && (
              <Typography sx={{ fontSize: '0.82rem', color: tokens.status.warning, fontWeight: 600 }}>{stats.delayed} delayed</Typography>
            )}
          </Box>
        </Box>

        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
          <ToggleButtonGroup value={viewMode} exclusive onChange={(_, v) => v && setViewMode(v)} size="small"
            sx={{ '& .MuiToggleButton-root': { border: `1px solid ${tokens.border.default}`, color: tokens.text.muted, px: 1.5, '&.Mui-selected': { bgcolor: alpha(tokens.gold[400], 0.1), color: tokens.gold[400] } } }}>
            <ToggleButton value="list"><WiseTooltip content="List view"><ViewListRounded sx={{ fontSize: 18 }} /></WiseTooltip></ToggleButton>
            <ToggleButton value="kanban"><WiseTooltip content="Kanban view"><ViewKanbanRounded sx={{ fontSize: 18 }} /></WiseTooltip></ToggleButton>
          </ToggleButtonGroup>

          <DocumentUploadButton />
          <Button variant="contained" startIcon={<AddRounded />} size="small" onClick={openCreate}>
            New Task
          </Button>
        </Box>
      </Box>

      {/* Progress bar */}
      {stats.total > 0 && (
        <Box sx={{ mb: 3 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.75 }}>
            <Typography variant="caption">Overall completion</Typography>
            <Typography variant="caption" sx={{ color: tokens.gold[400], fontWeight: 600 }}>{completionPct}%</Typography>
          </Box>
          <SpringProgress value={completionPct} height={5} />
        </Box>
      )}

      {/* Folders */}
      <FolderBar
        projects={projects}
        progressById={progressById}
        activeId={filters.project}
        loading={foldersLoading}
        needsMigration={needsMigration}
        dragging={!!dragTask}
        draggingFiled={draggedFiled}
        hasArchived={archived.length > 0}
        onSelect={setFolder}
        // Wrapped: this is an IconButton, so an unwrapped reference would
        // hand the click event in as the list of tasks to file.
        onCreate={() => openFolderCreate()}
        sectionCount={(sectionsByProject.get(urlProject) ?? EMPTY_LIST).length}
        openSection={urlSection ? sectionsById.get(urlSection) : null}
        onClearSection={() => setSection(urlProject, null)}
        onSections={(folder) => {
          setEditingFolder(folder)
          setDrawerMode('folder-sections')
          setDrawerOpen(true)
        }}
        onEdit={openFolderEdit}
        onShowArchived={() => { setDrawerMode('folder-archive'); setDrawerOpen(true) }}
      />

      {/* Filter bar */}
      <Box sx={{ display: 'flex', gap: 1.5, mb: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField
          placeholder="Search tasks…" size="small" value={filters.search}
          onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
          sx={{ minWidth: 220 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded sx={{ fontSize: 16, color: tokens.text.muted }} /></InputAdornment> }}
        />

        {[
          { val: 'todo',        label: 'To Do'       },
          { val: 'in_progress', label: 'In Progress' },
          { val: 'delayed',     label: 'Delayed'     },
          { val: 'done',        label: 'Done'        },
        ].map(({ val, label }) => (
          <Chip key={val} label={label} size="small"
            onClick={() => setFilters((f) => ({ ...f, status: f.status === val ? null : val }))}
            sx={{
              cursor: 'pointer',
              bgcolor: filters.status === val ? alpha(tokens.gold[400], 0.15) : tokens.bg.overlay,
              border: `1px solid ${filters.status === val ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`,
              color: filters.status === val ? tokens.gold[400] : tokens.text.secondary,
              fontWeight: filters.status === val ? 600 : 400,
            }}
          />
        ))}

        {['urgent','high','medium','low'].map((p) => (
          <Chip key={p} label={p}
            size="small"
            onClick={() => setFilters((f) => ({ ...f, priority: f.priority === p ? null : p }))}
            sx={{
              cursor: 'pointer', display: { xs: 'none', md: 'flex' },
              bgcolor: filters.priority === p ? alpha(PRIORITY_COLORS[p], 0.15) : tokens.bg.overlay,
              border: `1px solid ${filters.priority === p ? alpha(PRIORITY_COLORS[p], 0.5) : tokens.border.default}`,
              color: filters.priority === p ? PRIORITY_COLORS[p] : tokens.text.secondary,
              fontWeight: filters.priority === p ? 600 : 400,
            }}
          />
        ))}

        {filterCount > 0 && (
          <Chip label="Clear" size="small"
            onClick={() => { setFilters({ ...NO_TASK_FILTERS }); setFolder(null) }}
            sx={{ cursor: 'pointer', color: tokens.status.error, bgcolor: alpha(tokens.status.error, 0.1), border: 'none' }}
          />
        )}
      </Box>

      {/* Life areas and tags. A second row rather than more chips on the first:
          with folders, status, priority, areas and tags all competing, one row
          wraps to four lines on a laptop and nothing is findable. */}
      <Box sx={{ display: 'flex', gap: 0.75, mb: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
        {lifeAreas.map((a) => {
          const on = filters.lifeArea === a.id
          return (
            <Chip
              key={a.id} label={a.name} size="small"
              onClick={() => setFilters((f) => ({ ...f, lifeArea: on ? null : a.id }))}
              sx={{
                cursor: 'pointer', fontSize: '0.72rem',
                bgcolor: on ? alpha(a.color || tokens.gold[400], 0.15) : 'transparent',
                border: `1px solid ${on ? alpha(a.color || tokens.gold[400], 0.45) : tokens.border.subtle}`,
                color: on ? (a.color || tokens.gold[400]) : tokens.text.muted,
                fontWeight: on ? 600 : 400,
              }}
            />
          )
        })}

        {/* '1px'. `width: 1` in sx means 100%, not one pixel — which is how
            three dividers once pushed every button on the selection bar off
            the side of the screen. */}
        {tags.length > 0 && lifeAreas.length > 0 && (
          <Box sx={{ width: '1px', height: 16, bgcolor: tokens.border.default, mx: 0.5 }} />
        )}

        {tags.map(({ tag, count }) => {
          const on = filters.tag === tag
          return (
            <Chip
              key={tag} label={`#${tag} ${count}`} size="small"
              onClick={() => setFilters((f) => ({ ...f, tag: on ? null : tag }))}
              sx={{
                cursor: 'pointer', fontSize: '0.72rem',
                bgcolor: on ? alpha(tokens.sage[400], 0.15) : 'transparent',
                border: `1px solid ${on ? alpha(tokens.sage[400], 0.45) : tokens.border.subtle}`,
                color: on ? tokens.sage[400] : tokens.text.muted,
                fontWeight: on ? 600 : 400,
              }}
            />
          )
        })}
      </Box>

      {/* Group by. Only in the list — the kanban already groups by status, and
          a second grouping on top of it has nowhere to go. */}
      {viewMode === 'list' && (
        <Box sx={{ display: 'flex', gap: 0.75, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography sx={{
            fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.09em',
            textTransform: 'uppercase', color: tokens.text.muted, mr: 0.5,
          }}>
            Group by
          </Typography>
          {GROUP_MODES.map((m) => {
            const on = groupBy === m.key
            return (
              <Chip
                key={m.key} label={m.key === 'none' ? 'Nothing' : m.label} size="small"
                onClick={() => setGroupBy(m.key)}
                sx={{
                  cursor: 'pointer', fontSize: '0.72rem',
                  bgcolor: on ? alpha(tokens.gold[400], 0.14) : 'transparent',
                  border: `1px solid ${on ? alpha(tokens.gold[400], 0.4) : tokens.border.subtle}`,
                  color: on ? tokens.gold[400] : tokens.text.muted,
                  fontWeight: on ? 600 : 400,
                }}
              />
            )
          })}
          {groupBy !== 'none' && groups.length > 1 && (
            <Chip
              size="small"
              onClick={() => setCollapsed(
                collapsed.size >= groups.length ? new Set() : new Set(groups.map((g) => g.key)),
              )}
              // Before `icon`: the style audit attributes a cursor:'pointer'
              // to the nearest '<' behind it, and an icon element in between
              // would hide this chip's onClick from it.
              sx={{
                cursor: 'pointer', fontSize: '0.72rem', ml: 0.5,
                bgcolor: 'transparent', border: `1px solid ${tokens.border.subtle}`,
                color: tokens.text.muted,
              }}
              icon={collapsed.size >= groups.length
                ? <UnfoldMoreRounded sx={{ fontSize: 14 }} />
                : <UnfoldLessRounded sx={{ fontSize: 14 }} />}
              label={collapsed.size >= groups.length ? 'Expand all' : 'Collapse all'}
            />
          )}
        </Box>
      )}

      {/* Task content */}
      <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.subtle}`, overflow: 'hidden', background: tokens.bg.surface }}>
        {viewMode === 'list' ? (
          isLoading ? (
            Array.from({ length: 6 }).map((_, i) => <TaskSkeleton key={i} />)
          ) : tasks.length === 0 ? (
            <Box sx={{ py: 8, textAlign: 'center' }}>
              <Typography sx={{ color: tokens.text.muted, mb: 2 }}>
                {filterCount > 0 ? 'No tasks match your filters.' : 'No tasks yet.'}
              </Typography>
              {filterCount === 0 && (
                <Button variant="outlined" startIcon={<AddRounded />} size="small" onClick={openCreate}>
                  Create your first task
                </Button>
              )}
              {filters.project && (
                <Button variant="outlined" startIcon={<AddRounded />} size="small" onClick={openCreate}>
                  {urlSection ? 'Add the first task to this section' : 'Add the first task to this folder'}
                </Button>
              )}
            </Box>
          ) : groupBy !== 'none' ? (
            // Grouped. Not virtualised: VirtualList measures one scrolling
            // viewport and there are now several, each its own height. The
            // ungrouped path below still handles the long lists.
            sections.map((section) => {
              const shut = collapsed.has(section.key)
              const showDone = doneOpen.has(section.key)
              return (
                <Box key={section.key}>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => toggleSection(section.key)}
                    aria-expanded={!shut}
                    sx={{
                      display: 'flex', alignItems: 'center', gap: 1,
                      width: '100%', textAlign: 'left',
                      background: tokens.bg.overlay ?? 'transparent',
                      border: 0, borderBottom: `1px solid ${tokens.border.subtle}`,
                      font: 'inherit', cursor: 'pointer',
                      px: 2.5, py: 1,
                      // Not sticky. The list's container is overflow:hidden,
                      // which makes sticky inert here — it would look like a
                      // behaviour that does not happen.
                    }}
                  >
                    {section.icon && <Box component="span" sx={{ fontSize: '0.9rem' }}>{section.icon}</Box>}
                    {section.color && !section.icon && (
                      <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: section.color }} />
                    )}
                    <Typography sx={{
                      fontSize: '0.78rem', fontWeight: 700, letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                      color: section.color || tokens.text.secondary,
                    }}>
                      {section.label}
                    </Typography>
                    {/* What is still OPEN. The finished ones have their own
                        count on their own band, and adding them here would
                        make a folder of forty done tasks read as forty
                        things to do. */}
                    <Typography sx={{
                      fontSize: '0.72rem', color: tokens.text.muted,
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {section.open.length}
                    </Typography>
                    <Box sx={{ flex: 1 }} />
                    {/* The same disclosure chevron the Handbook's chapters
                        use, turned the same way — open points down. */}
                    <ExpandMoreRounded sx={{
                      fontSize: 18, color: tokens.text.muted,
                      transform: shut ? 'rotate(-90deg)' : 'none',
                      transition: 'transform 0.18s ease',
                    }} />
                  </Box>

                  {!shut && (() => {
                    const parts = partsOf(section)
                    // No sections on this folder: one plain list, which is
                    // the right shape for most folders and stays that way
                    // until somebody names a part.
                    if (!parts) return section.open.map(renderRow)
                    return parts.map((part) => {
                      const partKey = `${section.key}:${part.key}`
                      const rolled = shutSections.has(partKey)
                      return (
                        <Box key={part.key}>
                          <SectionHeading
                            id={part.sectionId}
                            name={part.name}
                            count={part.tasks.length}
                            accent={section.color}
                            collapsed={rolled}
                            onToggle={() => toggleSectionPart(partKey)}
                            onOpen={part.sectionId
                              ? () => setSection(section.key, part.sectionId)
                              : undefined}
                            onAdd={() => setAddingIn(partKey)}
                          />
                          {addingIn === partKey && (
                            <QuickAddRow
                              accent={section.color}
                              indent={4}
                              placeholder={`Add to ${part.name}…`}
                              onAdd={(title) => quickAdd(title, {
                                projectId: section.key,
                                sectionId: part.sectionId,
                              })}
                              onClose={() => setAddingIn(null)}
                            />
                          )}
                          {!rolled && part.tasks.map(renderRow)}
                        </Box>
                      )
                    })
                  })()}

                  {!shut && (
                    <CompletedBand
                      count={section.done.length}
                      open={showDone}
                      indented
                      accent={section.color}
                      onToggle={() => toggleDone(section.key)}
                    />
                  )}
                  {!shut && showDone && section.done.map(renderRow)}
                </Box>
              )
            })
          ) : (
            // Ungrouped: one list, with the same Completed band at the foot.
            <>
              {(() => {
                const parts = partsOf(sections[0])
                if (parts) {
                  // Inside a folder that has sections. Not virtualised: the
                  // list is already narrowed to one folder, and a virtual
                  // window cannot hold headings between its rows.
                  const accent = projectsById.get(urlProject)?.color
                  return parts.map((part) => {
                    const rolled = shutSections.has(part.key)
                    return (
                      <Box key={part.key}>
                        <SectionHeading
                          id={part.sectionId}
                          name={part.name}
                          count={part.tasks.length}
                          accent={accent}
                          indent={2.5}
                          collapsed={rolled}
                          onToggle={() => toggleSectionPart(part.key)}
                          onOpen={part.sectionId
                            ? () => setSection(urlProject, part.sectionId)
                            : undefined}
                          onAdd={() => setAddingIn(part.key)}
                        />
                        {addingIn === part.key && (
                          <QuickAddRow
                            accent={accent}
                            indent={4}
                            placeholder={`Add to ${part.name}…`}
                            onAdd={(title) => quickAdd(title, {
                              projectId: urlProject,
                              sectionId: part.sectionId,
                            })}
                            onClose={() => setAddingIn(null)}
                          />
                        )}
                        {!rolled && part.tasks.map(renderRow)}
                      </Box>
                    )
                  })
                }
                return openTasks.length > 60 ? (
                  <VirtualList items={openTasks} height={600}>
                    {renderRow}
                  </VirtualList>
                ) : (
                  <AnimatedList>{openTasks.map(renderRow)}</AnimatedList>
                )
              })()}

              {/* Always here, not behind a +. This is the bottom of the
                  list you are looking at, and "one more thing" is the most
                  common thing to want at the bottom of a list. */}
              <QuickAddRow
                accent={projectsById.get(urlProject)?.color}
                placeholder={
                  urlSection ? `Add to ${sectionsById.get(urlSection)?.name ?? 'this section'}…`
                  : urlProject ? `Add to ${projectsById.get(urlProject)?.name ?? 'this folder'}…`
                  : 'Add a task…'
                }
                autoFocus={false}
                onAdd={(title) => quickAdd(title, {
                  projectId: urlProject,
                  sectionId: urlSection,
                })}
              />

              <CompletedBand
                count={doneTasks.length}
                open={doneOpen.has('all')}
                onToggle={() => toggleDone('all')}
              />
              {doneOpen.has('all') && (
                doneTasks.length > 60
                  ? <VirtualList items={doneTasks} height={600}>{renderRow}</VirtualList>
                  : doneTasks.map(renderRow)
              )}
            </>
          )
        ) : isLoading ? (
          <Box sx={{ p: 2, height: 600, display: 'flex', gap: 2 }}>
            {['To Do', 'In Progress', 'Delayed', 'Done'].map((label) => (
              <Box key={label} sx={{ flex: 1, minWidth: 260, maxWidth: 320, borderRadius: '12px', border: `1px solid ${tokens.border.subtle}`, overflow: 'hidden' }}>
                <Box sx={{ px: 2, py: 1.5, borderBottom: `1px solid ${tokens.border.subtle}` }}>
                  <Skeleton variant="text" width={80} height={20} />
                </Box>
                <Box sx={{ p: 1.5 }}>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} variant="rounded" height={72} sx={{ mb: 1, borderRadius: '10px' }} />
                  ))}
                </Box>
              </Box>
            ))}
          </Box>
        ) : (
          <Box sx={{ p: 2, height: 600 }}>
            <KanbanBoard
              initialTasks={tasks}
              onTaskMove={(id, status) => moveTask({ id, status })}
              onAddTask={() => openCreate()}
              onTaskOpen={openDetail}
              onTaskEdit={openEdit}
              onTaskDelete={requestDelete}
            />
          </Box>
        )}
      </Box>

      {/* Drawer — detail / create / edit */}
      <WiseDrawer
        open={drawerOpen}
        // Cancelling clears what was waiting, or the NEXT folder you make
        // from anywhere would silently swallow a selection you abandoned.
        onClose={() => { setAwaitingFolder(null); setDrawerOpen(false) }}
        title={
          drawerMode === 'create' ? 'New Task'
          : drawerMode === 'edit' ? 'Edit Task'
          : drawerMode === 'folder-create' ? 'New Folder'
          : drawerMode === 'folder-edit' ? 'Edit Folder'
          : drawerMode === 'folder-sections' ? `Sections in ${editingFolder?.name ?? 'this folder'}`
          : drawerMode === 'folder-archive' ? 'Archived Folders'
          : selectedTask?.title
        }
        subtitle={
          drawerMode === 'detail' && selectedTask
            ? `${selectedTask.life_areas?.name ?? ''} · ${selectedTask.priority} priority`
            : undefined
        }
        side={isDesktop ? 'right' : 'bottom'}
      >
        {drawerMode === 'detail' && selectedTask && (
          <TaskDetail
            taskId={selectedTask.id}
            onEdit={openEdit}
            onDelete={() => requestDelete(selectedTask)}
            onClose={() => setDrawerOpen(false)}
          />
        )}
        {drawerMode === 'create' && (
          <TaskForm
            defaults={{ project_id: filters.project }}
            onSave={handleCreate}
            onCancel={() => setDrawerOpen(false)}
          />
        )}
        {drawerMode === 'edit' && selectedTask && (
          <TaskForm
            task={selectedTask}
            onSave={handleUpdate}
            onCancel={() => setDrawerOpen(false)}
          />
        )}
        {(drawerMode === 'folder-create' || drawerMode === 'folder-edit') && (
          <ProjectForm
            project={editingFolder}
            loading={isSaving}
            onSave={saveFolder}
            onCancel={() => { setAwaitingFolder(null); setDrawerOpen(false) }}
            onArchive={(folder) => {
              setDrawerOpen(false)
              // Step out of it first, or the page stays filtered to a folder
              // that is no longer on the bar.
              if (filters.project === folder.id) setFolder(null)
              archiveProject({ id: folder.id, archived: true })
            }}
            onDelete={(folder) => { setDrawerOpen(false); setPendingFolderDelete(folder) }}
          />
        )}
        {drawerMode === 'folder-sections' && editingFolder && (
          <SectionManager
            project={editingFolder}
            sections={sectionsByProject.get(editingFolder.id) ?? EMPTY_LIST}
            counts={sectionCounts}
            needsMigration={sectionsMissing}
            onCreate={createSection}
            onSave={updateSection}
            onMove={(section, direction) =>
              reorderSection({ projectId: editingFolder.id, id: section.id, direction })}
            onConfirmedDelete={deleteSection}
          />
        )}
        {drawerMode === 'folder-archive' && (
          <ArchivedFolders
            projects={archived}
            progressById={progressById}
            onRestore={(id) => archiveProject({ id, archived: false })}
            onDelete={(folder) => { setDrawerOpen(false); setPendingFolderDelete(folder) }}
          />
        )}
      </WiseDrawer>

      {/* Bulk actions — floats over the list while anything is selected. */}
      <BulkActionBar
        selectedTasks={selectedTasks}
        totalVisible={tasks.length}
        busy={isBulkBusy}
        projects={projects}
        onMoveToFolder={(projectId) => {
          const ids = selectedTasks
            .filter((t) => (t.project_id ?? null) !== projectId)
            .map((t) => t.id)
          if (ids.length === 0) { clearSelected(); return }
          const name = projects.find((p) => p.id === projectId)?.name
          bulkUpdate({
            ids,
            updates: { project_id: projectId },
            successMessage: projectId
              ? `${countLabel(ids.length)} moved to ${name}`
              : `${countLabel(ids.length)} taken out of their folder`,
          })
          clearSelected()
        }}
        sections={selectionSections}
        sectionFolderName={projectsById.get(commonFolder)?.name ?? null}
        onMoveToSection={(sectionId) => {
          moveToSection([...selected], sectionId)
          clearSelected()
        }}
        onCreateFolderForSelection={() => openFolderCreate([...selected])}
        onStart={() => runBulk('start')}
        onPause={() => runBulk('pause')}
        onComplete={() => runBulk('complete')}
        onReopen={() => runBulk('reopen')}
        onDelete={() => setBulkConfirm(true)}
        onSelectAll={() => setSelected(selectAll(orderedIds))}
        onClear={clearSelected}
      />

      <ConfirmDialog
        open={bulkConfirm}
        title={`Delete ${countLabel(selected.size)}?`}
        body={`${countLabel(selected.size)} will be removed, along with their subtasks and notes. This cannot be undone.`}
        confirmLabel={`Delete ${countLabel(selected.size)}`}
        busy={isBulkBusy}
        onConfirm={confirmBulkDelete}
        onClose={() => setBulkConfirm(false)}
      />

      {/* Delete confirmation — one dialog for every route into deletion:
          the row menu, the kanban card menu, and the detail drawer. */}
      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete this task?"
        body={
          <>
            <strong style={{ color: tokens.text.primary }}>
              {pendingDelete?.title}
            </strong>
            {' '}will be removed, along with its subtasks and notes. This cannot be undone.
          </>
        }
        confirmLabel="Delete task"
        onConfirm={confirmDelete}
        onClose={() => setPendingDelete(null)}
      />

      {/* Deleting a folder. The body says plainly that the tasks survive,
          because "delete folder" reads as "delete everything in it" and being
          wrong in that direction cannot be undone. */}
      <ConfirmDialog
        open={!!pendingFolderDelete}
        title="Delete this folder?"
        body={
          <>
            <strong style={{ color: tokens.text.primary }}>
              {pendingFolderDelete?.name}
            </strong>
            {' '}will be removed.{' '}
            {folderContents > 0
              ? `Its ${folderContents} task${folderContents === 1 ? '' : 's'} will NOT be deleted — they stay in your list, just without a folder.`
              : 'It has nothing in it.'}
          </>
        }
        confirmLabel="Delete folder"
        onConfirm={confirmFolderDelete}
        onClose={() => setPendingFolderDelete(null)}
      />

    </Box>

    {/* What follows the cursor. Deliberately a small card rather than a
        ghost of the whole row: a full-width row under the pointer covers the
        folder you are aiming at. */}
    <DragOverlay dropAnimation={null}>
      {dragTask && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1,
          px: 1.5, py: 0.9, maxWidth: 320,
          borderRadius: '10px',
          background: tokens.bg.raised,
          border: `1px solid ${alpha(tokens.gold[400], 0.5)}`,
          boxShadow: tokens.meta.shadow(8),
          cursor: 'grabbing',
        }}>
          <DragIndicatorRounded sx={{ fontSize: 16, color: tokens.gold[400], flexShrink: 0 }} />
          <Typography sx={{
            fontSize: '0.84rem', color: tokens.text.primary,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {draggedIds.length > 1 ? countLabel(draggedIds.length) : dragTask.title}
          </Typography>
        </Box>
      )}
    </DragOverlay>
    </DndContext>
  )
}
