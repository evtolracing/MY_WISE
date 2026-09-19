// src/components/journey/Rhythm.jsx
//
// The calendar of days you showed up, and the setting that decides when you
// are nudged.
//
// THE THING THIS DELIBERATELY IS NOT.
//
// Every habit app draws this grid and then puts a flame on it, a number
// counting consecutive days, and a message when the number resets. That design
// works on people — which is the problem. A practice someone keeps because a
// counter would otherwise break is not the practice they wanted, and the day
// the streak dies is very often the last day they open the app.
//
// So: no streak count, no flame, no "you broke it". Days you showed up are
// marked. Days you did not are simply not marked. The grid says "here is what
// you did", never "here is what you failed to do".

import { useMemo, useState } from 'react'
import {
  Box, Typography, Paper, Stack, Tooltip, Switch, FormControlLabel, alpha,
  ToggleButtonGroup, ToggleButton, TextField,
} from '@mui/material'
import { tokens } from '@/theme'
import { JourneyHeading, Eyebrow } from './Scripture'
import { useRhythm } from '@/hooks/usePractice'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
}

const KIND_LABEL = {
  reading: 'read', prayer: 'prayed', stillness: 'sat', lectio: 'lectio', review: 'reviewed',
}

const WEEKDAYS = [
  [1, 'M'], [2, 'T'], [3, 'W'], [4, 'T'], [5, 'F'], [6, 'S'], [7, 'S'],
]

/**
 * A local date key.
 *
 * NOT toISOString().slice(0,10). That is the UTC date, and local noon maps to
 * the previous UTC day at UTC+13 and above — New Zealand in daylight saving,
 * Tonga, Samoa — so the grid's keys and the "today" outline would sit a day
 * off from the dates the server stored.
 */
const iso = (d) => {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * Parse a 'YYYY-MM-DD' key back to a local Date.
 *
 * `new Date('2026-09-18')` is parsed as UTC midnight per the spec, so
 * rendering it with toLocaleDateString shows the day BEFORE for every
 * negative-offset timezone. Every tooltip across the Americas was off by one.
 */
const fromIso = (key) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

const DAYS_SHOWN = 112

/**
 * Build the grid: whole weeks, oldest first, ending today.
 *
 * Starts on a Monday so the columns line up under their weekday letters. A
 * grid that starts on an arbitrary day is unreadable however pretty it is.
 */
function buildWeeks(days, entries) {
  const byDate = new Map(entries.map((e) => [e.on_date, e]))
  const today = new Date()
  today.setHours(12, 0, 0, 0)   // midday, so DST never shifts the date

  const start = new Date(today)
  start.setDate(start.getDate() - (days - 1))
  // Back up to the Monday on or before the start.
  const dow = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - dow)

  const weeks = []
  let week = []
  const cursor = new Date(start)

  while (cursor <= today) {
    const key = iso(cursor)
    week.push({
      date: key,
      future: false,
      entry: byDate.get(key) ?? null,
      isToday: key === iso(today),
    })
    if (week.length === 7) { weeks.push(week); week = [] }
    cursor.setDate(cursor.getDate() + 1)
  }
  // Pad the final part-week so the grid stays rectangular.
  while (week.length && week.length < 7) {
    week.push({ date: null, future: true, entry: null, isToday: false })
  }
  if (week.length) weeks.push(week)

  return weeks
}

