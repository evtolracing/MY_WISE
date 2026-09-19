import { useMemo } from 'react'
import { Box, Typography, alpha, Chip, Button } from '@mui/material'
import {
  startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isSameDay, isToday,
  format, parseISO, getHours, getMinutes, differenceInMinutes,
  startOfDay, addMinutes,
} from 'date-fns'
import { OpenInNewRounded } from '@mui/icons-material'
import { tokens } from '@/theme'

const HOUR_HEIGHT = 56  // px per hour in week view
const DAY_LABELS  = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const HOURS       = Array.from({ length: 24 }, (_, i) => i)

// ─── Month Grid ───────────────────────────────────────────────────────────────
export function MonthGrid({ viewDate, events, onDayClick, onEventClick }) {
  const days = useMemo(() => {
    const monthStart = startOfMonth(viewDate)
    const monthEnd   = endOfMonth(viewDate)
    const gridStart  = startOfWeek(monthStart, { weekStartsOn: 1 })
    const gridEnd    = endOfWeek(monthEnd,      { weekStartsOn: 1 })
    return eachDayOfInterval({ start: gridStart, end: gridEnd })
  }, [viewDate])

  const eventsByDay = useMemo(() => {
    const map = {}
    events.forEach((ev) => {
      const key = format(parseISO(ev.start_at), 'yyyy-MM-dd')
      if (!map[key]) map[key] = []
      map[key].push(ev)
    })
    return map
  }, [events])

  return (
    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Day headers */}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: `1px solid ${tokens.border.subtle}` }}>
        {DAY_LABELS.map((d) => (
          <Box key={d} sx={{ py: 1, textAlign: 'center', borderRight: `1px solid ${tokens.border.subtle}`, '&:last-child': { borderRight: 'none' } }}>
            <Typography sx={{ fontSize: '0.72rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {d}
            </Typography>
          </Box>
        ))}
      </Box>

      {/* Day cells */}
      <Box sx={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gridTemplateRows: `repeat(${days.length / 7}, 1fr)`, overflow: 'auto' }}>
        {days.map((day, _i) => {
          const key      = format(day, 'yyyy-MM-dd')
          const dayEvents = eventsByDay[key] ?? []
          const isCurrentMonth = isSameMonth(day, viewDate)
          const today    = isToday(day)

          return (
            <Box
              key={key}
              onClick={() => onDayClick?.(day)}
              sx={{
                minHeight: 100, p: 0.75,
                borderRight:  `1px solid ${tokens.border.subtle}`,
                borderBottom: `1px solid ${tokens.border.subtle}`,
                '&:nth-of-type(7n)': { borderRight: 'none' },
                cursor: 'pointer',
                background: today ? alpha(tokens.gold[400], 0.03) : 'transparent',
                transition: 'background 0.1s',
                '&:hover': { background: alpha(tokens.gold[400], 0.04) },
              }}
            >
              {/* Day number */}
              <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 0.5 }}>
                <Box sx={{
                  width: 24, height: 24, borderRadius: '50%',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: today ? tokens.gold[400] : 'transparent',
                }}>
                  <Typography sx={{
                    fontSize: '0.75rem',
                    fontWeight: today ? 700 : 400,
                    color: today ? '#0D0D0D' : isCurrentMonth ? tokens.text.primary : tokens.text.muted,
                  }}>
                    {format(day, 'd')}
                  </Typography>
                </Box>
              </Box>

              {/* Events */}
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.3 }}>
                {dayEvents.slice(0, 3).map((ev) => (
                  <EventPill key={ev.id} event={ev} onClick={(e) => { e.stopPropagation(); onEventClick?.(ev) }} compact />
                ))}
                {dayEvents.length > 3 && (
                  <Typography sx={{ fontSize: '0.65rem', color: tokens.text.muted, pl: 0.5 }}>
                    +{dayEvents.length - 3} more
                  </Typography>
                )}
              </Box>
            </Box>
          )
        })}
      </Box>
    </Box>
  )
}

