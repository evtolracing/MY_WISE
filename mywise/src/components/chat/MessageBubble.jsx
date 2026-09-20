import { Box, Typography, alpha, CircularProgress, IconButton, Tooltip } from '@mui/material'
import {
  AutoAwesomeRounded, PersonRounded,
  CheckCircleRounded, ErrorRounded,
  VolumeUpRounded, StopRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { useSpring, animated } from '@react-spring/web'
import { tokens } from '@/theme'
import { format } from 'date-fns'
import { useTextToSpeech } from '@/hooks/useVoice'
import { renderMarkdown } from '@/lib/markdown'
// TOOL_CONFIG used to live here and named 8 of the 22 tools, so two thirds of
// them showed a grey chip with a raw `snake_case` name in it. The table now
// lives in lib/toolMeta.js, is shared with the header bar, and is tested
// against the edge function's actual tool list.
import { toolDisplay } from '@/lib/toolMeta'

// ─── Tool use indicator ───────────────────────────────────────────────────────
function ToolIndicator({ tool }) {
  const cfg = toolDisplay(tool.name)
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
  const myTools = tools.filter((_t) => !isUser)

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
