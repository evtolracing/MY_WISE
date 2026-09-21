// src/components/settings/LifeAreaManager.jsx
//
// Editing the permanent buckets.
//
// Six life areas are created at signup and, until this screen existed, that
// was that — no rename, no additions, no removals. Anyone whose life did not
// divide into Work / Health / Learning / Finance / Family / Social left the
// field blank on every task, which is why so little in this app was ever
// filed anywhere.
//
// Edits save when a field loses focus rather than behind a Save button. Six
// rows with six Save buttons is a form; this is a list you adjust.

import { useState } from 'react'
import {
  Box, Typography, TextField, IconButton, Button, Tooltip, Menu,
} from '@mui/material'
import { AddRounded, DeleteOutlineRounded } from '@mui/icons-material'
import { tokens } from '@/theme'
import { useLifeAreas } from '@/hooks/useLifeAreas'
import ConfirmDialog from '@/components/common/ConfirmDialog'

const COLORS = [
  '#D4AF52', '#3EBA7C', '#5EB8E8', '#E8A93C',
  '#E05F5F', '#9B8EFF', '#F06292', '#8D9AA5',
]

function Row({ area, onSave, onDelete }) {
  const [name, setName] = useState(area.name)
  const [icon, setIcon] = useState(area.icon ?? '◆')
  const [colorAnchor, setColorAnchor] = useState(null)

  // Only writes when something actually changed. Without this, tabbing
  // through the list sends an UPDATE for every row it passes.
  const commit = (field, value, reset) => {
    const next = (value ?? '').trim()
    if (!next) { reset(); return }          // blank is not an edit, it is a slip
    if (next === (area[field] ?? '')) return
    onSave({ id: area.id, [field]: next })
  }

  return (
    <Box sx={{
      display: 'flex', alignItems: 'center', gap: 1,
      py: 0.75,
    }}>
      <Tooltip title="Colour">
        <IconButton
          size="small"
          onClick={(e) => setColorAnchor(e.currentTarget)}
          aria-label={`Colour for ${area.name}`}
          sx={{ p: 0.5, flexShrink: 0 }}
        >
          <Box sx={{
            width: 15, height: 15, borderRadius: '50%',
            bgcolor: area.color || tokens.gold[400],
            border: `1px solid ${tokens.border.default}`,
          }} />
        </IconButton>
      </Tooltip>

      <Menu anchorEl={colorAnchor} open={!!colorAnchor} onClose={() => setColorAnchor(null)}>
        <Box sx={{ display: 'flex', gap: 0.75, px: 1.5, py: 1 }}>
          {COLORS.map((c) => (
            <Box
              key={c}
              role="button"
              aria-label={`Colour ${c}`}
              onClick={() => { setColorAnchor(null); onSave({ id: area.id, color: c }) }}
              sx={{
                width: 22, height: 22, borderRadius: '50%', bgcolor: c, cursor: 'pointer',
                outline: area.color === c ? `2px solid ${tokens.text.primary}` : 'none',
                outlineOffset: 2,
              }}
            />
          ))}
        </Box>
      </Menu>

      <TextField
        value={icon}
        onChange={(e) => setIcon(e.target.value)}
        onBlur={() => commit('icon', icon, () => setIcon(area.icon ?? '◆'))}
        inputProps={{ maxLength: 4, style: { textAlign: 'center', fontSize: '0.95rem' }, 'aria-label': `Icon for ${area.name}` }}
        sx={{ width: 52, flexShrink: 0, '& .MuiOutlinedInput-input': { py: 0.7 } }}
      />

      <TextField
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => commit('name', name, () => setName(area.name))}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        inputProps={{ maxLength: 40, 'aria-label': `Name of ${area.name}` }}
        sx={{ flex: 1, minWidth: 0, '& .MuiOutlinedInput-input': { py: 0.7, fontSize: '0.86rem' } }}
      />

      <Tooltip title="Remove">
        <IconButton size="small" onClick={() => onDelete(area)}
          aria-label={`Remove ${area.name}`}
          sx={{ color: tokens.text.muted, flexShrink: 0, '&:hover': { color: tokens.status.error } }}>
          <DeleteOutlineRounded sx={{ fontSize: 17 }} />
        </IconButton>
      </Tooltip>
    </Box>
  )
}

export default function LifeAreaManager() {
  const { lifeAreas, createArea, updateArea, deleteArea, isLoading } = useLifeAreas()
  const [adding, setAdding] = useState('')
  const [pendingDelete, setPendingDelete] = useState(null)

  const add = () => {
    const name = adding.trim()
    if (!name) return
    createArea({
      name,
      color: COLORS[lifeAreas.length % COLORS.length],
      sort_order: lifeAreas.length,
    })
    setAdding('')
  }

  return (
    <Box>
      <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted, mb: 1.5 }}>
        The permanent parts of your life. Tasks, goals, habits and folders are all filed under
        these, and Analytics splits your time by them. Rename or recolour one and it changes
        everywhere at once.
      </Typography>

      {isLoading ? (
        <Typography sx={{ color: tokens.text.muted, fontSize: '0.85rem' }}>Loading…</Typography>
      ) : (
        <Box sx={{
          borderRadius: '10px',
          border: `1px solid ${tokens.border.subtle}`,
          px: 1.5, py: 0.5, mb: 1.5,
        }}>
          {lifeAreas.map((a) => (
            <Row key={a.id} area={a} onSave={updateArea} onDelete={setPendingDelete} />
          ))}
          {lifeAreas.length === 0 && (
            <Typography sx={{ color: tokens.text.muted, fontSize: '0.85rem', py: 1.5 }}>
              None. Add one below — most people have between four and eight.
            </Typography>
          )}
        </Box>
      )}

      <Box sx={{ display: 'flex', gap: 1 }}>
        <TextField
          size="small"
          placeholder="Add a life area…"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          inputProps={{ maxLength: 40 }}
          sx={{ flex: 1, maxWidth: 280 }}
        />
        <Button size="small" variant="outlined" startIcon={<AddRounded sx={{ fontSize: 16 }} />}
          onClick={add} disabled={!adding.trim()}>
          Add
        </Button>
      </Box>

      {/* Removing one unassigns; it never deletes what was filed under it.
          Worth saying outright, because "remove Health" sounds like it might
          take the habits with it. */}
      <ConfirmDialog
        open={!!pendingDelete}
        title={`Remove ${pendingDelete?.name ?? 'this life area'}?`}
        body={
          <>
            Anything filed under it — tasks, goals, habits, folders — stays exactly where it is.
            It simply stops having a life area, and you can give it a new one later.
          </>
        }
        confirmLabel="Remove"
        onConfirm={() => { deleteArea(pendingDelete.id); setPendingDelete(null) }}
        onClose={() => setPendingDelete(null)}
      />
    </Box>
  )
}
