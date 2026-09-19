import { Drawer } from 'vaul'
import { Box, Typography, IconButton } from '@mui/material'
import { CloseRounded } from '@mui/icons-material'
import { tokens } from '@/theme'

// ─── Base WiseDrawer using Vaul ───────────────────────────────────────────────
export function WiseDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  snapPoints = [0.5, 0.92],
  defaultSnap = 0.92,
  dismissible = true,
  side = 'bottom',   // 'bottom' | 'right' (right uses custom impl)
}) {
  if (side === 'right') {
    return (
      <WiseRightDrawer
        open={open}
        onClose={onClose}
        title={title}
        subtitle={subtitle}
      >
        {children}
      </WiseRightDrawer>
    )
  }

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(o) => !o && onClose?.()}
      snapPoints={snapPoints}
      defaultSnap={defaultSnap}
      dismissible={dismissible}
    >
      <Drawer.Portal>
        {/* Overlay */}
        <Drawer.Overlay
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            backdropFilter: 'blur(3px)',
            zIndex: 1000,
          }}
        />

        {/* Content */}
        <Drawer.Content
          style={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 1001,
            outline: 'none',
            display: 'flex',
            flexDirection: 'column',
            borderRadius: '18px 18px 0 0',
            background: tokens.bg.raised,
            border: `1px solid ${tokens.border.default}`,
            borderBottom: 'none',
            boxShadow: '0 -20px 80px rgba(0,0,0,0.6)',
            // dvh, not vh. On mobile Safari `vh` is the height WITHOUT the
            // address bar, so a 96vh sheet is taller than the screen actually
            // showing it and its last rows — which is where every form keeps
            // its Save button — cannot be scrolled to at all.
            maxHeight: '96dvh',
          }}
        >
          {/* Drag handle */}
          <Box sx={{ display: 'flex', justifyContent: 'center', pt: 1.5, pb: 0.5, flexShrink: 0 }}>
            <Box
              sx={{
                width: 36,
                height: 4,
                borderRadius: 2,
                background: tokens.border.strong,
              }}
            />
          </Box>

          {/* Header */}
          {(title || subtitle) && (
            <Box
              sx={{
                px: 3,
                py: 1.5,
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                borderBottom: `1px solid ${tokens.border.subtle}`,
                flexShrink: 0,
              }}
            >
              <Box>
                {title && (
                  <Typography
                    sx={{
                      fontFamily: '"Instrument Serif", serif',
                      fontSize: '1.3rem',
                      fontWeight: 400,
                      color: tokens.text.primary,
                      lineHeight: 1.2,
                    }}
                  >
                    {title}
                  </Typography>
                )}
                {subtitle && (
                  <Typography variant="body2" sx={{ mt: 0.25 }}>
                    {subtitle}
                  </Typography>
                )}
              </Box>
              <IconButton size="small" onClick={onClose} sx={{ mt: 0.25 }}>
                <CloseRounded sx={{ fontSize: 18 }} />
              </IconButton>
            </Box>
          )}

          {/* Scrollable content */}
          <Box sx={{
            flex: 1, overflow: 'auto',
            px: { xs: 2, sm: 3 }, py: 2,
            // The home indicator overlays the bottom ~34px of an iPhone. With
            // no clearance the last control in the sheet sits under it and is
            // unreliable to tap even once it is scrollable.
            pb: 'calc(16px + var(--safe-bottom))',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
          }}>
            {children}
          </Box>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

// ─── Right-side panel (desktop detail view) ──────────────────────────────────
import { AnimatePresence, motion } from 'framer-motion'

export function WiseRightDrawer({ open, onClose, title, subtitle, children, width = 480 }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.4)',
              backdropFilter: 'blur(2px)',
              zIndex: 1000,
            }}
          />
          <motion.div
            initial={{ x: width }}
            animate={{ x: 0 }}
            exit={{ x: width }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            style={{
              position: 'fixed',
              top: 0,
              right: 0,
              bottom: 0,
              width,
              zIndex: 1001,
              background: tokens.bg.raised,
              borderLeft: `1px solid ${tokens.border.default}`,
              boxShadow: '-20px 0 80px rgba(0,0,0,0.5)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Header */}
            <Box
              sx={{
                px: 3,
                py: 2.5,
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                borderBottom: `1px solid ${tokens.border.subtle}`,
                flexShrink: 0,
              }}
            >
              <Box>
                {title && (
                  <Typography
                    sx={{
                      fontFamily: '"Instrument Serif", serif',
                      fontSize: '1.4rem',
                      fontWeight: 400,
                      color: tokens.text.primary,
                    }}
                  >
                    {title}
                  </Typography>
                )}
                {subtitle && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {subtitle}
                  </Typography>
                )}
              </Box>
              <IconButton size="small" onClick={onClose}>
                <CloseRounded sx={{ fontSize: 18 }} />
              </IconButton>
            </Box>

            {/* Content */}
            <Box sx={{
              flex: 1, overflow: 'auto', px: 3, py: 2,
              pb: 'calc(16px + var(--safe-bottom))',
              overscrollBehavior: 'contain',
            }}>
              {children}
            </Box>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}

export default WiseDrawer
