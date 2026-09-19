// src/components/layout/Page.jsx
//
// The standard page frame.
//
// It exists for one reason: on a 390px phone, the desktop's 32px of padding
// on each side spends 16% of the screen on nothing. Content is what people
// came for, and a phone has very little room for anything else — so the
// gutter drops to 12px there and the page gets the width back.
//
// `maxWidth` keeps long text from stretching to 2,000px on a desktop monitor,
// which is the opposite problem and just as bad to read.

import { Box } from '@mui/material'

export default function Page({
  children,
  maxWidth = 1200,
  /** Turn the gutter off entirely — for a page that manages its own edges. */
  flush = false,
  sx = {},
  ...rest
}) {
  return (
    <Box
      sx={{
        width: '100%',
        maxWidth,
        mx: 'auto',
        // 12 / 20 / 32. The phone number is deliberately small: it is enough
        // to keep text off the rounded corner of the screen and no more.
        px: flush ? 0 : { xs: 1.5, sm: 2.5, md: 4 },
        py: flush ? 0 : { xs: 2, md: 3 },
        // Landscape on a phone puts the notch at one side, so the gutters have
        // to respect the horizontal insets too or text slides under it.
        pl: flush ? 0 : { xs: 'max(12px, var(--safe-left))', sm: 2.5, md: 4 },
        pr: flush ? 0 : { xs: 'max(12px, var(--safe-right))', sm: 2.5, md: 4 },
        ...sx,
      }}
      {...rest}
    >
      {children}
    </Box>
  )
}
