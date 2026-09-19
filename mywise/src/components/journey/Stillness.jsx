// src/components/journey/Stillness.jsx
//
// A timer for silence.
//
// Two decisions that make it usable rather than merely present:
//
//   THE CLOCK COUNTS DOWN BUT IS NOT THE POINT, so it is set very quietly —
//   large, thin, low contrast. A bright timer is a thing to watch, and
//   watching the clock is the opposite of the exercise.
//
//   ELAPSED TIME IS TRACKED FROM A TIMESTAMP, not by counting interval ticks.
//   Browsers throttle timers in background tabs to once a minute or stop them
//   entirely, so a tick-counter shows four minutes after a ten-minute sit with
//   the screen off — which is most sits.

import { useState, useEffect, useRef } from 'react'
import {
  Box, Typography, Paper, Stack, Button, ToggleButtonGroup, ToggleButton,
  TextField, IconButton, alpha, Tooltip,
} from '@mui/material'
import {
  PlayArrowRounded, PauseRounded, StopRounded, SelfImprovementRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { JourneyHeading, Eyebrow, SERIF } from './Scripture'
import { useStillness } from '@/hooks/usePractice'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
}

const LENGTHS = [2, 5, 10, 15, 20, 30]

const mmss = (s) =>
  `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, '0')}`

/**
 * A soft tone, synthesised rather than loaded, and SCHEDULED rather than fired.
 *
 * Two problems this solves, both of which broke the one promise the feature
 * makes — "the bell will tell you when":
 *
 *   A fresh AudioContext created outside a user gesture starts suspended on
 *   Safari and iOS, and in a hidden tab everywhere. The completion tone was
 *   therefore silent in exactly the situation people use a meditation timer:
 *   screen off, app in the background. So the context is created once, on the
 *   tap that starts the session, and kept.
 *
 *   Firing the tone from a setInterval callback means it arrives whenever the
 *   browser next runs timers — clamped to once a minute in a background tab,
 *   frozen entirely on mobile. So the tone is queued into the audio thread at
 *   start time with `osc.start(ctx.currentTime + secondsRemaining)`, where the
 *   browser's timer throttling cannot reach it.
 */
function tone(ctx, atSeconds, volume = 0.25) {
  const at = ctx.currentTime + Math.max(atSeconds, 0)
  const stops = []
  for (const [freq, delay] of [[528, 0], [792, 0.04]]) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0, at + delay)
    gain.gain.linearRampToValueAtTime(volume, at + delay + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + delay + 2.6)
    osc.connect(gain).connect(ctx.destination)
    osc.start(at + delay)
    osc.stop(at + delay + 2.8)
    stops.push(osc)
  }
  return stops
}

function makeAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return null
    const ctx = new Ctx()
    // Created inside the start gesture, so this resolves rather than sitting
    // suspended for the whole session.
    ctx.resume?.().catch(() => {})
    return ctx
  } catch {
    // Audio refused outright. Silence is an acceptable outcome for a silence
    // timer; everything else still works.
    return null
  }
}

