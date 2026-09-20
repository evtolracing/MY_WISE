import { useState, useCallback, useEffect, useMemo } from 'react'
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
  ScheduleRounded,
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
  selectedTaskAtom, taskDrawerOpenAtom,
} from '@/store/atoms'
import { useTasks } from '@/hooks/useTasks'
import KanbanBoard from '@/components/tasks/KanbanBoard'
import TaskForm from '@/components/tasks/TaskForm'
import TaskDetail from '@/components/tasks/TaskDetail'
import TaskActionsMenu from '@/components/tasks/TaskActionsMenu'
import ConfirmDialog from '@/components/common/ConfirmDialog'
import BulkActionBar from '@/components/tasks/BulkActionBar'
import {
  toggleId, selectRange, selectAll, clearSelection, pruneSelection,
  idsNeeding, countLabel,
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
function TaskRow({ task, onSelect, onToggle, onDelay, onMoveToProgress, onEdit, onDelete,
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
  const [selectedTask, setSelectedTask] = useAtom(selectedTaskAtom)
  const [drawerOpen, setDrawerOpen]   = useAtom(taskDrawerOpenAtom)
  const [drawerMode, setDrawerMode]   = useState('detail') // 'detail' | 'create' | 'edit'
  // Task queued for deletion, awaiting confirmation. Deleting is a hard
  // DELETE that cascades to subtasks and notes, with no undo anywhere.
  const [pendingDelete, setPendingDelete] = useState(null)
  // Multi-select. `anchor` is the last row clicked without shift, which is
  // where a shift-click measures its range from.
  const [selected, setSelected] = useState(() => new Set())
  const [anchor, setAnchor]     = useState(null)
  const [bulkConfirm, setBulkConfirm] = useState(false)

  const { tasks, isLoading, createTask, updateTask, toggleTask, moveTask, delayTask, deleteTask,
          bulkUpdate, bulkDelete, isBulkBusy } = useTasks(filters)

  // Run stagger animation after tasks finish loading (not on mount when nothing is rendered)
  const containerRef = useStaggerAnimation('[data-stagger]', [isLoading])

  const stats = {
    total:  tasks.length,
    done:   tasks.filter((t) => t.status === 'done').length,
    delayed: tasks.filter((t) => t.status === 'delayed').length,
    urgent: tasks.filter((t) => t.priority === 'urgent' && t.status !== 'done').length,
    overdue: tasks.filter((t) => t.due_date && isPast(new Date(t.due_date)) && t.status !== 'done').length,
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

  const requestDelete = useCallback((task) => setPendingDelete(task), [])

  const confirmDelete = () => {
    if (!pendingDelete) return
    deleteTask(pendingDelete.id)
    // Close the drawer if it was showing the task we just removed.
    if (selectedTask?.id === pendingDelete.id) setDrawerOpen(false)
    setPendingDelete(null)
  }

  const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768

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

      {/* Filter bar */}
      <Box sx={{ display: 'flex', gap: 1.5, mb: 2.5, flexWrap: 'wrap', alignItems: 'center' }}>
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
            onClick={() => setFilters({ status: null, priority: null, lifeArea: null, search: '' })}
            sx={{ cursor: 'pointer', color: tokens.status.error, bgcolor: alpha(tokens.status.error, 0.1), border: 'none' }}
          />
        )}
      </Box>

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
            </Box>
          ) : tasks.length > 60 ? (
            <VirtualList items={tasks} height={600}>
              {(task) => <TaskRow key={task.id} task={task} onSelect={openDetail} onToggle={toggleTask}
                onEdit={openEdit} onDelete={requestDelete}
                selected={selected.has(task.id)}
                selectionActive={selected.size > 0}
                onSelectChange={handleSelectChange}
                onDelay={delayTask} onMoveToProgress={(id) => moveTask({ id, status: 'in_progress' })} />}
            </VirtualList>
          ) : (
            <AnimatedList>
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} onSelect={openDetail} onToggle={toggleTask}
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
      </WiseDrawer>

      {/* Bulk actions — floats over the list while anything is selected. */}
      <BulkActionBar
        selectedTasks={selectedTasks}
        totalVisible={tasks.length}
        busy={isBulkBusy}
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

    </Box>
  )
}
