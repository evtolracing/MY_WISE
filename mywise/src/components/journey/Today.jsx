// src/components/journey/Today.jsx
//
// One card holding the whole day: the passage, the step, what to pray for.
//
// The reason this exists rather than four separate panels is that a practice
// is abandoned at the moment it becomes a list of chores. "Open the app, find
// your path, find your prayers, find today's reading" is four decisions before
// anything has happened. This is none.

import { useState } from 'react'
import {
  Box, Typography, Paper, Stack, Button, Chip, IconButton, Tooltip, alpha,
  CircularProgress, TextField, Collapse,
} from '@mui/material'
import {
  CheckRounded, WbTwilightRounded, FavoriteRounded, MenuBookRounded,
  SelfImprovementRounded, ExpandMoreRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import Scripture, { JourneyHeading, Eyebrow } from './Scripture'
import { useActivePath, usePathActions } from '@/hooks/useJourney'
import {
  useDailyBread, usePrayers, usePrayerActions, useHighlightActions, useMemoryCards,
  localDate,
} from '@/hooks/usePractice'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
  get good() { return tokens.status.success },
}

/** Time-of-day greeting. Small touch, but it makes the page feel addressed. */
function greeting() {
  const h = new Date().getHours()
  if (h < 5) return 'Still awake'
  if (h < 12) return 'This morning'
  if (h < 18) return 'This afternoon'
  return 'This evening'
}

