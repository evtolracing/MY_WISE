// src/pages/Handbook/index.jsx
//
// The manual, inside the app.
//
// It existed as a page elsewhere first, which is the wrong place for it: a
// help page you have to be sent a link to is a help page nobody opens at the
// moment they are stuck. This is the same content, reachable from the sidebar
// under System, and it searches.
//
// The content is data — lib/handbook.js — and the prose is rendered with the
// app's own markdown renderer, the same one that draws WISE's replies. That
// keeps this file about behaviour (search, collapsing, jumping) rather than
// about words, and it means a correction to the handbook does not require
// touching any JSX.

import { useMemo, useState, useRef, useEffect, useCallback } from 'react'
import {
  Box, Typography, InputBase, IconButton, Chip, Collapse, alpha,
} from '@mui/material'
import {
  SearchRounded, CloseRounded, ExpandMoreRounded, MenuBookRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { renderMarkdown } from '@/lib/markdown'
import { CHAPTERS, HOW_DO_I, SEARCH_INDEX, NOTE } from '@/lib/handbook'

/** Which theme colour a callout speaks in. */
function noteColour(tone) {
  if (tone === NOTE.stop) return tokens.status.error
  if (tone === NOTE.careful) return tokens.status.warning
  return tokens.sage[400]
}

function Callout({ note }) {
  const colour = noteColour(note.tone)
  return (
    <Box sx={{
      mt: 1.25,
      borderLeft: `2px solid ${colour}`,
      background: alpha(colour, 0.08),
      borderRadius: '0 8px 8px 0',
      px: 1.75, py: 1.25,
    }}>
      <Typography sx={{
        fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.1em',
        textTransform: 'uppercase', color: colour, mb: 0.4,
      }}>
        {note.label}
      </Typography>
      <Typography sx={{ fontSize: '0.84rem', color: tokens.text.secondary, lineHeight: 1.6 }}>
        {note.text}
      </Typography>
    </Box>
  )
}

function Entry({ entry }) {
  return (
    <Box sx={{ mb: 3, maxWidth: 620 }}>
      <Typography sx={{ fontSize: '0.92rem', fontWeight: 600, color: tokens.text.primary, mb: 0.6 }}>
        {entry.title}
      </Typography>
      {renderMarkdown(entry.body)}
      {entry.note && <Callout note={entry.note} />}
    </Box>
  )
}

export default function HandbookPage() {
  const [query, setQuery] = useState('')
  // Everything starts open. A reference that greets you with fifteen closed
  // headings makes you work before it tells you anything.
  const [closed, setClosed] = useState(() => new Set())
  const searchRef = useRef(null)

  const terms = useMemo(
    () => query.trim().toLowerCase().split(/\s+/).filter((t) => t.length > 1),
    [query],
  )

  /** chapterId -> Set of entry indices that match. Null when not searching. */
  const matches = useMemo(() => {
    if (!terms.length) return null
    const found = new Map()
    for (const item of SEARCH_INDEX) {
      if (!terms.every((t) => item.text.includes(t))) continue
      if (!found.has(item.chapterId)) found.set(item.chapterId, new Set())
      found.get(item.chapterId).add(item.index)
    }
    return found
  }, [terms])

  const total = useMemo(
    () => (matches ? [...matches.values()].reduce((n, s) => n + s.size, 0) : 0),
    [matches],
  )

  const toggle = useCallback((id) => {
    setClosed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const jumpTo = useCallback((chapterId) => {
    setClosed((prev) => {
      const next = new Set(prev)
      next.delete(chapterId)
      return next
    })
    // After the section has been opened, not before, or the scroll lands
    // wherever the page was before it grew.
    requestAnimationFrame(() => {
      document.getElementById(`handbook-${chapterId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }, [])

  // `/` to search, the way the rest of this kind of page works. Ignored while
  // the caret is already in a field, or it swallows the character.
  useEffect(() => {
    const onKey = (e) => {
      const el = document.activeElement
      const typing = el && /^(INPUT|TEXTAREA)$/.test(el.tagName)
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === 'Escape' && el === searchRef.current) { setQuery(''); el.blur() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const visibleChapters = matches
    ? CHAPTERS.filter((c) => matches.has(c.id))
    : CHAPTERS

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 1100, mx: 'auto', pb: 8 }}>

      {/* ── Header ─────────────────────────────────────────────── */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 0.5 }}>
        <MenuBookRounded sx={{ fontSize: 22, color: tokens.gold[400] }} />
        <Typography sx={{
          fontFamily: '"Instrument Serif", Georgia, serif',
          fontSize: { xs: '1.6rem', md: '2rem' }, lineHeight: 1.1,
          color: tokens.text.primary,
        }}>
          Handbook
        </Typography>
      </Box>
      <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted, mb: 2.5 }}>
        Everything MY WISE does. Search it, or open the part you need.
      </Typography>

      {/* ── Search ─────────────────────────────────────────────── */}
      <Box sx={{
        position: 'sticky',
        top: 0,
        zIndex: 5,
        py: 1.5,
        background: tokens.bg.base,
      }}>
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1,
          px: 1.75, py: 1,
          borderRadius: '10px',
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
        }}>
          <SearchRounded sx={{ fontSize: 18, color: tokens.text.muted, flexShrink: 0 }} />
          <InputBase
            inputRef={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the handbook — try “streak” or “delete”"
            fullWidth
            inputProps={{ 'aria-label': 'Search the handbook' }}
            sx={{
              // 16px so focusing it does not zoom the page on iOS.
              fontSize: '16px',
              color: tokens.text.primary,
              '& input::placeholder': { color: tokens.text.muted, opacity: 0.8 },
            }}
          />
          {query && (
            <IconButton size="small" onClick={() => setQuery('')} aria-label="Clear search">
              <CloseRounded sx={{ fontSize: 16, color: tokens.text.muted }} />
            </IconButton>
          )}
        </Box>

        {matches && (
          <Typography variant="caption" sx={{ display: 'block', mt: 1, color: tokens.text.muted }}>
            {total === 0
              ? 'Nothing matches that. Try a single word — the search looks at every line.'
              : `${total} ${total === 1 ? 'entry' : 'entries'} matching “${query.trim()}”`}
          </Typography>
        )}
      </Box>

      {/* ── How do I… ──────────────────────────────────────────── */}
      {!matches && (
        <Box sx={{ mb: 3.5, mt: 1 }}>
          <Typography sx={{
            fontFamily: '"Instrument Serif", Georgia, serif',
            fontSize: '1.25rem', color: tokens.text.primary, mb: 0.25,
          }}>
            How do I…
          </Typography>
          <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted, mb: 1.5 }}>
            The questions people actually arrive with. Tap one.
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {HOW_DO_I.map((q) => (
              <Chip
                key={q.label}
                label={q.label}
                size="small"
                onClick={() => setQuery(q.query)}
                sx={{
                  cursor: 'pointer',
                  bgcolor: tokens.bg.surface,
                  border: `1px solid ${tokens.border.default}`,
                  color: tokens.text.secondary,
                  '&:hover': {
                    borderColor: alpha(tokens.gold[400], 0.5),
                    color: tokens.gold[400],
                    bgcolor: alpha(tokens.gold[400], 0.08),
                  },
                }}
              />
            ))}
          </Box>
        </Box>
      )}

      {/* ── Jump to a chapter ──────────────────────────────────── */}
      {!matches && (
        <Box sx={{
          display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 3,
          pb: 2.5, borderBottom: `1px solid ${tokens.border.subtle}`,
        }}>
          {CHAPTERS.map((c) => (
            <Chip
              key={c.id}
              label={c.title}
              size="small"
              onClick={() => jumpTo(c.id)}
              sx={{
                cursor: 'pointer',
                bgcolor: 'transparent',
                border: `1px solid ${tokens.border.subtle}`,
                color: tokens.text.muted,
                fontSize: '0.74rem',
                '&:hover': { color: tokens.gold[400], borderColor: alpha(tokens.gold[400], 0.4) },
              }}
            />
          ))}
        </Box>
      )}

      {/* ── Chapters ───────────────────────────────────────────── */}
      {visibleChapters.map((chapter) => {
        const hits = matches?.get(chapter.id)
        // A chapter opens itself when a search finds something in it —
        // otherwise the count would say there are matches and the page would
        // show none of them.
        const open = Boolean(matches) || !closed.has(chapter.id)
        const entries = hits
          ? chapter.entries.filter((_, i) => hits.has(i))
          : chapter.entries

        return (
          <Box
            key={chapter.id}
            id={`handbook-${chapter.id}`}
            sx={{ borderTop: `1px solid ${tokens.border.subtle}`, pt: 0.5, mb: 1, scrollMarginTop: 80 }}
          >
            <Box
              component="button"
              type="button"
              onClick={() => !matches && toggle(chapter.id)}
              aria-expanded={open}
              sx={{
                display: 'flex', alignItems: 'center', gap: 1.5,
                width: '100%', textAlign: 'left',
                background: 'none', border: 0, font: 'inherit',
                cursor: matches ? 'default' : 'pointer',
                py: 1.75, px: 0,
                color: tokens.text.primary,
              }}
            >
              <Typography sx={{
                flex: 1,
                fontFamily: '"Instrument Serif", Georgia, serif',
                fontSize: { xs: '1.3rem', md: '1.5rem' },
                lineHeight: 1.2,
                color: tokens.text.primary,
              }}>
                {chapter.title}
              </Typography>
              {hits && (
                <Typography variant="caption" sx={{ color: tokens.gold[400], flexShrink: 0 }}>
                  {hits.size} {hits.size === 1 ? 'match' : 'matches'}
                </Typography>
              )}
              {!matches && (
                <ExpandMoreRounded sx={{
                  fontSize: 20, color: tokens.text.muted, flexShrink: 0,
                  transform: open ? 'none' : 'rotate(-90deg)',
                  transition: 'transform 0.18s ease',
                }} />
              )}
            </Box>

            <Collapse in={open} unmountOnExit>
              <Box sx={{ pb: 2 }}>
                {chapter.lede && !matches && (
                  <Typography sx={{
                    fontSize: '0.9rem', color: tokens.text.secondary,
                    mb: 2.5, maxWidth: 560,
                  }}>
                    {chapter.lede}
                  </Typography>
                )}
                {entries.map((entry) => <Entry key={entry.title} entry={entry} />)}
              </Box>
            </Collapse>
          </Box>
        )
      })}

      <Typography variant="caption" sx={{
        display: 'block', mt: 4, pt: 2.5,
        borderTop: `1px solid ${tokens.border.subtle}`,
        color: tokens.text.muted,
      }}>
        Something here wrong, or missing? Ask WISE — it can tell you what it can do, and this page
        is meant to agree with it.
      </Typography>
    </Box>
  )
}
