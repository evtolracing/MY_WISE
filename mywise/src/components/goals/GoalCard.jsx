import { useState } from 'react'
import {
  Box, Typography, Chip, alpha, IconButton,
  Button, TextField, CircularProgress,
} from '@mui/material'
import {
  CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
  EditRounded, DeleteRounded, AutoAwesomeRounded,
  AddRounded, CalendarTodayRounded, ExpandMoreRounded,
  ExpandLessRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { format, differenceInDays } from 'date-fns'
import { tokens } from '@/theme'
import { SpringCard, SpringProgress } from '@/components/common/SpringAnimations'
import AnimatedList from '@/components/common/AnimatedList'
import { WiseTooltip } from '@/components/common/WiseTooltip'
import { palette } from '@/lib/palette'

const AREA_COLORS = palette(() => ({
  Work:     tokens.gold[400],
  Health:   tokens.sage[400],
  Learning: tokens.ice[400],
  Finance:  tokens.status.warning,
  Family:   tokens.status.error,
  Social:   '#9B8EFF',
}))

export default function GoalCard({ goal, onEdit, onDelete, onToggleMilestone, onAddMilestone, onGenerate, isGenerating, onBreakDown, breakingDown }) {
  const [expanded, setExpanded]   = useState(true)
  const [addingMs, setAddingMs]   = useState(false)
  const [msInput, setMsInput]     = useState('')

  const milestones  = goal.milestones ?? []
  const doneCount   = milestones.filter((m) => m.completed).length
  const areaColor   = AREA_COLORS[goal.life_areas?.name] ?? tokens.gold[400]
  const daysLeft    = goal.target_date ? differenceInDays(new Date(goal.target_date), new Date()) : null

  const handleAddMs = () => {
    if (!msInput.trim()) return
    onAddMilestone?.({ goalId: goal.id, title: msInput.trim() })
    setMsInput('')
    setAddingMs(false)
  }

  return (
    <SpringCard>
      <Box sx={{
        borderRadius: '14px',
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        overflow: 'hidden',
        position: 'relative',
        '&::before': {
          content: '""', position: 'absolute',
          top: 0, left: 0, right: 0, height: 3,
          background: `linear-gradient(90deg, ${areaColor}, ${alpha(areaColor, 0.3)})`,
        },
      }}>
        {/* Header */}
        <Box sx={{ px: 2.5, pt: 2.5, pb: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1 }}>
            <Box sx={{ flex: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                {goal.life_areas && (
                  <Chip label={goal.life_areas.name} size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: alpha(areaColor, 0.1), color: areaColor, border: 'none' }} />
                )}
                {goal.status === 'completed' && (
                  <Chip label="Completed" size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: alpha(tokens.status.success, 0.1), color: tokens.status.success, border: 'none' }} />
                )}
              </Box>
              <Typography sx={{ fontSize: '1rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.3, mb: 0.5 }}>
                {goal.title}
              </Typography>
              {goal.description && (
                <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, lineHeight: 1.5 }}>
                  {goal.description}
                </Typography>
              )}
            </Box>

            <Box sx={{ display: 'flex', gap: 0.25, flexShrink: 0 }}>
              <WiseTooltip content="Generate milestones with AI">
                <IconButton size="small" onClick={() => onGenerate?.({ goalId: goal.id, goalTitle: goal.title })} disabled={isGenerating}
                  sx={{ color: tokens.gold[400], '&:hover': { bgcolor: alpha(tokens.gold[400], 0.1) } }}>
                  {isGenerating ? <CircularProgress size={13} sx={{ color: tokens.gold[400] }} /> : <AutoAwesomeRounded sx={{ fontSize: 15 }} />}
                </IconButton>
              </WiseTooltip>
              <IconButton size="small" onClick={() => onEdit?.(goal)} sx={{ color: tokens.text.muted }}>
                <EditRounded sx={{ fontSize: 14 }} />
              </IconButton>
              <IconButton size="small" onClick={() => onDelete?.(goal.id)} sx={{ color: tokens.text.muted }}>
                <DeleteRounded sx={{ fontSize: 14 }} />
              </IconButton>
            </Box>
          </Box>

          {/* Progress bar */}
          <Box sx={{ mt: 2, mb: 1 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.75 }}>
              <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted }}>Progress</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography sx={{ fontSize: '0.82rem', fontWeight: 700, color: areaColor }}>
                  {goal.progress ?? 0}%
                </Typography>
                {daysLeft !== null && (
                  <Typography sx={{ fontSize: '0.72rem', color: daysLeft < 7 ? tokens.status.error : daysLeft < 30 ? tokens.status.warning : tokens.text.muted }}>
                    {daysLeft > 0 ? `${daysLeft}d left` : 'Overdue'}
                  </Typography>
                )}
              </Box>
            </Box>
            <SpringProgress value={goal.progress ?? 0} color={areaColor} height={6} />
          </Box>

          {/* Due date */}
          {goal.target_date && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 1 }}>
              <CalendarTodayRounded sx={{ fontSize: 13, color: tokens.text.muted }} />
              <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted }}>
                Target: {format(new Date(goal.target_date), 'MMM d, yyyy')}
              </Typography>
            </Box>
          )}
        </Box>

        {/* Milestones */}
        <Box sx={{ px: 2.5, pb: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Box
              onClick={() => setExpanded((e) => !e)}
              sx={{ display: 'flex', alignItems: 'center', gap: 0.75, cursor: 'pointer' }}
            >
              {expanded ? <ExpandLessRounded sx={{ fontSize: 15, color: tokens.text.muted }} /> : <ExpandMoreRounded sx={{ fontSize: 15, color: tokens.text.muted }} />}
              <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.text.secondary }}>
                Milestones {milestones.length > 0 && `(${doneCount}/${milestones.length})`}
              </Typography>
            </Box>
            <IconButton size="small" onClick={() => setAddingMs(true)} sx={{ color: tokens.text.muted }}>
              <AddRounded sx={{ fontSize: 14 }} />
            </IconButton>
          </Box>

          <AnimatePresence>
            {expanded && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
                <AnimatedList>
                  {milestones.map((ms) => (
                    <Box
                      key={ms.id}
                      onClick={() => onToggleMilestone?.({ milestoneId: ms.id, completed: !ms.completed })}
                      sx={{
                        display: 'flex', alignItems: 'flex-start', gap: 1.25,
                        py: 0.75, px: 1, borderRadius: '6px',
                        cursor: 'pointer', transition: 'background 0.1s',
                        '&:hover': { bgcolor: tokens.bg.overlay },
                      }}
                    >
                      {ms.completed
                        ? <CheckCircleOutlineRounded sx={{ fontSize: 15, color: tokens.status.success, mt: 0.1, flexShrink: 0 }} />
                        : <RadioButtonUncheckedRounded sx={{ fontSize: 15, color: tokens.text.muted, mt: 0.1, flexShrink: 0 }} />
                      }
                      <Typography sx={{ flex: 1, minWidth: 0, fontSize: '0.82rem', color: ms.completed ? tokens.text.muted : tokens.text.secondary, textDecoration: ms.completed ? 'line-through' : 'none', lineHeight: 1.4 }}>
                        {ms.title}
                        {ms.auto_completed && (
                          <Typography component="span" variant="caption" sx={{ ml: 0.75, color: tokens.status.success }}>
                            · done by its tasks
                          </Typography>
                        )}
                      </Typography>

                      {/* Break this milestone into tasks.
                          stopPropagation because the whole row toggles the
                          milestone — without it, asking for a breakdown also
                          ticks the thing off. */}
                      {onBreakDown && !ms.completed && (
                        <WiseTooltip content="Break into tasks">
                          <IconButton
                            size="small"
                            aria-label={`Break "${ms.title}" into tasks`}
                            disabled={breakingDown}
                            onClick={(e) => { e.stopPropagation(); onBreakDown({ milestoneId: ms.id }) }}
                            sx={{ color: alpha(tokens.gold[400], 0.75), flexShrink: 0, '&:hover': { color: tokens.gold[400] } }}
                          >
                            <AutoAwesomeRounded sx={{ fontSize: 13 }} />
                          </IconButton>
                        </WiseTooltip>
                      )}
                    </Box>
                  ))}
                </AnimatedList>

                {/* Add milestone */}
                <AnimatePresence>
                  {addingMs && (
                    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                        <TextField
                          size="small" fullWidth autoFocus
                          placeholder="Milestone title…"
                          value={msInput}
                          onChange={(e) => setMsInput(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleAddMs(); if (e.key === 'Escape') setAddingMs(false) }}
                          sx={{ '& .MuiOutlinedInput-root': { fontSize: '0.82rem' } }}
                        />
                        <Button size="small" variant="contained" onClick={handleAddMs} disabled={!msInput.trim()}>Add</Button>
                        <Button size="small" variant="outlined" onClick={() => setAddingMs(false)}>✕</Button>
                      </Box>
                    </motion.div>
                  )}
                </AnimatePresence>

                {milestones.length === 0 && !addingMs && !isGenerating && (
                  <Box sx={{ py: 1.5, textAlign: 'center', border: `1px dashed ${tokens.border.subtle}`, borderRadius: '8px', cursor: 'pointer' }}
                    onClick={() => onGenerate?.({ goalId: goal.id, goalTitle: goal.title })}>
                    <Typography variant="caption" sx={{ color: tokens.text.muted }}>
                      No milestones — click ✦ to generate with AI
                    </Typography>
                  </Box>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </Box>
      </Box>
    </SpringCard>
  )
}
