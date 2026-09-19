// src/components/memory/KnowledgeLink.jsx
//
// Adding a page or a shared Drive file by its link.
//
// The screen has one job beyond taking a URL: setting expectations honestly
// before anything is fetched. A link is the input people most often expect to
// be magic — paste a site, get the site — and the truthful answer is narrower
// than that: one page, as it reads today, and only if it is readable without
// signing in. Saying so here costs a paragraph. Not saying it costs a support
// conversation about why "the whole commentary" did not arrive.

import { useState } from 'react'
import {
  Box, Typography, Stack, Button, TextField, alpha, Collapse, Link as MuiLink,
} from '@mui/material'
import { LinkRounded, InfoOutlined, OpenInNewRounded } from '@mui/icons-material'
import { tokens } from '@/theme'
import { useAddLink } from '@/hooks/useKnowledgeUpload'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get warn() { return tokens.status.warning },
}

/** What a Google link will actually pull in, said before it is tried. */
function driveHint(url) {
  if (/docs\.google\.com\/document/.test(url)) return 'A Google Doc — read as plain text.'
  if (/docs\.google\.com\/spreadsheets/.test(url)) {
    return 'A Google Sheet — read as CSV, so book/chapter/verse columns keep their references.'
  }
  if (/docs\.google\.com\/presentation/.test(url)) return 'Google Slides — the text of the slides.'
  if (/drive\.google\.com\/drive\/folders/.test(url)) {
    return 'That is a folder. Link the individual files inside it — a folder needs Drive access rather than a share link.'
  }
  if (/drive\.google\.com\/file/.test(url)) return 'A file in Drive — read according to its type.'
  return null
}

export default function KnowledgeLink({ meta, onAdded }) {
  const add = useAddLink()
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [duplicate, setDuplicate] = useState(null)

  const trimmed = url.trim()
  const hint = trimmed ? driveHint(trimmed) : null
  const isFolder = Boolean(hint && hint.startsWith('That is a folder'))
  const canAdd = trimmed.length > 3 && !isFolder && !add.isPending

  const submit = (allowDuplicate = false) => {
    if (!canAdd) return
    add.mutate(
      { url: trimmed, title: title.trim() || undefined, allowDuplicate, ...meta },
      {
        onSuccess: () => { setUrl(''); setTitle(''); setDuplicate(null); onAdded?.() },
        onError: (e) => {
          // The duplicate case is not really an error — it is a question — so
          // it gets an inline answer rather than a red toast and nothing to do.
          if (/already in your library/i.test(e?.message ?? '')) setDuplicate(e.message)
        },
      },
    )
  }

  return (
    <Stack spacing={2}>
      <Box sx={{
        px: 2.5, py: 2.25, borderRadius: 1.5, border: `1px dashed ${C.border}`,
      }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
          <LinkRounded sx={{ fontSize: 19, color: C.accent }} />
          <Typography sx={{ fontSize: '0.9rem', color: C.primary }}>Add a link</Typography>
        </Stack>

        <TextField
          fullWidth size="small" autoFocus
          placeholder="https://… or a Google Docs / Sheets / Drive share link"
          value={url}
          onChange={(e) => { setUrl(e.target.value); setDuplicate(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
          sx={{ mb: 1.5 }}
        />

        <TextField
          fullWidth size="small"
          label="Title (optional)"
          placeholder="Taken from the page if you leave this blank"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          sx={{ mb: 1.5 }}
        />

        <Collapse in={Boolean(hint)}>
          <Typography sx={{
            fontSize: '0.79rem', mb: 1.5, lineHeight: 1.6,
            color: isFolder ? C.warn : C.muted,
          }}>
            {hint}
          </Typography>
        </Collapse>

        <Button
          variant="contained" onClick={() => submit()} disabled={!canAdd}
          sx={{ textTransform: 'none', borderRadius: '10px' }}
        >
          {add.isPending ? 'Adding…' : 'Add link'}
        </Button>

        {/* A duplicate is a question, not a failure. */}
        <Collapse in={Boolean(duplicate)}>
          <Box sx={{
            mt: 2, p: 1.75, borderRadius: 1,
            background: alpha(C.accent, 0.06), border: `1px solid ${alpha(C.accent, 0.25)}`,
          }}>
            <Typography sx={{ fontSize: '0.82rem', color: C.secondary, lineHeight: 1.65 }}>
              {duplicate}
            </Typography>
            <Button
              size="small" onClick={() => submit(true)}
              sx={{ mt: 1, textTransform: 'none', fontSize: '0.8rem' }}
            >
              Add it again anyway
            </Button>
          </Box>
        </Collapse>
      </Box>

      {/* ── What this does and does not do ──────────────────────────────── */}
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <InfoOutlined sx={{ fontSize: 15, color: C.muted, mt: 0.25 }} />
        <Box>
          <Typography sx={{ fontSize: '0.78rem', color: C.muted, lineHeight: 1.7 }}>
            <strong style={{ color: C.secondary }}>One page per link.</strong> Links on
            the page are not followed — add them separately if you want them. The page is
            read as it is today; use the refresh button on the source when you want it
            checked again.
          </Typography>
          <Typography sx={{ fontSize: '0.78rem', color: C.muted, lineHeight: 1.7, mt: 1 }}>
            <strong style={{ color: C.secondary }}>Google files must be link-shared.</strong>{' '}
            Open the file in Drive, choose Share, and set it to “anyone with the link”.
            A private file returns its sign-in page, which is detected and refused rather
            than indexed as if it were the document.
          </Typography>
          <Typography sx={{ fontSize: '0.78rem', color: C.muted, lineHeight: 1.7, mt: 1 }}>
            {/* Worth stating plainly: it is the commonest reason a page comes
                back with nothing, and it is not something anyone can fix by
                trying again. */}
            Pages that build themselves with JavaScript, or sit behind a paywall or a
            login, cannot be read. Save the page as a PDF and upload it instead.
          </Typography>
        </Box>
      </Stack>
    </Stack>
  )
}

/** The small "visit" affordance shown on a linked source in the library. */
export function SourceLink({ url }) {
  if (!url) return null
  let label = url
  try {
    label = new URL(url).hostname.replace(/^www\./, '')
  } catch { /* show the raw string */ }

  return (
    <MuiLink
      href={url} target="_blank" rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      sx={{
        fontSize: '0.72rem', color: C.muted, textDecoration: 'none',
        display: 'inline-flex', alignItems: 'center', gap: 0.4,
        '&:hover': { color: C.accent, textDecoration: 'underline' },
      }}
    >
      {label}
      <OpenInNewRounded sx={{ fontSize: 12 }} />
    </MuiLink>
  )
}
