import { useState, useCallback, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAtom } from 'jotai'
import {
  Box, Typography, Button, ToggleButton, ToggleButtonGroup,
  TextField, InputAdornment, Chip, alpha, IconButton, Skeleton, Checkbox,
} from '@mui/material'
import {
  SearchRounded, AddRounded, ViewListRounded, ViewKanbanRounded,
  CalendarTodayRounded, CheckCircleOutlineRounded,
  RadioButtonUncheckedRounded,
  PauseCircleOutlineRounded, PlayArrowRounded,
  ScheduleRounded, UnfoldLessRounded, UnfoldMoreRounded,
  ExpandMoreRounded,
} from '@mui/icons-material'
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
import FolderBar from '@/components/projects/FolderBar'
import ProjectForm from '@/components/projects/ProjectForm'
import ArchivedFolders from '@/components/projects/ArchivedFolders'
import { groupTasks, filterByTag, tagsInUse, dueBucket, GROUP_MODES } from '@/lib/grouping'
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
  } = useProjects()
  const { projects: allProjects } = useProjects({ includeArchived: true })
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
  useEffect(() => {
    setFilters((f) => (f.project === urlProject ? f : { ...f, project: urlProject }))
  }, [urlProject, setFilters])

  const setFolder = useCallback((id) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (id) next.set('project', id)
      else next.delete('project')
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
    search:     filters.search,
  }), [filters.status, filters.priority, filters.lifeArea, urlProject, filters.search])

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
  const orderedIds = useMemo(() => tasks.map((t) => t.id), [tasks])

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
  const openFolderCreate = useCallback(() => {
    setEditingFolder(null)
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
      if (editingFolder) await updateProjectAsync({ id: editingFolder.id, ...data })
      else await createProjectAsync(data)
      setDrawerOpen(false)
    } catch {
      // Reported by the mutation. Leaving the form up is the whole point.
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

  const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768

  // How much is inside the folder queued for deletion, for the dialog's
  // wording. Read here rather than inside the JSX so the optional chaining
  // does not have to be repeated three times.
  const folderContents = pendingFolderDelete
    ? progressById.get(pendingFolderDelete.id)?.total ?? 0
    : 0

  return (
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
        hasArchived={archived.length > 0}
        onSelect={setFolder}
        onCreate={openFolderCreate}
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

        {tags.length > 0 && lifeAreas.length > 0 && (
          <Box sx={{ width: 1, height: 16, bgcolor: tokens.border.default, mx: 0.5 }} />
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
                  Add the first task to this folder
                </Button>
              )}
            </Box>
          ) : groupBy !== 'none' ? (
            // Grouped. Not virtualised: VirtualList measures one scrolling
            // viewport and there are now several, each its own height. The
            // ungrouped path below still handles the long lists.
            groups.map((group) => {
              const shut = collapsed.has(group.key)
              return (
                <Box key={group.key}>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => toggleSection(group.key)}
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
                    {group.icon && <Box component="span" sx={{ fontSize: '0.9rem' }}>{group.icon}</Box>}
                    {group.color && !group.icon && (
                      <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: group.color }} />
                    )}
                    <Typography sx={{
                      fontSize: '0.78rem', fontWeight: 700, letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                      color: group.color || tokens.text.secondary,
                    }}>
                      {group.label}
                    </Typography>
                    <Typography sx={{
                      fontSize: '0.72rem', color: tokens.text.muted,
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {group.tasks.length}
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
                  {!shut && group.tasks.map((task) => (
                    <TaskRow key={task.id} task={task} folder={projectsById.get(task.project_id)}
                      onSelect={openDetail} onToggle={toggleTask}
                      onEdit={openEdit} onDelete={requestDelete}
                      selected={selected.has(task.id)}
                      selectionActive={selected.size > 0}
                      onSelectChange={handleSelectChange}
                      onDelay={delayTask} onMoveToProgress={(id) => moveTask({ id, status: 'in_progress' })} />
                  ))}
                </Box>
              )
            })
          ) : tasks.length > 60 ? (
            <VirtualList items={tasks} height={600}>
              {(task) => <TaskRow key={task.id} task={task} folder={projectsById.get(task.project_id)}
                onSelect={openDetail} onToggle={toggleTask}
                onEdit={openEdit} onDelete={requestDelete}
                selected={selected.has(task.id)}
                selectionActive={selected.size > 0}
                onSelectChange={handleSelectChange}
                onDelay={delayTask} onMoveToProgress={(id) => moveTask({ id, status: 'in_progress' })} />}
            </VirtualList>
          ) : (
            <AnimatedList>
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} folder={projectsById.get(task.project_id)}
                  onSelect={openDetail} onToggle={toggleTask}
                  onEdit={openEdit} onDelete={requestDelete}
                  selected={selected.has(task.id)}
                  selectionActive={selected.size > 0}
                  onSelectChange={handleSelectChange}
                  onDelay={delayTask} onMoveToProgress={(id) => moveTask({ id, status: 'in_progress' })} />
              ))}
            </AnimatedList>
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
        onClose={() => setDrawerOpen(false)}
        title={
          drawerMode === 'create' ? 'New Task'
          : drawerMode === 'edit' ? 'Edit Task'
          : drawerMode === 'folder-create' ? 'New Folder'
          : drawerMode === 'folder-edit' ? 'Edit Folder'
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
            onCancel={() => setDrawerOpen(false)}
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
  )
}
