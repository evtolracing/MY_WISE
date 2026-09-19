// src/components/journey/PathsPanel.jsx
//
// Paths and missions.
//
// Design note worth keeping: this page is quieter than the rest of the app.
// No streak counters shouting, no red overdue badges, no "you missed 3 days".
// Tasks benefit from urgency; a spiritual practice does not, and a guilt meter
// is the fastest way to make someone stop opening a page. Progress is shown
// because people like to see it, but a missed day is simply a day that has not
// happened yet.

import { useState } from 'react'
import {
  Box, Typography, Paper, Stack, Button, Chip, LinearProgress, TextField,
  Dialog, DialogTitle, DialogContent, DialogActions, IconButton, Tooltip,
  ToggleButtonGroup, ToggleButton, alpha, CircularProgress, Divider,
  Menu, MenuItem,
} from '@mui/material'
import {
  SelfImprovementRounded, CheckRounded, AddRounded, MenuBookRounded,
  PauseRounded, PlayArrowRounded, DeleteOutlineRounded, AutoAwesomeRounded,
  IosShareRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { JourneyHeading, Eyebrow } from './Scripture'
import Scripture from './Scripture'
import { usePathSharing, shareUrl } from '@/hooks/usePractice'
import {
  usePaths, usePathActions, useMissions, useMissionActions, useKnowledgeSources,
} from '@/hooks/useJourney'
import ConfirmDialog from '@/components/common/ConfirmDialog'

// Read at render time, never captured at module scope — a captured token
// freezes the palette at import and stops following the light/dark toggle.
const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
  get good() { return tokens.status.success },
}

const DIFFICULTY = {
  gentle: 'Gentle',
  steady: 'Steady',
  stretching: 'Stretching',
}

export default function PathsPanel() {
  const { data: paths = [], isLoading } = usePaths()
  const { data: missions = [] } = useMissions()
  const { data: sources = [] } = useKnowledgeSources()
  const actions = usePathActions()
  const missionActions = useMissionActions()

  const [newOpen, setNewOpen] = useState(false)
  const [confirm, setConfirm] = useState(null)

  const active = paths.filter((p) => p.status === 'active')
  const resting = paths.filter((p) => p.status === 'paused' || p.status === 'draft')
  const finished = paths.filter((p) => p.status === 'completed')
  const openMissions = missions.filter((m) => m.status === 'open')

  if (isLoading) {
    return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress size={26} /></Box>
  }

  const nothingYet = paths.length === 0 && openMissions.length === 0

  return (
    <Box>
      {nothingYet && <EmptyState hasSources={sources.length > 0} onNew={() => setNewOpen(true)} />}

      {active.map((path) => (
        <PathCard
          key={path.id}
          path={path}
          actions={actions}
          onDelete={() => setConfirm({ kind: 'path', id: path.id, title: path.title })}
        />
      ))}

      {openMissions.length > 0 && (
        <Paper sx={{ p: 2.5, mb: 3, background: 'transparent', border: `1px solid ${C.border}` }}>
          <Typography sx={{ fontSize: '1rem', color: C.primary, mb: 2 }}>Missions</Typography>
          <Stack spacing={1.5}>
            {openMissions.map((m) => (
              <MissionRow key={m.id} mission={m} actions={missionActions} />
            ))}
          </Stack>
        </Paper>
      )}

      {resting.length > 0 && (
        <Section title="Resting">
          {resting.map((p) => (
            <QuietPathRow key={p.id} path={p} actions={actions} />
          ))}
        </Section>
      )}

      {finished.length > 0 && (
        <Section title="Walked">
          {finished.map((p) => (
            <QuietPathRow key={p.id} path={p} actions={actions} finished />
          ))}
        </Section>
      )}

      {!nothingYet && (
        <Button
          startIcon={<AddRounded />}
          onClick={() => setNewOpen(true)}
          sx={{ mt: 1, textTransform: 'none', color: C.secondary, fontSize: '0.85rem' }}
        >
          Start a new path
        </Button>
      )}

      <NewPathDialog
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreate={(v) => actions.createPath.mutate(v, { onSuccess: () => setNewOpen(false) })}
        pending={actions.createPath.isPending}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm ? `Delete "${confirm.title}"?` : ''}
        body="The path and all its days will be removed. Your journal entries stay."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          actions.deletePath.mutate(confirm.id)
          setConfirm(null)
        }}
      />
    </Box>
  )
}

