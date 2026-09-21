// src/components/tasks/QuickAddRow.jsx
//
// Adding a task where you are already looking.
//
// The full form is the right place to set a due date, a priority and an
// estimate. It is the wrong place to write down "order the splashback" while
// you are staring at the Plumbing section wondering what is left — by the
// time the drawer has opened and you have picked the folder and the section
// back out of two rows of chips, the thought has gone.
//
// So: one field, in place, already knowing which folder and which section it
// is in because of where it sits. Enter files it and stays open for the next
// one, which is how you get four things out of your head in ten seconds.

import { useState, useRef, useEffect } from 'react'
import { Box, InputBase, IconButton, Tooltip, alpha } from '@mui/material'
import { AddRounded, CloseRounded } from '@mui/icons-material'
import { tokens } from '@/theme'

export default function QuickAddRow({
  onAdd,
  onClose,
  placeholder = 'Add a task…',
  indent = 2.5,
  accent,
  autoFocus = true,
}) {
  const [title, setTitle] = useState('')
  const ref = useRef(null)
  const colour = accent || tokens.gold[400]

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  const submit = () => {
    const next = title.trim()
    if (!next) return
    onAdd(next)
    // Cleared and still focused: the second task is the commonest thing to
    // happen after the first, and closing the row would mean finding the +
    // again for every single one.
    setTitle('')
    ref.current?.focus()
  }

  return (
    <Box sx={{
      display: 'flex', alignItems: 'center', gap: 1,
      px: 2.5, pl: indent, py: 0.9,
      borderBottom: `1px solid ${tokens.border.subtle}`,
      background: alpha(colour, 0.05),
      boxShadow: `inset 2px 0 0 ${alpha(colour, 0.5)}`,
    }}>
      <AddRounded sx={{ fontSize: 16, color: colour, flexShrink: 0 }} />
      <InputBase
        inputRef={ref}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); submit() }
          // Escape closes without writing anything. A half-typed title that
          // gets saved because you pressed the wrong key is worse than losing
          // it, because you then have to find it and delete it.
          if (e.key === 'Escape') { e.preventDefault(); onClose?.() }
        }}
        placeholder={placeholder}
        fullWidth
        inputProps={{ 'aria-label': placeholder, maxLength: 200 }}
        sx={{
          // 16px so focusing it does not zoom the page on iOS.
          fontSize: '16px',
          color: tokens.text.primary,
          '& input::placeholder': { color: tokens.text.muted, opacity: 0.85 },
        }}
      />
      {/* Deliberately not disabled when empty: an Add button that greys out
          while you are mid-thought reads as broken. It simply does nothing. */}
      <Tooltip title="Add (Enter)">
        <IconButton size="small" onClick={submit} aria-label="Add this task"
          sx={{ color: title.trim() ? colour : tokens.text.muted, p: 0.4 }}>
          <AddRounded sx={{ fontSize: 17 }} />
        </IconButton>
      </Tooltip>
      {onClose && (
        <Tooltip title="Done (Esc)">
          <IconButton size="small" onClick={onClose} aria-label="Close the quick add"
            sx={{ color: tokens.text.muted, p: 0.4 }}>
            <CloseRounded sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  )
}
