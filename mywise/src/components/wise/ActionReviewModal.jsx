import { useState, useEffect } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  Box, Typography, Button, Chip, alpha, Checkbox,
  Divider, Collapse,
} from '@mui/material'
import {
  TrackChangesRounded, TaskAltRounded, ExpandMoreRounded,
  ExpandLessRounded, CalendarTodayRounded,
  FlagRounded, EventRounded, AutoAwesomeRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useLifeAreas } from '@/hooks/useLifeAreas'
import { palette } from '@/lib/palette'

const PRIORITY_COLORS = palette(() => ({
  high:   tokens.status.error,
  medium: tokens.status.warning,
  low:    tokens.text.muted,
}))

const LIFE_AREA_COLORS = palette(() => ({
  Work:     tokens.gold[400],
  Health:   tokens.sage[400],
  Learning: tokens.ice[400],
  Finance:  tokens.status.warning,
  Family:   tokens.status.error,
  Social:   '#9B8EFF',
}))

// ─── Item Card ────────────────────────────────────────────────────────────────
function ItemCard({ item, selected, onToggle, type }) {
  const [expanded, setExpanded] = useState(false)
  const areaColor = LIFE_AREA_COLORS[item.life_area] ?? tokens.text.muted

  const subtitle =
    type === 'milestone' ? item.goal_name :
    item.description     ? item.description :
    null

  return (
    <Box
      onClick={onToggle}
      sx={{
        cursor: 'pointer',
        borderRadius: '10px',
        border: `1px solid ${selected ? alpha(tokens.gold[400], 0.35) : tokens.border.default}`,
        background: selected ? alpha(tokens.gold[400], 0.04) : tokens.bg.overlay,
        transition: 'border-color 0.15s, background 0.15s',
        '&:hover': {
          borderColor: alpha(tokens.gold[400], 0.25),
          background: alpha(tokens.gold[400], 0.03),
        },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 1.5 }}>
        <Checkbox
          checked={selected}
          onChange={onToggle}
          onClick={(e) => e.stopPropagation()}
          size="small"
          sx={{
            mt: -0.25, p: 0.25, color: tokens.text.muted,
            '&.Mui-checked': { color: tokens.gold[400] },
          }}
        />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{
            fontSize: '0.85rem', fontWeight: 500,
            color: tokens.text.primary, lineHeight: 1.4,
          }}>
            {item.title}
          </Typography>

          {/* Meta chips */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.75 }}>
            {item.life_area && (
              <Chip label={item.life_area} size="small" sx={{
                height: 18, fontSize: '0.65rem',
                bgcolor: alpha(areaColor, 0.1), color: areaColor, border: 'none',
              }} />
            )}
            {type === 'task' && item.priority && (
              <Chip label={item.priority} size="small" sx={{
                height: 18, fontSize: '0.65rem',
                bgcolor: alpha(PRIORITY_COLORS[item.priority] ?? tokens.text.muted, 0.1),
                color: PRIORITY_COLORS[item.priority] ?? tokens.text.muted,
                border: 'none',
              }} />
            )}
            {type === 'milestone' && item.goal_name && (
              <Chip
                icon={<TrackChangesRounded style={{ fontSize: 9 }} />}
                label={item.goal_name}
                size="small"
                sx={{
                  height: 18, fontSize: '0.65rem',
                  bgcolor: alpha(tokens.sage[400], 0.1),
                  color: tokens.sage[400], border: 'none',
                }}
              />
            )}
            {(item.target_date || item.due_date || item.start_at) && (
              <Chip
                icon={<CalendarTodayRounded style={{ fontSize: 9 }} />}
                label={item.target_date || item.due_date || (item.start_at?.split('T')[0])}
                size="small"
                sx={{
                  height: 18, fontSize: '0.65rem',
                  bgcolor: alpha(tokens.text.muted, 0.08),
                  color: tokens.text.muted, border: 'none',
                }}
              />
            )}
          </Box>
        </Box>

        {subtitle && (
          <Box
            onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v) }}
            sx={{ color: tokens.text.muted, cursor: 'pointer', flexShrink: 0, mt: 0.25 }}
          >
            {expanded
              ? <ExpandLessRounded sx={{ fontSize: 15 }} />
              : <ExpandMoreRounded sx={{ fontSize: 15 }} />
            }
          </Box>
        )}
      </Box>

      <Collapse in={expanded}>
        {subtitle && (
          <Typography sx={{
            fontSize: '0.78rem', color: tokens.text.secondary, lineHeight: 1.5,
            px: 2, pb: 1.5, borderTop: `1px solid ${tokens.border.subtle}`, pt: 1,
          }}>
            {subtitle}
          </Typography>
        )}
      </Collapse>
    </Box>
  )
}

// ─── Section Header ──────────────────────────────────────────────────────────
function SectionHeader({ icon: Icon, iconColor, label, count, allSelected, onToggleAll }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Icon sx={{ fontSize: 15, color: iconColor }} />
        <Typography sx={{ fontSize: '0.8rem', fontWeight: 600, color: tokens.text.secondary }}>
          {label}
        </Typography>
        <Chip label={count} size="small" sx={{
          height: 16, fontSize: '0.65rem', minWidth: 0,
          bgcolor: alpha(iconColor, 0.12), color: iconColor, border: 'none',
        }} />
      </Box>
      <Button
        size="small" variant="text" onClick={onToggleAll}
        sx={{ fontSize: '0.72rem', color: tokens.text.muted, minWidth: 0, py: 0, px: 1 }}
      >
        {allSelected ? 'Deselect all' : 'Select all'}
      </Button>
    </Box>
  )
}