function Section({ title, children }) {
  return (
    <Box sx={{ mb: 3 }}>
      <Typography sx={{ fontSize: '0.75rem', color: C.muted, textTransform: 'uppercase',
                        letterSpacing: '0.06em', mb: 1.25 }}>
        {title}
      </Typography>
      <Stack spacing={1}>{children}</Stack>
    </Box>
  )
}

function EmptyState({ hasSources, onNew }) {
  return (
    <Paper sx={{ p: 4, textAlign: 'center', background: 'transparent',
                 border: `1px dashed ${C.border}`, mb: 3 }}>
      <SelfImprovementRounded sx={{ fontSize: 40, color: alpha(C.accent, 0.5), mb: 1.5 }} />
      <Typography sx={{ fontSize: '1rem', color: C.primary, mb: 1 }}>
        Nothing walking yet
      </Typography>
      <Typography sx={{ fontSize: '0.86rem', color: C.muted, mb: 2.5, lineHeight: 1.7,
                        maxWidth: 460, mx: 'auto' }}>
        {hasSources
          ? 'Ask WISE in chat — "help me work through forgiveness over three weeks" — and it will build a path from your own texts. Or start an empty one and fill it yourself.'
          : 'Add a scripture or other text in Memory → Knowledge Base first. Then ask WISE for a path and it will draw the readings from what you imported, quoting your translation rather than its memory.'}
      </Typography>
      <Button variant="outlined" startIcon={<AddRounded />} onClick={onNew}
        sx={{ textTransform: 'none', fontSize: '0.85rem' }}>
        Start an empty path
      </Button>
    </Paper>
  )
}

function PathCard({ path, actions, onDelete }) {
  const steps = path.path_steps ?? []
  const done = steps.filter((s) => s.status === 'completed').length
  const today = steps.find((s) => s.day === path.current_day)
    ?? steps.find((s) => s.status === 'pending')

  const [expanded, setExpanded] = useState(false)
  const [note, setNote] = useState('')

  return (
    <Paper sx={{ p: 3, mb: 3, background: 'transparent', border: `1px solid ${C.border}` }}>
      <Stack direction="row" alignItems="flex-start" spacing={2}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: '1.1rem', color: C.primary }}>{path.title}</Typography>
          {path.intention && (
            <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, fontStyle: 'italic' }}>
              “{path.intention}”
            </Typography>
          )}
        </Box>
        <Stack direction="row" spacing={0.5}>
          <ShareButton path={path} />
          <Tooltip title="Pause — it will wait for you">
            <IconButton size="small" onClick={() => actions.setStatus.mutate({ pathId: path.id, status: 'paused' })}>
              <PauseRounded sx={{ fontSize: 18, color: C.muted }} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Delete">
            <IconButton size="small" onClick={onDelete}>
              <DeleteOutlineRounded sx={{ fontSize: 18, color: C.muted }} />
            </IconButton>
          </Tooltip>
        </Stack>
      </Stack>

      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 2, mb: 2.5 }}>
        <LinearProgress
          variant="determinate"
          value={steps.length ? (done / steps.length) * 100 : 0}
          sx={{
            flex: 1, height: 5, borderRadius: 3,
            backgroundColor: alpha(C.accent, 0.12),
            '& .MuiLinearProgress-bar': { backgroundColor: C.accent, borderRadius: 3 },
          }}
        />
        <Typography sx={{ fontSize: '0.78rem', color: C.muted, fontVariantNumeric: 'tabular-nums' }}>
          {done} of {steps.length}
        </Typography>
      </Stack>

      {today ? (
        <Box sx={{ p: 2.5, borderRadius: 1.5, background: alpha(C.accent, 0.045),
                   border: `1px solid ${alpha(C.accent, 0.2)}` }}>
          <Typography sx={{ fontSize: '0.72rem', color: C.accent, textTransform: 'uppercase',
                            letterSpacing: '0.07em', mb: 1 }}>
            Day {today.day}
          </Typography>
          <Typography sx={{ fontSize: '1rem', color: C.primary, mb: 1.5 }}>{today.title}</Typography>

          {today.reading_text && (
            <Scripture
              reference={today.reading_reference}
              text={today.reading_text}
              sx={{ mb: 2 }}
            />
          )}

          {today.reflection_prompt && (
            <Typography sx={{ fontSize: '0.9rem', color: C.primary, mb: 1.5, lineHeight: 1.7 }}>
              {today.reflection_prompt}
            </Typography>
          )}

          {today.practice && (
            <Chip
              size="small"
              icon={<AutoAwesomeRounded sx={{ fontSize: 14 }} />}
              label={today.practice}
              sx={{ mb: 2, height: 'auto', py: 0.75, fontSize: '0.78rem',
                    background: alpha(C.calm, 0.12), color: C.calm,
                    '& .MuiChip-label': { whiteSpace: 'normal', lineHeight: 1.5 } }}
            />
          )}

          <TextField
            fullWidth multiline minRows={2} size="small"
            placeholder="Anything you want to keep from today…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            sx={{ mb: 1.5 }}
          />

          <Button
            variant="contained"
            startIcon={<CheckRounded />}
            disabled={actions.completeStep.isPending}
            onClick={() => {
              actions.completeStep.mutate(
                { stepId: today.id, note: note.trim() || null },
                { onSuccess: () => setNote('') },
              )
            }}
            sx={{ textTransform: 'none', fontSize: '0.85rem', borderRadius: '10px' }}
          >
            Mark today done
          </Button>
        </Box>
      ) : (
        <Typography sx={{ fontSize: '0.88rem', color: C.muted }}>
          Every day is done. {path.status !== 'completed' && 'Close it out when you are ready.'}
        </Typography>
      )}

      <Button
        size="small"
        onClick={() => setExpanded((v) => !v)}
        sx={{ mt: 2, textTransform: 'none', fontSize: '0.8rem', color: C.muted }}
      >
        {expanded ? 'Hide the other days' : `See all ${steps.length} days`}
      </Button>

      {expanded && (
        <Stack spacing={0.75} sx={{ mt: 1.5 }}>
          {steps.map((s) => (
            <Stack key={s.id} direction="row" spacing={1.5} alignItems="center"
              sx={{ py: 0.75, opacity: s.status === 'completed' ? 0.55 : 1 }}>
              <Typography sx={{ fontSize: '0.75rem', color: C.muted, width: 46,
                                fontVariantNumeric: 'tabular-nums' }}>
                Day {s.day}
              </Typography>
              {s.status === 'completed'
                ? <CheckRounded sx={{ fontSize: 15, color: C.good }} />
                : <Box sx={{ width: 15 }} />}
              <Typography sx={{ fontSize: '0.86rem', color: C.secondary, flex: 1, minWidth: 0 }}>
                {s.title}
              </Typography>
              {s.reading_reference && (
                <Typography sx={{ fontSize: '0.75rem', color: C.muted, whiteSpace: 'nowrap' }}>
                  {s.reading_reference}
                </Typography>
              )}
            </Stack>
          ))}
        </Stack>
      )}
    </Paper>
  )
}

