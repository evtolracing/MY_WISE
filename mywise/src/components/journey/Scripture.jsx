// src/components/journey/Scripture.jsx
//
// How a passage looks. Used everywhere one appears, so scripture reads the
// same whether it turns up in a path, a search result, the daily passage, or
// a memorisation card.
//
// The typography here is doing real work, not decoration:
//
//   SERIF, and larger than the app's body text. The rest of MY WISE is a
//   sans-serif interface for getting things done quickly. Scripture is not
//   read quickly, and setting it in the same face as a task title invites the
//   same scanning behaviour.
//
//   LINE HEIGHT of 1.85. Generous to the point of feeling slow. That is the
//   intent — the eye is given somewhere to rest at the end of each line
//   instead of being pulled straight into the next.
//
//   MEASURE capped near 62 characters. Long lines are the single most common
//   reason long-form text on a screen feels like work.
//
//   THE REFERENCE IS NEVER OPTIONAL. Every variant renders it, because the
//   whole knowledge base exists so a quotation arrives attached to where it
//   came from.

import { Box, Typography, Stack, IconButton, Tooltip, alpha } from '@mui/material'
import {
  BookmarkAddOutlined, BookmarkRounded, ContentCopyRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
}

export const SERIF = '"Instrument Serif", "Iowan Old Style", Georgia, serif'

/** Sizes, by how much attention the passage is being given. */
const SIZES = {
  // A search result or a list item: readable, still scannable.
  compact: { font: '0.95rem', line: 1.75, ref: '0.78rem' },
  // The usual: a path step, the daily passage.
  normal: { font: '1.12rem', line: 1.85, ref: '0.84rem' },
  // The reading view, where the passage is the only thing on screen.
  reading: { font: '1.42rem', line: 1.95, ref: '0.95rem' },
}

export default function Scripture({
  reference,
  text,
  source,
  size = 'normal',
  highlighted = false,
  onHighlight,
  onCopy,
  sx = {},
}) {
  const s = SIZES[size] ?? SIZES.normal

  const copy = () => {
    const full = reference ? `${text}\n\n— ${reference}` : text
    // Clipboard access throws in an insecure context and in some embedded
    // webviews. A failed copy should be silent, not an error toast.
    navigator.clipboard?.writeText(full).catch(() => {})
    onCopy?.()
  }

  return (
    <Box
      sx={{
        pl: size === 'reading' ? 0 : 2.25,
        borderLeft: size === 'reading' ? 'none' : `2px solid ${alpha(C.accent, 0.35)}`,
        position: 'relative',
        '&:hover .scripture-actions': { opacity: 1 },
        ...sx,
      }}
    >
      <Typography
        component="blockquote"
        sx={{
          m: 0,
          fontFamily: SERIF,
          fontSize: s.font,
          lineHeight: s.line,
          color: C.primary,
          // Capped measure. Long lines are the main reason long-form text on a
          // screen feels like work.
          maxWidth: '62ch',
          // Hyphenation off: a hyphenated scripture line looks like a typo in
          // the translation rather than a layout decision.
          hyphens: 'none',
          whiteSpace: 'pre-wrap',
        }}
      >
        {text}
      </Typography>

      <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1.25 }}>
        {reference && (
          <Typography sx={{
            fontSize: s.ref, color: C.accent, letterSpacing: '0.01em',
            fontFamily: SERIF,
          }}>
            {reference}
          </Typography>
        )}
        {source && (
          <Typography sx={{ fontSize: '0.74rem', color: C.muted }}>
            {source}
          </Typography>
        )}

        <Box sx={{ flex: 1 }} />

        <Stack
          direction="row" spacing={0.25}
          className="scripture-actions"
          sx={{
            // Hidden until hover on a pointer device, always visible on touch
            // where there is no hover to reveal them.
            opacity: 0,
            transition: 'opacity 0.18s',
            '@media (hover: none)': { opacity: 1 },
          }}
        >
          {onHighlight && (
            <Tooltip title={highlighted ? 'Saved to your highlights' : 'Save this'}>
              <IconButton size="small" onClick={onHighlight}>
                {highlighted
                  ? <BookmarkRounded sx={{ fontSize: 16, color: C.accent }} />
                  : <BookmarkAddOutlined sx={{ fontSize: 16, color: C.muted }} />}
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title="Copy with the reference">
            <IconButton size="small" onClick={copy}>
              <ContentCopyRounded sx={{ fontSize: 15, color: C.muted }} />
            </IconButton>
          </Tooltip>
        </Stack>
      </Stack>
    </Box>
  )
}

/**
 * A heading for this section.
 *
 * Serif, so the section announces from the first glance that it is not the
 * task manager.
 */
export function JourneyHeading({ children, size = '1.35rem', sx = {} }) {
  return (
    <Typography sx={{
      fontFamily: SERIF, fontSize: size, color: C.primary, lineHeight: 1.25, ...sx,
    }}>
      {children}
    </Typography>
  )
}

/** A quiet label above a block. */
export function Eyebrow({ children, colour }) {
  return (
    <Typography sx={{
      fontSize: '0.7rem',
      color: colour ?? C.muted,
      textTransform: 'uppercase',
      letterSpacing: '0.09em',
    }}>
      {children}
    </Typography>
  )
}