// ─── ActionReviewModal ────────────────────────────────────────────────────────
export default function ActionReviewModal({ result, onConfirm, onClose }) {
  const { lifeAreas } = useLifeAreas()

  const [selGoals,      setSelGoals]      = useState([])
  const [selTasks,      setSelTasks]      = useState([])
  const [selMilestones, setSelMilestones] = useState([])
  const [selEvents,     setSelEvents]     = useState([])

  useEffect(() => {
    if (!result) return
    setSelGoals(result.goals.map((_, i) => i))
    setSelTasks(result.tasks.map((_, i) => i))
    setSelMilestones(result.milestones.map((_, i) => i))
    setSelEvents(result.events.map((_, i) => i))
  }, [result])

  if (!result) return null

  const lifeAreaMap = Object.fromEntries((lifeAreas ?? []).map((la) => [la.name, la.id]))

  const toggle = (setter) => (i) =>
    setter((s) => s.includes(i) ? s.filter((x) => x !== i) : [...s, i])

  const totalSel = selGoals.length + selTasks.length + selMilestones.length + selEvents.length

  const sections = [
    { key: 'goals',      items: result.goals,      sel: selGoals,      setSel: setSelGoals,      icon: TrackChangesRounded, color: tokens.sage[400],    label: 'Goals',      type: 'goal' },
    { key: 'tasks',      items: result.tasks,      sel: selTasks,      setSel: setSelTasks,      icon: TaskAltRounded,       color: tokens.gold[400],    label: 'Tasks',      type: 'task' },
    { key: 'milestones', items: result.milestones, sel: selMilestones, setSel: setSelMilestones, icon: FlagRounded,          color: tokens.ice[400],     label: 'Milestones', type: 'milestone' },
    { key: 'events',     items: result.events,     sel: selEvents,     setSel: setSelEvents,     icon: EventRounded,         color: '#9B8EFF',           label: 'Events',     type: 'event' },
  ].filter((s) => s.items.length > 0)

  const handleConfirm = () => {
    onConfirm({
      selectedGoals:      selGoals.map((i) => result.goals[i]),
      selectedTasks:      selTasks.map((i) => result.tasks[i]),
      selectedMilestones: selMilestones.map((i) => result.milestones[i]),
      selectedEvents:     selEvents.map((i) => result.events[i]),
      lifeAreaMap,
    })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          borderRadius: '16px',
          maxHeight: '88dvh',
        },
      }}
    >
      <DialogTitle sx={{ pb: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box sx={{
            width: 36, height: 36, borderRadius: '10px', flexShrink: 0,
            background: alpha(tokens.gold[400], 0.12),
            border: `1px solid ${alpha(tokens.gold[400], 0.25)}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <AutoAwesomeRounded sx={{ fontSize: 18, color: tokens.gold[400] }} />
          </Box>
          <Box>
            <Typography sx={{ fontSize: '0.95rem', fontWeight: 600, color: tokens.text.primary }}>
              Review AI-Generated Items
            </Typography>
            <Typography sx={{
              fontSize: '0.73rem', color: tokens.text.muted,
              maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {result.instruction}
            </Typography>
          </Box>
        </Box>
      </DialogTitle>

      <DialogContent sx={{ pt: 2.5 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {sections.map((section, si) => (
            <Box key={section.key}>
              {si > 0 && <Divider sx={{ borderColor: tokens.border.subtle, mb: 3 }} />}
              <SectionHeader
                icon={section.icon}
                iconColor={section.color}
                label={section.label}
                count={section.items.length}
                allSelected={section.sel.length === section.items.length}
                onToggleAll={() =>
                  section.setSel(
                    section.sel.length === section.items.length
                      ? []
                      : section.items.map((_, i) => i)
                  )
                }
              />
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {section.items.map((item, i) => (
                  <ItemCard
                    key={i}
                    item={item}
                    type={section.type}
                    selected={section.sel.includes(i)}
                    onToggle={() => toggle(section.setSel)(i)}
                  />
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      </DialogContent>

      <DialogActions sx={{
        px: 3, py: 2,
        borderTop: `1px solid ${tokens.border.subtle}`,
        justifyContent: 'space-between',
      }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted }}>
          {totalSel} item{totalSel !== 1 ? 's' : ''} selected
        </Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined" size="small" onClick={onClose}
            sx={{ borderColor: tokens.border.default, color: tokens.text.secondary }}
          >
            Cancel
          </Button>
          <Button
            variant="contained" size="small" onClick={handleConfirm} disabled={totalSel === 0}
            sx={{
              bgcolor: tokens.gold[400],
              color: '#000',
              '&:hover': { bgcolor: alpha(tokens.gold[400], 0.85) },
            }}
          >
            Create {totalSel > 0 ? `${totalSel} item${totalSel !== 1 ? 's' : ''}` : ''}
          </Button>
        </Box>
      </DialogActions>
    </Dialog>
  )
}
