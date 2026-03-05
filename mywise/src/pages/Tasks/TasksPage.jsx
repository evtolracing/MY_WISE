import { useState, useCallback } from 'react'
import { useAtom } from 'jotai'
import {
  Box, Typography, Button, ToggleButton, ToggleButtonGroup,
  TextField, InputAdornment, Chip, alpha,
} from '@mui/material'
import {
  SearchRounded, AddRounded, ViewListRounded, ViewKanbanRounded,
  CalendarTodayRounded, CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
} from '@mui/icons-material'
import { format, isPast, isToday } from 'date-fns'
import { tokens } from '@/theme'
import {
  taskViewModeAtom, taskFiltersAtom, activeFilterCountAtom,
  selectedTaskAtom, taskDrawerOpenAtom,
} from '@/store/atoms'
import KanbanBoard from '@/components/tasks/KanbanBoard'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import AnimatedList from '@/components/common/AnimatedList'
import { VirtualList } from '@/components/common/VirtualList'
import { SpringProgress } from '@/components/common/SpringAnimations'
import { WiseTooltip } from '@/components/common/WiseTooltip'
import { useStaggerAnimation } from '@/lib/gsap'
import { toast } from '@/components/common/WiseToaster'

const MOCK_TASKS = [
  { id:'1',  title:'Finalize Q2 strategy deck',        status:'in_progress', priority:'urgent', area:'Work',     due_date:'2025-06-15', tags:['planning','q2'] },
  { id:'2',  title:'Morning workout routine',           status:'done',        priority:'medium', area:'Health',   due_date:null,         tags:['daily']         },
  { id:'3',  title:'Review agent configuration',        status:'todo',        priority:'high',   area:'Work',     due_date:'2025-06-18', tags:['ai','agents']   },
  { id:'4',  title:'Read Deep Work chapter 3',          status:'todo',        priority:'low',    area:'Learning', due_date:null,         tags:['books']         },
  { id:'5',  title:'Schedule dentist appointment',      status:'todo',        priority:'medium', area:'Health',   due_date:'2025-06-20', tags:[]                },
  { id:'6',  title:'Update monthly budget spreadsheet', status:'in_progress', priority:'medium', area:'Finance',  due_date:'2025-06-16', tags:['finance']       },
  { id:'7',  title:'Call Mom',                          status:'todo',        priority:'high',   area:'Family',   due_date:'2025-06-14', tags:[]                },
  { id:'8',  title:'Prepare WISE system prompt',        status:'done',        priority:'high',   area:'Work',     due_date:null,         tags:['ai']            },
  { id:'9',  title:'Meditate 20 minutes',               status:'todo',        priority:'low',    area:'Health',   due_date:null,         tags:['daily']         },
  { id:'10', title:'Write weekly journal entry',        status:'todo',        priority:'medium', area:'Learning', due_date:'2025-06-16', tags:['journal']       },
]

const PRIORITY_CONFIG = {
  urgent: { color: tokens.status.error,   label: 'Urgent' },
  high:   { color: '#FF8C42',             label: 'High'   },
  medium: { color: tokens.status.warning, label: 'Medium' },
  low:    { color: tokens.text.muted,     label: 'Low'    },
}