export default function Stillness() {
  const { sessions, record } = useStillness()

  const [minutes, setMinutes] = useState(10)
  const [intention, setIntention] = useState('')
  const [running, setRunning] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  // Wall-clock anchors. See the note at the top of the file.
  const startedAt = useRef(null)
  const accumulated = useRef(0)
  const audio = useRef(null)
  const scheduled = useRef([])

  const total = minutes * 60
  const left = Math.max(0, total - elapsed)
  const progress = total ? Math.min(elapsed / total, 1) : 0

  useEffect(() => {
    if (!running) return
    const id = setInterval(() => {
      if (!startedAt.current) return
      const since = (Date.now() - startedAt.current) / 1000
      setElapsed(accumulated.current + since)
    }, 250)
    return () => clearInterval(id)
  }, [running])

  // The interval only drives the display. The bell is already queued in the
  // audio thread, so a throttled tab shows a stale clock and still rings on
  // time.
  useEffect(() => {
    if (running && elapsed >= total) finish(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsed, running, total])

  // A session in progress must survive a tab switch, a reload, or wandering
  // off to another page. Without this, eighteen minutes into a twenty-minute
  // sit, tapping another tab unmounts the component and the whole thing is
  // gone — never recorded, never logged.
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('wise:stillness') ?? 'null')
      if (!saved?.startedAt) return

      const plannedSecs = (saved.minutes ?? 10) * 60
      const secs = (saved.accumulated ?? 0) + (Date.now() - saved.startedAt) / 1000

      if (secs >= plannedSecs) {
        // The sit already ran its length while the component was unmounted —
        // a tab switch, a reload, a wander off to another page. Resuming would
        // show a clock reading three hours, so it is recorded at its planned
        // length and closed out instead. The bell rang; the sit happened.
        sessionStorage.removeItem('wise:stillness')
        record.mutate({
          kind: 'silence',
          plannedMinutes: saved.minutes ?? 10,
          actualSeconds: plannedSecs,
          completed: true,
          intention: saved.intention?.trim() || null,
        })
        return
      }

      accumulated.current = saved.accumulated ?? 0
      startedAt.current = saved.startedAt
      setMinutes(saved.minutes ?? 10)
      setIntention(saved.intention ?? '')
      setRunning(true)
    } catch { /* storage blocked; the timer just starts fresh */ }
    // Mount only. `record` is stable enough for this, and re-running would
    // replay the recovery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    try {
      if (running) {
        sessionStorage.setItem('wise:stillness', JSON.stringify({
          startedAt: startedAt.current,
          accumulated: accumulated.current,
          minutes, intention,
        }))
      } else {
        sessionStorage.removeItem('wise:stillness')
      }
    } catch { /* ignore */ }
  }, [running, minutes, intention])

  const start = () => {
    startedAt.current = Date.now()
    audio.current = audio.current ?? makeAudio()

    if (audio.current) {
      // Cancel anything left over from a previous run before queueing again.
      scheduled.current.forEach((o) => { try { o.stop() } catch { /* already stopped */ } })
      tone(audio.current, 0, 0.15)
      scheduled.current = tone(audio.current, Math.max(total - elapsed, 0))
    }

    setRunning(true)
  }

  const pause = () => {
    accumulated.current += (Date.now() - startedAt.current) / 1000
    // Cleared so a tick landing between this and the effect teardown cannot
    // add the same segment twice.
    startedAt.current = null
    setRunning(false)
    scheduled.current.forEach((o) => { try { o.stop() } catch { /* fine */ } })
    scheduled.current = []
  }

  const finish = (completed) => {
    const secs = Math.round(
      startedAt.current
        ? accumulated.current + (Date.now() - startedAt.current) / 1000
        : accumulated.current,
    )
    setRunning(false)
    startedAt.current = null
    scheduled.current.forEach((o) => { try { o.stop() } catch { /* fine */ } })
    scheduled.current = []

    // Under fifteen seconds is a mis-tap, not a session, and recording it
    // would quietly inflate the rhythm calendar.
    if (secs >= 15) {
      record.mutate({
        kind: 'silence',
        plannedMinutes: minutes,
        actualSeconds: secs,
        completed,
        intention: intention.trim() || null,
      })
    }

    accumulated.current = 0
    setElapsed(0)
    setIntention('')
    try { sessionStorage.removeItem('wise:stillness') } catch { /* ignore */ }
  }

  const recent = sessions.data ?? []
  const totalMinutes = recent.reduce((n, s) => n + Math.round(s.actual_seconds / 60), 0)

  return (
    <Stack spacing={3}>
      <Box>
        <JourneyHeading size="1.2rem">Stillness</JourneyHeading>
        <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, lineHeight: 1.7 }}>
          Sit for a while. The bell will tell you when.
        </Typography>
      </Box>

      <Paper sx={{
        p: 4, textAlign: 'center', background: 'transparent',
        border: `1px solid ${running ? alpha(C.calm, 0.35) : C.border}`,
        transition: 'border-color 0.6s',
      }}>
        {/* The ring. Slow, no easing jumps, nothing to watch. */}
        <Box sx={{ position: 'relative', width: 200, height: 200, mx: 'auto', mb: 3 }}>
          <Box
            component="svg"
            viewBox="0 0 200 200"
            sx={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}
          >
            <circle cx="100" cy="100" r="92" fill="none"
              stroke={alpha(C.calm, 0.13)} strokeWidth="2" />
            <circle
              cx="100" cy="100" r="92" fill="none"
              stroke={alpha(C.calm, 0.7)} strokeWidth="2" strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 92}
              strokeDashoffset={2 * Math.PI * 92 * (1 - progress)}
              style={{ transition: 'stroke-dashoffset 0.3s linear' }}
            />
          </Box>

          <Box sx={{
            position: 'absolute', inset: 0,
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
          }}>
            <Typography sx={{
              fontFamily: SERIF,
              fontSize: '2.6rem',
              // Low contrast on purpose: legible if you look, not demanding
              // that you do.
              color: alpha(C.primary, running ? 0.55 : 0.85),
              fontVariantNumeric: 'tabular-nums',
              lineHeight: 1,
            }}>
              {mmss(Math.ceil(left))}
            </Typography>
            {intention && running && (
              <Typography sx={{ fontSize: '0.78rem', color: C.muted, mt: 1,
                                maxWidth: 150 }}>
                {intention}
              </Typography>
            )}
          </Box>
        </Box>

        {!running && elapsed === 0 && (
          <Stack spacing={2.5} sx={{ maxWidth: 380, mx: 'auto' }}>
            <ToggleButtonGroup
              exclusive size="small" value={minutes}
              onChange={(_, v) => v && setMinutes(v)}
              sx={{ justifyContent: 'center', flexWrap: 'wrap' }}
            >
              {LENGTHS.map((m) => (
                <ToggleButton key={m} value={m} sx={{ px: 1.75, textTransform: 'none' }}>
                  {m}m
                </ToggleButton>
              ))}
            </ToggleButtonGroup>

            <TextField
              size="small" fullWidth placeholder="Sitting with… (optional)"
              value={intention} onChange={(e) => setIntention(e.target.value)}
            />
          </Stack>
        )}

        <Stack direction="row" spacing={1.5} justifyContent="center" sx={{ mt: 3 }}>
          {!running ? (
            <Button
              variant="contained"
              startIcon={<PlayArrowRounded />}
              onClick={start}
              sx={{ textTransform: 'none', borderRadius: '10px', px: 3 }}
            >
              {elapsed > 0 ? 'Carry on' : 'Begin'}
            </Button>
          ) : (
            <Button variant="outlined" startIcon={<PauseRounded />} onClick={pause}
              sx={{ textTransform: 'none', borderRadius: '10px', px: 3 }}>
              Pause
            </Button>
          )}

          {elapsed > 0 && (
            <Tooltip title="End here and keep the time">
              <Button variant="text" startIcon={<StopRounded />} onClick={() => finish(false)}
                sx={{ textTransform: 'none', color: C.muted }}>
                Finish
              </Button>
            </Tooltip>
          )}
        </Stack>
      </Paper>

      {recent.length > 0 && (
        <Box>
          <Stack direction="row" alignItems="baseline" spacing={1.5} sx={{ mb: 1.5 }}>
            <Eyebrow>Recently</Eyebrow>
            <Box sx={{ flex: 1 }} />
            <Typography sx={{ fontSize: '0.78rem', color: C.muted }}>
              {totalMinutes} minutes over {recent.length} sittings
            </Typography>
          </Stack>
          <Stack spacing={0.5}>
            {recent.slice(0, 8).map((s) => (
              <Stack key={s.id} direction="row" spacing={1.5} alignItems="baseline">
                <Typography sx={{ fontSize: '0.8rem', color: C.muted, width: 78 }}>
                  {new Date(s.started_at).toLocaleDateString(undefined,
                    { day: 'numeric', month: 'short' })}
                </Typography>
                <Typography sx={{ fontSize: '0.84rem', color: C.secondary,
                                  fontVariantNumeric: 'tabular-nums' }}>
                  {Math.round(s.actual_seconds / 60)} min
                </Typography>
                {s.intention && (
                  <Typography sx={{ fontSize: '0.82rem', color: C.muted, fontStyle: 'italic' }}>
                    {s.intention}
                  </Typography>
                )}
              </Stack>
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  )
}
