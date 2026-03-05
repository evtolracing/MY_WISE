import { useState } from 'react'
import {
  Box, Typography, Switch, IconButton, Chip,
  alpha, Tooltip, CircularProgress, Button,
} from '@mui/material'
import {
  PlayArrowRounded, EditRounded, DeleteRounded,
  HistoryRounded, ScheduleRounded, FlashOnRounded,
  AccountTreeRounded, CheckCircleRounded, ErrorRounded,
  AccessTimeRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { formatDistanceToNow } from 'date-fns'
import { tokens } from '@/theme'
import { useAgentRuns } from '@/hooks/useAgents'
import { AgentPulse, SpringCard } from '@/components/common/SpringAnimations'

const TRIGGER_ICONS = {
  manual:    FlashOnRounded,
  schedule:  ScheduleRounded,
  condition: AccountTreeRounded,
}

const TRIGGER_LABELS = {
  manual:    'Manual',
  schedule:  'Scheduled',
  condition: 'Condition',
}

function RunHistoryRow({ run }) {
  const isSuccess = run.status === 'success'
  const isRunning = run.status === 'running'
  const actionsCount = run.actions_taken?.length ?? 0

  return (
    <Box sx={{
      display: 'flex', alignItems: 'flex-start', gap: 1.25,
      py: 1, px: 1.5, borderRadius: '8px',
      '&:hover': { bgcolor: tokens.bg.overlay },
    }}>
      {isRunning
        ? <CircularProgress size={12} sx={{ color: tokens.sage[400], mt: 0.2, flexShrink: 0 }} />
        : isSuccess
          ? <CheckCircleRounded sx={{ fontSize: 13, color: tokens.status.success, mt: 0.1, flexShrink: 0 }} />
          : <ErrorRounded sx={{ fontSize: 13, color: tokens.status.error, mt: 0.1, flexShrink: 0 }} />
      }
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.secondary, lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
          {run.output_text
            ? run.output_text.slice(0, 120) + (run.output_text.length > 120 ? '…' : '')
            : isRunning ? 'Running…' : run.error_message ?? 'No output'
          }
        </Typography>
        <Box sx={{ display: 'flex', gap: 1.5, mt: 0.3 }}>
          <Typography variant="caption">
            {formatDistanceToNow(new Date(run.started_at), { addSuffix: true })}
          </Typography>
          {actionsCount > 0 && (
            <Typography variant="caption" sx={{ color: tokens.gold[400] }}>
              {actionsCount} action{actionsCount > 1 ? 's' : ''}
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  )
}

export default function AgentCard({ agent, onRun, onEdit, onDelete, onToggle, isRunning }) {
  const [showHistory, setShowHistory] = useState(false)
  const { data: runs = [] } = useAgentRuns(showHistory ? agent.id : null)

  const TriggerIcon = TRIGGER_ICONS[agent.trigger_type] ?? FlashOnRounded
  const color = agent.color ?? tokens.gold[400]
  const isActive = agent.active

  const cronHuman = (cron) => {
    if (!cron) return null
    const known = {
      '0 7 * * *':   'Every day at 7:00 AM',
      '0 8 * * *':   'Every day at 8:00 AM',
      '0 20 * * *':  'Every day at 8:00 PM',
      '0 18 * * 0':  'Sundays at 6:00 PM',
      '0 9 * * 1/2': 'Every 2 weeks, Monday',
      '0 9 * * 1':   'Every Monday at 9:00 AM',
    }
    return known[cron] ?? cron
  }

  return (
    <SpringCard>
      <Box sx={{
        borderRadius: '14px',
        background: tokens.bg.surface,
        border: `1px solid ${isActive ? alpha(color, 0.25) : tokens.border.subtle}`,
        overflow: 'hidden',
        opacity: isActive ? 1 : 0.65,
        transition: 'all 0.2s',
        position: 'relative',
      }}>
        {/* Top color bar */}
        <Box sx={{
          height: 3,
          background: isActive
            ? `linear-gradient(90deg, ${color}, ${alpha(color, 0.3)})`
            : tokens.border.subtle,
        }} />

        <Box sx={{ p: 2.25 }}>
          {/* Header row */}
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, mb: 1.5 }}>
            {/* Avatar */}
            <Box sx={{
              width: 42, height: 42, borderRadius: '12px', flexShrink: 0,
              background: isActive ? alpha(color, 0.12) : tokens.bg.overlay,
              border: `1px solid ${isActive ? alpha(color, 0.25) : tokens.border.subtle}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '1.2rem',
              position: 'relative',
            }}>
              {agent.avatar_emoji ?? '🤖'}
              {/* Running pulse */}
              {(isRunning || agent._running) && (
                <Box sx={{ position: 'absolute', bottom: -2, right: -2 }}>
                  <AgentPulse status="running" size={8} />
                </Box>
              )}
            </Box>

            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: '0.95rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.2 }}>
                {agent.name}
              </Typography>
              {agent.description && (
                <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mt: 0.25, lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                  {agent.description}
                </Typography>
              )}
            </Box>

            {/* Active toggle */}
            <Switch
              size="small"
              checked={isActive}
              onChange={(e) => onToggle({ id: agent.id, active: e.target.checked })}
              sx={{ flexShrink: 0, '& .MuiSwitch-thumb': { bgcolor: isActive ? color : undefined } }}
            />
          </Box>

          {/* Meta chips */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.75 }}>
            <Chip
              icon={<TriggerIcon sx={{ fontSize: '11px !important', color: `${color} !important` }} />}
              label={TRIGGER_LABELS[agent.trigger_type] ?? 'Manual'}
              size="small"
              sx={{ height: 20, fontSize: '0.68rem', bgcolor: alpha(color, 0.08), color, border: 'none' }}
            />
            {agent.schedule_cron && (
              <Chip
                icon={<AccessTimeRounded sx={{ fontSize: '10px !important' }} />}
                label={cronHuman(agent.schedule_cron)}
                size="small"
                sx={{ height: 20, fontSize: '0.65rem', bgcolor: tokens.bg.overlay, border: 'none' }}
              />
            )}
            {agent.category && (
              <Chip label={agent.category} size="small" sx={{ height: 20, fontSize: '0.65rem', textTransform: 'capitalize' }} />
            )}
            {agent.run_count > 0 && (
              <Chip label={`${agent.run_count} runs`} size="small" sx={{ height: 20, fontSize: '0.65rem' }} />
            )}
          </Box>

          {/* Last run */}
          {agent.last_run_at && (
            <Typography variant="caption" sx={{ display: 'block', mb: 1.5, opacity: 0.55 }}>
              Last run {formatDistanceToNow(new Date(agent.last_run_at), { addSuffix: true })}
            </Typography>
          )}

          {/* Tools */}
          {agent.tools_enabled?.length > 0 && (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 1.75 }}>
              {agent.tools_enabled.slice(0, 4).map((t) => (
                <Chip key={t} label={t.replace(/_/g, ' ')} size="small"
                  sx={{ height: 17, fontSize: '0.6rem', bgcolor: alpha(tokens.sage[400], 0.08), color: tokens.sage[400], border: 'none' }} />
              ))}
              {agent.tools_enabled.length > 4 && (
                <Typography sx={{ fontSize: '0.6rem', color: tokens.text.muted, alignSelf: 'center' }}>
                  +{agent.tools_enabled.length - 4} more
                </Typography>
              )}
            </Box>
          )}

          {/* Action buttons */}
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Button
              size="small" variant="contained"
              onClick={() => onRun(agent.id)}
              disabled={isRunning || agent._running || !isActive}
              startIcon={
                isRunning || agent._running
                  ? <CircularProgress size={12} color="inherit" />
                  : <PlayArrowRounded sx={{ fontSize: 16 }} />
              }
              sx={{
                flex: 1, fontSize: '0.78rem',
                bgcolor: color, color: '#0D0D0D',
                '&:hover': { bgcolor: alpha(color, 0.85) },
                '&.Mui-disabled': { opacity: 0.5 },
              }}
            >
              {isRunning || agent._running ? 'Running…' : 'Run Now'}
            </Button>

            <Tooltip title="Run history">
              <IconButton size="small" onClick={() => setShowHistory((s) => !s)}
                sx={{ color: showHistory ? color : tokens.text.muted,
                  bgcolor: showHistory ? alpha(color, 0.1) : 'transparent' }}>
                <HistoryRounded sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title="Edit">
              <IconButton size="small" onClick={() => onEdit(agent)} sx={{ color: tokens.text.muted }}>
                <EditRounded sx={{ fontSize: 15 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title="Delete">
              <IconButton size="small" onClick={() => onDelete(agent.id)} sx={{ color: tokens.text.muted }}>
                <DeleteRounded sx={{ fontSize: 15 }} />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        {/* Run history */}
        <AnimatePresence>
          {showHistory && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
            >
              <Box sx={{ borderTop: `1px solid ${tokens.border.subtle}`, p: 1.5 }}>
                <Typography sx={{ fontSize: '0.72rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', px: 1.5, mb: 0.5 }}>
                  Recent Runs
                </Typography>
                {runs.length === 0 ? (
                  <Typography variant="caption" sx={{ px: 1.5, color: tokens.text.muted }}>No runs yet</Typography>
                ) : (
                  runs.slice(0, 5).map((run) => <RunHistoryRow key={run.id} run={run} />)
                )}
              </Box>
            </motion.div>
          )}
        </AnimatePresence>
      </Box>
    </SpringCard>
  )
}
