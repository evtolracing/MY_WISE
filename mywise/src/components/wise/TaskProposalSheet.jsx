// src/components/wise/TaskProposalSheet.jsx
//
// What WISE suggests, before any of it is real.
//
// The rule this enforces is the one that makes the whole feature safe to use:
// nothing reaches the task list until somebody has read it. The older
// ActionReviewModal showed a proposal as read-only chips with a checkbox, so
// the only choices were take it exactly as written or throw it away — and a
// good breakdown with one wrong date got thrown away.
//
// So every field here is editable. The list handed back on Add is this
// component's own state, not the model's output.

import { useEffect, useMemo, useState } from 'react'
import {
  Box, Typography, Button, TextField, Checkbox, IconButton, MenuItem,
  Chip, CircularProgress,
} from '@mui/material'
import {
  DeleteOutlineRounded, AddRounded, AutoAwesomeRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { WiseDrawer } from '@/components/common/WiseDrawer'

const PRIORITIES = ['low', 'medium', 'high', 'urgent']

const PRIORITY_COLOUR = {
  low: () => tokens.text.muted,
  medium: () => tokens.ice[400],
  high: () => tokens.status.warning,
  urgent: () => tokens.status.error,
}

/** A row's own identity, so editing one does not re-key the others. */
let rowSeq = 0
const withIds = (tasks) => (tasks ?? []).map((t) => ({
  _rid: `r${rowSeq++}`,
  keep: true,
  title: t.title ?? '',
  description: t.description ?? '',
  priority: PRIORITIES.includes(t.priority) ? t.priority : 'medium',
  due_date: t.due_date ?? '',
  estimated_minutes: t.estimated_minutes ?? null,
}))

export default function TaskProposalSheet({
  open,
  proposal,          // { title, summary, tasks[], goal_id, milestone_id, suggestion_id?, origin }
  onClose,
  onApply,           // ({ tasks, goalId, milestoneId, suggestionId, origin }) => Promise
  applying = false,
}) {
  const [rows, setRows] = useState([])

  // Re-seeded whenever a new proposal arrives. Keyed on the proposal's subject
  // and length rather than the object, because the parent re-creates the
  // object on every render and a plain dependency would wipe out the person's
  // edits on each keystroke.
  const seed = proposal
    ? `${proposal.suggestion_id ?? ''}|${proposal.milestone_id ?? ''}|${proposal.goal_id ?? ''}|${proposal.tasks?.length ?? 0}|${proposal.title ?? ''}`
    : ''

  useEffect(() => {
    setRows(withIds(proposal?.tasks))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed])

  const kept = useMemo(() => rows.filter((r) => r.keep && r.title.trim()), [rows])

  const patch = (rid, field, value) =>
    setRows((rs) => rs.map((r) => (r._rid === rid ? { ...r, [field]: value } : r)))

  const remove = (rid) => setRows((rs) => rs.filter((r) => r._rid !== rid))

  const addBlank = () => setRows((rs) => [...rs, ...withIds([{ title: '', priority: 'medium' }])])

  if (!proposal) return null

  return (
    <WiseDrawer
      open={open}
      onClose={onClose}
      title={proposal.title || 'Suggested tasks'}
      subtitle={proposal.summary || 'Edit anything before adding. Nothing is saved yet.'}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {rows.length === 0 && (
          <Typography variant="body2" sx={{ py: 2, textAlign: 'center' }}>
            Nothing left. Add a task below, or close this.
          </Typography>
        )}

        {rows.map((r, i) => (
          <Box
            key={r._rid}
            sx={{
              p: 1.5, borderRadius: '10px',
              background: tokens.bg.overlay,
              border: `1px solid ${r.keep ? tokens.border.default : tokens.border.subtle}`,
              // Unticked rows stay in place rather than disappearing, so the
              // list does not jump under your thumb mid-review.
              opacity: r.keep ? 1 : 0.45,
              transition: 'opacity 0.12s, border-color 0.12s',
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
              <Checkbox
                checked={r.keep}
                onChange={(e) => patch(r._rid, 'keep', e.target.checked)}
                size="small"
                inputProps={{ 'aria-label': `Include task ${i + 1}` }}
                sx={{ mt: -0.5 }}
              />

              <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                <TextField
                  value={r.title}
                  onChange={(e) => patch(r._rid, 'title', e.target.value)}
                  placeholder="What needs doing"
                  variant="standard"
                  fullWidth
                  multiline
                  InputProps={{ disableUnderline: true }}
                  sx={{ '& textarea': { fontWeight: 600, lineHeight: 1.35 } }}
                />

                {(r.description || r.keep) && (
                  <TextField
                    value={r.description}
                    onChange={(e) => patch(r._rid, 'description', e.target.value)}
                    placeholder="Notes (optional)"
                    variant="standard"
                    fullWidth
                    multiline
                    InputProps={{ disableUnderline: true }}
                    sx={{ '& textarea': { fontSize: '0.83rem', color: tokens.text.secondary } }}
                  />
                )}

                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                  <TextField
                    select
                    size="small"
                    value={r.priority}
                    onChange={(e) => patch(r._rid, 'priority', e.target.value)}
                    aria-label="Priority"
                    sx={{ minWidth: 110 }}
                  >
                    {PRIORITIES.map((p) => (
                      <MenuItem key={p} value={p} sx={{ textTransform: 'capitalize' }}>
                        <Box component="span" sx={{
                          display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                          mr: 1, bgcolor: PRIORITY_COLOUR[p](),
                        }} />
                        {p}
                      </MenuItem>
                    ))}
                  </TextField>

                  <TextField
                    type="date"
                    size="small"
                    value={r.due_date ?? ''}
                    onChange={(e) => patch(r._rid, 'due_date', e.target.value)}
                    // A native date input has no visible label, and "when" is
                    // not obvious from an empty one on a phone.
                    label="Due"
                    InputLabelProps={{ shrink: true }}
                    sx={{ minWidth: 150 }}
                  />

                  {r.estimated_minutes ? (
                    <Chip
                      size="small"
                      label={`~${r.estimated_minutes} min`}
                      sx={{ height: 22, fontSize: '0.7rem' }}
                    />
                  ) : null}
                </Box>
              </Box>

              <IconButton
                size="small"
                onClick={() => remove(r._rid)}
                aria-label={`Remove task ${i + 1}`}
                sx={{ color: tokens.text.muted }}
              >
                <DeleteOutlineRounded sx={{ fontSize: 17 }} />
              </IconButton>
            </Box>
          </Box>
        ))}

        <Button
          onClick={addBlank}
          startIcon={<AddRounded sx={{ fontSize: 16 }} />}
          sx={{ alignSelf: 'flex-start', fontSize: '0.8rem' }}
        >
          Add one of your own
        </Button>

        {/* Sticky, and clear of the home indicator. The same reason the other
            forms in this app do it: on a phone the last row of a long sheet is
            exactly where Save lives and exactly what the keyboard covers. */}
        <Box sx={{
          position: 'sticky', bottom: 0,
          display: 'flex', gap: 1.5, alignItems: 'center',
          pt: 1.5, pb: 'calc(4px + var(--safe-bottom))',
          mt: 0.5,
          background: `linear-gradient(to top, ${tokens.bg.raised} 70%, transparent)`,
          borderTop: `1px solid ${tokens.border.subtle}`,
        }}>
          <Button
            variant="contained"
            disabled={kept.length === 0 || applying}
            startIcon={applying
              ? <CircularProgress size={14} color="inherit" />
              : <AutoAwesomeRounded sx={{ fontSize: 16 }} />}
            onClick={() => onApply({
              tasks: kept,
              goalId: proposal.goal_id ?? null,
              milestoneId: proposal.milestone_id ?? null,
              suggestionId: proposal.suggestion_id ?? null,
              origin: proposal.origin,
            })}
            sx={{ flex: 1 }}
          >
            {applying
              ? 'Adding…'
              : `Add ${kept.length} task${kept.length === 1 ? '' : 's'}`}
          </Button>
          <Button variant="outlined" onClick={onClose} disabled={applying}>
            Cancel
          </Button>
        </Box>

        {proposal.milestone_id && (
          <Typography variant="caption" sx={{ color: tokens.text.muted, textAlign: 'center' }}>
            These will be linked to the milestone — finishing them all ticks it off.
          </Typography>
        )}
      </Box>
    </WiseDrawer>
  )
}
