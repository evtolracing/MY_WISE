// src/components/wise/SuggestionsInbox.jsx
//
// The inbox you open, not the notification that opens itself.
//
// Each card is something WISE noticed and a proposal it prepared. Reviewing
// one hands it to the same editable sheet as a manual breakdown, so accepting
// a suggestion and breaking down a milestone are the same act with the same
// safeguards — there is no path where tasks appear without being read.

import { useEffect } from 'react'
import {
  Box, Typography, Button, IconButton, alpha, CircularProgress, Chip,
} from '@mui/material'
import {
  CloseRounded, AutoAwesomeRounded, RefreshRounded, TaskAltRounded,
} from '@mui/icons-material'
import { formatDistanceToNow } from 'date-fns'
import { tokens } from '@/theme'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import { useSuggestions } from '@/hooks/useSuggestions'

export default function SuggestionsInbox({ open, onClose, onReview }) {
  const { suggestions, isLoading, scanning, scan, scanIfStale, dismiss } = useSuggestions()

  // Looked for on open, and only if the last look was hours ago. A scan costs
  // a model call, so doing it on every render of a badge would be spending
  // somebody's credits to decide whether to show a dot.
  useEffect(() => {
    if (open) scanIfStale()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <WiseDrawer
      open={open}
      onClose={onClose}
      title="WISE noticed"
      subtitle="Nothing here has been added to your lists."
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        {(isLoading || scanning) && suggestions.length === 0 && (
          <Box sx={{ py: 4, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress size={22} sx={{ color: tokens.gold[400] }} />
            <Typography variant="body2">
              {scanning ? 'Looking over your goals…' : 'Loading…'}
            </Typography>
          </Box>
        )}

        {!isLoading && !scanning && suggestions.length === 0 && (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <TaskAltRounded sx={{ fontSize: 30, color: alpha(tokens.sage[400], 0.7), mb: 1 }} />
            <Typography sx={{ fontSize: '0.92rem', color: tokens.text.primary }}>
              Nothing needs your attention
            </Typography>
            <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
              Every active goal has tasks against it.
            </Typography>
          </Box>
        )}

        {suggestions.map((s) => {
          const count = s.payload?.tasks?.length ?? 0
          return (
            <Box
              key={s.id}
              sx={{
                p: 1.75, borderRadius: '12px',
                background: tokens.bg.surface,
                border: `1px solid ${alpha(tokens.gold[400], 0.2)}`,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                <AutoAwesomeRounded sx={{ fontSize: 16, color: tokens.gold[400], mt: 0.25, flexShrink: 0 }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{
                    fontSize: '0.9rem', fontWeight: 600,
                    color: tokens.text.primary, lineHeight: 1.35,
                  }}>
                    {s.title}
                  </Typography>
                  {s.rationale && (
                    <Typography sx={{
                      fontSize: '0.8rem', color: tokens.text.secondary,
                      lineHeight: 1.5, mt: 0.4,
                    }}>
                      {s.rationale}
                    </Typography>
                  )}
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 0.75, flexWrap: 'wrap' }}>
                    <Chip
                      size="small"
                      label={`${count} task${count === 1 ? '' : 's'} ready`}
                      sx={{
                        height: 20, fontSize: '0.68rem',
                        bgcolor: alpha(tokens.gold[400], 0.12), color: tokens.gold[400],
                        border: 'none',
                      }}
                    />
                    <Typography variant="caption">
                      {formatDistanceToNow(new Date(s.created_at), { addSuffix: true })}
                    </Typography>
                  </Box>
                </Box>

                <IconButton
                  size="small"
                  onClick={() => dismiss(s.id)}
                  aria-label="Dismiss this suggestion"
                  sx={{ color: tokens.text.muted, flexShrink: 0 }}
                >
                  <CloseRounded sx={{ fontSize: 16 }} />
                </IconButton>
              </Box>

              <Button
                fullWidth
                variant="outlined"
                size="small"
                disabled={count === 0}
                onClick={() => onReview({
                  title: s.title,
                  summary: s.rationale,
                  tasks: s.payload?.tasks ?? [],
                  // Carried through so the review sheet can preselect the
                  // folder WISE chose. It is re-checked against the live
                  // folders there, because a suggestion sits here for a
                  // fortnight and the folder may be gone by now.
                  folder: s.payload?.folder ?? null,
                  goal_id: s.goal_id,
                  milestone_id: s.milestone_id,
                  suggestion_id: s.id,
                  origin: 'wise_suggestion',
                })}
                sx={{ mt: 1.25 }}
              >
                Review the tasks
              </Button>
            </Box>
          )
        })}

        <Button
          onClick={() => scan()}
          disabled={scanning}
          startIcon={scanning
            ? <CircularProgress size={13} color="inherit" />
            : <RefreshRounded sx={{ fontSize: 16 }} />}
          sx={{ alignSelf: 'center', mt: 1, fontSize: '0.8rem' }}
        >
          {scanning ? 'Looking…' : 'Look again'}
        </Button>
      </Box>
    </WiseDrawer>
  )
}
