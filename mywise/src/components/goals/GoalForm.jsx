import { useState } from 'react'
import {
  Box, TextField, Button, Typography, Chip, alpha,
  CircularProgress, Skeleton,
} from '@mui/material'
import { AddRounded } from '@mui/icons-material'
import { tokens } from '@/theme'
import { useLifeAreas } from '@/hooks/useLifeAreas'

export default function GoalForm({ goal, onSave, onCancel, loading }) {
  const { lifeAreas, isLoading: areasLoading } = useLifeAreas()

  const [form, setForm] = useState({
    title:        goal?.title       ?? '',
    description:  goal?.description ?? '',
    life_area_id: goal?.life_area_id ?? '',
    target_date:  goal?.target_date ?? '',
    unit:         goal?.unit        ?? '',
    target_value: goal?.target_value ?? '',
    // Objects, not bare titles. The id is what lets Save tell "this one is
    // gone" from "this one was renamed", and `removed` keeps a struck-through
    // row on screen so the consequence is visible BEFORE you press Save
    // rather than after.
    milestones:   goal?.milestones?.map((m) => ({ id: m.id, title: m.title, completed: m.completed })) ?? [],
    msInput:      '',
  })

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const addMs = () => {
    const t = form.msInput.trim()
    if (!t) return
    set('milestones', [...form.milestones, { title: t }])
    set('msInput', '')
  }

  /* A milestone you only just typed disappears. One that already exists is
     MARKED for removal instead, because deleting it takes any tasks' link to
     it with it — and because the previous behaviour was to quietly ignore the
     removal altogether, leaving the milestone in place with no sign that
     anything had failed. */
  const removeMs = (i) => set('milestones', form.milestones.flatMap((m, idx) => {
    if (idx !== i) return [m]
    if (!m.id) return []
    return [{ ...m, removed: !m.removed }]
  }))

  const pendingRemovals = form.milestones.filter((m) => m.removed)

  const handleSubmit = () => {
    if (!form.title.trim()) return
    onSave({
      title:        form.title.trim(),
      description:  form.description.trim() || null,
      life_area_id: form.life_area_id || null,
      target_date:  form.target_date || null,
      unit:         form.unit || null,
      target_value: form.target_value ? Number(form.target_value) : null,
      milestones:   form.milestones,
    })
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <TextField
        label="Goal title"
        value={form.title}
        onChange={(e) => set('title', e.target.value)}
        fullWidth autoFocus
        placeholder="What do you want to achieve?"
        inputProps={{ style: { fontSize: '1rem', fontWeight: 500 } }}
      />

      <TextField
        label="Why this goal matters"
        value={form.description}
        onChange={(e) => set('description', e.target.value)}
        multiline minRows={2} fullWidth
        placeholder="Describe your motivation and what success looks like…"
      />

      {/* Life area */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Life Area
        </Typography>
        {areasLoading ? (
          <Skeleton variant="rectangular" width={300} height={32} sx={{ borderRadius: 1 }} />
        ) : (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {lifeAreas.map((a) => (
              <Chip key={a.id} label={a.name} size="small"
                onClick={() => set('life_area_id', form.life_area_id === a.id ? '' : a.id)}
                sx={{
                  cursor: 'pointer',
                  bgcolor: form.life_area_id === a.id ? alpha(a.color || tokens.gold[400], 0.15) : tokens.bg.overlay,
                  border: `1px solid ${form.life_area_id === a.id ? alpha(a.color || tokens.gold[400], 0.4) : tokens.border.default}`,
                  color: form.life_area_id === a.id ? (a.color || tokens.gold[400]) : tokens.text.secondary,
                  fontWeight: form.life_area_id === a.id ? 600 : 400,
                }} />
            ))}
          </Box>
        )}
      </Box>

      {/* Target date + metric */}
      <Box sx={{ display: 'flex', gap: 2 }}>
        <TextField
          label="Target date"
          type="date"
          value={form.target_date}
          onChange={(e) => set('target_date', e.target.value)}
          InputLabelProps={{ shrink: true }}
          sx={{ flex: 1 }}
        />
        <TextField
          label="Target (optional)"
          value={form.target_value}
          onChange={(e) => set('target_value', e.target.value)}
          type="number"
          placeholder="e.g. 24"
          sx={{ flex: 1 }}
        />
        <TextField
          label="Unit"
          value={form.unit}
          onChange={(e) => set('unit', e.target.value)}
          placeholder="books, kg, $…"
          sx={{ flex: 1 }}
        />
      </Box>

      {/* Milestones */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Milestones <Box component="span" sx={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>(or generate with AI later)</Box>
        </Typography>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mb: 1 }}>
          {form.milestones.map((ms, i) => (
            <Box key={ms.id ?? `new-${i}`} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Box sx={{
                width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
                bgcolor: ms.removed ? tokens.text.muted : tokens.gold[400],
              }} />
              <Typography sx={{
                fontSize: '0.83rem', flex: 1,
                textDecoration: ms.removed ? 'line-through' : 'none',
                color: ms.removed ? tokens.text.muted : tokens.text.primary,
              }}>
                {ms.title}
              </Typography>
              <Button
                size="small"
                onClick={() => removeMs(i)}
                sx={{ minWidth: 0, color: ms.removed ? tokens.gold[400] : tokens.text.muted, p: 0.25, fontSize: '0.75rem' }}
              >
                {ms.removed ? 'Undo' : '✕'}
              </Button>
            </Box>
          ))}
        </Box>

        {pendingRemovals.length > 0 && (
          <Typography sx={{ fontSize: '0.76rem', color: tokens.status.warning, mb: 1 }}>
            {pendingRemovals.length === 1 ? '1 milestone will be removed' : `${pendingRemovals.length} milestones will be removed`} when you save.
            {pendingRemovals.some((m) => m.completed) && ' One of them is already ticked, so the goal\u2019s progress will change.'}
          </Typography>
        )}
        <Box sx={{ display: 'flex', gap: 1 }}>
          <TextField
            size="small" fullWidth
            placeholder="Add a milestone…"
            value={form.msInput}
            onChange={(e) => set('msInput', e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addMs() } }}
            sx={{ '& .MuiOutlinedInput-root': { fontSize: '0.83rem' } }}
          />
          <Button size="small" variant="outlined" onClick={addMs} disabled={!form.msInput.trim()}>
            <AddRounded sx={{ fontSize: 16 }} />
          </Button>
        </Box>
      </Box>

      {/* The actions stay put at the bottom of the sheet rather than sitting
          at the end of a scroll. On a phone the form is taller than the
          screen, so a Save button that has to be scrolled to is a Save button
          people do not find — and with the keyboard open there may be nowhere
          left to scroll it into. Sticky means it is simply always there. */}
      <Box sx={{
        display: 'flex', gap: 1.5,
        position: 'sticky', bottom: 0, zIndex: 1,
        pt: 1.5,
        pb: 'calc(4px + var(--safe-bottom))',
        mt: 1,
        // The sheet's own background, so content scrolling underneath does not
        // show through the buttons.
        background: `linear-gradient(to bottom, ${alpha(tokens.bg.raised, 0)} 0%, ${tokens.bg.raised} 14px)`,
        borderTop: `1px solid ${tokens.border.subtle}`,
      }}>
        <Button variant="contained" onClick={handleSubmit} disabled={!form.title.trim() || loading} sx={{ flex: 1 }}
          startIcon={loading ? <CircularProgress size={14} color="inherit" /> : null}>
          {loading ? 'Saving…' : goal ? 'Save Changes' : 'Create Goal'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}
