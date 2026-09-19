// src/components/calendar/CalendarLayers.jsx
//
// Choosing what the calendar shows.
//
// This exists because the feature it belongs to is capable of ruining the
// thing it improves. Once habits, path steps, reviews, readings, missions,
// reminders, the rhythm and the prayer list are all on the calendar, a person
// keeping four habits and a reading plan has nine entries on a Tuesday before
// a single appointment — and a month view where the dentist is buried under
// nine pills is worse than one that never showed the habits at all.
//
// So the answer is not "show less by default", which would waste the work, but
// "let it be turned down in one click, and remember". The count next to each
// layer is what makes the choice informed: you can see that habits are what is
// filling the month before you decide to hide them.

import { useState } from 'react'
import {
  Box, Typography, Popover, Stack, Switch, FormControlLabel, Button, Divider,
  Badge, IconButton, Tooltip, alpha,
} from '@mui/material'
import { TuneRounded } from '@mui/icons-material'
import { tokens } from '@/theme'
import { FEED_KINDS, DEFAULT_LAYERS } from '@/hooks/useCalendarFeed'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
}

const KINDS = Object.entries(FEED_KINDS).sort((a, b) => a[1].order - b[1].order)

export default function CalendarLayers({ layers, onChange, counts = {} }) {
  const [anchor, setAnchor] = useState(null)

  const hidden = KINDS.filter(([k]) => layers[k] === false).length

  const set = (k) => (e) => onChange({ ...layers, [k]: e.target.checked })
  const allOn = () => onChange({ ...DEFAULT_LAYERS })
  const allOff = () => onChange(
    Object.fromEntries(Object.keys(FEED_KINDS).map((k) => [k, false])),
  )

  return (
    <>
      <Tooltip title={hidden ? `${hidden} hidden from the calendar` : 'Choose what to show'}>
        <Badge
          badgeContent={hidden || 0} invisible={!hidden}
          sx={{ '& .MuiBadge-badge': {
            background: alpha(C.accent, 0.9), color: '#000',
            fontSize: '0.62rem', height: 15, minWidth: 15,
          } }}
        >
          <IconButton size="small" onClick={(e) => setAnchor(e.currentTarget)}>
            <TuneRounded sx={{ fontSize: 19, color: hidden ? C.accent : C.muted }} />
          </IconButton>
        </Badge>
      </Tooltip>

      <Popover
        open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{ sx: { p: 2, width: 268, borderRadius: 2 } }}
      >
        <Typography sx={{ fontSize: '0.72rem', color: C.muted, textTransform: 'uppercase',
                          letterSpacing: '0.06em', mb: 1.25 }}>
          Show on the calendar
        </Typography>

        <Stack spacing={0.25}>
          {KINDS.map(([key, meta]) => (
            <FormControlLabel
              key={key}
              sx={{ ml: 0, mr: 0, justifyContent: 'space-between' }}
              labelPlacement="start"
              control={
                <Switch size="small" checked={layers[key] !== false} onChange={set(key)} />
              }
              label={
                <Stack direction="row" spacing={1} alignItems="center">
                  <Box component="span" sx={{ fontSize: '0.9rem', width: 18 }}>
                    {meta.icon}
                  </Box>
                  <Typography sx={{ fontSize: '0.85rem', color: C.primary }}>
                    {meta.label}
                  </Typography>
                  {/* The number is the point: it shows what is actually
                      filling the month before anyone decides to hide it. */}
                  {counts[key] > 0 && (
                    <Typography sx={{ fontSize: '0.72rem', color: C.muted }}>
                      {counts[key]}
                    </Typography>
                  )}
                </Stack>
              }
            />
          ))}
        </Stack>

        <Divider sx={{ my: 1.5 }} />

        <Stack direction="row" spacing={1}>
          <Button size="small" onClick={allOn}
            sx={{ textTransform: 'none', fontSize: '0.78rem' }}>
            Show all
          </Button>
          <Button size="small" onClick={allOff}
            sx={{ textTransform: 'none', fontSize: '0.78rem', color: C.muted }}>
            Appointments only
          </Button>
        </Stack>

        <Typography sx={{ fontSize: '0.72rem', color: C.muted, mt: 1.5, lineHeight: 1.6 }}>
          {/* Said plainly, because "hide" is an alarming word next to a
              commitment someone made. */}
          Hiding a layer only changes this calendar. Nothing is deleted, and the
          habit or plan carries on as it was.
        </Typography>
      </Popover>
    </>
  )
}
