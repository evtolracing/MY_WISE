// src/components/journey/PrayerPanel.jsx
//
// The prayer list, and — more importantly — the history of what was answered.
//
// The answered section is not an archive tucked away at the bottom. Reading
// back over six months of answered prayer is the single thing people describe
// as most meaningful about keeping a list at all, and burying it behind a
// filter is how that never happens.

import { useState } from 'react'
import {
  Box, Typography, Paper, Stack, Button, Chip, IconButton, TextField, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, MenuItem, Select,
  FormControlLabel, Switch, alpha, Divider,
} from '@mui/material'
import {
  AddRounded, CheckRounded, FavoriteRounded, DeleteOutlineRounded,
  AutoAwesomeRounded, OpenInFullRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { JourneyHeading, Eyebrow } from './Scripture'
import { usePrayers, usePrayerActions, localDate } from '@/hooks/usePractice'
import ConfirmDialog from '@/components/common/ConfirmDialog'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
  get good() { return tokens.status.success },
}

const CATEGORIES = [
  ['general', 'General'], ['family', 'Family'], ['friend', 'A friend'],
  ['health', 'Health'], ['work', 'Work'], ['guidance', 'Guidance'],
  ['gratitude', 'Gratitude'], ['world', 'The world'], ['self', 'Myself'],
]

const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''

export default function PrayerPanel() {
  const { data: prayers = [] } = usePrayers()
  const actions = usePrayerActions()

  const [adding, setAdding] = useState(false)
  const [answering, setAnswering] = useState(null)
  const [confirm, setConfirm] = useState(null)

  const open = prayers.filter((p) => p.status === 'open')
  const answered = prayers.filter((p) => p.status === 'answered')
  const released = prayers.filter((p) => p.status === 'released')

  const today = localDate()

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="flex-start" spacing={2}>
        <Box sx={{ flex: 1 }}>
          <JourneyHeading size="1.2rem">Prayer</JourneyHeading>
          <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, lineHeight: 1.7 }}>
            What you are carrying, and what has been answered.
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<AddRounded />} onClick={() => setAdding(true)}
          sx={{ textTransform: 'none', fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
          Add
        </Button>
      </Stack>

      {/* ── Open ───────────────────────────────────────────────────────── */}
      {open.length === 0 ? (
        <Paper sx={{ p: 3.5, textAlign: 'center', background: 'transparent',
                     border: `1px dashed ${C.border}` }}>
          <FavoriteRounded sx={{ fontSize: 30, color: alpha(C.calm, 0.5), mb: 1.25 }} />
          <Typography sx={{ fontSize: '0.88rem', color: C.muted, lineHeight: 1.7,
                            maxWidth: 380, mx: 'auto' }}>
            Nothing on the list. Add a name or a situation and it will appear on
            your daily card.
          </Typography>
        </Paper>
      ) : (
        <Stack spacing={1.25}>
          {open.map((p) => {
            const prayedToday = p.last_prayed_at?.slice(0, 10) === today
            return (
              <Paper key={p.id} sx={{ p: 2, background: 'transparent',
                                      border: `1px solid ${C.border}` }}>
                <Stack direction="row" spacing={1.5} alignItems="flex-start">
                  <Tooltip title={prayedToday ? 'Held today' : 'Mark that you prayed'}>
                    <IconButton size="small"
                      onClick={() => actions.markPrayed.mutate(p.id)}
                      sx={{
                        mt: 0.25, width: 28, height: 28,
                        border: `1.5px solid ${prayedToday ? C.good : alpha(C.calm, 0.45)}`,
                        color: prayedToday ? C.good : 'transparent',
                      }}>
                      <CheckRounded sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>

                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                      <Typography sx={{ fontSize: '0.95rem', color: C.primary }}>
                        {p.subject}
                      </Typography>
                      <Chip size="small" label={CATEGORIES.find(([v]) => v === p.category)?.[1] ?? p.category}
                        sx={{ height: 17, fontSize: '0.64rem',
                              background: alpha(C.calm, 0.12), color: C.calm }} />
                      {p.is_daily && (
                        <Chip size="small" label="daily"
                          sx={{ height: 17, fontSize: '0.64rem',
                                background: alpha(C.accent, 0.12), color: C.accent }} />
                      )}
                    </Stack>

                    {p.detail && (
                      <Typography sx={{ fontSize: '0.85rem', color: C.secondary, mt: 0.5,
                                        lineHeight: 1.65 }}>
                        {p.detail}
                      </Typography>
                    )}

                    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1 }}>
                      {p.times_prayed > 0 && (
                        <Typography sx={{ fontSize: '0.76rem', color: C.muted }}>
                          held {p.times_prayed} {p.times_prayed === 1 ? 'time' : 'times'}
                        </Typography>
                      )}
                      <Typography sx={{ fontSize: '0.76rem', color: C.muted }}>
                        since {fmtDate(p.created_at)}
                      </Typography>
                    </Stack>
                  </Box>

                  <Stack spacing={0.25}>
                    <Tooltip title="Answered">
                      <IconButton size="small" onClick={() => setAnswering(p)}>
                        <AutoAwesomeRounded sx={{ fontSize: 17, color: C.accent }} />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Remove">
                      <IconButton size="small"
                        onClick={() => setConfirm({ id: p.id, subject: p.subject })}>
                        <DeleteOutlineRounded sx={{ fontSize: 17, color: C.muted }} />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                </Stack>
              </Paper>
            )
          })}
        </Stack>
      )}

      {/* ── Answered ───────────────────────────────────────────────────── */}
      {answered.length > 0 && (
        <Box>
          <Divider sx={{ mb: 2.5, borderColor: C.border }} />
          <Eyebrow colour={C.accent}>Answered</Eyebrow>
          <Typography sx={{ fontSize: '0.82rem', color: C.muted, mt: 0.75, mb: 2,
                            lineHeight: 1.7 }}>
            Worth reading back through now and then.
          </Typography>

          <Stack spacing={1.25}>
            {answered.map((p) => (
              <Box key={p.id} sx={{
                p: 2, borderRadius: 1,
                background: alpha(C.accent, 0.04),
                border: `1px solid ${alpha(C.accent, 0.18)}`,
              }}>
                <Stack direction="row" spacing={1} alignItems="baseline">
                  <Typography sx={{ fontSize: '0.92rem', color: C.primary }}>
                    {p.subject}
                  </Typography>
                  <Typography sx={{ fontSize: '0.74rem', color: C.accent }}>
                    {fmtDate(p.answered_at)}
                  </Typography>
                </Stack>
                {p.answered_note && (
                  <Typography sx={{ fontSize: '0.86rem', color: C.secondary, mt: 0.75,
                                    lineHeight: 1.7 }}>
                    {p.answered_note}
                  </Typography>
                )}
                {p.times_prayed > 0 && (
                  <Typography sx={{ fontSize: '0.75rem', color: C.muted, mt: 0.75 }}>
                    held {p.times_prayed} {p.times_prayed === 1 ? 'time' : 'times'} before
                  </Typography>
                )}
              </Box>
            ))}
          </Stack>
        </Box>
      )}

      {/* ── Released ───────────────────────────────────────────────────── */}
      {released.length > 0 && (
        <Box>
          <Eyebrow>Laid down</Eyebrow>
          <Stack spacing={0.75} sx={{ mt: 1.25 }}>
            {released.map((p) => (
              <Typography key={p.id} sx={{ fontSize: '0.86rem', color: C.muted }}>
                {p.subject}
              </Typography>
            ))}
          </Stack>
        </Box>
      )}

      <AddPrayerDialog
        open={adding}
        onClose={() => setAdding(false)}
        onCreate={(v) => actions.create.mutate(v, { onSuccess: () => setAdding(false) })}
        pending={actions.create.isPending}
      />

      <AnsweredDialog
        prayer={answering}
        onClose={() => setAnswering(null)}
        onConfirm={(note) => {
          actions.answer.mutate({ id: answering.id, note })
          setAnswering(null)
        }}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm ? `Remove "${confirm.subject}"?` : ''}
        body="This takes it off the list entirely. To keep the record, mark it answered or laid down instead."
        confirmLabel="Remove"
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => { actions.remove.mutate(confirm.id); setConfirm(null) }}
      />
    </Stack>
  )
}

