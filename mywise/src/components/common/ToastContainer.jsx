import { Box, Typography, IconButton, alpha } from '@mui/material'
import { CloseRounded, CheckCircleRounded, ErrorRounded, InfoRounded, WarningRounded } from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { useUIStore } from '@/store/ui'
import { tokens } from '@/theme'
import { palette } from '@/lib/palette'

const ICONS = {
  success: CheckCircleRounded,
  error: ErrorRounded,
  info: InfoRounded,
  warning: WarningRounded,
}

const COLORS = palette(() => ({
  success: tokens.status.success,
  error:   tokens.status.error,
  info:    tokens.status.info,
  warning: tokens.status.warning,
}))

function Toast({ toast, onRemove }) {
  const Icon = ICONS[toast.type] ?? InfoRounded
  const color = COLORS[toast.type] ?? tokens.ice[400]

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95, y: -10 }}
      transition={{ duration: 0.2 }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1.5,
          p: 1.5,
          borderRadius: '10px',
          background: tokens.bg.raised,
          border: `1px solid ${alpha(color, 0.25)}`,
          boxShadow: `0 8px 32px rgba(0,0,0,0.5), 0 0 0 1px ${alpha(color, 0.1)}`,
          maxWidth: 360,
          backdropFilter: 'blur(12px)',
        }}
      >
        <Icon sx={{ fontSize: 18, color, flexShrink: 0, mt: 0.15 }} />
        <Box sx={{ flex: 1 }}>
          {toast.title && (
            <Typography sx={{ fontSize: '0.83rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.3 }}>
              {toast.title}
            </Typography>
          )}
          <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, lineHeight: 1.4 }}>
            {toast.message}
          </Typography>
        </Box>
        <IconButton size="small" onClick={() => onRemove(toast.id)} sx={{ mt: -0.25, mr: -0.5 }}>
          <CloseRounded sx={{ fontSize: 14 }} />
        </IconButton>
      </Box>
    </motion.div>
  )
}

export default function ToastContainer() {
  const { toasts, removeToast } = useUIStore()

  return (
    <Box
      sx={{
        position: 'fixed',
        bottom: 24,
        right: 24,
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        pointerEvents: toasts.length ? 'auto' : 'none',
      }}
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onRemove={removeToast} />
        ))}
      </AnimatePresence>
    </Box>
  )
}
