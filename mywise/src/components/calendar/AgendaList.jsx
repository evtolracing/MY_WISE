// src/components/calendar/AgendaList.jsx
//
// The calendar, on a phone.
//
// A month grid is seven columns. On a 390px screen that is about 50 pixels a
// day — enough for a number and two or three coloured slivers, and nothing
// else. It was already tight with events and tasks; now that habits, path
// steps, readings and reviews are on the calendar too, a grid on a phone shows
// a day as a stack of unreadable stripes and hides the rest behind "+4 more".
//
// So phones get the list instead: one day after another, each entry at a size
// you can read and a height you can hit. The month grid is not worse — it is
// the right shape for a screen with room for it, and it stays on tablets and
// desktops.
//
// Empty days are SKIPPED rather than drawn. A month has twenty-odd days with
// something on them; scrolling past ten blank cards to reach Thursday is the
// sort of thing that makes people stop using a screen.

import { useMemo, useRef, useEffect } from 'react'
import {
  Box, Typography, Stack, alpha, Chip,
} from '@mui/material'
import {
  format, parseISO, isToday, isPast, startOfDay,
} from 'date-fns'
import { tokens } from '@/theme'

const C = {
  get border() { return tokens.border.default },
  get subtle() { return tokens.border.subtle },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
}

/** Group items by the day they fall on, oldest first. */
function byDay(items) {
  const map = new Map()
  for (const it of items) {
    const key = (it.start_at ?? '').slice(0, 10)
    if (!key) continue
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(it)
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([key, dayItems]) => ({
      key,
      date: parseISO(`${key}T12:00:00`),
      items: dayItems.sort((a, b) => {
        // Timed things first and in order; all-day ones after, in the order
        // the feed returned them (which is already meaningful).
        if (a.all_day !== b.all_day) return a.all_day ? 1 : -1
        return new Date(a.start_at) - new Date(b.start_at)
      }),
    }))
}

export default function AgendaList({ items, onItemClick, rangeStart, rangeEnd }) {
  const days = useMemo(() => byDay(items), [items])
  const todayRef = useRef(null)

  // Land on today rather than at the start of the month. Opening a calendar
  // and being shown the 1st, three weeks ago, is a small thing that makes
  // someone scroll every single time.
  useEffect(() => {
    todayRef.current?.scrollIntoView({ block: 'start' })
  }, [days.length])

  if (days.length === 0) {
    return (
      <Box sx={{ px: 2, py: 6, textAlign: 'center' }}>
        <Typography sx={{ fontSize: '0.95rem', color: C.primary, mb: 0.75 }}>
          Nothing here
        </Typography>
        <Typography sx={{ fontSize: '0.85rem', color: C.muted, lineHeight: 1.7 }}>
          {rangeStart && rangeEnd
            ? `No plans between ${format(rangeStart, 'd MMM')} and ${format(rangeEnd, 'd MMM')}.`
            : 'No plans in this stretch.'}
        </Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ pb: 3 }}>
      {days.map((day) => {
        const today = isToday(day.date)
        const past = !today && isPast(startOfDay(day.date))

        return (
          <Box key={day.key} ref={today ? todayRef : undefined}
               sx={{ scrollMarginTop: 8 }}>
            {/* The date, stuck to the top while its day scrolls past — so you
                always know which day you are looking at, which is the one
                thing a list loses that a grid gives you for free. */}
            <Box sx={{
              position: 'sticky', top: 0, zIndex: 2,
              display: 'flex', alignItems: 'baseline', gap: 1,
              px: 2, py: 1,
              background: alpha(tokens.bg.base, 0.92),
              backdropFilter: 'blur(8px)',
              borderBottom: `1px solid ${C.subtle}`,
            }}>
              <Typography sx={{
                fontSize: '0.95rem', fontWeight: 600,
                color: today ? C.accent : past ? C.muted : C.primary,
              }}>
                {format(day.date, 'EEEE')}
              </Typography>
              <Typography sx={{ fontSize: '0.82rem', color: C.muted }}>
                {format(day.date, 'd MMM')}
              </Typography>
              {today && (
                <Chip label="today" size="small" sx={{
                  height: 17, fontSize: '0.64rem', ml: 'auto',
                  background: alpha(C.accent, 0.14), color: C.accent,
                }} />
              )}
            </Box>

            <Stack sx={{ px: 1.5, py: 1 }} spacing={0.75}>
              {day.items.map((item) => (
                <AgendaRow key={item.id} item={item} dim={past}
                  onClick={() => onItemClick?.(item)} />
              ))}
            </Stack>
          </Box>
        )
      })}
    </Box>
  )
}

function AgendaRow({ item, dim, onClick }) {
  const colour = item.color ?? C.accent
  const done = item._done || (item._calType === 'task' && item.status === 'done')

  return (
    <Box
      onClick={onClick}
      sx={{
        display: 'flex', alignItems: 'flex-start', gap: 1.25,
        // 48px: comfortably above the 44px minimum, with room for two lines of
        // title on a narrow screen.
        minHeight: 48,
        px: 1.5, py: 1.25,
        borderRadius: 1.5,
        border: `1px solid ${C.subtle}`,
        borderLeft: `3px ${item._flexible ? 'dotted' : 'solid'} ${colour}`,
        background: alpha(colour, 0.05),
        cursor: 'pointer',
        opacity: done ? 0.55 : dim ? 0.75 : 1,
        WebkitTapHighlightColor: 'transparent',
        '&:active': { background: alpha(colour, 0.12) },
      }}
    >
      {/* The hour, in its own column, so the timed things line up down the
          page and the all-day ones do not pretend to have a time. */}
      <Box sx={{ width: 44, flexShrink: 0, pt: 0.1 }}>
        <Typography sx={{
          fontSize: '0.74rem', color: item.all_day ? C.muted : colour,
          fontWeight: item.all_day ? 400 : 600,
        }}>
          {item.all_day ? 'all day' : format(parseISO(item.start_at), 'HH:mm')}
        </Typography>
      </Box>

      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{
          fontSize: '0.9rem', color: C.primary, lineHeight: 1.4,
          textDecoration: done ? 'line-through' : 'none',
          // Two lines then ellipsis: one line truncates too many real titles,
          // three makes the list bounce around.
          display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        }}>
          {item._icon && (
            <Box component="span" sx={{ mr: 0.5 }}>{item._icon}</Box>
          )}
          {item.title}
        </Typography>

        {(item._subtitle || item.location) && (
          <Typography sx={{
            fontSize: '0.78rem', color: C.muted, mt: 0.25,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {item._subtitle ?? item.location}
          </Typography>
        )}
      </Box>

      {done && (
        <Typography sx={{ fontSize: '0.75rem', color: tokens.status.success,
                          flexShrink: 0, pt: 0.2 }}>
          ✓
        </Typography>
      )}
    </Box>
  )
}
