// src/components/tasks/TaskActionsMenu.jsx
//
// The ⋮ menu on a task, used by both the list row and the kanban card so the
// two views offer the same actions in the same place.
//
// Kanban cards are drag handles over their whole surface, so every handler here
// stops propagation and swallows pointerdown — otherwise dnd-kit starts a drag
// the moment you reach for the menu.

import { useState } from 'react'
import { IconButton, Menu, MenuItem, ListItemIcon, ListItemText, Divider } from '@mui/material'
import {
  MoreVertRounded, EditRounded, DeleteRounded,
  OpenInFullRounded, ContentCopyRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'

// A getter, not a const: module scope is evaluated once at import, which
// would freeze this on whichever palette happened to be active then.
const C = { get danger() { return tokens.status.error } }

/** Keeps a click inside the menu from reaching a drag listener or a row click. */
const swallow = (e) => {
  e.stopPropagation()
  e.preventDefault()
}

export default function TaskActionsMenu({
  task,
  onOpen,
  onEdit,
  onDelete,
  onDuplicate,
  size = 'small',
  className,
}) {
  const [anchor, setAnchor] = useState(null)

  const close = (e) => {
    e?.stopPropagation?.()
    setAnchor(null)
  }

  const run = (fn) => (e) => {
    swallow(e)
    setAnchor(null)
    fn?.(task)
  }

  return (
    <>
      <IconButton
        size={size}
        className={className}
        aria-label="Task actions"
        onPointerDown={swallow}
        onClick={(e) => { swallow(e); setAnchor(e.currentTarget) }}
        sx={{ color: tokens.text.muted, p: 0.4 }}
      >
        <MoreVertRounded sx={{ fontSize: 16 }} />
      </IconButton>

      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={close}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        transformOrigin={{ horizontal: 'right', vertical: 'top' }}
        anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
        slotProps={{
          paper: {
            sx: {
              minWidth: 168,
              borderRadius: '10px',
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              backgroundImage: 'none',
            },
          },
        }}
      >
        {onOpen && (
          <MenuItem onClick={run(onOpen)} sx={{ fontSize: '0.83rem' }}>
            <ListItemIcon><OpenInFullRounded sx={{ fontSize: 16, color: tokens.text.muted }} /></ListItemIcon>
            <ListItemText primaryTypographyProps={{ fontSize: '0.83rem' }}>Open</ListItemText>
          </MenuItem>
        )}

        {onEdit && (
          <MenuItem onClick={run(onEdit)} sx={{ fontSize: '0.83rem' }}>
            <ListItemIcon><EditRounded sx={{ fontSize: 16, color: tokens.text.muted }} /></ListItemIcon>
            <ListItemText primaryTypographyProps={{ fontSize: '0.83rem' }}>Edit</ListItemText>
          </MenuItem>
        )}

        {onDuplicate && (
          <MenuItem onClick={run(onDuplicate)} sx={{ fontSize: '0.83rem' }}>
            <ListItemIcon><ContentCopyRounded sx={{ fontSize: 15, color: tokens.text.muted }} /></ListItemIcon>
            <ListItemText primaryTypographyProps={{ fontSize: '0.83rem' }}>Duplicate</ListItemText>
          </MenuItem>
        )}

        {onDelete && [
          <Divider key="div" sx={{ my: 0.5, borderColor: tokens.border.subtle }} />,
          <MenuItem key="del" onClick={run(onDelete)} sx={{ fontSize: '0.83rem', color: C.danger }}>
            <ListItemIcon><DeleteRounded sx={{ fontSize: 16, color: C.danger }} /></ListItemIcon>
            <ListItemText primaryTypographyProps={{ fontSize: '0.83rem' }}>Delete</ListItemText>
          </MenuItem>,
        ]}
      </Menu>
    </>
  )
}
