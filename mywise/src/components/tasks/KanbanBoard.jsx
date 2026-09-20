import { useState, useCallback, useRef, useMemo } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCorners,
  pointerWithin,
  defaultDropAnimationSideEffects,
  useDroppable,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Box, Typography, Chip, alpha, IconButton,
} from '@mui/material'
import {
  DragIndicatorRounded, FiberManualRecordRounded,
  CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
  AddRounded, ScheduleRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import TaskActionsMenu from '@/components/tasks/TaskActionsMenu'
import { palette } from '@/lib/palette'

const COLUMNS = [
  { id: 'todo',        label: 'To Do',       color: tokens.text.muted },
  { id: 'in_progress', label: 'In Progress',  color: tokens.gold[400] },
  { id: 'delayed',     label: 'Delayed',      color: tokens.status.warning },
  { id: 'done',        label: 'Done',         color: tokens.status.success },
]

const PRIORITY_DOT = palette(() => ({
  urgent: tokens.status.error,
  high:   tokens.status.error,
  medium: tokens.status.warning,
  low:    tokens.text.muted,
}))

// ─── Pure visual card (used in DragOverlay — must NOT call useSortable) ──────
function TaskCardVisual({
  task, overlay = false, style, nodeRef, handleProps,
  onOpen, onEdit, onDelete,
}) {
  return (
    <Box
      ref={nodeRef}
      style={style}
      // The drag sensor has a 6px activation distance, so a plain click never
      // starts a drag and can safely open the task.
      onClick={overlay ? undefined : () => onOpen?.(task)}
      sx={{
        p: 1.75,
        borderRadius: '10px',
        background: overlay ? tokens.bg.overlay : tokens.bg.surface,
        border: `1px solid ${overlay ? tokens.border.default : tokens.border.subtle}`,
        boxShadow: overlay ? '0 12px 40px rgba(0,0,0,0.55)' : 'none',
        cursor: overlay ? 'grabbing' : 'pointer',
        transform: overlay ? 'rotate(1.5deg)' : undefined,
        mb: 1,
        '&:hover': { borderColor: tokens.border.default },
        // Reveal the ⋮ on hover so the card stays quiet at rest, but keep it
        // permanently visible on touch, where there is no hover to reveal it.
        '& .task-card-menu': { opacity: 0 },
        '&:hover .task-card-menu': { opacity: 1 },
        '@media (hover: none)': { '& .task-card-menu': { opacity: 1 } },
        position: 'relative',
        touchAction: 'none',
      }}
      {...handleProps}
    >
      {!overlay && (onEdit || onDelete) && (
        <Box
          className="task-card-menu"
          sx={{ position: 'absolute', top: 4, right: 4, transition: 'opacity 0.15s', zIndex: 1 }}
        >
          <TaskActionsMenu
            task={task}
            onOpen={onOpen}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </Box>
      )}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
        {/* Drag handle indicator */}
        <Box
          sx={{
            color: tokens.text.muted,
            mt: 0.15,
            flexShrink: 0,
          }}
        >
          <DragIndicatorRounded sx={{ fontSize: 14 }} />
        </Box>

        {/* Done toggle */}
        <Box sx={{ mt: 0.1, flexShrink: 0 }}>
          {task.status === 'done' ? (
            <CheckCircleOutlineRounded sx={{ fontSize: 15, color: tokens.status.success }} />
          ) : (
            <RadioButtonUncheckedRounded sx={{ fontSize: 15, color: tokens.text.muted }} />
          )}
        </Box>

        {/* Content */}
        <Box sx={{ flex: 1, overflow: 'hidden' }}>
          <Typography
            sx={{
              fontSize: '0.82rem',
              fontWeight: 500,
              color: task.status === 'done' ? tokens.text.muted : tokens.text.primary,
              textDecoration: task.status === 'done' ? 'line-through' : 'none',
              lineHeight: 1.35,
              mb: task.tags?.length ? 0.75 : 0,
            }}
          >
            {task.title}
          </Typography>

          {task.tags?.length > 0 && (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
              {task.tags.map((tag) => (
                <Chip key={tag} label={tag} size="small"
                  sx={{ height: 16, fontSize: '0.62rem', opacity: 0.7 }} />
              ))}
            </Box>
          )}

          {(task.due_date || task.priority || task.scheduled_at) && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.75 }}>
              {task.priority && (
                <FiberManualRecordRounded
                  sx={{ fontSize: 7, color: PRIORITY_DOT[task.priority] }}
                />
              )}
              {task.scheduled_at && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.3 }}>
                  <ScheduleRounded sx={{ fontSize: 10, color: tokens.gold[400] }} />
                  <Typography variant="caption" sx={{ color: tokens.gold[400], fontWeight: 600 }}>
                    {new Date(task.scheduled_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                  </Typography>
                </Box>
              )}
              {task.due_date && (
                <Typography variant="caption">
                  {new Date(task.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </Typography>
              )}
            </Box>
          )}

          {/* Delay reason tag */}
          {task.status === 'delayed' && task.delay_reason && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
              <ScheduleRounded sx={{ fontSize: 10, color: tokens.status.warning }} />
              <Typography sx={{ fontSize: '0.66rem', color: tokens.status.warning, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {task.delay_reason}
              </Typography>
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  )
}

// ─── Sortable task card (used inside columns) ───────────────────────────────
function TaskCard({ task, onOpen, onEdit, onDelete }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  }

  return (
    <TaskCardVisual
      task={task}
      nodeRef={setNodeRef}
      style={style}
      handleProps={{ ...attributes, ...listeners }}
      onOpen={onOpen}
      onEdit={onEdit}
      onDelete={onDelete}
    />
  )
}

// ─── Droppable column ─────────────────────────────────────────────────────────
function KanbanColumn({ column, tasks, onAddTask, onTaskOpen, onTaskEdit, onTaskDelete }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id })

  return (
    <Box
      ref={setNodeRef}
      sx={{
        flex: 1,
        minWidth: 260,
        maxWidth: 320,
        display: 'flex',
        flexDirection: 'column',
        background: isOver ? alpha(column.color, 0.04) : tokens.bg.surface,
        border: `1px solid ${isOver ? alpha(column.color, 0.35) : tokens.border.subtle}`,
        borderRadius: '12px',
        overflow: 'hidden',
        transition: 'background 0.15s, border-color 0.15s',
      }}
    >
      {/* Column header */}
      <Box
        sx={{
          px: 2,
          py: 1.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: `1px solid ${tokens.border.subtle}`,
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: column.color,
              boxShadow: `0 0 6px ${column.color}`,
            }}
          />
          <Typography sx={{ fontSize: '0.82rem', fontWeight: 600, color: tokens.text.primary }}>
            {column.label}
          </Typography>
          <Box
            sx={{
              px: 0.75,
              py: 0.1,
              borderRadius: '20px',
              background: alpha(column.color, 0.1),
              border: `1px solid ${alpha(column.color, 0.2)}`,
            }}
          >
            <Typography sx={{ fontSize: '0.68rem', color: column.color, fontWeight: 600 }}>
              {tasks.length}
            </Typography>
          </Box>
        </Box>
        <IconButton size="small" onClick={() => onAddTask?.(column.id)}>
          <AddRounded sx={{ fontSize: 14, color: tokens.text.muted }} />
        </IconButton>
      </Box>

      {/* Cards */}
      <Box sx={{ flex: 1, overflow: 'auto', p: 1.5, minHeight: 80 }}>
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              onOpen={onTaskOpen}
              onEdit={onTaskEdit}
              onDelete={onTaskDelete}
            />
          ))}
        </SortableContext>

        {tasks.length === 0 && (
          <Box
            sx={{
              py: 3,
              textAlign: 'center',
              border: `1px dashed ${tokens.border.subtle}`,
              borderRadius: '8px',
            }}
          >
            <Typography variant="caption">Drop tasks here</Typography>
          </Box>
        )}
      </Box>
    </Box>
  )
}

