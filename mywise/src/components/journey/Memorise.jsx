// src/components/journey/Memorise.jsx
//
// Reviewing passages you have marked.
//
// The design decision that matters: you are shown the REFERENCE, you try to
// recall the text, and only then do you see it. Not the other way round.
// Showing the text first and asking "did you know this?" is a recognition
// test, and recognition feels like knowing right up until the moment you need
// to say the words and cannot.
//
// The grade buttons are honest about what each one costs, because a queue
// where everything is graded "good" teaches nothing and a queue where
// everything is "again" is abandoned by Thursday.

import { useState, useEffect } from 'react'
import {
  Box, Typography, Paper, Stack, Button, Dialog, DialogContent, LinearProgress,
  IconButton, Tooltip, alpha, Chip,
} from '@mui/material'
import {
  CloseRounded, VisibilityRounded, DeleteOutlineRounded, CheckCircleRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import Scripture, { JourneyHeading, Eyebrow, SERIF } from './Scripture'
import { useMemoryCards, localDate } from '@/hooks/usePractice'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
  get good() { return tokens.status.success },
  get warn() { return tokens.status.warning },
}

const GRADES = [
  { grade: 0, label: 'Again',  hint: 'Back tomorrow',      colour: () => C.warn },
  { grade: 1, label: 'Hard',   hint: 'Sooner than usual',  colour: () => C.secondary },
  { grade: 2, label: 'Good',   hint: 'The normal step',    colour: () => C.accent },
  { grade: 3, label: 'Easy',   hint: 'Push it further out', colour: () => C.good },
]

/** "in 6 days", "in 2 months" — a schedule nobody has to do arithmetic on. */
function describeInterval(days) {
  if (days <= 1) return 'tomorrow'
  if (days < 30) return `in ${days} days`
  if (days < 365) {
    const m = Math.round(days / 30)
    return `in ${m} ${m === 1 ? 'month' : 'months'}`
  }
  const y = (days / 365).toFixed(1).replace(/\.0$/, '')
  return `in ${y} ${y === '1' ? 'year' : 'years'}`
}