function TaskRow({ task, onSelect }) {
  const isOverdue  = task.due_date && isPast(new Date(task.due_date)) && task.status !== 'done'
  const isDueToday = task.due_date && isToday(new Date(task.due_date))
  const pc = PRIORITY_CONFIG[task.priority]

  return (
    <Box onClick={() => onSelect(task)} sx={{
      display: 'flex', alignItems: 'center', gap: 1.5,
      px: 2, py: 1.5, borderBottom: `1px solid ${tokens.border.subtle}`,
      cursor: 'pointer', transition: 'background 0.12s',
      '&:hover': { background: alpha(tokens.gold[400], 0.03) },
      '&:last-child': { borderBottom: 'none' },
    }}>
      <WiseTooltip content={task.status === 'done' ? 'Mark incomplete' : 'Mark complete'}>
        <Box sx={{ flexShrink: 0 }}>
          {task.status === 'done'
            ? <CheckCircleOutlineRounded sx={{ fontSize: 18, color: tokens.status.success }} />
            : <RadioButtonUncheckedRounded sx={{ fontSize: 18, color: tokens.text.muted }} />
          }
        </Box>
      </WiseTooltip>
      <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: pc.color, flexShrink: 0 }} />
      <Typography sx={{
        flex: 1, fontSize: '0.875rem',
        color: task.status === 'done' ? tokens.text.muted : tokens.text.primary,
        textDecoration: task.status === 'done' ? 'line-through' : 'none',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>
        {task.title}
      </Typography>
      <Box sx={{ display: { xs: 'none', sm: 'flex' }, gap: 0.5 }}>
        {task.tags?.slice(0, 2).map((tag) => (
          <Chip key={tag} label={tag} size="small" sx={{ height: 18, fontSize: '0.62rem', opacity: 0.6 }} />
        ))}
      </Box>
      <Chip label={task.area} size="small" sx={{ height: 20, fontSize: '0.68rem', flexShrink: 0, display: { xs: 'none', md: 'flex' } }} />
      {task.due_date && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0, minWidth: 72 }}>
          <CalendarTodayRounded sx={{ fontSize: 11, color: isOverdue ? tokens.status.error : isDueToday ? tokens.status.warning : tokens.text.muted }} />
          <Typography sx={{ fontSize: '0.72rem', fontWeight: isOverdue || isDueToday ? 600 : 400, color: isOverdue ? tokens.status.error : isDueToday ? tokens.status.warning : tokens.text.muted }}>
            {isToday(new Date(task.due_date)) ? 'Today' : format(new Date(task.due_date), 'MMM d')}
          </Typography>
        </Box>
      )}
    </Box>
  )
}

function TaskDetail({ task, onClose }) {
  if (!task) return null
  const pc = PRIORITY_CONFIG[task.priority]
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
        <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: pc.color }} />
        <Chip label={task.priority} size="small" sx={{ bgcolor: alpha(pc.color, 0.12), color: pc.color, fontWeight: 600, border: 'none', fontSize: '0.72rem' }} />
        <Chip label={task.area} size="small" />
        {task.status === 'done' && <Chip label="Completed" size="small" sx={{ bgcolor: alpha(tokens.status.success, 0.1), color: tokens.status.success, border: 'none' }} />}
      </Box>
      {task.due_date && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <CalendarTodayRounded sx={{ fontSize: 15, color: tokens.text.muted }} />
          <Typography variant="body2">Due {format(new Date(task.due_date), 'EEEE, MMMM d, yyyy')}</Typography>
        </Box>
      )}
      {task.tags?.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2 }}>
          {task.tags.map((t) => <Chip key={t} label={`#${t}`} size="small" sx={{ bgcolor: tokens.bg.overlay }} />)}
        </Box>
      )}
      <Box sx={{ p: 2, borderRadius: '8px', background: tokens.bg.overlay, border: `1px solid ${tokens.border.subtle}`, mb: 2.5, minHeight: 80 }}>
        <Typography variant="body2" sx={{ color: tokens.text.muted }}>No description yet. Click to add notes, sub-tasks, or context.</Typography>
      </Box>
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
        <Button variant="contained" size="small" onClick={() => { toast.success('Task marked complete!'); onClose() }}>Mark Complete</Button>
        <Button variant="outlined" size="small">Edit</Button>
        <Button variant="outlined" size="small" color="error">Delete</Button>
      </Box>
    </Box>
  )
}