export default function Rhythm() {
  const { settings, calendar, save } = useRhythm()
  const entries = useMemo(() => calendar.data ?? [], [calendar.data])

  const weeks = useMemo(() => buildWeeks(DAYS_SHOWN, entries), [entries])

  const s = settings.data ?? {}
  const [time, setTime] = useState(null)
  const timeValue = time ?? (s.time_of_day ? String(s.time_of_day).slice(0, 5) : '07:00')
  const days = s.days ?? [1, 2, 3, 4, 5, 6, 7]

  // Counted over the window actually drawn below, not over everything fetched
  // — a summary that includes days the grid does not show reads as a bug.
  const cutoff = iso(new Date(Date.now() - (DAYS_SHOWN - 1) * 86400000))
  const shown = entries.filter((e) => e.on_date >= cutoff)
  const total = shown.length
  const minutes = shown.reduce((n, e) => n + (e.minutes ?? 0), 0)

  return (
    <Stack spacing={3}>
      <Box>
        <JourneyHeading size="1.2rem">Rhythm</JourneyHeading>
        <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, lineHeight: 1.7 }}>
          When you mean to show up, and the days you did.
        </Typography>
      </Box>

      {/* ── When ───────────────────────────────────────────────────────── */}
      <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
        <FormControlLabel
          control={
            <Switch size="small" checked={Boolean(s.enabled)}
              onChange={(e) => save.mutate({ enabled: e.target.checked })} />
          }
          label={<Typography sx={{ fontSize: '0.9rem', color: C.primary }}>
            Remind me
          </Typography>}
        />

        {s.enabled && (
          <Stack spacing={2.5} sx={{ mt: 2 }}>
            <Stack direction="row" spacing={2} alignItems="center">
              <TextField
                type="time" size="small" label="Time"
                value={timeValue}
                onChange={(e) => setTime(e.target.value)}
                onBlur={() => time && save.mutate({ time_of_day: time })}
                sx={{ width: 140 }}
                InputLabelProps={{ shrink: true }}
              />
              <Typography sx={{ fontSize: '0.8rem', color: C.muted }}>
                {/* Stated plainly, because a reminder at the wrong hour is the
                    fastest way to have notifications switched off entirely. */}
                Your local time
                {s.timezone && s.timezone !== 'UTC' ? ` (${s.timezone})` : ''}
              </Typography>
            </Stack>

            <Box>
              <Eyebrow>Which days</Eyebrow>
              <ToggleButtonGroup
                size="small" value={days} sx={{ mt: 1 }}
                onChange={(_, next) => {
                  // Never save an empty set: "remind me on no days" is a
                  // confusing way to spell "off", and the switch above already
                  // means that.
                  if (next?.length) save.mutate({ days: [...next].sort() })
                }}
              >
                {WEEKDAYS.map(([n, label]) => (
                  <ToggleButton key={n} value={n} sx={{ width: 38, textTransform: 'none' }}>
                    {label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Box>

            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
              {[
                ['include_passage', 'A passage'],
                ['include_step', "Today's step"],
                ['include_prayer', 'Your prayer list'],
              ].map(([k, label]) => (
                <FormControlLabel
                  key={k}
                  control={
                    <Switch size="small" checked={s[k] !== false}
                      onChange={(e) => save.mutate({ [k]: e.target.checked })} />
                  }
                  label={<Typography sx={{ fontSize: '0.84rem' }}>{label}</Typography>}
                />
              ))}
            </Stack>
          </Stack>
        )}
      </Paper>

      {/* ── The grid ───────────────────────────────────────────────────── */}
      <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
        <Stack direction="row" alignItems="baseline" spacing={2} sx={{ mb: 2 }}>
          <Eyebrow>The last few months</Eyebrow>
          <Box sx={{ flex: 1 }} />
          <Typography sx={{ fontSize: '0.8rem', color: C.muted }}>
            {total} {total === 1 ? 'day' : 'days'}
            {minutes > 0 && ` · ${Math.round(minutes / 60)}h sat`}
          </Typography>
        </Stack>

        <Box sx={{ overflowX: 'auto', pb: 1 }}>
          <Stack direction="row" spacing={0.5}>
            {/* Weekday letters down the side. */}
            <Stack spacing={0.5} sx={{ pr: 0.5 }}>
              {WEEKDAYS.map(([n, label], i) => (
                <Box key={n} sx={{ height: 13, display: 'flex', alignItems: 'center' }}>
                  <Typography sx={{ fontSize: '0.6rem', color: C.muted, width: 10,
                                    visibility: i % 2 === 0 ? 'visible' : 'hidden' }}>
                    {label}
                  </Typography>
                </Box>
              ))}
            </Stack>

            {weeks.map((week, wi) => (
              <Stack key={wi} spacing={0.5}>
                {week.map((cell, di) => {
                  if (cell.future) {
                    return <Box key={di} sx={{ width: 13, height: 13 }} />
                  }
                  const kinds = cell.entry?.kinds ?? []
                  const on = kinds.length > 0
                  return (
                    <Tooltip
                      key={di}
                      title={
                        on
                          ? `${fromIso(cell.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} — ${kinds.map((k) => KIND_LABEL[k] ?? k).join(', ')}`
                          : fromIso(cell.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
                      }
                    >
                      <Box sx={{
                        width: 13, height: 13, borderRadius: '3px',
                        // A day with nothing on it is the faintest possible
                        // mark — present enough to read as a calendar, quiet
                        // enough not to read as an accusation.
                        background: on
                          ? alpha(C.accent, Math.min(0.28 + kinds.length * 0.22, 0.95))
                          : alpha(C.muted, 0.09),
                        outline: cell.isToday ? `1.5px solid ${alpha(C.accent, 0.7)}` : 'none',
                        outlineOffset: 1,
                      }} />
                    </Tooltip>
                  )
                })}
              </Stack>
            ))}
          </Stack>
        </Box>

        <Typography sx={{ fontSize: '0.76rem', color: C.muted, mt: 2, lineHeight: 1.65 }}>
          Days you showed up. There is no streak to break here — a gap is just a
          gap, and the grid will still be waiting.
        </Typography>
      </Paper>
    </Stack>
  )
}
