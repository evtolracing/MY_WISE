import { useState, useMemo } from 'react'
import {
  Box, Typography, Button, Chip, alpha, IconButton,
  TextField, CircularProgress, Divider,
} from '@mui/material'
import {
  EditRounded, DeleteRounded, AutoAwesomeRounded,
  CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
  AddRounded, CalendarTodayRounded, TimerRounded, SubdirectoryArrowRightRounded,
  PauseCircleOutlineRounded, PlayArrowRounded,
  ScheduleRounded, FolderOpenRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { format, isPast, isToday } from 'date-fns'
import { tokens } from '@/theme'
import { useProjects } from '@/hooks/useProjects'
import { useSections } from '@/hooks/useSections'

/**
 * Folders keyed by id, archived ones included.
 *
 * Archived matters here: a task filed in a folder that was later archived is
 * still in it, and a detail panel that showed nothing would be claiming the
 * task is loose when it is not.
 */
function useProjectsById() {
  const { projects } = useProjects({ includeArchived: true })
  return { byId: useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]) }
}

// Parse date-only string as local midnight (not UTC)
function parseDateLocal(dateStr) {
  if (!dateStr) return new Date(NaN)
  if (dateStr.length === 10 && dateStr[4] === '-') {
    const [y, m, d] = dateStr.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  return new Date(dateStr)
}
import { useTasks, useTask } from '@/hooks/useTasks'
import { WiseTooltip } from '@/components/common/WiseTooltip'
import AnimatedList from '@/components/common/AnimatedList'
import { SpringProgress } from '@/components/common/SpringAnimations'
import { palette } from '@/lib/palette'

const PRIORITY_COLORS = palette(() => ({
  urgent: tokens.status.error,
  high:   '#FF8C42',
  medium: tokens.status.warning,
  low:    tokens.text.muted,
}))

export default function TaskDetail({ taskId, onEdit, onDelete, onClose }) {
  const { data: task, isLoading } = useTask(taskId)
  const { toggleTask, deleteTask, breakdownTask, isBreakingDown, createTask, moveTask, delayTask } = useTasks()
  // Above the `isLoading` early return, because hooks cannot be called
  // conditionally. Both are cached lists the page already holds.
  const { byId: projectsById } = useProjectsById()
  const { byId: sectionsById } = useSections()
  const [newSubtask, setNewSubtask] = useState('')
  const [addingSubtask, setAddingSubtask] = useState(false)
  const [delaying, setDelaying] = useState(false)
  const [delayReason, setDelayReason] = useState('')

  if (isLoading) return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
      <CircularProgress size={24} sx={{ color: tokens.gold[400] }} />
    </Box>
  )
  if (!task) return null

  const subtasks    = task.subtasks ?? []
  const doneCount   = subtasks.filter((s) => s.status === 'done').length
  const subtaskPct  = subtasks.length > 0 ? Math.round((doneCount / subtasks.length) * 100) : 0
  const dueDateLocal = task.due_date ? parseDateLocal(task.due_date) : null
  const isOverdue   = dueDateLocal && isPast(dueDateLocal) && !isToday(dueDateLocal) && task.status !== 'done'
  const isDueToday  = dueDateLocal && isToday(dueDateLocal)
  const pc          = PRIORITY_COLORS[task.priority] ?? tokens.text.muted

  const handleAddSubtask = () => {
    if (!newSubtask.trim()) return
    createTask({ title: newSubtask.trim(), parent_task_id: task.id, priority: 'medium', status: 'todo' })
    setNewSubtask('')
    setAddingSubtask(false)
  }

  const handleBreakdown = async () => {
    try {
      await breakdownTask({ taskId: task.id, taskTitle: task.title })
    } catch {
      // Surfaced to the user via the mutation's own toast; nothing else to do here.
    }
  }

  // Hand deletion up to the page, which owns the confirmation dialog. The
  // local fallback only fires if this component is used without an onDelete —
  // previously it always fired, so the onDelete prop was dead and deletes
  // happened with no confirmation at all.
  const handleDelete = () => {
    if (onDelete) {
      onDelete(task)
      return
    }
    deleteTask(task.id)
    onClose?.()
  }

  // Resolved from the folder and section lists rather than embedded on the
  // task, the same way the row does it — one copy of every name, so renaming
  // a folder updates everywhere at once.
  const folder = task?.project_id ? projectsById.get(task.project_id) : null
  const section = task?.section_id ? sectionsById.get(task.section_id) : null

  return (
    <Box>
      {/* Meta chips */}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2 }}>
        <Chip
          label={task.priority}
          size="small"
          sx={{ bgcolor: alpha(pc, 0.12), color: pc, fontWeight: 600, border: 'none', fontSize: '0.72rem' }}
        />
        <Chip
          label={{ todo: 'To Do', in_progress: 'In Progress', done: 'Done', delayed: 'Delayed', cancelled: 'Cancelled' }[task.status] ?? task.status}
          size="small"
          sx={{ bgcolor: task.status === 'done' ? alpha(tokens.status.success, 0.1) : task.status === 'delayed' ? alpha(tokens.status.warning, 0.1) : tokens.bg.overlay, color: task.status === 'done' ? tokens.status.success : task.status === 'delayed' ? tokens.status.warning : tokens.text.secondary, border: 'none' }}
        />
        {task.life_areas && (
          <Chip label={task.life_areas.name} size="small" />
        )}
        {/* Where this task actually lives. It was possible to file a task in
            a folder and a section and then open it to find no mention of
            either — which makes the filing look like it did not happen. */}
        {folder && (
          <Chip
            icon={<FolderOpenRounded sx={{ fontSize: 12 }} />}
            label={section ? `${folder.name} › ${section.name}` : folder.name}
            size="small"
            sx={{
              bgcolor: alpha(folder.color || tokens.gold[400], 0.12),
              color: folder.color || tokens.gold[400],
              border: `1px solid ${alpha(folder.color || tokens.gold[400], 0.3)}`,
              fontSize: '0.72rem',
              '& .MuiChip-icon': { color: 'inherit' },
            }}
          />
        )}
        {task.ai_generated && (
          <Chip
            icon={<AutoAwesomeRounded sx={{ fontSize: 11 }} />}
            label="AI created"
            size="small"
            sx={{ bgcolor: alpha(tokens.gold[400], 0.08), color: tokens.gold[400], border: 'none', fontSize: '0.68rem' }}
          />
        )}
      </Box>

      {/* Due date */}
      {task.due_date && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <CalendarTodayRounded sx={{ fontSize: 14, color: isOverdue ? tokens.status.error : isDueToday ? tokens.status.warning : tokens.text.muted }} />
          <Typography sx={{ fontSize: '0.83rem', color: isOverdue ? tokens.status.error : isDueToday ? tokens.status.warning : tokens.text.secondary, fontWeight: isOverdue || isDueToday ? 600 : 400 }}>
            {isDueToday ? 'Due today' : isOverdue ? `Overdue — ${format(dueDateLocal, 'MMM d')}` : `Due ${format(dueDateLocal, 'EEEE, MMM d')}`}
          </Typography>
        </Box>
      )}

      {/* Scheduled time */}
      {task.scheduled_at && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <ScheduleRounded sx={{ fontSize: 14, color: tokens.gold[400] }} />
          <Typography sx={{ fontSize: '0.83rem', color: tokens.gold[400], fontWeight: 600 }}>
            Scheduled: {format(new Date(task.scheduled_at), 'EEEE, MMM d · h:mm a')}
          </Typography>
        </Box>
      )}

      {/* Estimated time */}
      {task.estimated_minutes && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <TimerRounded sx={{ fontSize: 14, color: tokens.text.muted }} />
          <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary }}>
            {task.estimated_minutes >= 60
              ? `${Math.floor(task.estimated_minutes / 60)}h ${task.estimated_minutes % 60 > 0 ? `${task.estimated_minutes % 60}m` : ''}`
              : `${task.estimated_minutes}m`} estimated
          </Typography>
        </Box>
      )}

      {/* Delay reason */}
      {task.status === 'delayed' && task.delay_reason && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, p: 1.5, borderRadius: '8px', bgcolor: alpha(tokens.status.warning, 0.06), border: `1px solid ${alpha(tokens.status.warning, 0.15)}` }}>
          <ScheduleRounded sx={{ fontSize: 14, color: tokens.status.warning }} />
          <Typography sx={{ fontSize: '0.83rem', color: tokens.status.warning }}>
            {task.delay_reason}
          </Typography>
        </Box>
      )}

      {/* Description */}
      {task.description && (
        <Box sx={{ p: 1.75, borderRadius: '8px', background: tokens.bg.overlay, border: `1px solid ${tokens.border.subtle}`, mb: 2.5 }}>
          <Typography sx={{ fontSize: '0.875rem', lineHeight: 1.65, color: tokens.text.secondary }}>
            {task.description}
          </Typography>
        </Box>
      )}

      {/* Tags */}
      {task.tags?.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 2.5 }}>
          {task.tags.map((t) => (
            <Chip key={t} label={`#${t}`} size="small" sx={{ bgcolor: tokens.bg.overlay, fontSize: '0.68rem' }} />
          ))}
        </Box>
      )}

      <Divider sx={{ mb: 2.5 }} />

      {/* Subtasks */}
      <Box sx={{ mb: 2.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <SubdirectoryArrowRightRounded sx={{ fontSize: 15, color: tokens.text.muted }} />
            <Typography sx={{ fontSize: '0.83rem', fontWeight: 600, color: tokens.text.primary }}>
              Subtasks
            </Typography>
            {subtasks.length > 0 && (
              <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted }}>
                {doneCount}/{subtasks.length}
              </Typography>
            )}
          </Box>
          <Box sx={{ display: 'flex', gap: 0.75 }}>
            <WiseTooltip content="AI: Break into subtasks">
              <IconButton
                size="small"
                onClick={handleBreakdown}
                disabled={isBreakingDown}
                sx={{ color: tokens.gold[400], '&:hover': { bgcolor: alpha(tokens.gold[400], 0.1) } }}
              >
                {isBreakingDown
                  ? <CircularProgress size={13} sx={{ color: tokens.gold[400] }} />
                  : <AutoAwesomeRounded sx={{ fontSize: 14 }} />
                }
              </IconButton>
            </WiseTooltip>
            <IconButton size="small" onClick={() => setAddingSubtask(true)} sx={{ color: tokens.text.muted }}>
              <AddRounded sx={{ fontSize: 14 }} />
            </IconButton>
          </Box>
        </Box>

        {/* Subtask progress */}
        {subtasks.length > 0 && (
          <SpringProgress value={subtaskPct} height={3} sx={{ mb: 1.25 }} />
        )}

        <AnimatedList>
          {subtasks.map((sub) => (
            <Box
              key={sub.id}
              sx={{
                display: 'flex', alignItems: 'center', gap: 1.25,
                py: 0.9, px: 1, borderRadius: '6px',
                '&:hover': { bgcolor: tokens.bg.overlay },
                cursor: 'pointer', transition: 'background 0.1s',
              }}
              onClick={() => toggleTask({ id: sub.id, currentStatus: sub.status })}
            >
              {sub.status === 'done'
                ? <CheckCircleOutlineRounded sx={{ fontSize: 15, color: tokens.status.success, flexShrink: 0 }} />
                : <RadioButtonUncheckedRounded sx={{ fontSize: 15, color: tokens.text.muted, flexShrink: 0 }} />
              }
              <Typography sx={{
                fontSize: '0.83rem',
                color: sub.status === 'done' ? tokens.text.muted : tokens.text.primary,
                textDecoration: sub.status === 'done' ? 'line-through' : 'none',
                flex: 1,
              }}>
                {sub.title}
              </Typography>
            </Box>
          ))}
        </AnimatedList>

        {/* Add subtask inline */}
        <AnimatePresence>
          {addingSubtask && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                <TextField
                  size="small"
                  placeholder="Subtask title…"
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddSubtask(); if (e.key === 'Escape') setAddingSubtask(false) }}
                  autoFocus
                  fullWidth
                  sx={{ '& .MuiOutlinedInput-root': { fontSize: '0.83rem' } }}
                />
                <Button size="small" variant="contained" onClick={handleAddSubtask} disabled={!newSubtask.trim()}>Add</Button>
                <Button size="small" variant="outlined" onClick={() => setAddingSubtask(false)}>Cancel</Button>
              </Box>
            </motion.div>
          )}
        </AnimatePresence>

        {subtasks.length === 0 && !addingSubtask && !isBreakingDown && (
          <Box sx={{ py: 1.5, textAlign: 'center', border: `1px dashed ${tokens.border.subtle}`, borderRadius: '8px', cursor: 'pointer' }} onClick={() => setAddingSubtask(true)}>
            <Typography variant="caption" sx={{ color: tokens.text.muted }}>
              No subtasks — add one or let WISE break it down ✦
            </Typography>
          </Box>
        )}
      </Box>

      <Divider sx={{ mb: 2 }} />

      {/* Action buttons */}
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
        <Button
          variant="contained"
          size="small"
          onClick={() => { toggleTask({ id: task.id, currentStatus: task.status }); onClose?.() }}
        >
          {task.status === 'done' ? 'Mark Incomplete' : 'Mark Complete'}
        </Button>

        {task.status !== 'in_progress' && task.status !== 'done' && (
          <Button
            variant="outlined"
            size="small"
            startIcon={<PlayArrowRounded sx={{ fontSize: 14 }} />}
            onClick={() => { moveTask({ id: task.id, status: 'in_progress' }); onClose?.() }}
            sx={{ color: tokens.gold[400], borderColor: alpha(tokens.gold[400], 0.4), '&:hover': { borderColor: tokens.gold[400], bgcolor: alpha(tokens.gold[400], 0.06) } }}
          >
            In Progress
          </Button>
        )}

        {task.status !== 'delayed' && task.status !== 'done' && (
          delaying ? (
            <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
              <TextField
                size="small" autoFocus
                placeholder="Reason…"
                value={delayReason}
                onChange={(e) => setDelayReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { delayTask({ id: task.id, reason: delayReason }); setDelaying(false); setDelayReason(''); onClose?.() }
                  if (e.key === 'Escape') { setDelaying(false); setDelayReason('') }
                }}
                sx={{ width: 150, '& .MuiOutlinedInput-root': { fontSize: '0.82rem' } }}
              />
              <Button size="small" variant="contained"
                onClick={() => { delayTask({ id: task.id, reason: delayReason }); setDelaying(false); setDelayReason(''); onClose?.() }}
                sx={{ bgcolor: tokens.status.warning, '&:hover': { bgcolor: alpha(tokens.status.warning, 0.85) }, fontSize: '0.72rem' }}
              >Delay</Button>
              <Button size="small" variant="outlined" onClick={() => { setDelaying(false); setDelayReason('') }} sx={{ fontSize: '0.72rem' }}>Cancel</Button>
            </Box>
          ) : (
            <Button
              variant="outlined"
              size="small"
              startIcon={<PauseCircleOutlineRounded sx={{ fontSize: 14 }} />}
              onClick={() => setDelaying(true)}
              sx={{ color: tokens.status.warning, borderColor: alpha(tokens.status.warning, 0.4), '&:hover': { borderColor: tokens.status.warning, bgcolor: alpha(tokens.status.warning, 0.06) } }}
            >
              Delay
            </Button>
          )
        )}

        <Button variant="outlined" size="small" onClick={() => onEdit?.(task)} startIcon={<EditRounded sx={{ fontSize: 14 }} />}>
          Edit
        </Button>
        <Button
          variant="outlined"
          size="small"
          color="error"
          onClick={handleDelete}
          startIcon={<DeleteRounded sx={{ fontSize: 14 }} />}
          sx={{ ml: 'auto' }}
        >
          Delete
        </Button>
      </Box>
    </Box>
  )
}
