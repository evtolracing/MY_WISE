// src/components/common/ConfirmDialog.jsx
//
// A confirmation step for anything irreversible.
//
// Deleting a task is a hard DELETE with an ON DELETE CASCADE behind it —
// subtasks and notes go with it and there is no undo, in the UI or the
// database. That earns a confirmation.

import {
  Dialog, DialogContent, Box, Typography, Button, alpha, CircularProgress,
} from '@mui/material'
import { WarningAmberRounded } from '@mui/icons-material'
import { tokens } from '@/theme'

export default function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  destructive = true,
  busy = false,
  onConfirm,
  onClose,
  // Accepted as an alias, and warned about.
  //
  // Six call sites passed `onCancel` to a component that declares `onClose`.
  // React takes an unknown prop on a component without a murmur, so Cancel did
  // nothing, the backdrop did nothing, and Escape did nothing — leaving a
  // confirmation dialog whose ONLY exit was to go through with the deletion.
  // A dialog that pressures you into a destructive action is worse than a dead
  // button, so this one is forgiving about the name rather than trusting every
  // future caller to get it right.
  onCancel,
}) {
  const dismiss = onClose ?? onCancel

  if (import.meta.env?.DEV && !onClose && onCancel) {
    console.warn('[ConfirmDialog] `onCancel` is an alias — the prop is `onClose`.')
  }

  const danger = tokens.status.error
  const accent = destructive ? danger : tokens.gold[400]

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : dismiss}
      maxWidth="xs"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: '16px',
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          backgroundImage: 'none',
        },
      }}
    >
      <DialogContent sx={{ p: 3 }}>
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', mb: 2.5 }}>
          {destructive && (
            <Box sx={{
              width: 34, height: 34, borderRadius: '9px', flexShrink: 0,
              bgcolor: alpha(accent, 0.12),
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <WarningAmberRounded sx={{ fontSize: 18, color: accent }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: '1rem', fontWeight: 600, color: tokens.text.primary, mb: 0.4 }}>
              {title}
            </Typography>
            <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary, lineHeight: 1.6 }}>
              {body}
            </Typography>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', gap: 1.5 }}>
          {/* Cancel first and wider: the safe choice should be the easy one. */}
          <Button
            fullWidth
            variant="outlined"
            onClick={dismiss}
            disabled={busy}
            sx={{ borderRadius: '10px', fontSize: '0.85rem' }}
          >
            {cancelLabel}
          </Button>
          <Button
            variant="contained"
            color={destructive ? 'error' : 'primary'}
            onClick={onConfirm}
            disabled={busy}
            sx={{ borderRadius: '10px', fontSize: '0.85rem', minWidth: 110 }}
          >
            {busy ? <CircularProgress size={17} sx={{ color: 'inherit' }} /> : confirmLabel}
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  )
}
