// src/components/journey/ReadThrough.jsx
//
// Sequential reading: "John in 21 days", "the whole thing in a year".
//
// Different from a path, and worth keeping separate. A path is thematic and
// AI-built; a read-through is mechanical, generated from the text's own
// structure, and costs nothing per plan. The people who want one usually want
// it exactly because it is not curated — they want to read the thing itself,
// in order, without anyone choosing for them.

import { useState, useEffect } from 'react'
import {
  Box, Typography, Paper, Stack, Button, LinearProgress, Dialog, DialogTitle,
  DialogContent, DialogActions, MenuItem, Select, ToggleButtonGroup,
  ToggleButton, IconButton, Tooltip, alpha, CircularProgress, TextField,
} from '@mui/material'
import {
  AddRounded, CheckRounded, DeleteOutlineRounded, MenuBookRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import Scripture, { JourneyHeading, Eyebrow } from './Scripture'
import { useReadThroughs } from '@/hooks/usePractice'
import { useKnowledgeSources } from '@/hooks/useJourney'
import { useHighlightActions } from '@/hooks/usePractice'
import ConfirmDialog from '@/components/common/ConfirmDialog'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get good() { return tokens.status.success },
}

const LENGTHS = [7, 21, 30, 90, 180, 365]

export default function ReadThroughPanel() {
  const { data: plans = [], create, readDay, markRead, remove } = useReadThroughs()
  const { data: sources = [] } = useKnowledgeSources()
  const highlights = useHighlightActions()

  const [creating, setCreating] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [reading, setReading] = useState(null)
  const [passages, setPassages] = useState(null)

  const active = plans.filter((p) => p.status === 'active')
  const finished = plans.filter((p) => p.status === 'completed')

  const openDay = async (plan, day) => {
    setReading({ plan, day })
    setPassages(null)
    try {
      setPassages(await readDay(day.id))
    } catch {
      setPassages([])
    }
  }

  const ready = sources.filter((s) => s.status === 'ready')

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="flex-start" spacing={2}>
        <Box sx={{ flex: 1 }}>
          <JourneyHeading size="1.2rem">Read through</JourneyHeading>
          <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, lineHeight: 1.7 }}>
            Straight through a text, a portion a day. Nobody chooses the passages
            but the book itself.
          </Typography>
        </Box>
        <Button
          variant="outlined" startIcon={<AddRounded />}
          disabled={ready.length === 0}
          onClick={() => setCreating(true)}
          sx={{ textTransform: 'none', fontSize: '0.84rem', whiteSpace: 'nowrap' }}
        >
          New plan
        </Button>
      </Stack>

      {ready.length === 0 && (
        <Paper sx={{ p: 3.5, textAlign: 'center', background: 'transparent',
                     border: `1px dashed ${C.border}` }}>
          <MenuBookRounded sx={{ fontSize: 30, color: alpha(C.accent, 0.5), mb: 1.25 }} />
          <Typography sx={{ fontSize: '0.88rem', color: C.muted, lineHeight: 1.7,
                            maxWidth: 400, mx: 'auto' }}>
            Import a text in Memory → Knowledge Base and you can read straight
            through it here.
          </Typography>
        </Paper>
      )}

      {active.map((plan) => {
        const days = plan.read_through_days ?? []
        const done = days.filter((d) => d.status === 'read').length
        const today = days.find((d) => d.day === plan.current_day)
          ?? days.find((d) => d.status === 'pending')

        return (
          <Paper key={plan.id} sx={{ p: 3, background: 'transparent',
                                     border: `1px solid ${C.border}` }}>
            <Stack direction="row" alignItems="flex-start" spacing={2}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <JourneyHeading size="1.08rem">{plan.title}</JourneyHeading>
                <Typography sx={{ fontSize: '0.79rem', color: C.muted, mt: 0.4 }}>
                  {plan.source_title}
                </Typography>
              </Box>
              <Tooltip title="Delete">
                <IconButton size="small"
                  onClick={() => setConfirm({ id: plan.id, title: plan.title })}>
                  <DeleteOutlineRounded sx={{ fontSize: 18, color: C.muted }} />
                </IconButton>
              </Tooltip>
            </Stack>

            <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 2, mb: 2 }}>
              <LinearProgress
                variant="determinate"
                value={days.length ? (done / days.length) * 100 : 0}
                sx={{
                  flex: 1, height: 5, borderRadius: 3,
                  backgroundColor: alpha(C.accent, 0.12),
                  '& .MuiLinearProgress-bar': { backgroundColor: C.accent, borderRadius: 3 },
                }}
              />
              <Typography sx={{ fontSize: '0.78rem', color: C.muted,
                                fontVariantNumeric: 'tabular-nums' }}>
                {done} / {days.length}
              </Typography>
            </Stack>

            {today ? (
              <Stack direction="row" alignItems="center" spacing={2}>
                <Box sx={{ flex: 1 }}>
                  <Eyebrow>Day {today.day}</Eyebrow>
                  <Typography sx={{ fontSize: '0.92rem', color: C.primary, mt: 0.4 }}>
                    {/* The label is the first passage's reference. Saying
                        "from John 1:1" is honest about that; printing a raw
                        ordinal range would show "passages 26001–26050" for a
                        book that happens to start deep inside a large source. */}
                    {today.label ? `from ${today.label}` : `day ${today.day}`}
                  </Typography>
                </Box>
                <Button variant="contained" size="small"
                  onClick={() => openDay(plan, today)}
                  sx={{ textTransform: 'none', borderRadius: '10px' }}>
                  Read
                </Button>
              </Stack>
            ) : (
              <Typography sx={{ fontSize: '0.88rem', color: C.muted }}>
                Every day read.
              </Typography>
            )}
          </Paper>
        )
      })}

      {finished.length > 0 && (
        <Box>
          <Eyebrow>Finished</Eyebrow>
          <Stack spacing={0.75} sx={{ mt: 1.25 }}>
            {finished.map((p) => (
              <Stack key={p.id} direction="row" spacing={1.5} alignItems="center">
                <CheckRounded sx={{ fontSize: 15, color: C.good }} />
                <Typography sx={{ fontSize: '0.87rem', color: C.secondary }}>
                  {p.title}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Box>
      )}

      <NewPlanDialog
        open={creating}
        sources={ready}
        onClose={() => setCreating(false)}
        onCreate={(v) => create.mutate(v, { onSuccess: () => setCreating(false) })}
        pending={create.isPending}
      />

      {/* ── The reading view ────────────────────────────────────────────
          Full screen, nothing but the text. Everything the rest of the app
          puts on screen is a reason to stop reading. */}
      <Dialog open={Boolean(reading)} onClose={() => setReading(null)} maxWidth="sm" fullWidth>
        <DialogContent sx={{ px: { xs: 3, sm: 5 }, py: 4 }}>
          {reading && (
            <>
              <Eyebrow>
                {reading.plan.title} · day {reading.day.day} of {reading.plan.total_days}
              </Eyebrow>

              <Box sx={{ mt: 3 }}>
                {passages === null ? (
                  <CircularProgress size={20} />
                ) : passages.length === 0 ? (
                  <Typography sx={{ fontSize: '0.88rem', color: C.muted }}>
                    These passages are no longer in your library.
                  </Typography>
                ) : (
                  <Stack spacing={3.5}>
                    {passages.map((p) => (
                      <Scripture
                        key={p.id}
                        reference={p.reference}
                        text={p.content}
                        size="reading"
                        onHighlight={() => highlights.save.mutate({
                          chunk_id: p.id,
                          reference: p.reference,
                          content: p.content,
                          source_title: reading.plan.source_title,
                        })}
                      />
                    ))}
                  </Stack>
                )}
              </Box>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ px: { xs: 3, sm: 5 }, pb: 3 }}>
          <Button onClick={() => setReading(null)} sx={{ textTransform: 'none' }}>
            Later
          </Button>
          <Button
            variant="contained" startIcon={<CheckRounded />}
            onClick={() => {
              markRead.mutate({
                dayId: reading.day.id,
                readThroughId: reading.plan.id,
                day: reading.day.day,
                totalDays: reading.plan.total_days,
              })
              setReading(null)
            }}
            sx={{ textTransform: 'none', borderRadius: '10px' }}
          >
            Read
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm ? `Delete "${confirm.title}"?` : ''}
        body="The plan and its progress go. Your highlights stay."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => { remove.mutate(confirm.id); setConfirm(null) }}
      />
    </Stack>
  )
}