export default function TasksPage() {
  const [viewMode, setViewMode] = useAtom(taskViewModeAtom)
  const [filters, setFilters]   = useAtom(taskFiltersAtom)
  const [activeFilterCount]     = useAtom(activeFilterCountAtom)
  const [selectedTask, setSelectedTask] = useAtom(selectedTaskAtom)
  const [drawerOpen, setDrawerOpen]     = useAtom(taskDrawerOpenAtom)
  const containerRef = useStaggerAnimation()
  const [tasks, setTasks] = useState(MOCK_TASKS)

  const filteredTasks = tasks.filter((t) => {
    if (filters.status   && t.status   !== filters.status)   return false
    if (filters.priority && t.priority !== filters.priority) return false
    if (filters.search   && !t.title.toLowerCase().includes(filters.search.toLowerCase())) return false
    return true
  })

  const stats = {
    total:  tasks.length,
    done:   tasks.filter((t) => t.status === 'done').length,
    urgent: tasks.filter((t) => t.priority === 'urgent' && t.status !== 'done').length,
  }

  const handleSelect = useCallback((task) => { setSelectedTask(task); setDrawerOpen(true) }, [])

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1200, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>Tasks</Typography>
          <Box sx={{ display: 'flex', gap: 2, mt: 0.75 }}>
            <Typography sx={{ fontSize: '0.82rem', color: tokens.text.muted }}>{stats.total} total</Typography>
            <Typography sx={{ fontSize: '0.82rem', color: tokens.status.success, fontWeight: 500 }}>{stats.done} done</Typography>
            {stats.urgent > 0 && <Typography sx={{ fontSize: '0.82rem', color: tokens.status.error, fontWeight: 600 }}>{stats.urgent} urgent</Typography>}
          </Box>
        </Box>
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
          <ToggleButtonGroup value={viewMode} exclusive onChange={(_, v) => v && setViewMode(v)} size="small"
            sx={{ '& .MuiToggleButton-root': { border: `1px solid ${tokens.border.default}`, color: tokens.text.muted, px: 1.5, '&.Mui-selected': { bgcolor: alpha(tokens.gold[400], 0.1), color: tokens.gold[400] } } }}>
            <ToggleButton value="list"><ViewListRounded sx={{ fontSize: 18 }} /></ToggleButton>
            <ToggleButton value="kanban"><ViewKanbanRounded sx={{ fontSize: 18 }} /></ToggleButton>
          </ToggleButtonGroup>
          <Button variant="contained" startIcon={<AddRounded />} size="small" onClick={() => toast.wise('Task creation — Stage 3!')}>New Task</Button>
        </Box>
      </Box>

      <Box sx={{ mb: 3 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.75 }}>
          <Typography variant="caption">Completion rate</Typography>
          <Typography variant="caption" sx={{ color: tokens.gold[400], fontWeight: 600 }}>{Math.round((stats.done / stats.total) * 100)}%</Typography>
        </Box>
        <SpringProgress value={(stats.done / stats.total) * 100} height={5} />
      </Box>

      <Box sx={{ display: 'flex', gap: 1.5, mb: 2.5, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField placeholder="Search tasks…" size="small" value={filters.search} onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} sx={{ minWidth: 220 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded sx={{ fontSize: 16, color: tokens.text.muted }} /></InputAdornment> }} />
        {['todo','in_progress','done'].map((s) => (
          <Chip key={s} label={{ todo:'To Do', in_progress:'In Progress', done:'Done' }[s]} size="small"
            onClick={() => setFilters((f) => ({ ...f, status: f.status === s ? null : s }))}
            sx={{ cursor:'pointer', bgcolor: filters.status === s ? alpha(tokens.gold[400], 0.15) : tokens.bg.overlay, border: `1px solid ${filters.status === s ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`, color: filters.status === s ? tokens.gold[400] : tokens.text.secondary, fontWeight: filters.status === s ? 600 : 400 }} />
        ))}
        {activeFilterCount > 0 && <Chip label="Clear" size="small" onClick={() => setFilters({ status:null, priority:null, lifeArea:null, search:'' })} sx={{ cursor:'pointer', color: tokens.status.error, bgcolor: alpha(tokens.status.error, 0.1), border:'none' }} />}
      </Box>

      <Box sx={{ borderRadius:'12px', border:`1px solid ${tokens.border.subtle}`, overflow:'hidden', background: tokens.bg.surface }}>
        {viewMode === 'list' ? (
          filteredTasks.length > 50 ? (
            <VirtualList items={filteredTasks} height={600}>{(task) => <TaskRow task={task} onSelect={handleSelect} />}</VirtualList>
          ) : (
            <AnimatedList>{filteredTasks.map((task) => <TaskRow key={task.id} task={task} onSelect={handleSelect} />)}</AnimatedList>
          )
        ) : (
          <Box sx={{ p: 2, height: 600 }}>
            <KanbanBoard initialTasks={filteredTasks}
              onTaskMove={(id, status) => { setTasks((p) => p.map((t) => t.id === id ? { ...t, status } : t)); toast.success('Task moved') }}
              onAddTask={(col) => toast.wise(`Add to ${col} — Stage 3!`)} />
          </Box>
        )}
      </Box>

      <WiseDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)}
        title={selectedTask?.title}
        subtitle={`${selectedTask?.area} · ${selectedTask?.priority} priority`}
        side={typeof window !== 'undefined' && window.innerWidth > 768 ? 'right' : 'bottom'}
        snapPoints={[0.6, 0.92]}>
        <TaskDetail task={selectedTask} onClose={() => setDrawerOpen(false)} />
      </WiseDrawer>
    </Box>
  )
}
