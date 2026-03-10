import { useState, useRef, useCallback, useEffect } from 'react'
import {
  Box, IconButton, Typography, Chip, alpha, Tooltip,
} from '@mui/material'
import {
  SendRounded, StopRounded, AttachFileRounded,
  AutoAwesomeRounded, KeyboardReturnRounded,
  MicRounded, MicOffRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import TextareaAutosize from 'react-textarea-autosize'
import { tokens } from '@/theme'
import { useVoiceInput } from '@/hooks/useVoice'

const SUGGESTED_PROMPTS = [
  "What's on my plate today?",
  "Create a task to review my Q2 goals",
  "What meetings do I have this week?",
  "Help me plan my morning routine",
  "Summarize my progress this week",
  "Add a journal entry about today",
]

export default function ChatInput({ onSend, onStop, streaming, disabled }) {
  const [value, setValue]         = useState('')
  const [showSuggestions, setShowSuggestions] = useState(false)
  const textareaRef               = useRef(null)
  const canSend                   = value.trim().length > 0 && !disabled

  // ── Voice input ─────────────────────────────────────────────────────────
  const { listening, transcript, startListening, stopListening, supported: micSupported } = useVoiceInput({
    continuous: true,
    onResult: (finalText) => {
      // Append final speech to current value
      setValue((prev) => {
        const combined = prev ? `${prev} ${finalText}` : finalText
        return combined
      })
    },
  })

  // Update textarea with interim transcript while listening
  const displayValue = listening && transcript ? (value ? `${value} ${transcript}` : transcript) : value

  // Focus on mount
  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  const handleSend = useCallback(() => {
    if (streaming) { onStop?.(); return }
    if (!canSend) return
    const text = value.trim()
    setValue('')
    setShowSuggestions(false)
    onSend(text)
    // Re-focus
    setTimeout(() => textareaRef.current?.focus(), 0)
  }, [value, canSend, streaming, onSend, onStop])

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleSuggestion = (prompt) => {
    setValue(prompt)
    setShowSuggestions(false)
    textareaRef.current?.focus()
  }

  return (
    <Box sx={{ position: 'relative' }}>
      {/* Suggestion chips */}
      <AnimatePresence>
        {showSuggestions && !value && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15 }}
          >
            <Box sx={{
              position: 'absolute', bottom: '100%', left: 0, right: 0,
              pb: 1.5, display: 'flex', flexWrap: 'wrap', gap: 0.75,
            }}>
              {SUGGESTED_PROMPTS.map((prompt) => (
                <Chip
                  key={prompt}
                  label={prompt}
                  size="small"
                  onClick={() => handleSuggestion(prompt)}
                  sx={{
                    cursor: 'pointer', fontSize: '0.75rem',
                    bgcolor: tokens.bg.raised,
                    border: `1px solid ${tokens.border.default}`,
                    color: tokens.text.secondary,
                    '&:hover': { borderColor: tokens.gold[400], color: tokens.gold[400], bgcolor: alpha(tokens.gold[400], 0.06) },
                    transition: 'all 0.15s',
                  }}
                />
              ))}
            </Box>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main input container */}
      <Box sx={{
        display: 'flex', alignItems: 'flex-end', gap: 1,
        p: 1.25, borderRadius: '14px',
        background: tokens.bg.raised,
        border: `1px solid ${tokens.border.default}`,
        boxShadow: `0 0 0 0 ${alpha(tokens.gold[400], 0)}`,
        transition: 'border-color 0.15s, box-shadow 0.15s',
        '&:focus-within': {
          borderColor: alpha(tokens.gold[400], 0.4),
          boxShadow: `0 0 0 3px ${alpha(tokens.gold[400], 0.08)}`,
        },
      }}>
        {/* Suggestions toggle */}
        <Tooltip title="Suggested prompts" placement="top">
          <IconButton
            size="small"
            onClick={() => setShowSuggestions((s) => !s)}
            sx={{
              color: showSuggestions ? tokens.gold[400] : tokens.text.muted,
              bgcolor: showSuggestions ? alpha(tokens.gold[400], 0.1) : 'transparent',
              borderRadius: '8px', flexShrink: 0, mb: 0.25,
            }}
          >
            <AutoAwesomeRounded sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>

        {/* Mic button */}
        {micSupported && (
          <Tooltip title={listening ? 'Stop listening' : 'Voice input'} placement="top">
            <IconButton
              size="small"
              onClick={listening ? stopListening : startListening}
              disabled={disabled}
              sx={{
                color: listening ? tokens.status.error : tokens.text.muted,
                bgcolor: listening ? alpha(tokens.status.error, 0.12) : 'transparent',
                borderRadius: '8px', flexShrink: 0, mb: 0.25,
                animation: listening ? 'pulse-mic 1.5s ease-in-out infinite' : 'none',
                '@keyframes pulse-mic': {
                  '0%, 100%': { boxShadow: `0 0 0 0 ${alpha(tokens.status.error, 0.4)}` },
                  '50%': { boxShadow: `0 0 0 8px ${alpha(tokens.status.error, 0)}` },
                },
              }}
            >
              {listening ? <MicOffRounded sx={{ fontSize: 18 }} /> : <MicRounded sx={{ fontSize: 18 }} />}
            </IconButton>
          </Tooltip>
        )}

        {/* Textarea */}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <TextareaAutosize
            ref={textareaRef}
            value={displayValue}
            onChange={(e) => { if (!listening) setValue(e.target.value) }}
            onKeyDown={handleKeyDown}
            onFocus={() => !value && setShowSuggestions(true)}
            placeholder={listening ? '🎙️ Listening…' : "Ask WISE anything, or say 'add a task to…'"}
            minRows={1}
            maxRows={6}
            disabled={disabled}
            style={{
              width: '100%',
              background: 'transparent',
              border: 'none',
              outline: 'none',
              resize: 'none',
              fontFamily: '"Geist", sans-serif',
              fontSize: '0.9rem',
              lineHeight: 1.6,
              color: tokens.text.primary,
              padding: '4px 0',
            }}
          />
        </Box>

        {/* Send/stop button */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
          {/* Hint */}
          {value && !streaming && (
            <Typography sx={{ fontSize: '0.68rem', color: tokens.text.muted, display: { xs: 'none', sm: 'block' } }}>
              ↵ send
            </Typography>
          )}

          <motion.div whileTap={{ scale: 0.9 }}>
            <IconButton
              onClick={handleSend}
              disabled={!canSend && !streaming}
              sx={{
                width: 36, height: 36, borderRadius: '10px',
                background: streaming
                  ? alpha(tokens.status.error, 0.15)
                  : canSend
                    ? `linear-gradient(135deg, ${tokens.gold[400]}, ${tokens.gold[300]})`
                    : tokens.bg.overlay,
                color: streaming
                  ? tokens.status.error
                  : canSend ? '#0D0D0D' : tokens.text.muted,
                transition: 'all 0.15s',
                '&:hover': {
                  background: streaming
                    ? alpha(tokens.status.error, 0.25)
                    : canSend
                      ? `linear-gradient(135deg, ${tokens.gold[300]}, ${tokens.gold[200]})`
                      : tokens.bg.overlay,
                },
                '&.Mui-disabled': { opacity: 0.4 },
              }}
            >
              {streaming
                ? <StopRounded sx={{ fontSize: 18 }} />
                : <SendRounded sx={{ fontSize: 17 }} />
              }
            </IconButton>
          </motion.div>
        </Box>
      </Box>

      {/* Shift+enter hint */}
      <Typography variant="caption" sx={{ display: 'block', textAlign: 'center', mt: 0.75, color: tokens.text.muted }}>
        {listening ? '🎙️ Listening — speak naturally, then press send' : 'Shift+Enter for new line · Click 🎤 to talk · WISE has access to your tasks, calendar & goals'}
      </Typography>
    </Box>
  )
}
