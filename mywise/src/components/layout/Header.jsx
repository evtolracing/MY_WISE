import { useState } from 'react'
import {
  Box, Typography, IconButton, Tooltip, Badge, alpha,
} from '@mui/material'
import { NotificationsRounded, AutoAwesomeRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { useUIStore } from '@/store/ui'
import { tokens } from '@/theme'
import { format } from 'date-fns'
import NotificationsPanel from './NotificationsPanel'
import { useSuggestions } from '@/hooks/useSuggestions'
import { useNotifications } from '@/hooks/useNotifications'
import { useTaskProposals } from '@/hooks/useTaskProposals'
import SuggestionsInbox from '@/components/wise/SuggestionsInbox'
import TaskProposalSheet from '@/components/wise/TaskProposalSheet'
import WiseActionBar from '../wise/WiseActionBar'
import ThemeToggle from '@/components/common/ThemeToggle'

export default function Header() {
  const {
    pageTitle,
    notificationsOpen,
    toggleNotifications,
  } = useUIStore()

  const [inboxOpen, setInboxOpen] = useState(false)
  const { count: suggestionCount } = useSuggestions()
  // The bell showed a permanent dot from `badgeContent={3}` — hardcoded, so it
  // was lit whether or not anything had happened, which is the same as not
  // having a badge at all.
  const { unread: unreadNotifications } = useNotifications()
  const proposals = useTaskProposals()
  const [applying, setApplying] = useState(false)

  const applyProposal = async (args) => {
    setApplying(true)
    try { await proposals.apply(args) } finally { setApplying(false) }
  }

  const now = new Date()

  return (
    <>
      <Box
        component="header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          px: { xs: 1.5, md: 3 },
          gap: { xs: 1, md: 2 },
          background: `${tokens.bg.surface}CC`,
          backdropFilter: 'blur(12px)',
          borderBottom: `1px solid ${tokens.border.subtle}`,
          position: 'sticky',
          top: 0,
          zIndex: 100,
          flexShrink: 0,
          // Standalone on iOS paints behind the status bar, so the header has
          // to hold its own clearance or the title sits under the clock.
          pt: 'var(--safe-top)',
          // Shorter on a phone, plus the status bar's clearance. One `height`
          // only: an earlier version declared it twice and the first was
          // silently dead — the build warns about it, which is how it was
          // found.
          height: { xs: 'calc(52px + var(--safe-top))', md: 'calc(64px + var(--safe-top))' },
          minHeight: { xs: 'calc(52px + var(--safe-top))', md: 'calc(64px + var(--safe-top))' },
          pl: { xs: 'max(12px, var(--safe-left))', md: 3 },
          pr: { xs: 'max(12px, var(--safe-right))', md: 3 },
        }}
      >
        {/* ── Page title + greeting ─────────────────────────── */}
        <Box sx={{ flex: 1, display: 'flex', alignItems: 'baseline', gap: 2 }}>
          <Typography
            sx={{
              fontFamily: '"Instrument Serif", serif',
              fontSize: { xs: '1.1rem', md: '1.3rem' },
              fontWeight: 400,
              color: tokens.text.primary,
              lineHeight: 1,
              // A long page name must not push the actions off the right edge.
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
          >
            {pageTitle}
          </Typography>
          <Typography
            variant="caption"
            sx={{ color: tokens.text.muted, display: { xs: 'none', sm: 'block' } }}
          >
            {format(now, 'EEEE, MMMM d')}
          </Typography>
        </Box>

        {/* ── AI Action Bar ───────────────────────────── */}
        {/* Desktop only. On a phone Chat is the first tab on the bottom bar,
            which is closer to a thumb than anything in the header. */}
        <Box sx={{ display: { xs: 'none', md: 'contents' } }}>
          <WiseActionBar />
        </Box>

        {/* ── Right actions ─────────────────────────────────── */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          {/* WISE status indicator */}
          <Tooltip title="WISE is online" placement="bottom">
            <Box
              sx={{
                display: { xs: 'none', md: 'flex' },
                alignItems: 'center',
                gap: 0.75,
                px: 1.25,
                py: 0.5,
                borderRadius: '20px',
                border: `1px solid ${alpha(tokens.sage[400], 0.3)}`,
                background: alpha(tokens.sage[400], 0.06),
                mr: 0.5,
              }}
            >
              <motion.div
                animate={{ scale: [1, 1.3, 1], opacity: [1, 0.7, 1] }}
                transition={{ duration: 2, repeat: Infinity }}
              >
                <Box
                  sx={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    bgcolor: tokens.sage[400],
                    boxShadow: `0 0 6px ${tokens.sage[400]}`,
                  }}
                />
              </motion.div>
              <Typography sx={{ fontSize: '0.72rem', color: tokens.sage[300], fontWeight: 500 }}>
                WISE online
              </Typography>
            </Box>
          </Tooltip>

          <ThemeToggle />

          {/* WISE suggestions. Beside the bell rather than inside it: one is
              things that happened, the other is things WISE would do, and
              merging them makes both harder to act on. Desktop only — the
              phone reaches it through the More sheet, where there is room for
              a label. */}
          <Tooltip title="WISE suggestions" placement="bottom">
            <IconButton
              size="small"
              onClick={() => setInboxOpen(true)}
              aria-label={suggestionCount > 0
                ? `WISE suggestions, ${suggestionCount} waiting`
                : 'WISE suggestions'}
              sx={{
                display: { xs: 'none', md: 'inline-flex' },
                color: suggestionCount > 0 ? tokens.gold[400] : tokens.text.secondary,
              }}
            >
              <Badge
                variant="dot"
                invisible={suggestionCount === 0}
                sx={{ '& .MuiBadge-badge': { bgcolor: tokens.gold[400] } }}
              >
                <AutoAwesomeRounded sx={{ fontSize: 19 }} />
              </Badge>
            </IconButton>
          </Tooltip>

          <Tooltip title="Notifications" placement="bottom">
            <IconButton
              size="small"
              onClick={toggleNotifications}
              aria-label={unreadNotifications > 0
                ? `Notifications, ${unreadNotifications} unread`
                : 'Notifications'}
              sx={{
                color: notificationsOpen ? tokens.gold[400] : tokens.text.secondary,
                bgcolor: notificationsOpen ? alpha(tokens.gold[400], 0.1) : 'transparent',
              }}
            >
              <Badge
                variant="dot"
                color="primary"
                invisible={unreadNotifications === 0}
              >
                <NotificationsRounded sx={{ fontSize: 20 }} />
              </Badge>
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      <NotificationsPanel />

      <SuggestionsInbox
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        onReview={(p) => { setInboxOpen(false); proposals.setProposal(p) }}
      />

      <TaskProposalSheet
        open={!!proposals.proposal}
        proposal={proposals.proposal}
        onClose={proposals.reset}
        onApply={applyProposal}
        applying={applying}
      />
    </>
  )
}
