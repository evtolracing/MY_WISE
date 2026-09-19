import { Drawer } from 'vaul'
import { Box, Typography, IconButton } from '@mui/material'
import { CloseRounded } from '@mui/icons-material'
import { tokens } from '@/theme'

// ─── Base WiseDrawer using Vaul ───────────────────────────────────────────────
// NO SNAP POINTS. This is deliberate, and it fixed a real bug.
//
// This drawer used to pass `snapPoints={[0.5, 0.92]}` and `defaultSnap={0.92}`,
// and every caller passed its own pair. Two things were wrong with that.
//
// First, `defaultSnap` is not a vaul prop — not in 0.9.9, not in any version.
// It was accepted by JSX, ignored by the library, and the sheet opened at the
// FIRST snap point instead: the Journal editor at 85%, the task form at 60%.
// Nothing warned, because passing an unknown prop to a component is legal.
//
// Second, and worse on a phone: when the keyboard opens, vaul measures the
// visual viewport and resizes the sheet to fit above it. With snap points in
// play it takes a different branch — it holds the snap height and applies a
// negative `bottom` — which fought the maxHeight below. The result was a sheet
// that did not reflow for the keyboard at all: you could type into the journal
// and never see what you were typing.
//
// Without snap points the sheet sizes to its content up to the cap, and vaul's
// keyboard handling takes the simple, correct path. Drag-to-resize is not
// something an edit form needed; being able to see the field you are typing
// into is.
export function WiseDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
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
      dismissible={dismissible}
      // Lets vaul shrink the sheet to sit above the software keyboard. It is
      // the library default, written out because it is the thing that makes
      // typing on a phone work and should not be removed by accident.
      repositionInputs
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
