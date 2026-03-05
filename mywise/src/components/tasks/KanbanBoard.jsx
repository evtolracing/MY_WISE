import { useState, useCallback } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCorners,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Box, Typography, Card, Chip, alpha, IconButton,
} from '@mui/material'
import {
  DragIndicatorRounded, FiberManualRecordRounded,
  CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
  AddRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'

const COLUMNS = [
  { id: 'todo',        label: 'To Do',       color: tokens.text.muted },
  { id: 'in_progress', label: 'In Progress',  color: tokens.gold[400] },
  { id: 'done',        label: 'Done',         color: tokens.status.success },
]

const PRIORITY_DOT = {
  urgent: tokens.status.error,
  high:   tokens.status.error,
  medium: tokens.status.warning,
  low:    tokens.text.muted,
}

// ─── Individual sortable task card ───────────────────────────────────────────
function TaskCard({ task, overlay = false }) {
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
    opacity: isDragging && !overlay ? 0.35 : 1,
  }

  return (
    <Box
      ref={setNodeRef}
      style={style}
      sx={{
        p: 1.75,
        borderRadius: '10px',
        background: overlay ? tokens.bg.overlay : tokens.bg.surface,
        border: `1px solid ${overlay ? tokens.border.default : tokens.border.subtle}`,
        boxShadow: overlay ? '0 12px 40px rgba(0,0,0,0.55)' : 'none',
        cursor: overlay ? 'grabbing' : 'default',
        transform: overlay ? 'rotate(1.5deg)' : undefined,
        transition: overlay ? 'none' : undefined,
        mb: 1,
        '&:hover': { borderColor: tokens.border.default },
        position: 'relative',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
        {/* Drag handle */}
        <Box
          {...attributes}
          {...listeners}
          sx={{
            cursor: 'grab',
            color: tokens.text.muted,
            mt: 0.15,
            flexShrink: 0,
            '&:hover': { color: tokens.text.secondary },
            touchAction: 'none',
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

          {(task.due_date || task.priority) && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.75 }}>
              {task.priority && (
                <FiberManualRecordRounded
                  sx={{ fontSize: 7, color: PRIORITY_DOT[task.priority] }}
                />
              )}
              {task.due_date && (
                <Typography variant="caption">
                  {new Date(task.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </Typography>
              )}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  )
}

// ─── Sortable column ─────────────────────────────────────────────────────────
function KanbanColumn({ column, tasks, onAddTask }) {
  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 260,
        maxWidth: 320,
        display: 'flex',
        flexDirection: 'column',
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: '12px',
        overflow: 'hidden',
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
            <TaskCard key={task.id} task={task} />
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

export default function KanbanBoard({ initialTasks = [], onTaskMove, onAddTask }) {
  const [tasks, setTasks] = useState(initialTasks)
  const [activeTask, setActiveTask] = useState(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const getColumnTasks = useCallback(
    (colId) => tasks.filter((t) => t.status === colId),
    [tasks]
  )

  function handleDragStart({ active }) {
    setActiveTask(tasks.find((t) => t.id === active.id) ?? null)
  }

  function handleDragOver({ active, over }) {
    if (!over) return
    const activeTask = tasks.find((t) => t.id === active.id)
    const overColumn = COLUMNS.find((c) => c.id === over.id)

    // Dropped over a column directly
    if (overColumn && activeTask?.status !== overColumn.id) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === active.id ? { ...t, status: overColumn.id } : t
        )
      )
    }
  }

  function handleDragEnd({ active, over }) {
    setActiveTask(null)
    if (!over) return

    const activeTask = tasks.find((t) => t.id === active.id)
    const overTask   = tasks.find((t) => t.id === over.id)

    if (overTask && activeTask?.status === overTask.status) {
      // Reorder within same column
      const colTasks = getColumnTasks(activeTask.status)
      const oldIdx   = colTasks.findIndex((t) => t.id === active.id)
      const newIdx   = colTasks.findIndex((t) => t.id === over.id)
      const reordered = arrayMove(colTasks, oldIdx, newIdx)

      setTasks((prev) => [
        ...prev.filter((t) => t.status !== activeTask.status),
        ...reordered,
      ])
    }

    onTaskMove?.(active.id, activeTask?.status)
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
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
          />
        ))}
      </Box>

      <DragOverlay dropAnimation={dropAnimation}>
        {activeTask ? <TaskCard task={activeTask} overlay /> : null}
      </DragOverlay>
    </DndContext>
  )
}