function AddPrayerDialog({ open, onClose, onCreate, pending }) {
  const [form, setForm] = useState({
    subject: '', detail: '', category: 'general', is_daily: true,
  })
  const set = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: k === 'is_daily' ? e.target.checked : e.target.value }))

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontSize: '1.05rem' }}>Add to your list</DialogTitle>
      <DialogContent>
        <Stack spacing={2.25} sx={{ pt: 1 }}>
          <TextField label="Who or what" size="small" fullWidth autoFocus
            value={form.subject} onChange={set('subject')}
            placeholder="My brother" />
          <TextField label="Anything more" size="small" fullWidth multiline minRows={2}
            value={form.detail} onChange={set('detail')}
            placeholder="Optional" />
          <Select size="small" value={form.category} onChange={set('category')}>
            {CATEGORIES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </Select>
          <FormControlLabel
            control={<Switch size="small" checked={form.is_daily} onChange={set('is_daily')} />}
            label={<Typography sx={{ fontSize: '0.85rem' }}>Show on my daily card</Typography>}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disabled={!form.subject.trim() || pending}
          onClick={() => onCreate({ ...form, subject: form.subject.trim() })}
          sx={{ textTransform: 'none' }}>
          Add
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function AnsweredDialog({ prayer, onClose, onConfirm }) {
  const [note, setNote] = useState('')

  return (
    <Dialog open={Boolean(prayer)} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontSize: '1.05rem' }}>
        {prayer?.subject}
      </DialogTitle>
      <DialogContent>
        <Typography sx={{ fontSize: '0.86rem', color: C.muted, mb: 2, lineHeight: 1.7 }}>
          Write down what happened. This is the part worth having in six months.
        </Typography>
        <TextField fullWidth multiline minRows={3} autoFocus
          value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="What changed…" />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" onClick={() => onConfirm(note.trim() || null)}
          sx={{ textTransform: 'none' }}>
          Mark answered
        </Button>
      </DialogActions>
    </Dialog>
  )
}
