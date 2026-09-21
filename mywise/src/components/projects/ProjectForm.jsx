// src/components/projects/ProjectForm.jsx
//
// Making or editing a folder.
//
// Deliberately short. A folder is a name and a colour; everything else on this
// form is optional and most people will never touch it. The temptation with a
// new concept is to ask for everything up front, which turns "put these four
// things together" into a form-filling exercise and is why folders go unused.

import { useState } from 'react'
import {
  Box, TextField, Button, Typography, Chip, alpha, CircularProgress,
} from '@mui/material'
import {
  CalendarTodayRounded, InventoryRounded, DeleteOutlineRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useLifeAreas } from '@/hooks/useLifeAreas'

// A folder's colour is decoration — it is what makes the sidebar scannable —
// so a fixed set of ones that read on this background beats a colour wheel
// that lets you pick #101010 on a near-black sidebar.
const FOLDER_COLORS = [
  '#D4AF52', '#4CAF82', '#5BC4E8', '#F5A623',
  '#E57373', '#9B8EFF', '#F06292', '#8D9AA5',
]

const ICONS = ['📁', '🔨', '🚀', '🏡', '💼', '📚', '💰', '✈️', '🎯', '🌱', '🩺', '🎨']

export default function ProjectForm({ project, onSave, onCancel, onArchive, onDelete, loading }) {
  const { lifeAreas } = useLifeAreas()

  const [form, setForm] = useState({
    name:         project?.name         ?? '',
    description:  project?.description  ?? '',
    color:        project?.color        ?? FOLDER_COLORS[0],
    icon:         project?.icon         ?? '📁',
    life_area_id: project?.life_area_id ?? '',
    target_date:  project?.target_date  ?? '',
  })

  const set = (key, val) => setForm((f) => ({ ...f, [key]: val }))
  const valid = form.name.trim().length > 0

  const submit = () => {
    if (!valid) return
    onSave({
      name:         form.name.trim(),
      description:  form.description.trim() || null,
      color:        form.color,
      icon:         form.icon,
      life_area_id: form.life_area_id || null,
      target_date:  form.target_date || null,
    })
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>

      <TextField
        label="Folder name"
        value={form.name}
        onChange={(e) => set('name', e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
        fullWidth
        autoFocus
        placeholder="Kitchen remodel"
        inputProps={{ style: { fontSize: '1rem', fontWeight: 500 }, maxLength: 80 }}
      />

      <TextField
        label="What is this for?"
        value={form.description}
        onChange={(e) => set('description', e.target.value)}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        placeholder="Optional — a line so you remember in three months"
      />

      {/* Icon */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Icon
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {ICONS.map((icon) => (
            <Box
              key={icon}
              onClick={() => set('icon', icon)}
              role="button"
              aria-label={`Icon ${icon}`}
              aria-pressed={form.icon === icon}
              sx={{
                width: 34, height: 34, borderRadius: '8px', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '1.05rem',
                border: `1px solid ${form.icon === icon ? alpha(form.color, 0.7) : tokens.border.subtle}`,
                background: form.icon === icon ? alpha(form.color, 0.14) : 'transparent',
                transition: 'all 0.12s',
              }}
            >
              {icon}
            </Box>
          ))}
        </Box>
      </Box>

      {/* Colour */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Colour
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {FOLDER_COLORS.map((c) => (
            <Box
              key={c}
              onClick={() => set('color', c)}
              role="button"
              aria-label={`Colour ${c}`}
              aria-pressed={form.color === c}
              sx={{
                width: 26, height: 26, borderRadius: '50%', cursor: 'pointer',
                bgcolor: c,
                // The ring is drawn outside the swatch rather than as a border,
                // so choosing a colour does not make the dot change size.
                outline: form.color === c ? `2px solid ${tokens.text.primary}` : 'none',
                outlineOffset: 2,
                transition: 'outline-color 0.12s',
              }}
            />
          ))}
        </Box>
      </Box>

      {/* Life area */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 0.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Part of
        </Typography>
        <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted, mb: 1 }}>
          Optional. A life area is the permanent bucket — this folder is the finite piece of work inside it.
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {lifeAreas.map((a) => (
            <Chip
              key={a.id}
              label={a.name}
              size="small"
              onClick={() => set('life_area_id', form.life_area_id === a.id ? '' : a.id)}
              sx={{
                cursor: 'pointer',
                bgcolor: form.life_area_id === a.id ? alpha(a.color || tokens.gold[400], 0.15) : tokens.bg.overlay,
                border: `1px solid ${form.life_area_id === a.id ? alpha(a.color || tokens.gold[400], 0.4) : tokens.border.default}`,
                color: form.life_area_id === a.id ? (a.color || tokens.gold[400]) : tokens.text.secondary,
                fontWeight: form.life_area_id === a.id ? 600 : 400,
              }}
            />
          ))}
        </Box>
      </Box>

      <TextField
        label="Target date"
        type="date"
        value={form.target_date}
        onChange={(e) => set('target_date', e.target.value)}
        InputLabelProps={{ shrink: true }}
        InputProps={{ startAdornment: <CalendarTodayRounded sx={{ fontSize: 15, color: tokens.text.muted, mr: 1 }} /> }}
        sx={{ maxWidth: 220 }}
        helperText="Optional"
      />

      {/* Finishing with a folder. Archive first and larger, because it is
          almost always the one you want: it clears the folder off the sidebar
          and keeps the record. Delete is the small red one. */}
      {project && (onArchive || onDelete) && (
        <Box sx={{
          display: 'flex', gap: 1, alignItems: 'center',
          pt: 2, borderTop: `1px solid ${tokens.border.subtle}`,
        }}>
          {onArchive && (
            <Button size="small" variant="outlined" startIcon={<InventoryRounded sx={{ fontSize: 15 }} />}
              onClick={() => onArchive(project)}
              sx={{ fontSize: '0.76rem' }}>
              Archive
            </Button>
          )}
          <Box sx={{ flex: 1 }} />
          {onDelete && (
            <Button size="small" startIcon={<DeleteOutlineRounded sx={{ fontSize: 15 }} />}
              onClick={() => onDelete(project)}
              sx={{ fontSize: '0.76rem', color: tokens.status.error }}>
              Delete
            </Button>
          )}
        </Box>
      )}

      <Box sx={{
        display: 'flex', gap: 1.5,
        position: 'sticky', bottom: 0, zIndex: 1,
        pt: 1.5, pb: 'calc(4px + var(--safe-bottom))', mt: 1,
        background: `linear-gradient(to bottom, ${alpha(tokens.bg.raised, 0)} 0%, ${tokens.bg.raised} 14px)`,
        borderTop: `1px solid ${tokens.border.subtle}`,
      }}>
        <Button
          variant="contained"
          onClick={submit}
          disabled={!valid || loading}
          sx={{ flex: 1 }}
          startIcon={loading ? <CircularProgress size={14} color="inherit" /> : null}
        >
          {loading ? 'Saving…' : project ? 'Save folder' : 'Create folder'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}