/**
 * Share, and un-share.
 *
 * The link is read-only and carries the plan only — never the owner's notes,
 * their journal entries, or how far along they are. Someone sends a friend a
 * path, not a diary.
 *
 * The live token comes from the server rather than local state, so the button
 * tells the truth after a reload: previously it rendered "not shared" on every
 * page load regardless of how many live links existed, which makes a revocable
 * link un-revocable in practice.
 */
function ShareButton({ path }) {
  const { share, revoke } = usePathSharing()
  const [menuAt, setMenuAt] = useState(null)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const token = path.shareToken

  if (!token) {
    return (
      <Tooltip title="Send this to someone">
        <IconButton size="small" onClick={() => share.mutate(path.id)}>
          <IosShareRounded sx={{ fontSize: 17, color: C.muted }} />
        </IconButton>
      </Tooltip>
    )
  }

  return (
    <>
      <Tooltip title="Shared — copy or stop">
        <IconButton size="small" onClick={(e) => setMenuAt(e.currentTarget)}>
          <IosShareRounded sx={{ fontSize: 17, color: C.accent }} />
        </IconButton>
      </Tooltip>

      <Menu anchorEl={menuAt} open={Boolean(menuAt)} onClose={() => setMenuAt(null)}>
        <MenuItem
          sx={{ fontSize: '0.86rem' }}
          onClick={() => {
            navigator.clipboard?.writeText(shareUrl(token)).catch(() => {})
            setCopied(true)
            setTimeout(() => setCopied(false), 1800)
            setMenuAt(null)
          }}
        >
          {copied ? 'Copied' : 'Copy the link'}
        </MenuItem>
        {/* Revoking used to be a double-click on the copy button, which fires
            two click events first — so it copied a link it was about to kill,
            flashed "Copied", and then broke it. Destructive actions get a
            confirmation here like everywhere else in this file. */}
        <MenuItem
          sx={{ fontSize: '0.86rem' }}
          onClick={() => { setConfirming(true); setMenuAt(null) }}
        >
          Stop sharing
        </MenuItem>
      </Menu>

      <ConfirmDialog
        open={confirming}
        title="Stop sharing this path?"
        body="The link stops working for anyone you sent it to. You can share again later, but they will need the new link."
        confirmLabel="Stop sharing"
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => { revoke.mutate(path.id); setConfirming(false) }}
      />
    </>
  )
}

