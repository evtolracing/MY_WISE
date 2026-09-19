// src/components/journey/Lectio.jsx
//
// Lectio divina: read, reflect, respond, rest.
//
// The constraint IS the practice. Four movements over one short passage, one
// at a time, with no way to see the next before finishing this one. A version
// of this that showed all four boxes at once would be a form, and people fill
// forms in as fast as they can — which is the exact opposite of the exercise.
//
// The passage stays on screen throughout. You are not being asked to remember
// it; you are being asked to stay with it.

import { useState } from 'react'
import {
  Box, Typography, Dialog, DialogContent, Stack, Button, TextField,
  IconButton, LinearProgress, alpha, Fade, Tooltip,
} from '@mui/material'
import { CloseRounded, ArrowForwardRounded, CheckRounded } from '@mui/icons-material'
import { tokens } from '@/theme'
import Scripture, { JourneyHeading, Eyebrow, SERIF } from './Scripture'
import { useLectio, LECTIO_STAGES } from '@/hooks/usePractice'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
}

export function LectioDialog({ open, passage, onClose }) {
  const lectio = useLectio()

  const [session, setSession] = useState(null)
  const [stageIndex, setStageIndex] = useState(0)
  const [notes, setNotes] = useState({})
  const [word, setWord] = useState('')

  const stage = LECTIO_STAGES[stageIndex]
  const isLast = stageIndex === LECTIO_STAGES.length - 1

  const begin = () => {
    lectio.begin.mutate(passage, {
      onSuccess: (s) => { setSession(s); setStageIndex(0); setNotes({}); setWord('') },
    })
  }

  const next = () => {
    const patch = { [stage.field]: notes[stage.field]?.trim() || null }
    // The word or phrase that stood out is the heart of the practice, so it is
    // kept as its own column rather than buried in the reflect note.
    if (stage.key === 'meditatio' && word.trim()) patch.word_that_stood_out = word.trim()

    if (session) {
      lectio.update.mutate({
        id: session.id,
        ...patch,
        stage: isLast ? 'done' : LECTIO_STAGES[stageIndex + 1].key,
      })
    }

    if (isLast) {
      if (session) lectio.finish.mutate({ id: session.id })
      close()
    } else {
      setStageIndex((i) => i + 1)
    }
  }

  const close = () => {
    setSession(null)
    setStageIndex(0)
    setNotes({})
    setWord('')
    onClose()
  }

  if (!passage) return null

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth
      PaperProps={{ sx: { borderRadius: 2 } }}>
      <DialogContent sx={{ p: 0 }}>
        <LinearProgress
          variant="determinate"
          value={session ? ((stageIndex + 1) / LECTIO_STAGES.length) * 100 : 0}
          sx={{
            height: 3, backgroundColor: alpha(C.calm, 0.12),
            '& .MuiLinearProgress-bar': { backgroundColor: C.calm },
          }}
        />

        <Box sx={{ p: 3.5 }}>
          <Stack direction="row" alignItems="center" sx={{ mb: 2.5 }}>
            <Eyebrow colour={C.calm}>
              {session ? `${stageIndex + 1} of 4 · ${stage.name}` : 'Lectio divina'}
            </Eyebrow>
            <Box sx={{ flex: 1 }} />
            <IconButton size="small" onClick={close}>
              <CloseRounded sx={{ fontSize: 18, color: C.muted }} />
            </IconButton>
          </Stack>

          {/* The passage stays put the whole way through. */}
          <Box sx={{
            p: 2.5, mb: 3, borderRadius: 1.5,
            background: alpha(C.calm, 0.05),
            border: `1px solid ${alpha(C.calm, 0.2)}`,
          }}>
            <Scripture
              reference={passage.reference}
              text={passage.passage}
              source={passage.sourceTitle}
              size={session ? 'normal' : 'reading'}
              sx={{ pl: 0, borderLeft: 'none' }}
            />
          </Box>

          {!session ? (
            <Box>
              <Typography sx={{ fontSize: '0.9rem', color: C.secondary, lineHeight: 1.8,
                                mb: 2.5 }}>
                Four movements, one at a time. Read it, notice what stays with you,
                say something back, then stop talking. Ten minutes is plenty.
              </Typography>
              <Stack spacing={1} sx={{ mb: 3 }}>
                {LECTIO_STAGES.map((s, i) => (
                  <Stack key={s.key} direction="row" spacing={1.5} alignItems="baseline">
                    <Typography sx={{ fontFamily: SERIF, fontSize: '0.95rem',
                                      color: C.calm, width: 20 }}>
                      {i + 1}
                    </Typography>
                    <Box>
                      <Typography sx={{ fontSize: '0.88rem', color: C.primary }}>
                        {s.name}
                      </Typography>
                      <Typography sx={{ fontSize: '0.82rem', color: C.muted }}>
                        {s.prompt}
                      </Typography>
                    </Box>
                  </Stack>
                ))}
              </Stack>
              <Button variant="contained" fullWidth onClick={begin}
                disabled={lectio.begin.isPending}
                sx={{ textTransform: 'none', borderRadius: '10px' }}>
                Begin
              </Button>
            </Box>
          ) : (
            <Fade in key={stage.key}>
              <Box>
                <JourneyHeading size="1.1rem" sx={{ mb: 1 }}>{stage.name}</JourneyHeading>
                <Typography sx={{ fontSize: '0.9rem', color: C.secondary, mb: 2.5,
                                  lineHeight: 1.75 }}>
                  {stage.prompt}
                </Typography>

                {stage.key === 'meditatio' && (
                  <TextField
                    fullWidth size="small" sx={{ mb: 2 }}
                    label="The word or phrase"
                    value={word} onChange={(e) => setWord(e.target.value)}
                  />
                )}

                <TextField
                  fullWidth multiline
                  minRows={stage.key === 'contemplatio' ? 2 : 4}
                  placeholder={stage.key === 'contemplatio'
                    ? 'Only if something remains.'
                    : 'Write as much or as little as you like.'}
                  value={notes[stage.field] ?? ''}
                  onChange={(e) => setNotes((n) => ({ ...n, [stage.field]: e.target.value }))}
                  sx={{ mb: 2.5 }}
                />

                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Button
                    variant="contained"
                    endIcon={isLast ? <CheckRounded /> : <ArrowForwardRounded />}
                    onClick={next}
                    sx={{ textTransform: 'none', borderRadius: '10px' }}
                  >
                    {isLast ? 'Finish' : `On to ${LECTIO_STAGES[stageIndex + 1].name.toLowerCase()}`}
                  </Button>
                  {/* Every movement is skippable. A practice that will not let
                      you move on is a practice people close the tab on. */}
                  <Button onClick={next} sx={{ textTransform: 'none', color: C.muted,
                                               fontSize: '0.83rem' }}>
                    Nothing to write
                  </Button>
                </Stack>
              </Box>
            </Fade>
          )}
        </Box>
      </DialogContent>
    </Dialog>
  )
}

