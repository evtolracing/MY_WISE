import { useState, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSetAtom } from 'jotai'
import {
  Box, Typography, Button, IconButton, ToggleButton,
  ToggleButtonGroup, alpha, Tooltip, Popover,
} from '@mui/material'
import {
  ChevronLeftRounded, ChevronRightRounded, TodayRounded,
  AddRounded, SyncRounded, CalendarViewMonthRounded,
  CalendarViewWeekRounded,
} from '@mui/icons-material'
import { format, addMonths, subMonths, addWeeks, subWeeks } from 'date-fns'
import { tokens } from '@/theme'
import { useEvents } from '@/hooks/useEvents'
import {
  readLayers, writeLayers, feedItemRoute, FEED_KINDS,
} from '@/hooks/useCalendarFeed'
import CalendarLayers from '@/components/calendar/CalendarLayers'
import { MonthGrid, WeekGrid, EventDetail } from '@/components/calendar/CalendarGrid'
import { selectedGoalAtom } from '@/store/atoms'
import EventForm from '@/components/calendar/EventForm'
import TaskDetail from '@/components/tasks/TaskDetail'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import { AgentPulse } from '@/components/common/SpringAnimations'

export default function CalendarPage() {
  const navigate = useNavigate()
  const setSelectedGoal = useSetAtom(selectedGoalAtom)
  const lastClickedIdRef = useRef(null)

  // Remembered between visits: someone who turned habits off did not mean
  // "just for now".
  const [layers, setLayers] = useState(readLayers)
  const changeLayers = useCallback((next) => { setLayers(next); writeLayers(next) }, [])

  const [viewDate, setViewDate]       = useState(new Date())
  const [viewMode, setViewMode]       = useState('month')
  const [drawerOpen, setDrawerOpen]   = useState(false)
  const [editingEvent, setEditingEvent] = useState(null)
  const [initialSlot, setInitialSlot] = useState(null)

  // Popover for event detail
  const [popoverAnchor, setPopoverAnchor] = useState(null)
  const [popoverEvent, setPopoverEvent]   = useState(null)

  // Task detail drawer (opens on calendar without navigating away)
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false)
  const [taskDrawerTaskId, setTaskDrawerTaskId] = useState(null)
  const [taskDrawerTitle, setTaskDrawerTitle] = useState('')

  const {
    events,
    createEvent, updateEvent, deleteEvent,
    syncGoogle, isSyncing,
  } = useEvents(viewDate, viewMode, layers)

  // What each layer is contributing to the month on screen, so the toggle can
  // say "habits: 84" rather than leaving someone to guess what is crowding it.
  const layerCounts = useMemo(() => {
    const counts = {}
    for (const e of events) {
      if (FEED_KINDS[e._calType]) counts[e._calType] = (counts[e._calType] ?? 0) + 1
    }
    return counts
  }, [events])

  // Navigation
  const goBack = () => {
    if (viewMode === 'week') setViewDate((d) => subWeeks(d, 1))
    else setViewDate((d) => subMonths(d, 1))
  }
  const goForward = () => {
    if (viewMode === 'week') setViewDate((d) => addWeeks(d, 1))
    else setViewDate((d) => addMonths(d, 1))
  }
  const goToday = () => setViewDate(new Date())

  // Title display
  const headerTitle = viewMode === 'week'
    ? `${format(viewDate, 'MMM d')} – ${format(addWeeks(viewDate, 0), 'MMM d, yyyy')}`
    : format(viewDate, 'MMMM yyyy')

  const openCreate = (slot = null) => {
    setEditingEvent(null)
    setInitialSlot(slot)
    setPopoverAnchor(null)
    setPopoverEvent(null)
    setDrawerOpen(true)
  }

  const openEdit = (event) => {
    setEditingEvent(event)
    setInitialSlot(null)
    setPopoverAnchor(null)
    setPopoverEvent(null)
    setDrawerOpen(true)
  }

  const handleEventClick = useCallback((event) => {
    const isTask = event._calType === 'task'
    const isGoal = event._calType === 'goal'

    // A derived item — a habit, a path step, a review — is not editable here.
    // Second click takes you to the page that owns it, because a calendar
    // entry you cannot act on is just a notification.
    if (event._feed) {
      if (lastClickedIdRef.current === event.id) {
        lastClickedIdRef.current = null
        setPopoverEvent(null)
        setPopoverAnchor(null)
        const to = feedItemRoute(event)
        if (to) navigate(to)
        return
      }
      lastClickedIdRef.current = event.id
      setPopoverEvent(event)
      setPopoverAnchor(document.getElementById('calendar-root'))
      return
    }

    // Second click on same task/goal → open detail drawer
    if (lastClickedIdRef.current === event.id && (isTask || isGoal)) {
      lastClickedIdRef.current = null
      setPopoverEvent(null)
      setPopoverAnchor(null)

      if (isTask) {
        const taskId = event._sourceData?.id ?? event._sourceId
        setTaskDrawerTaskId(taskId)
        setTaskDrawerTitle(event.title)
        setTaskDrawerOpen(true)
      } else {
        setSelectedGoal(event._sourceData ?? { id: event._sourceId, title: event.title })
        navigate('/goals')
      }
      return
    }

    // First click → show popover
    lastClickedIdRef.current = event.id
    setPopoverEvent(event)
    setPopoverAnchor(document.getElementById('calendar-root'))
  }, [navigate, setSelectedGoal])

  // Open task/goal detail from popover button
  const handleOpenItem = useCallback((event) => {
    setPopoverEvent(null)
    setPopoverAnchor(null)
    lastClickedIdRef.current = null

    if (event._calType === 'task') {
      const taskId = event._sourceData?.id ?? event._sourceId
      setTaskDrawerTaskId(taskId)
      setTaskDrawerTitle(event.title)
      setTaskDrawerOpen(true)
    } else if (event._calType === 'goal') {
      setSelectedGoal(event._sourceData ?? { id: event._sourceId, title: event.title })
      navigate('/goals')
    } else {
      // Regular event — navigate to tasks page
      navigate('/tasks')
    }
  }, [navigate, setSelectedGoal])

  const handleSave = (data) => {
    if (editingEvent) updateEvent({ id: editingEvent.id, ...data })
    else createEvent(data)
    setDrawerOpen(false)
  }

  const handleDelete = (id) => {
    // Only allow deleting real calendar events (not tasks/goals projected onto the calendar)
    if (typeof id === 'string' && (id.startsWith('task-') || id.startsWith('goal-'))) return
    deleteEvent(id)
    setPopoverEvent(null)
    setPopoverAnchor(null)
  }

  const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768

  return (
    <Box id="calendar-root" sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>

      {/* Header toolbar */}
      <Box sx={{
        px: 3, py: 1.75, flexShrink: 0,
        display: 'flex', alignItems: 'center', gap: 2,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        background: `${tokens.bg.surface}CC`, backdropFilter: 'blur(12px)',
        flexWrap: 'wrap',
      }}>
        {/* Navigation */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <IconButton size="small" onClick={goBack}>
            <ChevronLeftRounded sx={{ fontSize: 20, color: tokens.text.secondary }} />
          </IconButton>
          <IconButton size="small" onClick={goForward}>
            <ChevronRightRounded sx={{ fontSize: 20, color: tokens.text.secondary }} />
          </IconButton>
          <Button size="small" variant="outlined" onClick={goToday} startIcon={<TodayRounded sx={{ fontSize: 14 }} />}
            sx={{ ml: 0.5, fontSize: '0.75rem', px: 1.25 }}>
            Today
          </Button>
        </Box>

        {/* Title */}
        <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '1.4rem', color: tokens.text.primary, flex: 1 }}>
          {headerTitle}
        </Typography>

        {/* Controls */}
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
          {/* View toggle */}
          <CalendarLayers layers={layers} onChange={changeLayers} counts={layerCounts} />

          <ToggleButtonGroup value={viewMode} exclusive onChange={(_, v) => v && setViewMode(v)} size="small"
            sx={{ '& .MuiToggleButton-root': { border: `1px solid ${tokens.border.default}`, color: tokens.text.muted, px: 1.25, '&.Mui-selected': { bgcolor: alpha(tokens.gold[400], 0.1), color: tokens.gold[400] } } }}>
            <ToggleButton value="month"><Tooltip title="Month"><CalendarViewMonthRounded sx={{ fontSize: 17 }} /></Tooltip></ToggleButton>
            <ToggleButton value="week"><Tooltip title="Week"><CalendarViewWeekRounded sx={{ fontSize: 17 }} /></Tooltip></ToggleButton>
          </ToggleButtonGroup>

          {/* Google sync */}
          <Tooltip title="Sync Google Calendar">
            <Button
              size="small" variant="outlined"
              onClick={() => syncGoogle('primary')}
              disabled={isSyncing}
              startIcon={isSyncing
                ? <AgentPulse status="running" size={8} />
                : <SyncRounded sx={{ fontSize: 15 }} />
              }
              sx={{ fontSize: '0.75rem', px: 1.5 }}
            >
              {isSyncing ? 'Syncing…' : 'Sync Google'}
            </Button>
          </Tooltip>

          {/* New event */}
          <Button variant="contained" size="small" startIcon={<AddRounded />} onClick={() => openCreate()}>
            New Event
          </Button>
        </Box>
      </Box>

      {/* Calendar grid */}
      <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {viewMode === 'month' ? (
          <MonthGrid
            viewDate={viewDate}
            events={events}
            onDayClick={(day) => openCreate(day)}
            onEventClick={handleEventClick}
          />
        ) : (
          <WeekGrid
            viewDate={viewDate}
            events={events}
            onSlotClick={(slot) => openCreate(slot)}
            onEventClick={handleEventClick}
          />
        )}
      </Box>

      {/* Event detail popover */}
      <Popover
        open={Boolean(popoverAnchor && popoverEvent)}
        anchorEl={popoverAnchor}
        onClose={() => { setPopoverAnchor(null); setPopoverEvent(null) }}
        anchorOrigin={{ vertical: 'center', horizontal: 'center' }}
        transformOrigin={{ vertical: 'center', horizontal: 'center' }}
        PaperProps={{
          sx: {
            bgcolor: tokens.bg.raised,
            border: `1px solid ${tokens.border.default}`,
            borderRadius: '12px',
            boxShadow: '0 16px 48px rgba(0,0,0,0.5)',
            p: 2.5,
          },
        }}
      >
        <EventDetail
          event={popoverEvent}
          onEdit={openEdit}
          onDelete={handleDelete}
          onOpenItem={handleOpenItem}
        />
      </Popover>

      {/* Create/Edit drawer */}
      <WiseDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingEvent ? 'Edit Event' : 'New Event'}
        side={isDesktop ? 'right' : 'bottom'}
        snapPoints={[0.7, 0.95]}
      >
        <EventForm
          event={editingEvent}
          initialDate={initialSlot}
          onSave={handleSave}
          onCancel={() => setDrawerOpen(false)}
        />
      </WiseDrawer>

      {/* Task detail drawer — opens on calendar without leaving the page */}
      <WiseDrawer
        open={taskDrawerOpen}
        onClose={() => { setTaskDrawerOpen(false); setTaskDrawerTaskId(null) }}
        title={taskDrawerTitle}
        side={isDesktop ? 'right' : 'bottom'}
        snapPoints={[0.6, 0.95]}
      >
        {taskDrawerTaskId && (
          <TaskDetail
            taskId={taskDrawerTaskId}
            onEdit={() => {}}
            onDelete={() => { setTaskDrawerOpen(false); setTaskDrawerTaskId(null) }}
            onClose={() => { setTaskDrawerOpen(false); setTaskDrawerTaskId(null) }}
          />
        )}
      </WiseDrawer>

    </Box>
  )
}
