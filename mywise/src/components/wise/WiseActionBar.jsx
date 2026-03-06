import { useState, useRef } from 'react'
import {
  Box, InputBase, IconButton, CircularProgress, alpha, Tooltip,
} from '@mui/material'
import { AutoAwesomeRounded, SendRounded } from '@mui/icons-material'
import { AnimatePresence, motion } from 'framer-motion'
import { tokens } from '@/theme'
import { useWiseActions } from '@/hooks/useWiseActions'
import ActionReviewModal from './ActionReviewModal'

const PLACEHOLDER_PROMPTS = [
  'Create milestones for all my goals…',
  'Add 5 health-related tasks for this week…',
  'Break down my Work goals into tasks…',
  'Plan study sessions for my Learning goals…',
  'Create a morning routine with 6 daily tasks…',
]

export default function WiseActionBar() {
  const inputRef = useRef(null)
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const [placeholderIdx] = useState(() => Math.floor(Math.random() * PLACEHOLDER_PROMPTS.length))
  const { loading, result, runAction, confirmAction, reset } = useWiseActions()

  const handleSubmit = (e) => {
    e?.preventDefault()
    if (!text.trim() || loading) return
    runAction(text.trim())
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <>
      <Box
        component="form"
        onSubmit={handleSubmit}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 0.75,
          borderRadius: '12px',
          border: `1px solid ${focused ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`,
          background: focused ? alpha(tokens.gold[400], 0.03) : tokens.bg.overlay,
          transition: 'border-color 0.2s, background 0.2s, box-shadow 0.2s',
          boxShadow: focused ? `0 0 0 3px ${alpha(tokens.gold[400], 0.08)}` : 'none',
          maxWidth: 560,
          width: '100%',
        }}
      >
        <AutoAwesomeRounded
          sx={{
            fontSize: 16,
            color: focused || text ? tokens.gold[400] : tokens.text.muted,
            transition: 'color 0.2s',
            flexShrink: 0,
          }}
        />

        <InputBase
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={handleKeyDown}
          placeholder={PLACEHOLDER_PROMPTS[placeholderIdx]}
          disabled={loading}
          fullWidth
          sx={{
            fontSize: '0.84rem',
            color: tokens.text.primary,
            '& .MuiInputBase-input::placeholder': {
              color: tokens.text.muted,
              opacity: 0.7,
            },
          }}
        />

        <Tooltip title="Generate items with AI" placement="top">
          <span>
            <IconButton
              type="submit"
              size="small"
              disabled={!text.trim() || loading}
              sx={{
                color: text.trim() ? tokens.gold[400] : tokens.text.muted,
                '&:hover': { bgcolor: alpha(tokens.gold[400], 0.1) },
              }}
            >
              {loading
                ? <CircularProgress size={16} sx={{ color: tokens.gold[400] }} />
                : <SendRounded sx={{ fontSize: 16 }} />
              }
            </IconButton>
          </span>
        </Tooltip>
      </Box>

      <AnimatePresence>
        {result && (
          <ActionReviewModal
            result={result}
            onConfirm={(selections) => {
              confirmAction(selections)
              setText('')
            }}
            onClose={() => {
              reset()
              setText('')
            }}
          />
        )}
      </AnimatePresence>
    </>
  )
}
