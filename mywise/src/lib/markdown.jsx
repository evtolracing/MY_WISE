// src/lib/markdown.jsx
//
// The small markdown renderer WISE's replies are drawn with.
//
// It lived inside MessageBubble.jsx, which was fine while the chat page was
// the only place a reply appeared. The header bar now shows replies too, and
// two renderers would drift: a bulleted answer would render as bullets in one
// place and as literal asterisks in the other, and nobody would notice until
// they saw both at once.
//
// This is deliberately not a markdown LIBRARY. It handles headings, both list
// kinds, fenced code, rules, and inline bold/italic/code — which is the whole
// of what the model actually emits — in about a hundred lines, against
// ~40kB for marked plus a sanitiser. The output is MUI elements rather than
// HTML, so there is no dangerouslySetInnerHTML anywhere near model output.
//
// `compact` shrinks the type and tightens the spacing for the header bar's
// answer card, where the whole reply has to fit in a few hundred pixels
// without turning into a wall.

import { Box, Typography, alpha } from '@mui/material'
import { tokens } from '@/theme'

/**
 * Inline formatting: **bold**, *italic*, `code`.
 *
 * Returns a string when there was no formatting at all, so the common case
 * does not allocate an array React then has to key.
 */
export function renderInline(text) {
  const parts = []
  let remaining = text
  let key = 0

  while (remaining.length > 0) {
    const boldMatch = remaining.match(/\*\*(.+?)\*\*/)
    const italicMatch = remaining.match(/\*(.+?)\*/)
    const codeMatch = remaining.match(/`(.+?)`/)

    const matches = [boldMatch, italicMatch, codeMatch].filter(Boolean)
    if (!matches.length) { parts.push(remaining); break }

    // Earliest wins, so `**a** *b*` does not have the italic rule eat the
    // opening of the bold.
    //
    // `<=`, not `<`. On `**bold**` the bold and italic patterns BOTH match at
    // index 0, and a strict `<` makes the reduce keep the later element —
    // italic — which captures `*bold` and renders `*bold` in italics followed
    // by a stray asterisk. The model bolds something in nearly every reply,
    // so this was visible on the first question anyone asked.
    const earliest = matches.reduce((a, b) => (a.index <= b.index ? a : b))

    if (earliest.index > 0) parts.push(remaining.slice(0, earliest.index))

    if (earliest === boldMatch) {
      parts.push(
        <Box key={key++} component="strong" sx={{ fontWeight: 700, color: tokens.text.primary }}>
          {earliest[1]}
        </Box>
      )
    } else if (earliest === italicMatch) {
      parts.push(
        <Box key={key++} component="em" sx={{ fontStyle: 'italic', color: tokens.text.secondary }}>
          {earliest[1]}
        </Box>
      )
    } else if (earliest === codeMatch) {
      parts.push(
        <Box key={key++} component="code" sx={{
          fontFamily: '"Geist Mono", monospace', fontSize: '0.8rem',
          bgcolor: alpha(tokens.sage[400], 0.1), color: tokens.sage[300],
          px: 0.6, py: 0.1, borderRadius: '4px',
        }}>
          {earliest[1]}
        </Box>
      )
    }

    remaining = remaining.slice(earliest.index + earliest[0].length)
  }

  return parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : parts
}

/**
 * Block-level render.
 *
 * @param text     the reply, possibly mid-stream and ending anywhere
 * @param options  { compact } — smaller type and tighter gaps for the
 *                 header bar's answer card
 */
export function renderMarkdown(text, { compact = false } = {}) {
  if (!text) return null

  const body = compact ? '0.82rem' : '0.875rem'
  const gap = compact ? 0.15 : 0.25

  const lines = text.split('\n')
  const elements = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (line.startsWith('### ')) {
      elements.push(
        <Typography key={i} variant="h4" sx={{ mt: compact ? 1 : 1.5, mb: 0.5, fontSize: compact ? '0.86rem' : '0.95rem' }}>
          {line.slice(4)}
        </Typography>
      )
    } else if (line.startsWith('## ')) {
      elements.push(
        <Typography key={i} variant="h3" sx={{ mt: compact ? 1.25 : 2, mb: 0.75, fontSize: compact ? '0.9rem' : undefined }}>
          {line.slice(3)}
        </Typography>
      )
    } else if (line.startsWith('# ')) {
      elements.push(
        <Typography key={i} sx={{
          fontFamily: '"Instrument Serif", serif',
          fontSize: compact ? '1.05rem' : '1.4rem',
          mt: compact ? 1.25 : 2, mb: 1,
        }}>
          {line.slice(2)}
        </Typography>
      )
    }
    // Bullet list
    else if (line.startsWith('- ') || line.startsWith('* ')) {
      const items = []
      while (i < lines.length && (lines[i].startsWith('- ') || lines[i].startsWith('* '))) {
        items.push(lines[i].slice(2))
        i++
      }
      elements.push(
        <Box key={`list-${i}`} component="ul" sx={{ pl: 2.5, my: compact ? 0.5 : 0.75, '& li': { mb: compact ? 0.25 : 0.4 } }}>
          {items.map((item, j) => (
            <li key={j}>
              <Typography sx={{ fontSize: body, color: tokens.text.primary }} component="span">
                {renderInline(item)}
              </Typography>
            </li>
          ))}
        </Box>
      )
      continue
    }
    // Numbered list
    else if (/^\d+\. /.test(line)) {
      const items = []
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\. /, ''))
        i++
      }
      elements.push(
        <Box key={`ol-${i}`} component="ol" sx={{ pl: 2.5, my: compact ? 0.5 : 0.75, '& li': { mb: compact ? 0.25 : 0.4 } }}>
          {items.map((item, j) => (
            <li key={j}>
              <Typography sx={{ fontSize: body, color: tokens.text.primary }} component="span">
                {renderInline(item)}
              </Typography>
            </li>
          ))}
        </Box>
      )
      continue
    }
    // Fenced code. An unterminated fence mid-stream renders as a code block of
    // what has arrived so far, which is what you want while it is still typing.
    else if (line.startsWith('```')) {
      const codeLines = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      elements.push(
        <Box key={`code-${i}`} sx={{
          my: 1, p: compact ? 1 : 1.5, borderRadius: '8px',
          background: tokens.bg.base,
          border: `1px solid ${tokens.border.default}`,
          fontFamily: '"Geist Mono", monospace',
          fontSize: compact ? '0.74rem' : '0.8rem',
          color: tokens.sage[300],
          overflowX: 'auto',
          whiteSpace: 'pre',
        }}>
          {codeLines.join('\n')}
        </Box>
      )
    }
    else if (line === '---' || line === '***') {
      elements.push(<Box key={i} sx={{ borderTop: `1px solid ${tokens.border.subtle}`, my: compact ? 1 : 1.5 }} />)
    }
    else if (line.trim() === '') {
      elements.push(<Box key={i} sx={{ height: compact ? 4 : 6 }} />)
    }
    else {
      elements.push(
        <Typography key={i} sx={{ fontSize: body, lineHeight: 1.65, color: tokens.text.primary, mb: gap }}>
          {renderInline(line)}
        </Typography>
      )
    }
    i++
  }

  return elements
}