/** Past sittings, for the Journey page. */
export function LectioHistory() {
  const { sessions } = useLectio()
  const done = (sessions.data ?? []).filter((s) => s.completed_at)

  if (done.length === 0) return null

  return (
    <Box>
      <Eyebrow>Passages you have sat with</Eyebrow>
      <Stack spacing={1.25} sx={{ mt: 1.5 }}>
        {done.slice(0, 10).map((s) => (
          <Box key={s.id} sx={{ px: 2, py: 1.5, border: `1px solid ${C.border}`,
                                borderRadius: 1 }}>
            <Stack direction="row" spacing={1.5} alignItems="baseline">
              <Typography sx={{ fontFamily: SERIF, fontSize: '0.95rem', color: C.accent }}>
                {s.reference ?? 'a passage'}
              </Typography>
              <Typography sx={{ fontSize: '0.75rem', color: C.muted }}>
                {new Date(s.completed_at).toLocaleDateString(undefined,
                  { day: 'numeric', month: 'short' })}
              </Typography>
            </Stack>
            {s.word_that_stood_out && (
              <Typography sx={{ fontSize: '0.86rem', color: C.secondary, mt: 0.5,
                                fontStyle: 'italic' }}>
                “{s.word_that_stood_out}”
              </Typography>
            )}
          </Box>
        ))}
      </Stack>
    </Box>
  )
}
