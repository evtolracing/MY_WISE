import { useState, useRef } from 'react'
import {
  useFloating,
  useHover,
  useFocus,
  useDismiss,
  useRole,
  useInteractions,
  FloatingPortal,
  autoUpdate,
  offset,
  flip,
  shift,
  arrow,
} from '@floating-ui/react'
import { Box, Typography } from '@mui/material'
import { motion, AnimatePresence } from 'framer-motion'
import { tokens } from '@/theme'

// ─── Smart Tooltip ────────────────────────────────────────────────────────────
export function WiseTooltip({
  children,
  content,
  placement = 'top',
  delay = 400,
  disabled = false,
}) {
  const [open, setOpen] = useState(false)
  const arrowRef = useRef(null)

  const { refs, floatingStyles, context, middlewareData } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip(), shift({ padding: 8 }), arrow({ element: arrowRef })],
  })

  const hover   = useHover(context, { delay: { open: delay, close: 0 } })
  const focus   = useFocus(context)
  const dismiss = useDismiss(context)
  const role    = useRole(context, { role: 'tooltip' })

  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role])

  if (disabled || !content) return children

  const arrowX = middlewareData.arrow?.x ?? 0
  const arrowY = middlewareData.arrow?.y ?? 0

  return (
    <>
      {/* inline-flex, NOT `display: contents`.
          This span is what floating-ui measures to decide where the bubble
          goes. A `display: contents` element generates no box at all, so
          getBoundingClientRect() returns 0,0,0,0 — and every tooltip in the
          app was therefore positioned against a zero-sized rect at the top
          left of the screen, nowhere near the thing it describes. autoUpdate's
          ResizeObserver had nothing to observe either.
          inline-flex is the smallest box that hugs its child exactly. */}
      <span
        ref={refs.setReference}
        {...getReferenceProps()}
        style={{ display: 'inline-flex', verticalAlign: 'middle' }}
      >
        {children}
      </span>

      <FloatingPortal>
        <AnimatePresence>
          {open && (
            <motion.div
              ref={refs.setFloating}
              style={{ ...floatingStyles, zIndex: 9999 }}
              {...getFloatingProps()}
              initial={{ opacity: 0, scale: 0.93 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.93 }}
              transition={{ duration: 0.12 }}
            >
              <Box
                sx={{
                  px: 1.25,
                  py: 0.6,
                  borderRadius: '7px',
                  background: tokens.bg.overlay,
                  border: `1px solid ${tokens.border.default}`,
                  boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
                  maxWidth: 260,
                  pointerEvents: 'none',
                }}
              >
                {typeof content === 'string' ? (
                  <Typography sx={{ fontSize: '0.76rem', color: tokens.text.primary, lineHeight: 1.4 }}>
                    {content}
                  </Typography>
                ) : content}
              </Box>

              {/* Arrow */}
              <div
                ref={arrowRef}
                style={{
                  position: 'absolute',
                  left: arrowX,
                  top: arrowY,
                  width: 8,
                  height: 8,
                  background: tokens.bg.overlay,
                  border: `1px solid ${tokens.border.default}`,
                  transform: 'rotate(45deg)',
                  zIndex: -1,
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </FloatingPortal>
    </>
  )
}

// ─── Smart Popover (for inline AI suggestions, pickers, etc.) ─────────────────
export function WisePopover({
  children,
  content,
  placement = 'bottom-start',
  open: controlledOpen,
  onOpenChange,
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const open         = isControlled ? controlledOpen : internalOpen
  const setOpen      = isControlled ? onOpenChange : setInternalOpen

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  })

  const dismiss = useDismiss(context)
  const role    = useRole(context)

  const { getReferenceProps, getFloatingProps } = useInteractions([dismiss, role])

  return (
    <>
      {/* inline-flex, NOT `display: contents`.
          This span is what floating-ui measures to decide where the bubble
          goes. A `display: contents` element generates no box at all, so
          getBoundingClientRect() returns 0,0,0,0 — and every tooltip in the
          app was therefore positioned against a zero-sized rect at the top
          left of the screen, nowhere near the thing it describes. autoUpdate's
          ResizeObserver had nothing to observe either.
          inline-flex is the smallest box that hugs its child exactly. */}
      <span
        ref={refs.setReference}
        {...getReferenceProps()}
        style={{ display: 'inline-flex', verticalAlign: 'middle' }}
      >
        {children}
      </span>

      <FloatingPortal>
        <AnimatePresence>
          {open && (
            <motion.div
              ref={refs.setFloating}
              style={{ ...floatingStyles, zIndex: 1500 }}
              {...getFloatingProps()}
              initial={{ opacity: 0, y: -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ duration: 0.14 }}
            >
              <Box
                sx={{
                  borderRadius: '12px',
                  background: tokens.bg.raised,
                  border: `1px solid ${tokens.border.default}`,
                  boxShadow: '0 12px 48px rgba(0,0,0,0.55)',
                  overflow: 'hidden',
                }}
              >
                {content}
              </Box>
            </motion.div>
          )}
        </AnimatePresence>
      </FloatingPortal>
    </>
  )
}
