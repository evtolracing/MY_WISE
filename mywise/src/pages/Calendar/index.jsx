import { useState, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSetAtom } from 'jotai'
import {
  Box, Typography, Button, IconButton, ToggleButton,
  ToggleButtonGroup, alpha, Tooltip, Popover, useMediaQuery, useTheme,
} from '@mui/material'
import {
  ChevronLeftRounded, ChevronRightRounded, TodayRounded,
  AddRounded, SyncRounded, CalendarViewMonthRounded,
  CalendarViewWeekRounded,
} from '@mui/icons-material'
import { format, addMonths, subMonths, addWeeks, subWeeks } from 'date-fns'
import { tokens } from '@/theme'
import { useEvents } from '@/hooks/useEvents'
import { useTasks } from '@/hooks/useTasks'
import {
  readLayers, writeLayers, feedItemRoute, FEED_KINDS,
} from '@/hooks/useCalendarFeed'
import CalendarLayers from '@/components/calendar/CalendarLayers'
import { MonthGrid, WeekGrid, EventDetail } from '@/components/calendar/CalendarGrid'
import AgendaList from '@/components/calendar/AgendaList'
import { selectedGoalAtom, selectedTaskAtom } from '@/store/atoms'
import EventForm from '@/components/calendar/EventForm'
import TaskDetail from '@/components/tasks/TaskDetail'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import { AgentPulse } from '@/components/common/SpringAnimations'
import { useConfirm } from '@/hooks/useConfirm'
import { useOpenOnArrival } from '@/hooks/useOpenOnArrival'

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
  const { confirm, dialog: confirmDialog } = useConfirm()
  const { deleteTask } = useTasks()
  const setSelectedTask = useSetAtom(selectedTaskAtom)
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
    rangeStart, rangeEnd,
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
  // "New Event" from the ⌘K box arrives as ?new=1; consumed once, then stripped.
  useOpenOnArrival('new', openCreate)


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

  /* Editing a task belongs on the Tasks page, where the form lives. Opening
     it here would mean a second copy of that form on top of the calendar. */
  const handleEditTask = useCallback((task) => {
    setTaskDrawerOpen(false)
    setTaskDrawerTaskId(null)
    setSelectedTask(task)
    navigate('/tasks')
  }, [navigate, setSelectedTask])

  const handleDeleteTask = useCallback((task) => {
    confirm({
      title: `Delete "${task.title}"?`,
      body: 'Its subtasks and notes go too. This cannot be undone.',
      onConfirm: () => {
        deleteTask(task.id)
        setTaskDrawerOpen(false)
        setTaskDrawerTaskId(null)
      },
    })
  }, [confirm, deleteTask])

  const handleDelete = (id) => {
    // Only allow deleting real calendar events (not tasks/goals projected onto the calendar)
    // A derived item's id is "<kind>-<source>-<date>", never an events row, so
    // deleting it would run against the events table and quietly do nothing.
    // Checked by shape rather than by listing prefixes: the old version named
    // task- and goal- by hand, and every kind added since — habits, path
    // steps, reviews — would have walked straight past it.
    const derived = typeof id === 'string' &&
      /^(task|goal|habit|path_step|mission|reminder|review|reading|rhythm|prayer)-/.test(id)
    if (derived) return

    const title = popoverEvent?.title
    setPopoverEvent(null)
    setPopoverAnchor(null)
    confirm({
      title: title ? `Delete "${title}"?` : 'Delete this event?',
      body: 'It is removed from your calendar for good.',
      onConfirm: () => deleteEvent(id),
    })
  }

  // Was `window.innerWidth > 768`, read once at render and never again — so
  // rotating a phone, or dragging a desktop window narrow, left the layout
  // convinced it was still the other thing. useMediaQuery subscribes.
  const theme = useTheme()
  const isPhone = useMediaQuery(theme.breakpoints.down('md'))
  const isDesktop = !isPhone

  return (
    <Box id="calendar-root" sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>

      {/* Header toolbar */}
      <Box sx={{
        px: { xs: 1.5, md: 3 }, py: { xs: 1.25, md: 1.75 }, flexShrink: 0,
        display: 'flex', alignItems: 'center', gap: { xs: 1, md: 2 },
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
        <Typography sx={{ fontFamily: '"Instrument Serif", serif',
                           fontSize: { xs: '1.05rem', md: '1.4rem' },
                           color: tokens.text.primary, flex: 1,
                           overflow: 'hidden', textOverflow: 'ellipsis',
                           whiteSpace: 'nowrap' }}>
          {headerTitle}
        </Typography>

        {/* Controls */}
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
          {/* View toggle */}
          <CalendarLayers layers={layers} onChange={changeLayers} counts={layerCounts} />

          <ToggleButtonGroup
            value={viewMode} exclusive onChange={(_, v) => v && setViewMode(v)} size="small"
            // Hidden on a phone: there is only the agenda there, and a toggle
            // between two things when one of them is unavailable is a control
            // that lies.
            sx={{
              display: { xs: 'none', md: 'inline-flex' },
              '& .MuiToggleButton-root': {
                border: `1px solid ${tokens.border.default}`,
                color: tokens.text.muted, px: 1.25,
                '&.Mui-selected': {
                  bgcolor: alpha(tokens.gold[400], 0.1), color: tokens.gold[400],
                },
              },
            }}
          >
            <ToggleButton value="month"><Tooltip title="Month"><CalendarViewMonthRounded sx={{ fontSize: 17 }} /></Tooltip></ToggleButton>
            <ToggleButton value="week"><Tooltip title="Week"><CalendarViewWeekRounded sx={{ fontSize: 17 }} /></Tooltip></ToggleButton>
          </ToggleButtonGroup>

          {/* Google sync — hidden on a phone, where the row has no room and
              this is not something anyone does on the move. It is still on the
              Integrations page. */}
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
          {/* On a phone the label is dropped and the icon carries it — the
              header has five controls and 390px, and "New Event" is the one
              whose meaning survives as a plus sign. */}
          <Button
            variant="contained" size="small"
            startIcon={<AddRounded sx={{ ml: { xs: 0.5, sm: 0 } }} />}
            onClick={() => openCreate()}
            aria-label="New event"
            sx={{
              minWidth: { xs: 44, sm: 'auto' },
              px: { xs: 0, sm: 1.5 },
              '& .MuiButton-startIcon': { mr: { xs: 0, sm: 0.75 } },
            }}
          >
            <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
              New Event
            </Box>
          </Button>
        </Box>
      </Box>

      {/* Calendar body.

          A phone gets the agenda list. Seven columns on a 390px screen is
          about 50px a day, which was tight with events alone and is not
          honest now that habits, path steps and readings are on here too. */}
      <Box sx={{ flex: 1, overflow: isPhone ? 'auto' : 'hidden',
                 display: 'flex', flexDirection: 'column' }}>
        {isPhone ? (
          <AgendaList
            items={events}
            onItemClick={handleEventClick}
            rangeStart={rangeStart}
            rangeEnd={rangeEnd}
          />
        ) : viewMode === 'month' ? (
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
      >
        {taskDrawerTaskId && (
          /* Both of these used to do nothing at all — onEdit was an empty
             function and onDelete only closed the drawer, so pressing Delete
             on a task here left the task exactly where it was, with no
             message and no confirmation. TaskDetail's contract is that the
             PARENT performs the action; the Tasks page does, and this page
             did not. */
          <TaskDetail
            taskId={taskDrawerTaskId}
            onEdit={handleEditTask}
            onDelete={handleDeleteTask}
            onClose={() => { setTaskDrawerOpen(false); setTaskDrawerTaskId(null) }}
          />
        )}
      </WiseDrawer>


      {confirmDialog}
    </Box>
  )
}
