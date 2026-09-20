// src/components/wise/WiseAnswerCard.jsx
//
// What the header bar says back.
//
// The bar used to have no reply at all. It sent your sentence to a function
// that could only ever produce a list of items to tick, and if what you typed
// was a question rather than an instruction you got an empty modal and a
// toast reading "WISE didn't generate any items for that instruction."
//
// Now the bar talks to the same assistant the chat page does, so it needs
// somewhere to answer. This is that place: the reply, the tools it used while
// answering, and a way into the full conversation if the answer turns out to
// be the start of something longer.
//
// It is deliberately NOT a modal. A modal in the header would cover the page
// you asked the question about, which is usually the page whose answer you
// wanted. This hangs under the bar, scrolls internally past a few hundred
// pixels, and leaves everything behind it clickable.

import { useEffect } from 'react'
import {
  Box, Typography, IconButton, Button, ClickAwayListener, CircularProgress, alpha,
} from '@mui/material'
import {
  CloseRounded, OpenInFullRounded, CheckCircleRounded, ErrorRounded, BlockRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { tokens } from '@/theme'
import { renderMarkdown } from '@/lib/markdown'
import { toolDisplay, toolWrites } from '@/lib/toolMeta'

/** One chip per tool call, same vocabulary as the chat page uses. */
function ToolChip({ tool }) {
  const cfg = toolDisplay(tool.name)
  const running = tool.status === 'running'
  // A turn that was stopped, or that failed mid-tool, leaves calls that will
  // never report back. They are drawn greyed and struck rather than as a
  // spinner that never stops.
  const stopped = tool.status === 'stopped'
  const color = stopped ? tokens.text.muted : cfg.color

  return (
    <Box sx={{
      display: 'inline-flex', alignItems: 'center', gap: 0.75,
      px: 1, py: 0.4, borderRadius: '20px',
      background: alpha(color, 0.08),
      border: `1px solid ${alpha(color, 0.2)}`,
    }}>
      {running
        ? <CircularProgress size={9} sx={{ color }} />
        : stopped
          ? <BlockRounded sx={{ fontSize: 11, color }} />
          : <CheckCircleRounded sx={{ fontSize: 11, color }} />}
      <Typography sx={{
        fontSize: '0.68rem', color, fontWeight: 500, whiteSpace: 'nowrap',
        textDecoration: stopped ? 'line-through' : 'none',
      }}>
        {cfg.label}
      </Typography>
    </Box>
  )
}

export default function WiseAnswerCard({
  question,
  answer,
  streaming,
  error,
  tools = [],
  canOpenInChat,
  onOpenInChat,
  onClose,
}) {
  // Escape closes it, the way every other transient surface in the app does.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const waiting = streaming && !answer

  // A tool that refused pending confirmation has not changed anything — its
  // result carries needs_confirmation and the question is in the answer text
  // above. Listing it as a change would say the opposite of what happened.
  const changes = tools
    .filter((t) => t.status === 'done' && toolWrites(t.name))
    .map((t) => t.result)
    .filter((r) => r?.success && r.message && !r.needs_confirmation)
    .map((r) => r.message)

  return (
    // Click-away is disabled mid-answer on purpose. Dismissing the card does
    // not cancel the request — the tools it has already called have already
    // run — so a stray click landing while it works would hide an answer that
    // is still arriving, with no way back to it except the chat page.
    <ClickAwayListener onClickAway={() => { if (!streaming) onClose() }}>
      <motion.div
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.16, ease: [0.4, 0, 0.2, 1] }}
        style={{
          position: 'absolute',
          top: 'calc(100% + 8px)',
          left: 0,
          right: 0,
          zIndex: 2,
        }}
      >
        <Box sx={{
          borderRadius: '12px',
          border: `1px solid ${tokens.border.default}`,
          background: tokens.bg.surface,
          // Through the theme, not a hardcoded black: the daylight palette's
          // shadows are far softer, and a dark-theme drop shadow on paper
          // reads as a smudge.
          boxShadow: tokens.meta.shadow(6),
          overflow: 'hidden',
        }}>
          {/* What was asked. Faint, one line, ellipsised — enough to tell two
              answers apart without competing with the answer itself. */}
          {question && (
            <Box sx={{
              px: 1.75, py: 1,
              borderBottom: `1px solid ${tokens.border.subtle}`,
              display: 'flex', alignItems: 'center', gap: 1,
            }}>
              <Typography sx={{
                flex: 1, minWidth: 0,
                fontSize: '0.74rem', color: tokens.text.muted,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {question}
              </Typography>
              <IconButton size="small" onClick={onClose} aria-label="Dismiss answer" sx={{ p: 0.25 }}>
                <CloseRounded sx={{ fontSize: 15, color: tokens.text.muted }} />
              </IconButton>
            </Box>
          )}

          {/* The answer.
              role/aria-live so a screen reader announces the reply as it
              settles. The bar is a text input with no visible focus change
              when the answer appears, so without this someone pressing Enter
              in "Ask WISE" hears nothing at all — not the reply, not the
              tools, not the receipt. Polite rather than assertive: it should
              not interrupt them mid-sentence. */}
          <Box
            role="status"
            aria-live="polite"
            aria-busy={streaming || undefined}
            sx={{
            px: 1.75, py: 1.25,
            maxHeight: 340,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
          }}>
            {tools.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: answer ? 1.25 : 0 }}>
                {tools.map((t) => <ToolChip key={t.id ?? t.name} tool={t} />)}
              </Box>
            )}

            {/* What actually changed.
                The chips say what WISE reached for; these say what came back.
                Only the tools that WROTE something, because "Checking tasks —
                found 14" is noise, while "Created task: Draft the intro
                section under milestone Write the docs" is the receipt. */}
            {changes.length > 0 && (
              <Box sx={{ mb: answer ? 1.25 : 0 }}>
                {changes.map((c, i) => (
                  <Box key={i} sx={{ display: 'flex', gap: 0.75, alignItems: 'flex-start', mb: 0.3 }}>
                    <CheckCircleRounded sx={{ fontSize: 12, color: tokens.status.success, mt: '2px', flexShrink: 0 }} />
                    <Typography sx={{ fontSize: '0.74rem', color: tokens.text.secondary, lineHeight: 1.45 }}>
                      {c}
                    </Typography>
                  </Box>
                ))}
              </Box>
            )}

            {waiting && tools.length === 0 && (
              <Box sx={{ display: 'flex', gap: 0.5, py: 0.5 }}>
                {[0, 1, 2].map((i) => (
                  <motion.div
                    key={i}
                    animate={{ y: [0, -4, 0] }}
                    transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.15 }}
                  >
                    <Box sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: tokens.text.muted }} />
                  </motion.div>
                ))}
              </Box>
            )}

            {answer && renderMarkdown(answer, { compact: true })}

            {/* Stopped before the first token: no answer, no tools, nothing
                streaming. Without this the card is a question line, twenty
                blank pixels and a footer. */}
            {!answer && !waiting && !error && tools.length === 0 && changes.length === 0 && (
              <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted }}>
                Stopped before it answered.
              </Typography>
            )}

            {error && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: answer ? 1 : 0 }}>
                <ErrorRounded sx={{ fontSize: 14, color: tokens.status.error }} />
                <Typography sx={{ fontSize: '0.75rem', color: tokens.status.error }}>
                  {error}
                </Typography>
              </Box>
            )}
          </Box>

          {/* Into the full conversation. The same thread continues there —
              nothing is re-sent and nothing is lost. */}
          <Box sx={{
            px: 1.25, py: 0.75,
            borderTop: `1px solid ${tokens.border.subtle}`,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            background: tokens.bg.overlay,
          }}>
            <Typography sx={{ fontSize: '0.68rem', color: tokens.text.muted }}>
              {streaming ? 'WISE is working…' : 'Ask a follow-up in the bar — same conversation'}
            </Typography>
            <Button
              size="small"
              onClick={onOpenInChat}
              disabled={!canOpenInChat}
              startIcon={<OpenInFullRounded sx={{ fontSize: 13 }} />}
              sx={{
                fontSize: '0.72rem',
                color: tokens.gold[400],
                '&:hover': { bgcolor: alpha(tokens.gold[400], 0.1) },
              }}
            >
              Open in chat
            </Button>
          </Box>
        </Box>
      </motion.div>
    </ClickAwayListener>
  )
}
