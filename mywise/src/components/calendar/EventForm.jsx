import { useState } from 'react'
import {
  Box, TextField, Button, Typography, Chip, alpha,
  CircularProgress, Switch, FormControlLabel,
} from '@mui/material'
import {
  LocationOnRounded,
  VideocamRounded,
} from '@mui/icons-material'
import { format, addHours, parseISO } from 'date-fns'
import { tokens } from '@/theme'

const EVENT_COLORS = [
  { label: 'Gold',    value: tokens.gold[400]       },
  { label: 'Sage',    value: tokens.sage[400]        },
  { label: 'Ice',     value: tokens.ice[400]         },
  { label: 'Coral',   value: tokens.status.error     },
  { label: 'Amber',   value: tokens.status.warning   },
  { label: 'Violet',  value: '#9B8EFF'               },
]

const EVENT_TYPES = [
  { value: 'personal', label: 'Personal' },
  { value: 'work',     label: 'Work'     },
  { value: 'health',   label: 'Health'   },
  { value: 'social',   label: 'Social'   },
  { value: 'other',    label: 'Other'    },
]

function toInputDateTime(iso) {
  if (!iso) return ''
  try { return format(parseISO(iso), "yyyy-MM-dd'T'HH:mm") } catch { return '' }
}

export default function EventForm({ event, initialDate, onSave, onCancel, loading }) {
  const defaultStart = initialDate ?? new Date()
  const defaultEnd   = addHours(defaultStart, 1)

  const [form, setForm] = useState({
    title:       event?.title       ?? '',
    description: event?.description ?? '',
    start_at:    event?.start_at    ? toInputDateTime(event.start_at)  : format(defaultStart, "yyyy-MM-dd'T'HH:mm"),
    end_at:      event?.end_at      ? toInputDateTime(event.end_at)    : format(defaultEnd,   "yyyy-MM-dd'T'HH:mm"),
    all_day:     event?.all_day     ?? false,
    location:    event?.location    ?? '',
    meeting_url: event?.meeting_url ?? '',
    color:       event?.color       ?? tokens.gold[400],
    event_type:  event?.event_type  ?? 'personal',
  })

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const handleSubmit = () => {
    if (!form.title.trim() || !form.start_at || !form.end_at) return
    onSave({
      title:       form.title.trim(),
      description: form.description.trim() || null,
      start_at:    new Date(form.start_at).toISOString(),
      end_at:      new Date(form.end_at).toISOString(),
      all_day:     form.all_day,
      location:    form.location.trim() || null,
      meeting_url: form.meeting_url.trim() || null,
      color:       form.color,
      event_type:  form.event_type,
    })
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>

      {/* Title */}
      <TextField
        label="Event title"
        value={form.title}
        onChange={(e) => set('title', e.target.value)}
        fullWidth autoFocus
        inputProps={{ style: { fontSize: '1rem', fontWeight: 500 } }}
      />

      {/* All day toggle */}
      <FormControlLabel
        control={
          <Switch
            checked={form.all_day}
            onChange={(e) => set('all_day', e.target.checked)}
            size="small"
            sx={{ '& .MuiSwitch-thumb': { bgcolor: form.all_day ? tokens.gold[400] : undefined } }}
          />
        }
        label={<Typography sx={{ fontSize: '0.83rem' }}>All day</Typography>}
      />

      {/* Date/time fields */}
      {form.all_day ? (
        <Box sx={{ display: 'flex', gap: 2 }}>
          <TextField
            label="Start date" type="date" fullWidth
            value={form.start_at.split('T')[0]}
            onChange={(e) => set('start_at', e.target.value + 'T00:00')}
            InputLabelProps={{ shrink: true }}
          />
          <TextField
            label="End date" type="date" fullWidth
            value={form.end_at.split('T')[0]}
            onChange={(e) => set('end_at', e.target.value + 'T23:59')}
            InputLabelProps={{ shrink: true }}
          />
        </Box>
      ) : (
        <Box sx={{ display: 'flex', gap: 2 }}>
          <TextField
            label="Start" type="datetime-local" fullWidth
            value={form.start_at}
            onChange={(e) => set('start_at', e.target.value)}
            InputLabelProps={{ shrink: true }}
          />
          <TextField
            label="End" type="datetime-local" fullWidth
            value={form.end_at}
            onChange={(e) => set('end_at', e.target.value)}
            InputLabelProps={{ shrink: true }}
          />
        </Box>
      )}

      {/* Event type */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Type
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {EVENT_TYPES.map((t) => (
            <Chip key={t.value} label={t.label} size="small"
              onClick={() => set('event_type', t.value)}
              sx={{
                cursor: 'pointer',
                bgcolor: form.event_type === t.value ? alpha(tokens.gold[400], 0.15) : tokens.bg.overlay,
                border: `1px solid ${form.event_type === t.value ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`,
                color: form.event_type === t.value ? tokens.gold[400] : tokens.text.secondary,
                fontWeight: form.event_type === t.value ? 600 : 400,
              }}
            />
          ))}
        </Box>
      </Box>

      {/* Color picker */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Color
        </Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {EVENT_COLORS.map((c) => (
            <Box
              key={c.value}
              onClick={() => set('color', c.value)}
              sx={{
                width: 26, height: 26, borderRadius: '50%', bgcolor: c.value,
                cursor: 'pointer', border: `2px solid ${form.color === c.value ? tokens.bg.surface : 'transparent'}`,
                boxShadow: form.color === c.value ? `0 0 0 2px ${c.value}` : 'none',
                transition: 'all 0.12s',
              }}
            />
          ))}
        </Box>
      </Box>

      {/* Location */}
      <TextField
        label="Location"
        value={form.location}
        onChange={(e) => set('location', e.target.value)}
        fullWidth placeholder="Address or place name"
        InputProps={{ startAdornment: <LocationOnRounded sx={{ fontSize: 16, color: tokens.text.muted, mr: 1 }} /> }}
      />

      {/* Meeting URL */}
      <TextField
        label="Meeting link"
        value={form.meeting_url}
        onChange={(e) => set('meeting_url', e.target.value)}
        fullWidth placeholder="https://meet.google.com/…"
        InputProps={{ startAdornment: <VideocamRounded sx={{ fontSize: 16, color: tokens.text.muted, mr: 1 }} /> }}
      />

      {/* Notes */}
      <TextField
        label="Notes"
        value={form.description}
        onChange={(e) => set('description', e.target.value)}
        multiline minRows={2} fullWidth
        placeholder="Agenda, notes, links…"
      />

      {/* Actions */}
      {/* The actions stay put at the bottom of the sheet rather than sitting
          at the end of a scroll. On a phone the form is taller than the
          screen, so a Save button that has to be scrolled to is a Save button
          people do not find — and with the keyboard open there may be nowhere
          left to scroll it into. Sticky means it is simply always there. */}
      <Box sx={{
        display: 'flex', gap: 1.5,
        position: 'sticky', bottom: 0, zIndex: 1,
        pt: 1.5,
        pb: 'calc(4px + var(--safe-bottom))',
        mt: 1,
        // The sheet's own background, so content scrolling underneath does not
        // show through the buttons.
        background: `linear-gradient(to bottom, ${alpha(tokens.bg.raised, 0)} 0%, ${tokens.bg.raised} 14px)`,
        borderTop: `1px solid ${tokens.border.subtle}`,
      }}>
        <Button variant="contained" onClick={handleSubmit}
          disabled={!form.title.trim() || !form.start_at || loading}
          sx={{ flex: 1 }}
          startIcon={loading ? <CircularProgress size={14} color="inherit" /> : null}
        >
          {loading ? 'Saving…' : event ? 'Save Changes' : 'Create Event'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}
