import { useRef, useEffect } from 'react'
import { Box, Typography, alpha, Chip, CircularProgress, IconButton, Tooltip } from '@mui/material'
import {
  AutoAwesomeRounded, PersonRounded, BuildRounded,
  CheckCircleRounded, ErrorRounded, TaskAltRounded,
  CalendarTodayRounded, AutoStoriesRounded, SearchRounded,
  VolumeUpRounded, StopRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { useSpring, animated } from '@react-spring/web'
import { tokens } from '@/theme'
import { format } from 'date-fns'
import { useTextToSpeech } from '@/hooks/useVoice'

// ─── Tool name → display config ───────────────────────────────────────────────
const TOOL_CONFIG = {
  create_task:          { label: 'Creating task',        icon: TaskAltRounded,      color: tokens.gold[400]      },
  get_tasks:            { label: 'Checking tasks',       icon: TaskAltRounded,      color: tokens.gold[400]      },
  create_event:         { label: 'Adding to calendar',   icon: CalendarTodayRounded, color: tokens.ice[400]      },
  get_events:           { label: 'Checking calendar',    icon: CalendarTodayRounded, color: tokens.ice[400]      },
  create_journal_entry: { label: 'Saving to journal',    icon: AutoStoriesRounded,   color: tokens.sage[400]     },
  update_goal_progress: { label: 'Updating goal',        icon: AutoAwesomeRounded,   color: tokens.status.success },
  search_web:           { label: 'Searching the web',    icon: SearchRounded,        color: tokens.ice[400]      },
  set_reminder:         { label: 'Setting reminder',     icon: BuildRounded,         color: tokens.status.warning },
}

// ─── Minimal markdown renderer (no heavy dependency) ─────────────────────────
function renderMarkdown(text) {
  if (!text) return null

  // Split into blocks
  const lines = text.split('\n')
  const elements = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Heading
    if (line.startsWith('### ')) {
      elements.push(<Typography key={i} variant="h4" sx={{ mt: 1.5, mb: 0.5, fontSize: '0.95rem' }}>{line.slice(4)}</Typography>)
    } else if (line.startsWith('## ')) {
      elements.push(<Typography key={i} variant="h3" sx={{ mt: 2, mb: 0.75 }}>{line.slice(3)}</Typography>)
    } else if (line.startsWith('# ')) {
      elements.push(<Typography key={i} sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '1.4rem', mt: 2, mb: 1 }}>{line.slice(2)}</Typography>)
    }
    // Bullet list
    else if (line.startsWith('- ') || line.startsWith('* ')) {
      const items = []
      while (i < lines.length && (lines[i].startsWith('- ') || lines[i].startsWith('* '))) {
        items.push(lines[i].slice(2))
        i++
      }
      elements.push(
        <Box key={`list-${i}`} component="ul" sx={{ pl: 2.5, my: 0.75, '& li': { mb: 0.4 } }}>
          {items.map((item, j) => (
            <li key={j}>
              <Typography sx={{ fontSize: '0.875rem', color: tokens.text.primary }} component="span">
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
        <Box key={`ol-${i}`} component="ol" sx={{ pl: 2.5, my: 0.75, '& li': { mb: 0.4 } }}>
          {items.map((item, j) => (
            <li key={j}>
              <Typography sx={{ fontSize: '0.875rem', color: tokens.text.primary }} component="span">
                {renderInline(item)}
              </Typography>
            </li>
          ))}
        </Box>
      )
      continue
    }
    // Code block
    else if (line.startsWith('```')) {
      const codeLines = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      elements.push(
        <Box key={`code-${i}`} sx={{
          my: 1, p: 1.5, borderRadius: '8px',
          background: tokens.bg.base,
          border: `1px solid ${tokens.border.default}`,
          fontFamily: '"Geist Mono", monospace',
          fontSize: '0.8rem',
          color: tokens.sage[300],
          overflowX: 'auto',
          whiteSpace: 'pre',
        }}>
          {codeLines.join('\n')}
        </Box>
      )
    }
    // Horizontal rule
    else if (line === '---' || line === '***') {
      elements.push(<Box key={i} sx={{ borderTop: `1px solid ${tokens.border.subtle}`, my: 1.5 }} />)
    }
    // Empty line
    else if (line.trim() === '') {
      elements.push(<Box key={i} sx={{ height: 6 }} />)
    }
    // Regular paragraph
    else {
      elements.push(
        <Typography key={i} sx={{ fontSize: '0.875rem', lineHeight: 1.65, color: tokens.text.primary, mb: 0.25 }}>
          {renderInline(line)}
        </Typography>
      )
    }
    i++
  }
  return elements
}

// Inline formatting: **bold**, *italic*, `code`, highlight numbers
function renderInline(text) {
  const parts = []
  let remaining = text
  let key = 0

  while (remaining.length > 0) {
    // Bold
    const boldMatch = remaining.match(/\*\*(.+?)\*\*/)
    // Italic
    const italicMatch = remaining.match(/\*(.+?)\*/)
    // Inline code
    const codeMatch = remaining.match(/`(.+?)`/)

    const matches = [boldMatch, italicMatch, codeMatch].filter(Boolean)
    if (!matches.length) { parts.push(remaining); break }

    // Find earliest match
    const earliest = matches.reduce((a, b) => a.index < b.index ? a : b)

    if (earliest.index > 0) {
      parts.push(remaining.slice(0, earliest.index))
    }

    if (earliest === boldMatch) {
      parts.push(<Box key={key++} component="strong" sx={{ fontWeight: 700, color: tokens.text.primary }}>{earliest[1]}</Box>)
    } else if (earliest === italicMatch) {
      parts.push(<Box key={key++} component="em" sx={{ fontStyle: 'italic', color: tokens.text.secondary }}>{earliest[1]}</Box>)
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

// ─── Tool use indicator ───────────────────────────────────────────────────────
function ToolIndicator({ tool }) {
  const cfg = TOOL_CONFIG[tool.name] || { label: tool.name, icon: BuildRounded, color: tokens.text.muted }
  const Icon = cfg.icon
  const isRunning = tool.status === 'running'

  return (
    <motion.div
      initial={{ opacity: 0, x: -10, height: 0 }}
      animate={{ opacity: 1, x: 0, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
    >
      <Box sx={{
        display: 'flex', alignItems: 'center', gap: 1,
        px: 1.25, py: 0.6, borderRadius: '20px',
        background: alpha(cfg.color, 0.08),
        border: `1px solid ${alpha(cfg.color, 0.2)}`,
        width: 'fit-content', mb: 0.5,
      }}>
        {isRunning ? (
          <CircularProgress size={10} sx={{ color: cfg.color }} />
        ) : (
          <CheckCircleRounded sx={{ fontSize: 12, color: cfg.color }} />
        )}
        <Typography sx={{ fontSize: '0.72rem', color: cfg.color, fontWeight: 500 }}>
          {cfg.label}
          {tool.status === 'done' && tool.result?.message && ` — ${tool.result.message}`}
        </Typography>
      </Box>
    </motion.div>
  )
}

// ─── Streaming cursor ─────────────────────────────────────────────────────────
function StreamingCursor() {
  const { opacity } = useSpring({
    from: { opacity: 1 },
    to:   { opacity: 0 },
    loop: { reverse: true },
    config: { duration: 530 },
  })
  return (
    <animated.span style={{ opacity, display: 'inline-block', width: 2, height: '1em', background: tokens.gold[400], borderRadius: 1, verticalAlign: 'text-bottom', marginLeft: 2 }} />
  )
}

// ─── Single message bubble ────────────────────────────────────────────────────
export function MessageBubble({ message, tools = [] }) {
  const isUser      = message.role === 'user'
  const isStreaming = message.status === 'streaming'
  const isError     = message.status === 'error'

  // TTS for assistant messages
  const { speak, stop, speaking, supported: ttsSupported } = useTextToSpeech({ rate: 1.05 })

  // Tools relevant to this assistant message
  const myTools = tools.filter((t) => !isUser)

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
    >
      <Box sx={{
        display: 'flex',
        flexDirection: isUser ? 'row-reverse' : 'row',
        gap: 1.5,
        mb: 2,
        alignItems: 'flex-start',
      }}>
        {/* Avatar */}
        <Box sx={{
          width: 30, height: 30, borderRadius: '8px', flexShrink: 0,
          background: isUser
            ? `linear-gradient(135deg, ${tokens.gold[500]}, ${tokens.sage[400]})`
            : `linear-gradient(135deg, ${alpha(tokens.gold[400], 0.2)}, ${alpha(tokens.sage[400], 0.15)})`,
          border: `1px solid ${isUser ? 'transparent' : alpha(tokens.gold[400], 0.25)}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          mt: 0.25,
        }}>
          {isUser
            ? <PersonRounded sx={{ fontSize: 16, color: '#0D0D0D' }} />
            : <AutoAwesomeRounded sx={{ fontSize: 15, color: tokens.gold[400] }} />
          }
        </Box>

        {/* Content */}
        <Box sx={{ flex: 1, maxWidth: isUser ? '75%' : '100%' }}>
          {/* Role label */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5 }}>
            <Typography sx={{ fontSize: '0.7rem', color: tokens.text.muted, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              {isUser ? 'You' : 'WISE'}
              {message.createdAt && (
                <Box component="span" sx={{ fontWeight: 400, letterSpacing: 0, textTransform: 'none', ml: 1 }}>
                  {format(new Date(message.createdAt), 'h:mm a')}
                </Box>
              )}
            </Typography>
            {!isUser && ttsSupported && message.content && !isStreaming && (
              <Tooltip title={speaking ? 'Stop speaking' : 'Read aloud'} placement="top">
                <IconButton
                  size="small"
                  onClick={() => speaking ? stop() : speak(message.content)}
                  sx={{
                    width: 20, height: 20,
                    color: speaking ? tokens.gold[400] : tokens.text.muted,
                    '&:hover': { color: tokens.gold[400] },
                  }}
                >
                  {speaking
                    ? <StopRounded sx={{ fontSize: 13 }} />
                    : <VolumeUpRounded sx={{ fontSize: 13 }} />
                  }
                </IconButton>
              </Tooltip>
            )}
          </Box>

          {/* Tool indicators */}
          {!isUser && myTools.length > 0 && (
            <AnimatePresence>
              <Box sx={{ mb: 1 }}>
                {myTools.map((t) => <ToolIndicator key={t.id} tool={t} />)}
              </Box>
            </AnimatePresence>
          )}

          {/* Message bubble */}
          <Box sx={{
            px: isUser ? 2 : 0,
            py: isUser ? 1.25 : 0,
            borderRadius: isUser ? '12px 12px 4px 12px' : 0,
            background: isUser ? alpha(tokens.gold[400], 0.1) : 'transparent',
            border: isUser ? `1px solid ${alpha(tokens.gold[400], 0.18)}` : 'none',
            display: 'inline-block',
            maxWidth: '100%',
          }}>
            {isUser ? (
              <Typography sx={{ fontSize: '0.875rem', lineHeight: 1.6, color: tokens.text.primary }}>
                {message.content}
              </Typography>
            ) : (
              <Box>
                {renderMarkdown(message.content)}
                {isStreaming && !message.content && (
                  <Box sx={{ display: 'flex', gap: 0.5, py: 0.5 }}>
                    {[0, 1, 2].map((i) => (
                      <motion.div key={i}
                        animate={{ y: [0, -4, 0] }}
                        transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.15 }}
                      >
                        <Box sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: tokens.text.muted }} />
                      </motion.div>
                    ))}
                  </Box>
                )}
                {isStreaming && message.content && <StreamingCursor />}
              </Box>
            )}
          </Box>

          {isError && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.75 }}>
              <ErrorRounded sx={{ fontSize: 14, color: tokens.status.error }} />
              <Typography sx={{ fontSize: '0.75rem', color: tokens.status.error }}>
                Error generating response
              </Typography>
            </Box>
          )}
        </Box>
      </Box>
    </motion.div>
  )
}

export default MessageBubble
