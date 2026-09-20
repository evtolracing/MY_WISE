import { useState } from 'react'
import {
  Box, Typography, Grid, Button, IconButton, alpha,
  CircularProgress, Chip, TextField, Tooltip,
} from '@mui/material'
import {
  AddRounded, LocalFireDepartmentRounded, CheckRounded,
  EditRounded, DeleteRounded, EmojiEventsRounded,
} from '@mui/icons-material'
import { AnimatePresence } from 'framer-motion'
import { format, subDays, eachDayOfInterval } from 'date-fns'
import { tokens } from '@/theme'
import { useHabits } from '@/hooks/useHabits'
import { SpringProgress, SpringCounter, SpringCard } from '@/components/common/SpringAnimations'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import { useStaggerAnimation } from '@/lib/entrance'
import { useConfirm } from '@/hooks/useConfirm'

const HABIT_COLORS = [
  tokens.gold[400], tokens.sage[400], tokens.ice[400],
  tokens.status.error, tokens.status.warning, '#9B8EFF', '#FF8C42',
]
const HABIT_ICONS = ['⚡','🏃','📚','💧','🧘','💪','✍️','🥗','😴','🎯','🎨','🎵']
const FREQ_OPTS   = [
  { value: 'daily', label: 'Daily' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'weekly', label: 'Weekly' },
]

// ─── Mini streak heatmap (last 21 days) ──────────────────────────────────────
function MiniHeatmap({ habitId: _habitId, color, logs = [] }) {
  const days = eachDayOfInterval({ start: subDays(new Date(), 20), end: new Date() })
  const logSet = new Set(logs.map((l) => l.logged_date))
  return (
    <Box sx={{ display: 'flex', gap: '2px', mt: 1 }}>
      {days.map((d) => {
        const key  = format(d, 'yyyy-MM-dd')
        const done = logSet.has(key)
        return (
          <Tooltip key={key} title={format(d, 'MMM d')}>
            <Box sx={{
              width: 8, height: 8, borderRadius: '2px', flexShrink: 0,
              bgcolor: done ? color : alpha(color, 0.12),
              border: `1px solid ${done ? 'transparent' : alpha(color, 0.2)}`,
            }} />
          </Tooltip>
        )
      })}
    </Box>
  )
}