// ─── Main Kanban Board ────────────────────────────────────────────────────────
const dropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: '0.35' } },
  }),
}

// Custom collision: prefer pointerWithin (works great for nested containers),
// fall back to closestCorners for edge cases (e.g. fast drags)
function kanbanCollision(args) {
  const pointerHits = pointerWithin(args)
  if (pointerHits.length > 0) return pointerHits
  return closestCorners(args)
}

export default function KanbanBoard({
  initialTasks = [], onTaskMove, onAddTask,
  onTaskOpen, onTaskEdit, onTaskDelete,
}) {
  // Use external data directly — no internal copy.
  // Only maintain local overrides during an active drag to avoid flicker.
  const [dragOverrides, setDragOverrides] = useState(null) // Map<taskId, status> during drag
  const [activeTask, setActiveTask] = useState(null)
  const originalStatusRef = useRef(null)

  // Merge: apply any drag overrides on top of the external data
  const tasks = useMemo(() => {
    if (!dragOverrides) return initialTasks
    return initialTasks.map((t) =>
      dragOverrides.has(t.id) ? { ...t, status: dragOverrides.get(t.id) } : t
    )
  }, [initialTasks, dragOverrides])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const getColumnTasks = useCallback(
    (colId) => tasks.filter((t) => t.status === colId),
    [tasks]
  )

  // Resolve any over-target ID (column or task) to its column id
  const findColumnId = useCallback(
    (id) => {
      if (COLUMNS.some((c) => c.id === id)) return id
      const task = tasks.find((t) => t.id === id)
      return task?.status ?? null
    },
    [tasks]
  )

  function handleDragStart({ active }) {
    const task = tasks.find((t) => t.id === active.id) ?? null
    setActiveTask(task)
    originalStatusRef.current = task?.status ?? null
    // Start a fresh override map for this drag session
    setDragOverrides(new Map())
  }

  function handleDragOver({ active, over }) {
    if (!over) return
    const overColId = findColumnId(over.id)
    if (!overColId) return

    const currentTask = tasks.find((t) => t.id === active.id)
    if (currentTask && currentTask.status !== overColId) {
      setDragOverrides((prev) => {
        const next = new Map(prev)
        next.set(active.id, overColId)
        return next
      })
    }
  }

  function handleDragEnd({ active, over }) {
    const draggedOriginalStatus = originalStatusRef.current
    setActiveTask(null)
    originalStatusRef.current = null
    // Clear all drag overrides — let the external data take over
    setDragOverrides(null)

    if (!over) return

    const overColId = findColumnId(over.id)
    if (!overColId) return

    // Determine final status from the drag overrides
    const finalStatus = dragOverrides?.get(active.id) ?? overColId

    // Persist status change if column changed
    if (finalStatus !== draggedOriginalStatus) {
      onTaskMove?.(active.id, finalStatus)
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={kanbanCollision}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <Box sx={{ display: 'flex', gap: 2, height: '100%', overflow: 'auto', pb: 1 }}>
        {COLUMNS.map((col) => (
          <KanbanColumn
            key={col.id}
            column={col}
            tasks={getColumnTasks(col.id)}
            onAddTask={onAddTask}
            onTaskOpen={onTaskOpen}
            onTaskEdit={onTaskEdit}
            onTaskDelete={onTaskDelete}
          />
        ))}
      </Box>

      <DragOverlay dropAnimation={dropAnimation}>
        {activeTask ? <TaskCardVisual task={activeTask} overlay /> : null}
      </DragOverlay>
    </DndContext>
  )
}
