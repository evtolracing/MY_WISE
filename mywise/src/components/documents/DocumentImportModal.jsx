import { useState, useEffect } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  Box, Typography, Button, Chip, alpha, Checkbox,
  Divider, Collapse,
} from '@mui/material'
import {
  TrackChangesRounded, TaskAltRounded, ExpandMoreRounded,
  ExpandLessRounded, CalendarTodayRounded,
  WarningAmberRounded,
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

// ─── Single extracted item card ───────────────────────────────────────────────
function ItemCard({ item, selected, onToggle, type }) {
  const [expanded, setExpanded] = useState(false)
  const areaColor = LIFE_AREA_COLORS[item.life_area] ?? tokens.text.muted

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
            {(item.target_date || item.due_date) && (
              <Chip
                icon={<CalendarTodayRounded style={{ fontSize: 9 }} />}
                label={item.target_date || item.due_date}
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

        {item.description && (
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

      {/* Expandable description */}
      <Collapse in={expanded}>
        {item.description && (
          <Typography sx={{
            fontSize: '0.78rem', color: tokens.text.secondary, lineHeight: 1.5,
            px: 2, pb: 1.5, borderTop: `1px solid ${tokens.border.subtle}`, pt: 1,
          }}>
            {item.description}
          </Typography>
        )}
      </Collapse>
    </Box>
  )
}

// ─── Section header with select-all ──────────────────────────────────────────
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
        size="small"
        variant="text"
        onClick={onToggleAll}
        sx={{ fontSize: '0.72rem', color: tokens.text.muted, minWidth: 0, py: 0, px: 1 }}
      >
        {allSelected ? 'Deselect all' : 'Select all'}
      </Button>
    </Box>
  )
}

// ─── DocumentImportModal ──────────────────────────────────────────────────────
export default function DocumentImportModal({ extracted, fileName, onConfirm, onClose }) {
  const { lifeAreas } = useLifeAreas()
  const [selGoals, setSelGoals] = useState([])
  const [selTasks, setSelTasks] = useState([])

  useEffect(() => {
    if (!extracted) return
    setSelGoals(extracted.goals.map((_, i) => i))
    setSelTasks(extracted.tasks.map((_, i) => i))
  }, [extracted])

  if (!extracted) return null

  const lifeAreaMap = Object.fromEntries((lifeAreas ?? []).map((la) => [la.name, la.id]))

  const toggleGoal = (i) =>
    setSelGoals((s) => s.includes(i) ? s.filter((x) => x !== i) : [...s, i])
  const toggleTask = (i) =>
    setSelTasks((s) => s.includes(i) ? s.filter((x) => x !== i) : [...s, i])

  const allGoals = selGoals.length === extracted.goals.length
  const allTasks = selTasks.length === extracted.tasks.length
  const totalSel = selGoals.length + selTasks.length

  const handleConfirm = () => {
    onConfirm(
      selGoals.map((i) => extracted.goals[i]),
      selTasks.map((i) => extracted.tasks[i]),
      lifeAreaMap,
    )
  }

  const hasItems = extracted.goals.length + extracted.tasks.length > 0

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
      {/* Title */}
      <DialogTitle sx={{ pb: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box sx={{
            width: 36, height: 36, borderRadius: '10px', flexShrink: 0,
            background: alpha(tokens.gold[400], 0.12),
            border: `1px solid ${alpha(tokens.gold[400], 0.25)}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <TaskAltRounded sx={{ fontSize: 18, color: tokens.gold[400] }} />
          </Box>
          <Box>
            <Typography sx={{ fontSize: '0.95rem', fontWeight: 600, color: tokens.text.primary }}>
              Review Extracted Items
            </Typography>
            <Typography sx={{
              fontSize: '0.73rem', color: tokens.text.muted,
              maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {fileName}
            </Typography>
          </Box>
        </Box>
      </DialogTitle>

      {/* Body */}
      <DialogContent sx={{ pt: 2.5 }}>
        {!hasItems ? (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <WarningAmberRounded sx={{ fontSize: 36, color: tokens.text.muted, opacity: 0.4, mb: 1.5 }} />
            <Typography sx={{ color: tokens.text.secondary, fontSize: '0.88rem' }}>
              No actionable items found in this document.
            </Typography>
            <Typography sx={{ color: tokens.text.muted, fontSize: '0.78rem', mt: 0.5 }}>
              Try a document with specific goals, tasks, or action items.
            </Typography>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {/* Goals */}
            {extracted.goals.length > 0 && (
              <Box>
                <SectionHeader
                  icon={TrackChangesRounded}
                  iconColor={tokens.sage[400]}
                  label="Goals"
                  count={extracted.goals.length}
                  allSelected={allGoals}
                  onToggleAll={() => setSelGoals(allGoals ? [] : extracted.goals.map((_, i) => i))}
                />
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {extracted.goals.map((g, i) => (
                    <ItemCard
                      key={i}
                      item={g}
                      type="goal"
                      selected={selGoals.includes(i)}
                      onToggle={() => toggleGoal(i)}
                    />
                  ))}
                </Box>
              </Box>
            )}

            {extracted.goals.length > 0 && extracted.tasks.length > 0 && (
              <Divider sx={{ borderColor: tokens.border.subtle }} />
            )}

            {/* Tasks */}
            {extracted.tasks.length > 0 && (
              <Box>
                <SectionHeader
                  icon={TaskAltRounded}
                  iconColor={tokens.gold[400]}
                  label="Tasks"
                  count={extracted.tasks.length}
                  allSelected={allTasks}
                  onToggleAll={() => setSelTasks(allTasks ? [] : extracted.tasks.map((_, i) => i))}
                />
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {extracted.tasks.map((t, i) => (
                    <ItemCard
                      key={i}
                      item={t}
                      type="task"
                      selected={selTasks.includes(i)}
                      onToggle={() => toggleTask(i)}
                    />
                  ))}
                </Box>
              </Box>
            )}
          </Box>
        )}
      </DialogContent>

      {/* Footer */}
      <DialogActions sx={{
        px: 3, py: 2,
        borderTop: `1px solid ${tokens.border.subtle}`,
        justifyContent: 'space-between',
      }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted }}>
          {hasItems
            ? `${selGoals.length} goal${selGoals.length !== 1 ? 's' : ''} + ${selTasks.length} task${selTasks.length !== 1 ? 's' : ''} selected`
            : ''}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant="outlined" size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="contained"
            size="small"
            onClick={handleConfirm}
            disabled={totalSel === 0}
          >
            Import {totalSel > 0 ? `${totalSel} item${totalSel !== 1 ? 's' : ''}` : ''}
          </Button>
        </Box>
      </DialogActions>
    </Dialog>
  )
}
