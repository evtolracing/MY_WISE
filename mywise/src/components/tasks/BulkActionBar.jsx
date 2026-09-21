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
  FolderRounded, FolderOffRounded, CreateNewFolderRounded, SegmentRounded,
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
 * would otherwise get a bar wider than the screen.
 *
 * ALWAYS SHOWN, including — especially — when there are no folders yet. It
 * used to hide itself in that case, on the theory that an empty menu is a
 * dead control. That was backwards: the first thing anybody does with folders
 * is tick a handful of tasks they already have and look for somewhere to put
 * them, and hiding the button is what makes the feature look absent. So the
 * menu leads with "New folder…", which makes one and files the selection into
 * it in a single step.
 */
function MoveToFolder({
  projects, onMove, onCreate, busy, anyFiled,
  sections = [], sectionFolderName = null, onMoveToSection, anySectioned,
}) {
  const [anchor, setAnchor] = useState(null)

  const close = () => setAnchor(null)
  const choose = (id) => { close(); onMove(id) }

  return (
    <>
      <Action
        icon={FolderRounded}
        label="Move to…"
        color={tokens.gold?.[400]}
        onClick={(e) => setAnchor(e.currentTarget)}
        disabled={busy}
      />
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        slotProps={{ paper: { sx: { maxHeight: 360, minWidth: 230 } } }}
      >
        {projects.length === 0 && (
          <Typography sx={{
            px: 2, pt: 1, pb: 0.5, maxWidth: 240,
            fontSize: '0.74rem', color: tokens.text.muted,
          }}>
            No folders yet. A folder holds one finite piece of work — a trip,
            a remodel, a launch.
          </Typography>
        )}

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

        {/* The sections of the folder the whole selection is already in.
            Only then: a section belongs to one folder, so offering them for a
            selection spread across two would be offering a move the database
            refuses. Ticking rows and looking here is the first thing anybody
            tries, and folders-only made sections look unreachable. */}
        {sections.length > 0 && (
          <Box>
            <Divider />
            <Typography sx={{
              px: 2, pt: 1, pb: 0.5,
              fontSize: '0.66rem', fontWeight: 700, letterSpacing: '0.08em',
              textTransform: 'uppercase', color: tokens.text.muted,
            }}>
              In {sectionFolderName}
            </Typography>
            {sections.map((sec) => (
              <MenuItem key={sec.id} onClick={() => { close(); onMoveToSection(sec.id) }} dense>
                <ListItemIcon sx={{ minWidth: 30 }}>
                  <SegmentRounded sx={{ fontSize: 16, color: tokens.text.muted }} />
                </ListItemIcon>
                <ListItemText
                  primary={sec.name}
                  primaryTypographyProps={{ fontSize: '0.85rem', noWrap: true }}
                />
              </MenuItem>
            ))}
            {anySectioned && (
              <MenuItem onClick={() => { close(); onMoveToSection(null) }} dense>
                <ListItemIcon sx={{ minWidth: 30 }}>
                  <FolderOffRounded sx={{ fontSize: 16, color: tokens.text.muted }} />
                </ListItemIcon>
                <ListItemText
                  primary="Remove from section"
                  primaryTypographyProps={{ fontSize: '0.85rem', color: tokens.text.muted }}
                />
              </MenuItem>
            )}
          </Box>
        )}

        {projects.length > 0 && <Divider />}

        <MenuItem onClick={() => { close(); onCreate() }} dense>
          <ListItemIcon sx={{ minWidth: 30 }}>
            <CreateNewFolderRounded sx={{ fontSize: 18, color: tokens.gold?.[400] }} />
          </ListItemIcon>
          <ListItemText
            primary="New folder…"
            primaryTypographyProps={{ fontSize: '0.85rem', color: tokens.gold?.[400], fontWeight: 600 }}
          />
        </MenuItem>

        {/* Taking a task OUT of a folder has to be reachable, or the only way
            back is to open each one and clear it by hand. Offered only when
            something in the selection is actually in a folder — otherwise it
            is an action that provably does nothing. */}
        {anyFiled && (
          <MenuItem onClick={() => choose(null)} dense>
            <ListItemIcon sx={{ minWidth: 30 }}>
              <FolderOffRounded sx={{ fontSize: 17, color: tokens.text.muted }} />
            </ListItemIcon>
            <ListItemText
              primary="Remove from folder"
              primaryTypographyProps={{ fontSize: '0.85rem', color: tokens.text.muted }}
            />
          </MenuItem>
        )}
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
  onMoveToSection,
  sections = [],
  sectionFolderName = null,
  onCreateFolderForSelection,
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

            // Centred by insets, NOT by translateX(-50%).
            //
            // This bar used to be `left: 50%; transform: translateX(-50%)`,
            // and every action on it was off the right-hand edge of the
            // screen. framer-motion animates `y` by WRITING the element's
            // transform — so `translateY(...)` replaced the centring
            // `translateX(-50%)` the moment the entrance animation ran, and
            // the bar's left edge sat at exactly 50% of the viewport with
            // Start, Pause, Complete, Move to… and Delete all beyond the
            // right edge. Measured on a 1280px window: content 2751px wide,
            // first button at x=1856.
            //
            // Nothing pointed at it. There is no error, the bar looks present
            // and correct, and the only clue is that the buttons you were
            // told about are not there.
            left: 16,
            right: 16,
            zIndex: 1200,
            display: 'flex',
            justifyContent: 'center',
            // The bar itself must not swallow clicks on the list either side
            // of it now that it spans the window.
            pointerEvents: 'none',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.5,
              px: 1.5,
              py: 1,
              borderRadius: '14px',
              background: tokens.bg.overlay ?? tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              boxShadow: tokens.meta.shadow(6),
              backdropFilter: 'blur(12px)',
              pointerEvents: 'auto',
              maxWidth: '100%',
              // Wraps rather than scrolls. A horizontally scrolling bar with
              // no scrollbar and no edge fade is a bar whose later actions
              // nobody knows exist — which is how Delete ended up beside
              // Complete with three invisible buttons between them.
              flexWrap: 'wrap',
              rowGap: 0.5,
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

            {/* '1px', not 1. In MUI's sx, a `width` of 1 means 100% — these
                dividers were each a full-width bar, which is what pushed
                every action on this bar off the side of the screen. */}
            <Box sx={{ width: '1px', height: 22, bgcolor: tokens.border.default, mx: 0.5, flexShrink: 0 }} />

            {/* First, not last. Filing is the reason most people tick
                several rows at once; Start and Pause are things you do to one
                task at a time far more often. */}
            {onMoveToFolder && (
              <MoveToFolder
                projects={projects}
                onMove={onMoveToFolder}
                onCreate={onCreateFolderForSelection}
                anyFiled={selectedTasks.some((t) => t.project_id)}
                sections={sections}
                sectionFolderName={sectionFolderName}
                onMoveToSection={onMoveToSection}
                anySectioned={selectedTasks.some((t) => t.section_id)}
                busy={busy}
              />
            )}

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

            <Box sx={{ width: '1px', height: 22, bgcolor: tokens.border.default, mx: 0.5, flexShrink: 0 }} />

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