function QuietPathRow({ path, actions, finished }) {
  const steps = path.path_steps ?? []
  const done = steps.filter((s) => s.status === 'completed').length

  return (
    <Stack direction="row" alignItems="center" spacing={1.5}
      sx={{ px: 2, py: 1.25, border: `1px solid ${C.border}`, borderRadius: 1 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: '0.9rem', color: C.primary }}>{path.title}</Typography>
        <Typography sx={{ fontSize: '0.76rem', color: C.muted }}>
          {done} of {steps.length} days
        </Typography>
      </Box>
      {!finished && (
        <Button
          size="small"
          startIcon={<PlayArrowRounded sx={{ fontSize: 16 }} />}
          onClick={() => actions.setStatus.mutate({ pathId: path.id, status: 'active' })}
          sx={{ textTransform: 'none', fontSize: '0.8rem' }}
        >
          Resume
        </Button>
      )}
    </Stack>
  )
}

function MissionRow({ mission, actions }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="flex-start"
      sx={{ p: 1.75, border: `1px solid ${C.border}`, borderRadius: 1 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <Typography sx={{ fontSize: '0.92rem', color: C.primary }}>{mission.title}</Typography>
          <Chip size="small" label={DIFFICULTY[mission.difficulty] ?? mission.difficulty}
            sx={{ height: 18, fontSize: '0.68rem',
                  background: alpha(C.calm, 0.12), color: C.calm }} />
        </Stack>
        {mission.description && (
          <Typography sx={{ fontSize: '0.84rem', color: C.secondary, lineHeight: 1.6 }}>
            {mission.description}
          </Typography>
        )}
        {mission.scripture && (
          <Box sx={{ pl: 1.5, borderLeft: `2px solid ${alpha(C.accent, 0.35)}`, mt: 1 }}>
            <Typography sx={{ fontSize: '0.84rem', color: C.secondary, fontStyle: 'italic',
                              lineHeight: 1.7 }}>
              {mission.scripture}
            </Typography>
            {mission.reference && (
              <Typography sx={{ fontSize: '0.76rem', color: C.accent, mt: 0.5 }}>
                — {mission.reference}
              </Typography>
            )}
          </Box>
        )}
      </Box>
      <Tooltip title="Done">
        <IconButton size="small"
          onClick={() => actions.setStatus.mutate({ id: mission.id, status: 'done' })}>
          <CheckRounded sx={{ fontSize: 18, color: C.good }} />
        </IconButton>
      </Tooltip>
    </Stack>
  )
}

function NewPathDialog({ open, onClose, onCreate, pending }) {
  const [title, setTitle] = useState('')
  const [intention, setIntention] = useState('')
  const [days, setDays] = useState(7)

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontSize: '1.05rem' }}>Start a path</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <TextField
            label="What are you walking towards?" fullWidth size="small" autoFocus
            value={title} onChange={(e) => setTitle(e.target.value)}
            placeholder="Learning to forgive"
          />
          <TextField
            label="Why, in your own words" fullWidth size="small" multiline minRows={2}
            value={intention} onChange={(e) => setIntention(e.target.value)}
            placeholder="Optional — but it helps to read this back on day 12."
          />
          <Box>
            <Typography sx={{ fontSize: '0.8rem', color: C.muted, mb: 1 }}>How many days?</Typography>
            <ToggleButtonGroup
              exclusive size="small" value={days}
              onChange={(_, v) => v && setDays(v)}
            >
              {[3, 7, 14, 21, 30, 40].map((d) => (
                <ToggleButton key={d} value={d} sx={{ px: 2, textTransform: 'none' }}>{d}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          <Divider sx={{ borderColor: C.border }} />
          <Typography sx={{ fontSize: '0.82rem', color: C.muted, lineHeight: 1.7 }}>
            This creates the days empty. To have WISE fill them with readings from your own
            texts, ask it in chat instead — it will search your Knowledge Base and quote from
            there rather than from memory.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!title.trim() || pending}
          onClick={() => onCreate({ title: title.trim(), intention: intention.trim() || null, days })}
          sx={{ textTransform: 'none' }}
        >
          {pending ? 'Creating…' : 'Start'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
