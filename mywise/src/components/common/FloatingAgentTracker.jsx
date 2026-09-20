import { useState, useEffect } from 'react'
import { Box, Typography, alpha, IconButton, Chip, Tooltip, useMediaQuery } from '@mui/material'
import {
  CloseRounded, ExpandLessRounded, ExpandMoreRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { formatDistanceToNow } from 'date-fns'
import { tokens } from '@/theme'
import { useAgents } from '@/hooks/useAgents'
import { AgentPulse } from '@/components/common/SpringAnimations'
import { palette } from '@/lib/palette'

// ─── Floating Agent Tracker ──────────────────────────────────────────────────
// Persistent bottom-right widget showing active agents, recent runs, and
// WISE AI status. Includes the palm tree mascot 🌴

const STATUS_COLORS = palette(() => ({
  running:   tokens.status.success,
  scheduled: tokens.ice[400],
  idle:      tokens.text.muted,
  error:     tokens.status.error,
}))

function AgentRow({ agent }) {
  const isActive = agent.active
  const status = agent._running ? 'running'
    : agent.trigger_type === 'schedule' && isActive ? 'scheduled'
    : isActive ? 'idle' : 'idle'

  return (
    <Box sx={{
      display: 'flex', alignItems: 'center', gap: 1.25, py: 0.8,
      px: 0.5, borderRadius: '8px',
      transition: 'background 0.15s',
      '&:hover': { background: alpha(tokens.gold[400], 0.04) },
    }}>
      {/* Agent avatar */}
      <Box sx={{
        width: 28, height: 28, borderRadius: '8px', flexShrink: 0,
        bgcolor: alpha(agent.color ?? tokens.gold[400], 0.12),
        border: `1px solid ${alpha(agent.color ?? tokens.gold[400], 0.2)}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '0.85rem', position: 'relative',
      }}>
        {agent.avatar_emoji ?? '🤖'}
        <Box sx={{ position: 'absolute', bottom: -2, right: -2 }}>
          <AgentPulse status={status} size={6} />
        </Box>
      </Box>

      {/* Name + meta */}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: '0.73rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {agent.name}
        </Typography>
        <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted, lineHeight: 1.2 }}>
          {agent.trigger_type === 'schedule' ? `⏰ ${agent.schedule_cron ?? 'Scheduled'}` : 'Manual'}
          {agent.last_run_at && ` · ${formatDistanceToNow(new Date(agent.last_run_at), { addSuffix: true })}`}
        </Typography>
      </Box>

      {/* Status chip */}
      <Chip
        label={status}
        size="small"
        sx={{
          height: 16, fontSize: '0.56rem', fontWeight: 600,
          bgcolor: alpha(STATUS_COLORS[status], 0.12),
          color: STATUS_COLORS[status],
          border: 'none', textTransform: 'capitalize',
        }}
      />
    </Box>
  )
}

export default function FloatingAgentTracker() {
  const [open, setOpen] = useState(false)
  const [dismissed] = useState(false)
  const [breathe, setBreathe] = useState(true)
  const { agents = [] } = useAgents()

  // Desktop only, decided in JavaScript rather than in CSS.
  //
  // This used to rely on `display: { xs: 'none', md: 'flex' }` alone, and the
  // bubble kept turning up on phones anyway — sitting on the bottom tab bar,
  // which is the one place it must never be, because that is where More lives.
  //
  // A display rule is a suggestion that anything later in the cascade can
  // overrule, and this component is a fixed-position element wrapped in a
  // Tooltip and two framer-motion divs, all of which write their own styles.
  // Not rendering cannot be overruled.
  //
  // It also stops the breathing interval below from ticking every three
  // seconds, forever, on a phone, for a bubble nobody can see.
  const isDesktop = useMediaQuery((t) => t.breakpoints.up('md'), {
    // False for the first frame, so the bubble never flashes over the tab bar
    // before the media query has had a chance to answer.
    noSsr: false,
  })

  const activeAgents = agents.filter((a) => a.active)
  const scheduledCount = activeAgents.filter((a) => a.trigger_type === 'schedule').length
  const runningCount = agents.filter((a) => a._running).length
  const totalActive = activeAgents.length

  // Breathing animation cycle. Only while there is something to breathe —
  // hooks run whether or not the component renders anything, so without the
  // guard this re-rendered a null every three seconds on every phone.
  useEffect(() => {
    if (!isDesktop) return undefined
    const interval = setInterval(() => setBreathe((b) => !b), 3000)
    return () => clearInterval(interval)
  }, [isDesktop])

  // Both gates, in this order. The counts are not lost on a phone: BottomNav
  // shows the same summary on the More tab and at the top of its sheet.
  if (dismissed || !isDesktop) return null

  return (
    <Box sx={{
      position: 'fixed',
      bottom: 20,
      right: 20,
      zIndex: 1200,
      // Desktop only.
      //
      // Bottom-right is empty space on a laptop and the single worst corner on
      // a phone: it is exactly where the tab bar's last button sits, and a
      // floating bubble over it means More cannot be tapped.
      //
      // The signal is not lost — BottomNav shows the same counts on the More
      // tab and at the top of its sheet, from the same summariseAgents().
      display: { xs: 'none', md: 'flex' },
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: 1,
      pointerEvents: 'none',
    }}>

      {/* Expanded panel */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            style={{ pointerEvents: 'auto' }}
          >
            <Box sx={{
              width: 280,
              maxHeight: 380,
              borderRadius: '16px',
              background: tokens.bg.surface,
              border: `1px solid ${alpha(tokens.gold[400], 0.15)}`,
              boxShadow: `0 8px 32px ${alpha('#000', 0.5)}, 0 0 0 1px ${alpha(tokens.gold[400], 0.05)}`,
              overflow: 'hidden',
              backdropFilter: 'blur(20px)',
            }}>
              {/* Header */}
              <Box sx={{
                px: 2, py: 1.5,
                borderBottom: `1px solid ${tokens.border.default}`,
                background: `linear-gradient(135deg, ${alpha(tokens.gold[400], 0.06)} 0%, transparent 100%)`,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography sx={{ fontSize: '1.1rem' }}>🌴</Typography>
                  <Box>
                    <Typography sx={{ fontSize: '0.8rem', fontWeight: 700, color: tokens.text.primary, lineHeight: 1.1 }}>
                      WISE AI
                    </Typography>
                    <Typography sx={{ fontSize: '0.6rem', color: tokens.gold[400], fontWeight: 500 }}>
                      {runningCount > 0 ? `${runningCount} running` : totalActive > 0 ? 'Standing by' : 'All quiet'}
                    </Typography>
                  </Box>
                </Box>
                <IconButton size="small" onClick={() => setOpen(false)} sx={{ width: 22, height: 22 }}>
                  <CloseRounded sx={{ fontSize: 14, color: tokens.text.muted }} />
                </IconButton>
              </Box>

              {/* Stats bar */}
              <Box sx={{
                px: 2, py: 1,
                display: 'flex', gap: 2,
                borderBottom: `1px solid ${tokens.border.subtle}`,
              }}>
                {[
                  { label: 'Active', value: totalActive, color: tokens.status.success },
                  { label: 'Scheduled', value: scheduledCount, color: tokens.ice[400] },
                  { label: 'Running', value: runningCount, color: tokens.gold[400] },
                ].map((s) => (
                  <Box key={s.label} sx={{ textAlign: 'center', flex: 1 }}>
                    <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: s.color, lineHeight: 1 }}>
                      {s.value}
                    </Typography>
                    <Typography sx={{ fontSize: '0.55rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      {s.label}
                    </Typography>
                  </Box>
                ))}
              </Box>

              {/* Agent list */}
              <Box sx={{ px: 1.5, py: 1, maxHeight: 220, overflowY: 'auto' }}>
                {activeAgents.length === 0 ? (
                  <Box sx={{ py: 3, textAlign: 'center' }}>
                    <Typography sx={{ fontSize: '1.5rem', mb: 0.5 }}>🌴</Typography>
                    <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted }}>
                      No active agents
                    </Typography>
                    <Typography sx={{ fontSize: '0.65rem', color: tokens.text.muted, mt: 0.25 }}>
                      Create agents to automate your workflow
                    </Typography>
                  </Box>
                ) : (
                  activeAgents.map((agent) => <AgentRow key={agent.id} agent={agent} />)
                )}
              </Box>

              {/* Footer */}
              <Box sx={{
                px: 2, py: 1,
                borderTop: `1px solid ${tokens.border.subtle}`,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}>
                <Typography sx={{ fontSize: '0.58rem', color: tokens.text.muted }}>
                  🌴 MY WISE · Always learning
                </Typography>
                <Chip
                  label="Online"
                  size="small"
                  sx={{
                    height: 16, fontSize: '0.55rem', fontWeight: 600,
                    bgcolor: alpha(tokens.status.success, 0.12),
                    color: tokens.status.success,
                    border: 'none',
                  }}
                />
              </Box>
            </Box>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating pill button */}
      <Tooltip title={open ? '' : 'WISE AI Agents'} placement="left">
        <motion.div
          style={{ pointerEvents: 'auto', cursor: 'pointer' }}
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          animate={{
            boxShadow: breathe && !open
              ? `0 0 20px ${alpha(tokens.gold[400], 0.25)}`
              : `0 0 8px ${alpha(tokens.gold[400], 0.1)}`,
          }}
          transition={{ duration: 2, ease: 'easeInOut' }}
          onClick={() => setOpen((o) => !o)}
        >
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: 0.75,
            pl: 1.25, pr: 1.5, py: 0.6,
            borderRadius: '24px',
            background: `linear-gradient(135deg, ${tokens.bg.raised} 0%, ${alpha(tokens.gold[400], 0.08)} 100%)`,
            border: `1px solid ${alpha(tokens.gold[400], runningCount > 0 ? 0.35 : 0.15)}`,
            boxShadow: `0 4px 16px ${alpha('#000', 0.4)}`,
            backdropFilter: 'blur(12px)',
            transition: 'border-color 0.3s',
            '&:hover': { borderColor: alpha(tokens.gold[400], 0.4) },
          }}>
            {/* Palm tree icon */}
            <Box sx={{
              width: 26, height: 26, borderRadius: '50%',
              bgcolor: alpha(tokens.gold[400], 0.1),
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '0.9rem',
              position: 'relative',
            }}>
              🌴
              {runningCount > 0 && (
                <Box sx={{ position: 'absolute', top: -1, right: -1 }}>
                  <AgentPulse status="running" size={6} />
                </Box>
              )}
            </Box>

            {/* Label */}
            <Box>
              <Typography sx={{ fontSize: '0.68rem', fontWeight: 700, color: tokens.text.primary, lineHeight: 1 }}>
                WISE
              </Typography>
              <Typography sx={{ fontSize: '0.52rem', color: totalActive > 0 ? tokens.gold[400] : tokens.text.muted, lineHeight: 1.1 }}>
                {runningCount > 0
                  ? `${runningCount} running`
                  : totalActive > 0
                  ? `${totalActive} active`
                  : 'idle'}
              </Typography>
            </Box>

            {/* Expand indicator */}
            {open
              ? <ExpandMoreRounded sx={{ fontSize: 14, color: tokens.text.muted }} />
              : <ExpandLessRounded sx={{ fontSize: 14, color: tokens.text.muted }} />
            }
          </Box>
        </motion.div>
      </Tooltip>
    </Box>
  )
}
