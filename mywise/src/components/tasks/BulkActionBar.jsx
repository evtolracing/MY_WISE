// src/components/tasks/BulkActionBar.jsx
//
// Appears when tasks are selected. Floats above the list rather than pushing it
// down, so the rows you picked stay where you left them.
//
// Actions that would be a no-op for the whole selection are hidden, not
// disabled — a greyed-out "Start" on five in-progress tasks is noise.

import { useState } from 'react'
import {
  Box, Typography, Button, IconButton, alpha, Tooltip, CircularProgress,
  Menu, MenuItem, ListItemIcon, ListItemText, Divider,
} from '@mui/material'
import {
  PlayArrowRounded, PauseCircleOutlineRounded, CheckCircleOutlineRounded,
  ReplayRounded, DeleteRounded, CloseRounded, SelectAllRounded,
  FolderRounded, FolderOffRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { tokens } from '@/theme'
import { availableActions, countLabel } from '@/lib/selection'

// A getter, not a const: module scope is evaluated once at import, which
// would freeze this on whichever palette happened to be active then.
const C = { get danger() { return tokens.status.error } }

function Action({ icon: Icon, label, color, onClick, disabled }) {
  return (
    <Tooltip title={label}>
      <span>
        <Button
          size="small"
          onClick={onClick}
          disabled={disabled}
          startIcon={<Icon sx={{ fontSize: 16 }} />}
          sx={{
            fontSize: '0.8rem',
            borderRadius: '9px',
            color: color ?? tokens.text.secondary,
            whiteSpace: 'nowrap',
            '&:hover': { background: alpha(color ?? tokens.text.primary, 0.08) },
          }}
        >
          {label}
        </Button>
      </span>
    </Tooltip>
  )
}

/**
 * Filing the selection into a folder.
 *
 * A menu rather than a row of folder buttons: somebody with fifteen folders
 * would otherwise get a bar wider than the screen. Hidden entirely when there
 * are no folders yet, since an empty menu is a dead control.
 */
function MoveToFolder({ projects, onMove, busy }) {
  const [anchor, setAnchor] = useState(null)
  if (!projects?.length) return null

  const choose = (id) => { setAnchor(null); onMove(id) }

  return (
    <>
      <Action
        icon={FolderRounded}
        label="Move to…"
        onClick={(e) => setAnchor(e.currentTarget)}
        disabled={busy}
      />
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        slotProps={{ paper: { sx: { maxHeight: 320, minWidth: 210 } } }}
      >
        {projects.map((p) => (
          <MenuItem key={p.id} onClick={() => choose(p.id)} dense>
            <ListItemIcon sx={{ minWidth: 30, fontSize: '1rem' }}>{p.icon ?? '📁'}</ListItemIcon>
            <ListItemText
              primary={p.name}
              primaryTypographyProps={{ fontSize: '0.85rem', noWrap: true }}
            />
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: p.color, ml: 1, flexShrink: 0 }} />
          </MenuItem>
        ))}
        <Divider />
        {/* Taking a task OUT of a folder has to be reachable, or the only way
            back is to open each one and clear it by hand. */}
        <MenuItem onClick={() => choose(null)} dense>
          <ListItemIcon sx={{ minWidth: 30 }}>
            <FolderOffRounded sx={{ fontSize: 17, color: tokens.text.muted }} />
          </ListItemIcon>
          <ListItemText
            primary="Remove from folder"
            primaryTypographyProps={{ fontSize: '0.85rem', color: tokens.text.muted }}
          />
        </MenuItem>
      </Menu>
    </>
  )
}

export default function BulkActionBar({
  selectedTasks = [],
  totalVisible = 0,
  busy = false,
  projects = [],
  onStart,
  onPause,
  onComplete,
  onReopen,
  onMoveToFolder,
  onDelete,
  onSelectAll,
  onClear,
}) {
  const count = selectedTasks.length
  const actions = availableActions(selectedTasks)
  const allSelected = count > 0 && count === totalVisible

  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          transition={{ duration: 0.18, ease: [0.4, 0, 0.2, 1] }}
          style={{
            position: 'fixed',
            // Above the tab bar, not on top of it.
            //
            // At a flat `bottom: 24` this bar landed squarely on the phone's
            // bottom navigation — and at z-index 1200 against the bar's 900 it
            // won, so selecting a single task made the whole tab bar
            // untappable until you deselected.
            //
            // --bottom-nav is 'calc(56px + var(--safe-bottom))' below md and
            // '0px' from md up (set on the AppShell, inherited here), so this
            // one expression is correct on both without a media query — which
            // an inline style could not express anyway.
            bottom: 'calc(24px + var(--bottom-nav, 0px))',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1200,
            maxWidth: 'calc(100vw - 32px)',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              px: 1.5,
              py: 1,
              borderRadius: '14px',
              background: tokens.bg.overlay ?? tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              boxShadow: tokens.meta.shadow(6),
              backdropFilter: 'blur(12px)',
              overflowX: 'auto',
            }}
          >
            <Typography
              sx={{
                fontSize: '0.83rem',
                fontWeight: 600,
                color: tokens.text.primary,
                px: 1,
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {countLabel(count)}
            </Typography>

            {!allSelected && totalVisible > count && (
              <Action
                icon={SelectAllRounded}
                label={`Select all ${totalVisible}`}
                onClick={onSelectAll}
                disabled={busy}
              />
            )}

            <Box sx={{ width: 1, height: 22, bgcolor: tokens.border.default, mx: 0.5, flexShrink: 0 }} />

            {actions.start && (
              <Action icon={PlayArrowRounded} label="Start"
                color={tokens.gold?.[400]} onClick={onStart} disabled={busy} />
            )}
            {actions.pause && (
              <Action icon={PauseCircleOutlineRounded} label="Pause"
                color={tokens.status?.warning} onClick={onPause} disabled={busy} />
            )}
            {actions.complete && (
              <Action icon={CheckCircleOutlineRounded} label="Complete"
                color={tokens.status?.success} onClick={onComplete} disabled={busy} />
            )}
            {actions.reopen && (
              <Action icon={ReplayRounded} label="Reopen"
                onClick={onReopen} disabled={busy} />
            )}

            {onMoveToFolder && (
              <MoveToFolder projects={projects} onMove={onMoveToFolder} busy={busy} />
            )}

            <Box sx={{ width: 1, height: 22, bgcolor: tokens.border.default, mx: 0.5, flexShrink: 0 }} />

            <Action icon={DeleteRounded} label="Delete"
              color={C.danger} onClick={onDelete} disabled={busy} />

            {busy && <CircularProgress size={15} sx={{ mx: 1, flexShrink: 0 }} />}

            <Tooltip title="Clear selection (Esc)">
              <IconButton size="small" onClick={onClear} disabled={busy}
                sx={{ color: tokens.text.muted, ml: 0.5, flexShrink: 0 }}>
                <CloseRounded sx={{ fontSize: 17 }} />
              </IconButton>
            </Tooltip>
          </Box>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