// ─── Habit card ──────────────────────────────────────────────────────────────
function HabitCard({ habit, onToggle, onEdit, onDelete }) {
  const color = habit.color ?? tokens.gold[400]

  return (
    <SpringCard>
      <Box sx={{
        p: 2, borderRadius: '12px',
        background: tokens.bg.surface,
        border: `1px solid ${habit.doneToday ? alpha(color, 0.35) : tokens.border.default}`,
        position: 'relative', overflow: 'hidden',
        transition: 'border-color 0.2s',
      }}>
        {/* Done glow */}
        {habit.doneToday && (
          <Box sx={{
            position: 'absolute', inset: 0, borderRadius: '12px',
            background: `radial-gradient(ellipse at top left, ${alpha(color, 0.06)}, transparent 70%)`,
            pointerEvents: 'none',
          }} />
        )}

        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
          {/* Icon + check */}
          <Box
            onClick={() => onToggle(habit)}
            sx={{
              width: 40, height: 40, borderRadius: '10px', flexShrink: 0,
              background: habit.doneToday ? color : alpha(color, 0.12),
              border: `1px solid ${habit.doneToday ? color : alpha(color, 0.25)}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', transition: 'all 0.15s',
              '&:hover': { transform: 'scale(1.05)' },
            }}
          >
            {habit.doneToday
              ? <CheckRounded sx={{ fontSize: 18, color: '#0D0D0D' }} />
              : <Typography sx={{ fontSize: '1.1rem', lineHeight: 1 }}>{habit.icon ?? '⚡'}</Typography>
            }
          </Box>

          {/* Info */}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography sx={{ fontSize: '0.9rem', fontWeight: 600, color: tokens.text.primary }}>
                {habit.name}
              </Typography>
              {habit.current_streak > 1 && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.3 }}>
                  <LocalFireDepartmentRounded sx={{ fontSize: 13, color: '#FF8C42' }} />
                  <Typography sx={{ fontSize: '0.72rem', color: '#FF8C42', fontWeight: 700 }}>
                    {habit.current_streak}
                  </Typography>
                </Box>
              )}
            </Box>

            {habit.description && (
              <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mt: 0.2 }}>
                {habit.description}
              </Typography>
            )}

            {/* Heatmap */}
            <MiniHeatmap habitId={habit.id} color={color} logs={habit.habit_logs ?? []} />
          </Box>

          {/* Actions */}
          <Box sx={{ display: 'flex', gap: 0.25, flexShrink: 0 }}>
            <IconButton size="small" onClick={() => onEdit(habit)} sx={{ color: tokens.text.muted }}>
              <EditRounded sx={{ fontSize: 13 }} />
            </IconButton>
            <IconButton size="small" onClick={() => onDelete(habit.id)} sx={{ color: tokens.text.muted }}>
              <DeleteRounded sx={{ fontSize: 13 }} />
            </IconButton>
          </Box>
        </Box>

        {/* Stats row */}
        <Box sx={{ display: 'flex', gap: 2, mt: 1.5, pt: 1.5, borderTop: `1px solid ${tokens.border.subtle}` }}>
          <Box sx={{ textAlign: 'center' }}>
            <Typography sx={{ fontSize: '0.9rem', fontWeight: 700, color }}>{habit.current_streak ?? 0}</Typography>
            <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted }}>streak</Typography>
          </Box>
          <Box sx={{ textAlign: 'center' }}>
            <Typography sx={{ fontSize: '0.9rem', fontWeight: 700, color: tokens.text.secondary }}>{habit.longest_streak ?? 0}</Typography>
            <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted }}>best</Typography>
          </Box>
          <Box sx={{ textAlign: 'center' }}>
            <Typography sx={{ fontSize: '0.9rem', fontWeight: 700, color: tokens.text.secondary }}>{habit.total_completions ?? 0}</Typography>
            <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted }}>total</Typography>
          </Box>
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted, mb: 0.5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{habit.frequency}</Typography>
            <Box sx={{ height: 3, borderRadius: 1, bgcolor: tokens.border.subtle }}>
              <Box sx={{ height: '100%', width: habit.doneToday ? '100%' : '0%', bgcolor: color, borderRadius: 1, transition: 'width 0.4s ease' }} />
            </Box>
          </Box>
        </Box>
      </Box>
    </SpringCard>
  )
}

// ─── Habit form ───────────────────────────────────────────────────────────────
function HabitForm({ habit, onSave, onCancel }) {
  const [form, setForm] = useState({
    name:        habit?.name        ?? '',
    description: habit?.description ?? '',
    frequency:   habit?.frequency   ?? 'daily',
    color:       habit?.color       ?? tokens.gold[400],
    icon:        habit?.icon        ?? '⚡',
    cue:         habit?.cue         ?? '',
    reward:      habit?.reward      ?? '',
    unit:        habit?.unit        ?? '',
  })
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {/* Icon + name row */}
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-end' }}>
        <Box>
          <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600 }}>Icon</Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, maxWidth: 180 }}>
            {HABIT_ICONS.map((ic) => (
              <Box key={ic} onClick={() => set('icon', ic)}
                sx={{ width: 32, height: 32, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '1rem',
                  border: `2px solid ${form.icon === ic ? form.color : tokens.border.subtle}`,
                  bgcolor: form.icon === ic ? alpha(form.color, 0.1) : 'transparent',
                }}>
                {ic}
              </Box>
            ))}
          </Box>
        </Box>
        <TextField label="Habit name" value={form.name} onChange={(e) => set('name', e.target.value)}
          fullWidth autoFocus inputProps={{ style: { fontSize: '1rem', fontWeight: 500 } }} />
      </Box>

      <TextField label="Description (optional)" value={form.description}
        onChange={(e) => set('description', e.target.value)} fullWidth size="small" />

      {/* Frequency */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Frequency</Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {FREQ_OPTS.map((f) => (
            <Chip key={f.value} label={f.label} size="small" onClick={() => set('frequency', f.value)}
              sx={{ cursor: 'pointer', bgcolor: form.frequency === f.value ? alpha(form.color, 0.15) : tokens.bg.overlay,
                border: `1px solid ${form.frequency === f.value ? alpha(form.color, 0.4) : tokens.border.default}`,
                color: form.frequency === f.value ? form.color : tokens.text.secondary }} />
          ))}
        </Box>
      </Box>

      {/* Color */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Color</Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {HABIT_COLORS.map((c) => (
            <Box key={c} onClick={() => set('color', c)}
              sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: c, cursor: 'pointer',
                border: `2px solid ${form.color === c ? tokens.bg.surface : 'transparent'}`,
                boxShadow: form.color === c ? `0 0 0 2px ${c}` : 'none' }} />
          ))}
        </Box>
      </Box>

      <TextField label="Cue (trigger)" value={form.cue} onChange={(e) => set('cue', e.target.value)}
        fullWidth size="small" placeholder="e.g. After morning coffee…" />
      <TextField label="Reward" value={form.reward} onChange={(e) => set('reward', e.target.value)}
        fullWidth size="small" placeholder="e.g. 10 min reading break" />

      <Box sx={{ display: 'flex', gap: 1.5, pt: 1 }}>
        <Button variant="contained" onClick={() => onSave(form)} disabled={!form.name.trim()} sx={{ flex: 1 }}>
          {habit ? 'Save Changes' : 'Create Habit'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function HabitsPage() {
  const containerRef = useStaggerAnimation()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing]       = useState(null)

  const {
    habits, isLoading, doneToday, totalToday, pctToday,
    createHabit, updateHabit, deleteHabit, logHabit, unlogHabit,
  } = useHabits()

  const handleToggle = (habit) => {
    if (habit.doneToday) unlogHabit(habit.id)
    else logHabit({ habitId: habit.id })
  }

  const handleSave = (data) => {
    if (editing) updateHabit({ id: editing.id, ...data })
    else createHabit(data)
    setDrawerOpen(false)
    setEditing(null)
  }

  const bestStreak = Math.max(0, ...habits.map((h) => h.longest_streak ?? 0))
  const totalCompletions = habits.reduce((s, h) => s + (h.total_completions ?? 0), 0)

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 900, mx: 'auto' }}>

      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3 }}>
        <Box>
          <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>
            Habits
          </Typography>
          <Typography sx={{ fontSize: '0.82rem', color: tokens.text.muted, mt: 0.5 }}>
            {format(new Date(), 'EEEE, MMMM d')}
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddRounded />} size="small" onClick={() => { setEditing(null); setDrawerOpen(true) }}>
          New Habit
        </Button>
      </Box>

      {/* Daily progress hero */}
      {habits.length > 0 && (
        <Box sx={{
          p: 2.5, mb: 3, borderRadius: '14px',
          background: `linear-gradient(135deg, ${alpha(tokens.gold[400], 0.08)}, ${alpha(tokens.sage[400], 0.04)})`,
          border: `1px solid ${alpha(tokens.gold[400], 0.15)}`,
        }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
            <Box>
              <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 0.25 }}>
                Today&apos;s Progress
              </Typography>
              <Typography sx={{ fontSize: '1.8rem', fontWeight: 700, color: tokens.text.primary, lineHeight: 1 }}>
                <SpringCounter value={doneToday} /> <Box component="span" sx={{ fontSize: '1rem', color: tokens.text.muted, fontWeight: 400 }}>/ {totalToday}</Box>
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 3 }}>
              <Box sx={{ textAlign: 'center' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <LocalFireDepartmentRounded sx={{ fontSize: 16, color: '#FF8C42' }} />
                  <Typography sx={{ fontSize: '1.1rem', fontWeight: 700, color: '#FF8C42' }}>
                    <SpringCounter value={bestStreak} />
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted }}>best streak</Typography>
              </Box>
              <Box sx={{ textAlign: 'center' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <EmojiEventsRounded sx={{ fontSize: 16, color: tokens.gold[400] }} />
                  <Typography sx={{ fontSize: '1.1rem', fontWeight: 700, color: tokens.gold[400] }}>
                    <SpringCounter value={totalCompletions} />
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: '0.62rem', color: tokens.text.muted }}>all time</Typography>
              </Box>
            </Box>
          </Box>
          <SpringProgress value={pctToday} height={8} />
        </Box>
      )}

      {/* Habit list */}
      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress size={24} sx={{ color: tokens.gold[400] }} />
        </Box>
      ) : habits.length === 0 ? (
        <Box sx={{ py: 10, textAlign: 'center' }}>
          <Typography sx={{ fontSize: '2rem', mb: 1 }}>⚡</Typography>
          <Typography sx={{ color: tokens.text.muted, mb: 2 }}>No habits yet. Start with one small thing.</Typography>
          <Button variant="outlined" startIcon={<AddRounded />} onClick={() => setDrawerOpen(true)}>
            Add your first habit
          </Button>
        </Box>
      ) : (
        <Grid container spacing={1.5}>
          <AnimatePresence>
            {habits.map((habit) => (
              <Grid item xs={12} sm={6} key={habit.id}>
                <HabitCard
                  habit={habit}
                  onToggle={handleToggle}
                  onEdit={(h) => { setEditing(h); setDrawerOpen(true) }}
                  onDelete={(id) => confirm({
                    title: `Delete "${habit.name}"?`,
                    body: 'Every log and the streak behind it go too. This cannot be undone.',
                    onConfirm: () => deleteHabit(id),
                  })}
                />
              </Grid>
            ))}
          </AnimatePresence>
        </Grid>
      )}

      <WiseDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setEditing(null) }}
        title={editing ? 'Edit Habit' : 'New Habit'}
        side={typeof window !== 'undefined' && window.innerWidth > 768 ? 'right' : 'bottom'}
      >
        <HabitForm
          habit={editing}
          onSave={handleSave}
          onCancel={() => { setDrawerOpen(false); setEditing(null) }}
        />
      </WiseDrawer>


      {confirmDialog}
    </Box>
  )
}
