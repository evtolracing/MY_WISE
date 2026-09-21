// src/components/projects/SectionManager.jsx
//
// Naming the parts of a folder.
//
// Opened from the folder's own line, because that is where you are standing
// when you decide "Kitchen remodel" needs to be demolition, plumbing and
// tiling rather than thirty loose rows.
//
// Edits save when a field loses focus rather than behind a Save button, the
// same as life areas — four rows with four Save buttons is a form, and this
// is a list you adjust.

import { useState } from 'react'
import {
  Box, Typography, TextField, IconButton, Button, Tooltip, alpha,
} from '@mui/material'
import {
  AddRounded, DeleteOutlineRounded, ArrowUpwardRounded, ArrowDownwardRounded,
  ErrorOutlineRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import ConfirmDialog from '@/components/common/ConfirmDialog'

function Row({ section, index, count, accent, counts, onSave, onMove, onDelete }) {
  const [name, setName] = useState(section.name)

  const commit = () => {
    const next = name.trim()
    if (!next) { setName(section.name); return }   // blank is a slip, not an edit
    if (next === section.name) return
    onSave({ id: section.id, name: next })
  }

  const open = counts?.get(section.id)?.open

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, py: 0.6 }}>
      <Box sx={{
        width: 3, height: 26, borderRadius: 2, flexShrink: 0, mr: 1,
        bgcolor: accent ? alpha(accent, 0.6) : tokens.border.default,
      }} />

      <TextField
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        inputProps={{ maxLength: 60, 'aria-label': `Name of ${section.name}` }}
        sx={{ flex: 1, minWidth: 0, '& .MuiOutlinedInput-input': { py: 0.7, fontSize: '0.86rem' } }}
      />

      {open > 0 && (
        <Typography sx={{
          fontSize: '0.72rem', color: tokens.text.muted, px: 0.75,
          flexShrink: 0, fontVariantNumeric: 'tabular-nums',
        }}>
          {open}
        </Typography>
      )}

      {/* Arrows rather than drag: this list is four rows long and lives in a
          drawer, where a drag competes with the drawer's own dismiss
          gesture. */}
      <Tooltip title="Move up">
        <span>
          <IconButton size="small" disabled={index === 0}
            onClick={() => onMove(section, 'up')}
            aria-label={`Move ${section.name} up`}
            sx={{ color: tokens.text.muted, p: 0.4 }}>
            <ArrowUpwardRounded sx={{ fontSize: 15 }} />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Move down">
        <span>
          <IconButton size="small" disabled={index === count - 1}
            onClick={() => onMove(section, 'down')}
            aria-label={`Move ${section.name} down`}
            sx={{ color: tokens.text.muted, p: 0.4 }}>
            <ArrowDownwardRounded sx={{ fontSize: 15 }} />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Remove">
        <IconButton size="small" onClick={() => onDelete(section)}
          aria-label={`Remove ${section.name}`}
          sx={{ color: tokens.text.muted, flexShrink: 0, '&:hover': { color: tokens.status.error } }}>
          <DeleteOutlineRounded sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </Box>
  )
}

/**
 * `onConfirmedDelete`, not `onDelete`, and the name is the contract: this
 * component asks first and only calls it once the person has said yes. A prop
 * called `onDelete` wired straight to a mutation is the shape that has
 * deleted things behind people's backs before, and controls.test.js fails the
 * build over it on sight — correctly, because from the outside the two look
 * identical.
 */
export default function SectionManager({
  project, sections = [], counts, needsMigration = false,
  onCreate, onSave, onMove, onConfirmedDelete,
}) {
  const [adding, setAdding] = useState('')
  const [pendingDelete, setPendingDelete] = useState(null)

  const add = () => {
    const name = adding.trim()
    if (!name) return
    onCreate({ projectId: project.id, name, sortOrder: sections.length })
    setAdding('')
  }

  const inside = counts?.get(pendingDelete?.id)?.total ?? 0

  // Said out loud rather than left to look like "you have not made one yet".
  // Those two states are identical on screen and completely different to fix
  // — see FolderBar's version of this same banner.
  if (needsMigration) {
    return (
      <Box sx={{
        display: 'flex', alignItems: 'center', gap: 1,
        px: 1.75, py: 1.25, borderRadius: '10px',
        border: `1px solid ${alpha(tokens.status.warning, 0.35)}`,
        background: alpha(tokens.status.warning, 0.07),
      }}>
        <ErrorOutlineRounded sx={{ fontSize: 17, color: tokens.status.warning, flexShrink: 0 }} />
        <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>
          Sections need one more database migration before they work —{' '}
          <Box component="code" sx={{
            fontFamily: 'ui-monospace, monospace', fontSize: '0.78rem',
            px: 0.5, borderRadius: '4px', background: tokens.bg.overlay,
          }}>
            20260920040000_task_sections.sql
          </Box>
          . Everything else in this folder is unaffected.
        </Typography>
      </Box>
    )
  }

  return (
    <Box>
      <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted, mb: 2 }}>
        The parts of <strong style={{ color: tokens.text.primary }}>{project.name}</strong>, in the
        order you want to work through them. Tasks in this folder are listed under whichever one
        they are in, and you can drag a task onto a heading to move it.
      </Typography>

      <Box sx={{
        borderRadius: '10px', border: `1px solid ${tokens.border.subtle}`,
        px: 1.5, py: 0.5, mb: 1.5,
      }}>
        {sections.map((s, i) => (
          <Row
            key={s.id}
            section={s}
            index={i}
            count={sections.length}
            accent={project.color}
            counts={counts}
            onSave={onSave}
            onMove={onMove}
            onDelete={setPendingDelete}
          />
        ))}
        {sections.length === 0 && (
          <Typography sx={{ color: tokens.text.muted, fontSize: '0.85rem', py: 1.5 }}>
            No sections. Until there are, this folder is one plain list — which is the right
            shape for most of them.
          </Typography>
        )}
      </Box>

      <Box sx={{ display: 'flex', gap: 1 }}>
        <TextField
          size="small"
          placeholder="Add a section…"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          inputProps={{ maxLength: 60 }}
          sx={{ flex: 1 }}
          autoFocus
        />
        <Button size="small" variant="outlined" startIcon={<AddRounded sx={{ fontSize: 16 }} />}
          onClick={add} disabled={!adding.trim()}>
          Add
        </Button>
      </Box>

      {/* Removing a section never removes what was in it. Worth saying, for
          the same reason it is worth saying about folders. */}
      <ConfirmDialog
        open={!!pendingDelete}
        title={`Remove ${pendingDelete?.name ?? 'this section'}?`}
        body={
          inside > 0
            ? `Its ${inside} task${inside === 1 ? '' : 's'} will NOT be deleted — they stay in ${project.name}, just without a section.`
            : 'It has nothing in it.'
        }
        confirmLabel="Remove section"
        onConfirm={() => { onConfirmedDelete(pendingDelete.id); setPendingDelete(null) }}
        onClose={() => setPendingDelete(null)}
      />
    </Box>
  )
}