export function MemoriseDialog({ open, onClose }) {
  const { due, review, remove, isFetching } = useMemoryCards()

  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [done, setDone] = useState(0)
  // Frozen when the session opens. Without this, grading a card removes it
  // from `due` and every remaining card shifts down by one under the cursor.
  const [queue, setQueue] = useState([])

  useEffect(() => {
    // Not while a refetch is in flight. Closing a session invalidates the
    // query, and react-query serves the previous (now wrong) data until the
    // refetch lands — so reopening immediately would seed the queue with the
    // cards just reviewed and advance their intervals a second time.
    if (open && !isFetching) {
      setQueue(due)
      setIndex(0)
      setRevealed(false)
      setDone(0)
    }
    // Deliberately not keyed on `due`: re-seeding mid-session is the bug the
    // frozen queue exists to prevent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isFetching])

  const card = queue[index]
  const finished = index >= queue.length

  const grade = (g) => {
    if (!card) return
    const target = card
    review.mutate({ id: target.id, grade: g }, {
      // A failed grade used to vanish: the toast appeared, the cursor had
      // already moved on, and the frozen queue meant it could not be retried.
      // Putting it back on the end is the least surprising recovery.
      onError: () => {
        setQueue((q) => [...q, target])
        setDone((n) => Math.max(0, n - 1))
      },
    })
    setDone((n) => n + 1)
    setIndex((i) => i + 1)
    setRevealed(false)
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth
      PaperProps={{ sx: { borderRadius: 2 } }}>
      <DialogContent sx={{ p: 0 }}>
        <LinearProgress
          variant="determinate"
          value={queue.length ? (done / queue.length) * 100 : 100}
          sx={{
            height: 3,
            backgroundColor: alpha(C.accent, 0.12),
            '& .MuiLinearProgress-bar': { backgroundColor: C.accent },
          }}
        />

        <Box sx={{ p: 3.5 }}>
          <Stack direction="row" alignItems="center" sx={{ mb: 3 }}>
            <Eyebrow>
              {finished ? 'Done' : `${index + 1} of ${queue.length}`}
            </Eyebrow>
            <Box sx={{ flex: 1 }} />
            {card && (
              <Tooltip title="Stop reviewing this passage">
                <IconButton size="small" onClick={() => {
                  remove.mutate(card.id)
                  // Counted too, or the progress bar never reaches the end.
                  setDone((n) => n + 1)
                  setIndex((i) => i + 1)
                  setRevealed(false)
                }}>
                  <DeleteOutlineRounded sx={{ fontSize: 17, color: C.muted }} />
                </IconButton>
              </Tooltip>
            )}
            <IconButton size="small" onClick={onClose}>
              <CloseRounded sx={{ fontSize: 18, color: C.muted }} />
            </IconButton>
          </Stack>

          {finished ? (
            <Box sx={{ textAlign: 'center', py: 4 }}>
              <CheckCircleRounded sx={{ fontSize: 40, color: C.good, mb: 2 }} />
              <JourneyHeading size="1.15rem" sx={{ mb: 1 }}>
                {done === 0 ? 'Nothing due' : 'That is today done'}
              </JourneyHeading>
              <Typography sx={{ fontSize: '0.87rem', color: C.muted, lineHeight: 1.7 }}>
                {done === 0
                  ? 'Come back when something comes round again.'
                  : `${done} ${done === 1 ? 'passage' : 'passages'} reviewed.`}
              </Typography>
              <Button onClick={onClose} variant="outlined"
                sx={{ mt: 3, textTransform: 'none' }}>
                Close
              </Button>
            </Box>
          ) : (
            <>
              {/* The reference alone, first. Recall, not recognition. */}
              <Typography sx={{
                fontFamily: SERIF, fontSize: '1.5rem', color: C.accent,
                textAlign: 'center', mb: 1,
              }}>
                {card.reference}
              </Typography>
              {card.source_title && (
                <Typography sx={{ fontSize: '0.78rem', color: C.muted,
                                  textAlign: 'center', mb: 3 }}>
                  {card.source_title}
                </Typography>
              )}

              {revealed ? (
                <Box sx={{
                  p: 2.5, borderRadius: 1.5, mb: 3,
                  background: alpha(C.accent, 0.045),
                  border: `1px solid ${alpha(C.accent, 0.2)}`,
                }}>
                  <Scripture reference={null} text={card.content} size="normal" sx={{ pl: 0, borderLeft: 'none' }} />
                </Box>
              ) : (
                <Box sx={{ textAlign: 'center', py: 5 }}>
                  <Typography sx={{ fontSize: '0.88rem', color: C.muted, mb: 3,
                                    lineHeight: 1.75, maxWidth: 340, mx: 'auto' }}>
                    Say it, or write it out. Then check.
                  </Typography>
                  <Button
                    variant="outlined"
                    startIcon={<VisibilityRounded sx={{ fontSize: 17 }} />}
                    onClick={() => setRevealed(true)}
                    sx={{ textTransform: 'none' }}
                  >
                    Show me
                  </Button>
                </Box>
              )}

              {revealed && (
                <>
                  <Typography sx={{ fontSize: '0.8rem', color: C.muted, textAlign: 'center',
                                    mb: 1.5 }}>
                    How did that go?
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    {GRADES.map((g) => (
                      <Tooltip key={g.grade} title={g.hint}>
                        <Button
                          fullWidth variant="outlined" size="small"
                          onClick={() => grade(g.grade)}
                          sx={{
                            flexDirection: 'column', py: 1, textTransform: 'none',
                            borderColor: alpha(g.colour(), 0.4), color: g.colour(),
                            '&:hover': {
                              borderColor: g.colour(),
                              background: alpha(g.colour(), 0.07),
                            },
                          }}
                        >
                          <Typography sx={{ fontSize: '0.84rem' }}>{g.label}</Typography>
                        </Button>
                      </Tooltip>
                    ))}
                  </Stack>
                </>
              )}
            </>
          )}
        </Box>
      </DialogContent>
    </Dialog>
  )
}

/** The list, for the Memorise tab. */
export default function MemorisePanel({ onReview }) {
  const { cards, due } = useMemoryCards()
  const today = localDate()

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="flex-start" spacing={2}>
        <Box sx={{ flex: 1 }}>
          <JourneyHeading size="1.2rem">Memorise</JourneyHeading>
          <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, lineHeight: 1.7 }}>
            Passages come back at widening intervals. Get one right and you will
            not see it again for a while.
          </Typography>
        </Box>
        {due.length > 0 && (
          <Button variant="contained" onClick={onReview}
            sx={{ textTransform: 'none', fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
            Review {due.length}
          </Button>
        )}
      </Stack>

      {cards.length === 0 ? (
        <Paper sx={{ p: 3.5, textAlign: 'center', background: 'transparent',
                     border: `1px dashed ${C.border}` }}>
          <Typography sx={{ fontSize: '0.88rem', color: C.muted, lineHeight: 1.7,
                            maxWidth: 400, mx: 'auto' }}>
            Nothing here yet. Save a passage from anywhere in the app, then choose
            <em> Memorise</em> on it.
          </Typography>
        </Paper>
      ) : (
        <Stack spacing={1}>
          {cards.map((c) => {
            const isDue = c.due_on <= today
            return (
              <Stack key={c.id} direction="row" alignItems="center" spacing={1.5}
                sx={{ px: 2, py: 1.5, border: `1px solid ${C.border}`, borderRadius: 1 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontFamily: SERIF, fontSize: '1rem', color: C.primary }}>
                    {c.reference}
                  </Typography>
                  <Typography sx={{ fontSize: '0.8rem', color: C.muted,
                                    overflow: 'hidden', textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap', maxWidth: 420 }}>
                    {c.content}
                  </Typography>
                </Box>
                <Chip
                  size="small"
                  label={isDue ? 'due' : describeInterval(
                    Math.max(1, Math.round((new Date(c.due_on) - new Date(today)) / 86400000)),
                  )}
                  sx={{
                    height: 20, fontSize: '0.7rem',
                    background: alpha(isDue ? C.accent : C.muted, 0.12),
                    color: isDue ? C.accent : C.muted,
                  }}
                />
              </Stack>
            )
          })}
        </Stack>
      )}
    </Stack>
  )
}