// ─── Week Grid ────────────────────────────────────────────────────────────────
export function WeekGrid({ viewDate, events, onSlotClick, onEventClick }) {
  const days = useMemo(() => {
    const start = startOfWeek(viewDate, { weekStartsOn: 1 })
    const end   = endOfWeek(viewDate,   { weekStartsOn: 1 })
    return eachDayOfInterval({ start, end })
  }, [viewDate])

  return (
    <Box sx={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
      {/* Day headers */}
      <Box sx={{ display: 'grid', gridTemplateColumns: '52px repeat(7, 1fr)', position: 'sticky', top: 0, zIndex: 2, background: tokens.bg.surface, borderBottom: `1px solid ${tokens.border.default}` }}>
        <Box /> {/* time gutter */}
        {days.map((day) => (
          <Box key={day.toISOString()} sx={{ py: 1.25, textAlign: 'center', borderLeft: `1px solid ${tokens.border.subtle}` }}>
            <Typography sx={{ fontSize: '0.68rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              {format(day, 'EEE')}
            </Typography>
            <Box sx={{
              width: 28, height: 28, borderRadius: '50%', mx: 'auto', mt: 0.25,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: isToday(day) ? tokens.gold[400] : 'transparent',
            }}>
              <Typography sx={{ fontSize: '0.85rem', fontWeight: isToday(day) ? 700 : 400, color: isToday(day) ? '#0D0D0D' : tokens.text.primary }}>
                {format(day, 'd')}
              </Typography>
            </Box>
          </Box>
        ))}
      </Box>

      {/* All-day / task / goal row */}
      <Box sx={{ display: 'grid', gridTemplateColumns: '52px repeat(7, 1fr)', borderBottom: `1px solid ${tokens.border.default}` }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', pr: 1 }}>
          <Typography sx={{ fontSize: '0.6rem', color: tokens.text.muted }}>all-day</Typography>
        </Box>
        {days.map((day) => {
          const dayAllDay = events.filter((ev) => ev.all_day && isSameDay(parseISO(ev.start_at), day))
          return (
            <Box key={`ad-${day.toISOString()}`} sx={{ borderLeft: `1px solid ${tokens.border.subtle}`, px: 0.5, py: 0.4, minHeight: 28, display: 'flex', flexDirection: 'column', gap: 0.3 }}>
              {dayAllDay.slice(0, 3).map((ev) => (
                <EventPill key={ev.id} event={ev} onClick={(e) => { e.stopPropagation(); onEventClick?.(ev) }} compact />
              ))}
              {dayAllDay.length > 3 && (
                <Typography sx={{ fontSize: '0.6rem', color: tokens.text.muted }}>+{dayAllDay.length - 3} more</Typography>
              )}
            </Box>
          )
        })}
      </Box>

      {/* Time grid */}
      <Box sx={{ display: 'grid', gridTemplateColumns: '52px repeat(7, 1fr)', flex: 1 }}>
        {/* Hour labels */}
        <Box>
          {HOURS.map((h) => (
            <Box key={h} sx={{ height: HOUR_HEIGHT, display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-end', pr: 1, pt: 0.5 }}>
              <Typography sx={{ fontSize: '0.65rem', color: tokens.text.muted, lineHeight: 1 }}>
                {h === 0 ? '' : `${h}:00`}
              </Typography>
            </Box>
          ))}
        </Box>

        {/* Day columns */}
        {days.map((day) => {
          const dayEvents = events.filter((ev) => isSameDay(parseISO(ev.start_at), day) && !ev.all_day)

          return (
            <Box
              key={day.toISOString()}
              sx={{ borderLeft: `1px solid ${tokens.border.subtle}`, position: 'relative', height: HOUR_HEIGHT * 24 }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const y    = e.clientY - rect.top
                const hour = Math.floor(y / HOUR_HEIGHT)
                const mins = Math.floor((y % HOUR_HEIGHT) / (HOUR_HEIGHT / 4)) * 15
                const slot = addMinutes(startOfDay(day), hour * 60 + mins)
                onSlotClick?.(slot)
              }}
            >
              {/* Hour lines */}
              {HOURS.map((h) => (
                <Box key={h} sx={{ position: 'absolute', top: h * HOUR_HEIGHT, left: 0, right: 0, borderTop: `1px solid ${tokens.border.subtle}`, opacity: 0.4 }} />
              ))}

              {/* Current time line */}
              {isToday(day) && (
                <Box sx={{
                  position: 'absolute', left: 0, right: 0, zIndex: 3,
                  top: (getHours(new Date()) * 60 + getMinutes(new Date())) / 60 * HOUR_HEIGHT,
                  borderTop: `2px solid ${tokens.gold[400]}`,
                  '&::before': { content: '""', position: 'absolute', left: -4, top: -5, width: 8, height: 8, borderRadius: '50%', bgcolor: tokens.gold[400] },
                }} />
              )}

              {/* Events */}
              {dayEvents.map((ev) => {
                const start = parseISO(ev.start_at)
                const end   = parseISO(ev.end_at)
                const top   = (getHours(start) * 60 + getMinutes(start)) / 60 * HOUR_HEIGHT
                const height = Math.max(differenceInMinutes(end, start) / 60 * HOUR_HEIGHT, 20)

                return (
                  <Box
                    key={ev.id}
                    onClick={(e) => { e.stopPropagation(); onEventClick?.(ev) }}
                    sx={{
                      position: 'absolute', left: 2, right: 2, zIndex: 2,
                      top, height,
                      borderRadius: '6px',
                      background: alpha(ev.color ?? tokens.gold[400], 0.18),
                      borderLeft: `3px solid ${ev.color ?? tokens.gold[400]}`,
                      px: 0.75, py: 0.4,
                      cursor: 'pointer', overflow: 'hidden',
                      '&:hover': { background: alpha(ev.color ?? tokens.gold[400], 0.28) },
                      transition: 'background 0.12s',
                    }}
                  >
                    <Typography sx={{ fontSize: '0.72rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ev.title}
                    </Typography>
                    {height > 28 && (
                      <Typography sx={{ fontSize: '0.65rem', color: tokens.text.muted }}>
                        {format(start, 'h:mm a')}
                      </Typography>
                    )}
                  </Box>
                )
              })}
            </Box>
          )
        })}
      </Box>
    </Box>
  )
}

// ─── Event pill (used in month view) ─────────────────────────────────────────
export function EventPill({ event, onClick }) {
  const color = event.color ?? tokens.gold[400]
  const isTask = event._calType === 'task'
  const isGoal = event._calType === 'goal'
  // Derived from a habit, a path step, a review… rather than stored as an
  // event. See useCalendarFeed.
  const isFeed = Boolean(event._feed)
  const icon   = event._icon ?? null
  const struck = (isTask && event.status === 'done') || (isFeed && event._done)

  return (
    <Box
      onClick={onClick}
      sx={{
        px: 0.75, py: 0.2, borderRadius: '4px',
        background: alpha(color, 0.15),
        borderLeft: `2px solid ${color}`,
        cursor: 'pointer', overflow: 'hidden',
        transition: 'background 0.1s',
        '&:hover': { background: alpha(color, 0.25) },
        // Faded once it is done, whether that is a ticked task or a habit
        // logged for the day.
        ...(struck && { opacity: 0.55 }),
        // Dashed border for goals
        ...(isGoal && { borderLeftStyle: 'dashed' }),
        // A dotted edge for something offered rather than scheduled — a "three
        // times a week" habit with no days chosen. It must not look like an
        // appointment, because it is not one, and showing it as one would mean
        // showing someone failing to keep a commitment they never made.
        ...(isFeed && event._flexible && { borderLeftStyle: 'dotted' }),
      }}
    >
      <Typography sx={{ fontSize: '0.68rem', fontWeight: 500, color: tokens.text.primary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {icon && <Box component="span" sx={{ mr: 0.3 }}>{icon}</Box>}
        {!event.all_day && !isTask && !isGoal && <Box component="span" sx={{ color, mr: 0.4 }}>{format(parseISO(event.start_at), 'H:mm')}</Box>}
        {isTask && !event.all_day && <Box component="span" sx={{ color, mr: 0.4 }}>{format(parseISO(event.start_at), 'H:mm')}</Box>}
        <Box component="span" sx={struck ? { textDecoration: 'line-through' } : undefined}>
          {event.title}
        </Box>
      </Typography>
    </Box>
  )
}

// ─── Event detail popover content ────────────────────────────────────────────
const FEED_LABEL = {
  habit:     '⚡ Habit',
  path_step: '🕊 Path',
  mission:   '✦ Mission',
  reminder:  '🔔 Reminder',
  review:    '🔁 Review',
  reading:   '📖 Reading plan',
  rhythm:    '🕯 Rhythm',
  prayer:    '🙏 Prayer list',
}

export function EventDetail({ event, onEdit, onDelete, onOpenItem }) {
  if (!event) return null
  const color = event.color ?? tokens.gold[400]
  const isTask = event._calType === 'task'
  const isGoal = event._calType === 'goal'
  const isFeed = Boolean(event._feed)

  // `isEvent` used to mean "not a task and not a goal", which was fine while
  // those were the only two derived kinds. It is not fine now: a habit would
  // have fallen through to here and been offered an Edit and a DELETE, and
  // that delete runs against the events table — so it would have quietly
  // deleted nothing while telling the person it had worked.
  const isEvent = !isTask && !isGoal && !isFeed

  const start = parseISO(event.start_at)
  const end   = parseISO(event.end_at)

  return (
    <Box sx={{ minWidth: 280, maxWidth: 360 }}>
      {/* Color bar */}
      <Box sx={{ height: 4, background: `linear-gradient(90deg, ${color}, ${alpha(color, 0.3)})`, borderRadius: '2px', mb: 2 }} />

      {/* Type badge */}
      {(isTask || isGoal || isFeed) && (
        <Box sx={{ mb: 1 }}>
          <Box component="span" sx={{
            fontSize: '0.65rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em',
            px: 0.75, py: 0.25, borderRadius: '4px',
            background: alpha(color, 0.15), color,
          }}>
            {isFeed
              ? FEED_LABEL[event._calType] ?? event._calType
              : isTask ? `☑️ Task · ${event.priority ?? 'medium'}` : '🎯 Goal'}
          </Box>
          {event._done && (
            <Box component="span" sx={{
              ml: 0.75, fontSize: '0.65rem', fontWeight: 700, textTransform: 'uppercase',
              letterSpacing: '0.06em', px: 0.75, py: 0.25, borderRadius: '4px',
              background: alpha('#3EBA7C', 0.15), color: '#3EBA7C',
            }}>
              done
            </Box>
          )}
        </Box>
      )}

      <Typography sx={{ fontSize: '1rem', fontWeight: 600, color: tokens.text.primary, mb: 1, lineHeight: 1.3 }}>
        {event.title}
      </Typography>

      {/* Time / Date */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Box sx={{ width: 14, display: 'flex', justifyContent: 'center' }}>
          <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }} />
        </Box>
        <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary }}>
          {event.all_day
            ? format(start, 'EEEE, MMMM d')
            : `${format(start, 'EEE, MMM d · h:mm a')} – ${format(end, 'h:mm a')}`
          }
        </Typography>
      </Box>

      {/* Task status */}
      {isTask && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.75, pl: 3 }}>
          <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary }}>
            Status: <Box component="span" sx={{ fontWeight: 600, color: event.status === 'done' ? '#3EBA7C' : tokens.text.primary }}>{event.status}</Box>
          </Typography>
        </Box>
      )}

      {/* Goal progress */}
      {isGoal && event.progress != null && (
        <Box sx={{ pl: 3, mb: 1 }}>
          <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, mb: 0.5 }}>
            Progress: {event.progress}%
          </Typography>
          <Box sx={{ height: 4, borderRadius: 2, bgcolor: alpha(color, 0.15), overflow: 'hidden' }}>
            <Box sx={{ height: '100%', width: `${event.progress}%`, bgcolor: color, borderRadius: 2, transition: 'width 0.3s' }} />
          </Box>
        </Box>
      )}

      {/* What it is, in a line — the reading for the day, the passage a mission
          hangs on, how many times a habit is meant to happen. */}
      {isFeed && event._subtitle && (
        <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary, pl: 3, mb: 0.75 }}>
          {event._subtitle}
        </Typography>
      )}

      {isFeed && event._flexible && (
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, pl: 3, mb: 0.75,
                          lineHeight: 1.6 }}>
          {/* Said out loud so a dotted edge is never a mystery. */}
          Any day this week — no particular days were chosen for it.
        </Typography>
      )}

      {isFeed && (
        <Box sx={{ display: 'flex', gap: 1, mt: 2, alignItems: 'center' }}>
          <Box
            onClick={() => onOpenItem?.(event)}
            sx={{ fontSize: '0.78rem', color: tokens.gold[400], cursor: 'pointer',
                  fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}
          >
            Open
          </Box>
          <Typography sx={{ fontSize: '0.74rem', color: tokens.text.muted }}>
            {/* No Edit, no Delete. This is a view of something that lives
                elsewhere, and pretending otherwise is how you get a delete
                button that deletes nothing. */}
            lives on its own page
          </Typography>
        </Box>
      )}

      {/* Life area */}
      {event._lifeArea && (
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, pl: 3, mb: 0.5 }}>
          {event._lifeArea.icon ?? '📁'} {event._lifeArea.name}
        </Typography>
      )}

      {/* Location (events only) */}
      {isEvent && event.location && (
        <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary, mb: 0.75, pl: 3 }}>
          📍 {event.location}
        </Typography>
      )}

      {/* Meeting link (events only) */}
      {isEvent && event.meeting_url && (
        <Box sx={{ pl: 3, mb: 0.75 }}>
          <Typography
            component="a" href={event.meeting_url} target="_blank" rel="noreferrer"
            sx={{ fontSize: '0.83rem', color: tokens.ice[400], textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
          >
            🎥 Join meeting
          </Typography>
        </Box>
      )}

      {/* Source badge */}
      {event.source === 'google' && (
        <Chip label="Google Calendar" size="small" sx={{ mt: 1, height: 18, fontSize: '0.65rem', bgcolor: alpha(tokens.ice[400], 0.1), color: tokens.ice[400], border: 'none' }} />
      )}

      {/* Description (events only) */}
      {isEvent && event.description && (
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, mt: 1.5, pl: 0, lineHeight: 1.6 }}>
          {event.description}
        </Typography>
      )}

      {/* Actions — only for plain events created in WISE */}
      {isEvent && event.source !== 'google' && (
        <Box sx={{ display: 'flex', gap: 1, mt: 2, alignItems: 'center' }}>
          <Box onClick={() => onEdit?.(event)} sx={{ fontSize: '0.78rem', color: tokens.gold[400], cursor: 'pointer', fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}>
            Edit
          </Box>
          <Box sx={{ color: tokens.border.default }}>·</Box>
          <Box onClick={() => onDelete?.(event.id)} sx={{ fontSize: '0.78rem', color: tokens.status.error, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}>
            Delete
          </Box>
        </Box>
      )}

      {/* Navigate to Tasks page — always visible for all events */}
      {isEvent && (
        <Button
          size="small"
          variant="outlined"
          onClick={() => onOpenItem?.(event)}
          endIcon={<OpenInNewRounded sx={{ fontSize: 13 }} />}
          sx={{
            mt: 2, fontSize: '0.76rem', fontWeight: 600,
            color: tokens.gold[400],
            borderColor: alpha(tokens.gold[400], 0.3),
            '&:hover': { borderColor: tokens.gold[400], bgcolor: alpha(tokens.gold[400], 0.06) },
            textTransform: 'none',
          }}
        >
          Open Tasks
        </Button>
      )}

      {/* Navigate to task/goal page */}
      {(isTask || isGoal) && (
        <Button
          size="small"
          variant="outlined"
          onClick={() => onOpenItem?.(event)}
          endIcon={<OpenInNewRounded sx={{ fontSize: 13 }} />}
          sx={{
            mt: 2, fontSize: '0.76rem', fontWeight: 600,
            color: tokens.gold[400],
            borderColor: alpha(tokens.gold[400], 0.3),
            '&:hover': { borderColor: tokens.gold[400], bgcolor: alpha(tokens.gold[400], 0.06) },
            textTransform: 'none',
          }}
        >
          {isTask ? 'Manage Task' : 'Open Goal'}
        </Button>
      )}
    </Box>
  )
}