function NewPlanDialog({ open, sources, onClose, onCreate, pending }) {
  const [sourceId, setSourceId] = useState('')
  const [days, setDays] = useState(30)

  useEffect(() => {
    if (open && sources.length && !sourceId) setSourceId(sources[0].id)
  }, [open, sources, sourceId])

  const source = sources.find((s) => s.id === sourceId)

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontSize: '1.05rem' }}>Read through a text</DialogTitle>
      <DialogContent>
        <Stack spacing={2.75} sx={{ pt: 1 }}>
          <Select size="small" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            {sources.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.title}{s.edition ? ` (${s.edition})` : ''}
              </MenuItem>
            ))}
          </Select>

          <Box>
            <Eyebrow>Over how long</Eyebrow>
            <ToggleButtonGroup
              exclusive size="small" value={days} sx={{ mt: 1, flexWrap: 'wrap' }}
              onChange={(_, v) => v && setDays(v)}
            >
              {LENGTHS.map((d) => (
                <ToggleButton key={d} value={d} sx={{ px: 1.75, textTransform: 'none' }}>
                  {d < 365 ? `${d}d` : '1y'}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          {source?.chunk_count > 0 && (
            <Typography sx={{ fontSize: '0.83rem', color: C.muted, lineHeight: 1.7 }}>
              About {Math.max(1, Math.round(source.chunk_count / days))} passages a day.
              {days > source.chunk_count && (
                // Said before they commit, rather than discovered afterwards.
                <> This text only has {source.chunk_count}, so the plan will be
                   shortened to {source.chunk_count} days.</>
              )}
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disabled={!sourceId || pending}
          onClick={() => onCreate({ sourceId, days })}
          sx={{ textTransform: 'none' }}>
          {pending ? 'Building…' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
