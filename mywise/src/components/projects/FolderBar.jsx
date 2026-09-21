// src/components/projects/FolderBar.jsx
//
// The row of folders above the task list.
//
// Doubles as the filter and as the place folders are made, because the moment
// somebody wants a folder is the moment they are looking at tasks that ought
// to be in one — not later, in a settings screen they have to go and find.

import {
  Box, Chip, Typography, alpha, IconButton, Tooltip, Skeleton,
} from '@mui/material'
import {
  AddRounded, EditRounded, InventoryRounded, FolderOpenRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'

/**
 * How much is still open, or null for nothing to show.
 *
 * Zero shows nothing rather than a `0`. A finished folder does not need a
 * nought beside it, a row of them is just noise, and the sidebar already
 * behaves this way — two different answers to the same question across two
 * views of the same list is how people stop trusting the number.
 */
function count(progress) {
  const open = progress?.open ?? 0
  return open > 0 ? open : null
}

export default function FolderBar({
  projects = [],
  progressById,
  activeId = null,
  loading = false,
  onSelect,
  onCreate,
  onEdit,
  onShowArchived,
  hasArchived = false,
}) {
  const active = projects.find((p) => p.id === activeId) ?? null

  if (loading) {
    return (
      <Box sx={{ display: 'flex', gap: 0.75, mb: 2 }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" width={110} height={26} />)}
      </Box>
    )
  }

  return (
    <Box sx={{ mb: 2.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
        <Typography sx={{
          fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.09em',
          textTransform: 'uppercase', color: tokens.text.muted, mr: 0.5,
        }}>
          Folders
        </Typography>

        {projects.length === 0 && (
          <Typography variant="caption" sx={{ color: tokens.text.muted, mr: 0.5 }}>
            None yet — a folder is one finite piece of work, like a trip or a remodel.
          </Typography>
        )}

        {projects.map((p) => {
          const on = p.id === activeId
          const open = count(progressById?.get(p.id))
          return (
            <Chip
              key={p.id}
              size="small"
              // Clicking the folder you are already in takes you back out,
              // which matches every other filter chip on this page.
              onClick={() => onSelect(on ? null : p.id)}
              // Before `label`, deliberately: the style audit finds the
              // element a `cursor: 'pointer'` belongs to by scanning back to
              // the nearest '<', and a label full of JSX would put a nested
              // tag in the way and make this read as a decorative div.
              sx={{
                cursor: 'pointer',
                bgcolor: on ? alpha(p.color || tokens.gold[400], 0.16) : tokens.bg.overlay,
                border: `1px solid ${on ? alpha(p.color || tokens.gold[400], 0.5) : tokens.border.default}`,
                color: on ? (p.color || tokens.gold[400]) : tokens.text.secondary,
                fontWeight: on ? 600 : 400,
                '&:hover': { borderColor: alpha(p.color || tokens.gold[400], 0.45) },
              }}
              label={
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6 }}>
                  <span>{p.icon ?? '📁'}</span>
                  <span>{p.name}</span>
                  {open != null && (
                    <Box component="span" sx={{
                      fontSize: '0.66rem',
                      color: on ? p.color : tokens.text.muted,
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {open}
                    </Box>
                  )}
                </Box>
              }
            />
          )
        })}

        <Tooltip title="New folder">
          <IconButton size="small" onClick={onCreate} aria-label="New folder"
            sx={{ color: tokens.text.muted, '&:hover': { color: tokens.gold[400] } }}>
            <AddRounded sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>

        {/* Only offered once something has actually been archived, so it is
            not a button that opens an empty list. */}
        {hasArchived && (
          <Tooltip title="Archived folders">
            <IconButton size="small" onClick={onShowArchived} aria-label="Archived folders"
              sx={{ color: tokens.text.muted, '&:hover': { color: tokens.text.secondary } }}>
              <InventoryRounded sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {/* The open folder's own line: what it is for, and how to edit it. */}
      {active && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1,
          mt: 1.25, pl: 0.25,
        }}>
          <FolderOpenRounded sx={{ fontSize: 15, color: active.color, flexShrink: 0 }} />
          <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, flex: 1, minWidth: 0 }}>
            {active.description || `Everything filed under ${active.name}.`}
            {active.life_areas?.name && (
              <Box component="span" sx={{ color: tokens.text.muted }}>
                {' · '}{active.life_areas.name}
              </Box>
            )}
          </Typography>
          <Tooltip title="Edit this folder">
            <IconButton size="small" onClick={() => onEdit(active)} aria-label="Edit this folder"
              sx={{ color: tokens.text.muted, '&:hover': { color: tokens.gold[400] } }}>
              <EditRounded sx={{ fontSize: 15 }} />
            </IconButton>
          </Tooltip>
        </Box>
      )}
    </Box>
  )
}