export default function Today({ onOpenMemorise, onOpenLectio }) {
  const { data: path } = useActivePath()
  const pathActions = usePathActions()
  const { data: bread, isLoading: breadLoading } = useDailyBread()
  const { data: prayers = [] } = usePrayers()
  const prayerActions = usePrayerActions()
  const highlights = useHighlightActions()
  const { due } = useMemoryCards()

  const [note, setNote] = useState('')
  const [showAllPrayers, setShowAllPrayers] = useState(false)

  const steps = path?.path_steps ?? []
  const step = steps.find((s) => s.day === path?.current_day)
    ?? steps.find((s) => s.status === 'pending')

  const daily = prayers.filter((p) => p.status === 'open' && p.is_daily)
  const open = prayers.filter((p) => p.status === 'open')
  const shown = showAllPrayers ? open : daily.length ? daily : open.slice(0, 3)

  const today = localDate()
  const prayedToday = (p) => p.last_prayed_at?.slice(0, 10) === today

  const nothingToShow = !step && !bread && open.length === 0 && due.length === 0

  if (nothingToShow && !breadLoading) {
    return (
      <Paper sx={{ p: 4, textAlign: 'center', background: 'transparent',
                   border: `1px dashed ${C.border}` }}>
        <WbTwilightRounded sx={{ fontSize: 36, color: alpha(C.accent, 0.5), mb: 1.5 }} />
        <JourneyHeading size="1.1rem" sx={{ mb: 1 }}>Nothing set for today</JourneyHeading>
        <Typography sx={{ fontSize: '0.86rem', color: C.muted, lineHeight: 1.75,
                          maxWidth: 420, mx: 'auto' }}>
          Add something to pray for, import a text, or start a path — and this is
          where it will meet you each day.
        </Typography>
      </Paper>
    )
  }

  return (
    <Stack spacing={2.5}>
      {/* ── The passage ────────────────────────────────────────────────── */}
      <Paper sx={{ p: 3, background: `linear-gradient(160deg, ${alpha(C.accent, 0.055)}, transparent 70%)`,
                   border: `1px solid ${alpha(C.accent, 0.22)}` }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
          <MenuBookRounded sx={{ fontSize: 16, color: C.accent }} />
          <Eyebrow colour={C.accent}>{greeting()}</Eyebrow>
          {bread?.reason === 'highlight' && (
            <Tooltip title="You marked this once before">
              <Chip size="small" label="from your highlights"
                sx={{ height: 17, fontSize: '0.64rem',
                      background: alpha(C.calm, 0.14), color: C.calm }} />
            </Tooltip>
          )}
        </Stack>

        {breadLoading ? (
          <CircularProgress size={18} />
        ) : bread ? (
          <>
            <Scripture
              reference={bread.reference}
              text={bread.content}
              source={bread.source_title}
              size="reading"
              onHighlight={() => highlights.save.mutate({
                // chunk_id matters: without it the highlight cannot be matched
                // back to its passage, so it duplicates on every save and can
                // never be re-served as "from your highlights".
                chunk_id: bread.chunk_id,
                reference: bread.reference,
                content: bread.content,
                source_title: bread.source_title,
              })}
            />
            <Button
              size="small"
              startIcon={<SelfImprovementRounded sx={{ fontSize: 16 }} />}
              onClick={() => onOpenLectio?.({
                reference: bread.reference,
                passage: bread.content,
                sourceTitle: bread.source_title,
              })}
              sx={{ mt: 2, textTransform: 'none', fontSize: '0.8rem', color: C.secondary }}
            >
              Sit with this slowly
            </Button>
          </>
        ) : (
          <Typography sx={{ fontSize: '0.88rem', color: C.muted, lineHeight: 1.75 }}>
            Import a text in Memory → Knowledge Base and a passage will be waiting
            here each morning — from your own library, in your own translation.
          </Typography>
        )}
      </Paper>

      {/* ── Today's step ───────────────────────────────────────────────── */}
      {step && (
        <Paper sx={{ p: 3, background: 'transparent', border: `1px solid ${C.border}` }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <Eyebrow>{path.title} · day {step.day} of {path.total_days}</Eyebrow>
          </Stack>

          <JourneyHeading size="1.15rem" sx={{ mb: step.reading_text ? 2 : 1.5 }}>
            {step.title}
          </JourneyHeading>

          {step.reading_text && (
            <Scripture
              reference={step.reading_reference}
              text={step.reading_text}
              sx={{ mb: 2 }}
              onHighlight={() => highlights.save.mutate({
                chunk_id: step.reading_chunk_id,
                reference: step.reading_reference,
                content: step.reading_text,
              })}
            />
          )}

          {step.reflection_prompt && (
            <Typography sx={{ fontSize: '0.95rem', color: C.primary, mb: 2, lineHeight: 1.75 }}>
              {step.reflection_prompt}
            </Typography>
          )}

          {step.practice && (
            <Chip size="small" label={step.practice}
              sx={{ mb: 2, height: 'auto', py: 0.8, fontSize: '0.79rem',
                    background: alpha(C.calm, 0.12), color: C.calm,
                    '& .MuiChip-label': { whiteSpace: 'normal', lineHeight: 1.55 } }} />
          )}

          <TextField
            fullWidth multiline minRows={2} size="small"
            placeholder="Anything worth keeping from today…"
            value={note} onChange={(e) => setNote(e.target.value)}
            sx={{ mb: 1.5 }}
          />

          <Button
            variant="contained" startIcon={<CheckRounded />}
            disabled={pathActions.completeStep.isPending}
            onClick={() => pathActions.completeStep.mutate(
              { stepId: step.id, note: note.trim() || null },
              { onSuccess: () => setNote('') },
            )}
            sx={{ textTransform: 'none', fontSize: '0.85rem', borderRadius: '10px' }}
          >
            Done for today
          </Button>
        </Paper>
      )}

      {/* ── Prayer ─────────────────────────────────────────────────────── */}
      {open.length > 0 && (
        <Paper sx={{ p: 3, background: 'transparent', border: `1px solid ${C.border}` }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
            <FavoriteRounded sx={{ fontSize: 15, color: C.calm }} />
            <Eyebrow>Holding today</Eyebrow>
          </Stack>

          <Stack spacing={1}>
            {shown.map((p) => {
              const done = prayedToday(p)
              return (
                <Stack key={p.id} direction="row" alignItems="center" spacing={1.5}
                  sx={{ py: 0.75, opacity: done ? 0.6 : 1 }}>
                  <IconButton
                    size="small"
                    onClick={() => prayerActions.markPrayed.mutate(p.id)}
                    sx={{
                      width: 26, height: 26,
                      border: `1.5px solid ${done ? C.good : alpha(C.calm, 0.45)}`,
                      color: done ? C.good : 'transparent',
                    }}
                  >
                    <CheckRounded sx={{ fontSize: 14 }} />
                  </IconButton>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: '0.92rem', color: C.primary }}>
                      {p.subject}
                    </Typography>
                    {p.detail && (
                      <Typography sx={{ fontSize: '0.8rem', color: C.muted }}>
                        {p.detail}
                      </Typography>
                    )}
                  </Box>
                  {p.times_prayed > 0 && (
                    // "Held 40 times" reads very differently from "40 day
                    // streak". One is a record of faithfulness, the other is
                    // something you can break.
                    <Tooltip title={`You have held this ${p.times_prayed} times`}>
                      <Typography sx={{ fontSize: '0.74rem', color: C.muted,
                                        fontVariantNumeric: 'tabular-nums' }}>
                        ×{p.times_prayed}
                      </Typography>
                    </Tooltip>
                  )}
                </Stack>
              )
            })}
          </Stack>

          {open.length > shown.length && (
            <Button size="small" endIcon={<ExpandMoreRounded />}
              onClick={() => setShowAllPrayers(true)}
              sx={{ mt: 1, textTransform: 'none', fontSize: '0.8rem', color: C.muted }}>
              {open.length - shown.length} more
            </Button>
          )}
        </Paper>
      )}

      {/* ── Review ─────────────────────────────────────────────────────── */}
      <Collapse in={due.length > 0}>
        <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
          <Stack direction="row" alignItems="center" spacing={2}>
            <Box sx={{ flex: 1 }}>
              <Typography sx={{ fontSize: '0.92rem', color: C.primary }}>
                {due.length} {due.length === 1 ? 'passage' : 'passages'} to review
              </Typography>
              <Typography sx={{ fontSize: '0.8rem', color: C.muted }}>
                A few minutes keeps them.
              </Typography>
            </Box>
            <Button variant="outlined" size="small" onClick={onOpenMemorise}
              sx={{ textTransform: 'none', fontSize: '0.82rem' }}>
              Review
            </Button>
          </Stack>
        </Paper>
      </Collapse>
    </Stack>
  )
}
