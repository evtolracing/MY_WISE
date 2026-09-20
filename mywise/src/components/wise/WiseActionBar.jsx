// src/components/wise/WiseActionBar.jsx
//
// The bar in the header is now the assistant, not a form.
//
// WHAT IT WAS. It posted to the `wise-actions` edge function in its
// `instruction` mode, which could return exactly one shape: lists of goals,
// tasks, milestones and events to tick and import. Three consequences, all of
// them things you would hit within a minute of using it:
//
//   * A question got nothing. "what's on my plate today" is not an
//     instruction to create items, so the function returned empty lists and
//     the bar said "WISE didn't generate any items for that instruction. Try
//     being more specific." There was no more specific.
//   * It could only touch four kinds of thing. No habits, no journal, no
//     memory, no rescheduling, no deleting, no looking anything up.
//   * Confirming wrote the rows FROM THE BROWSER — supabase.from('goals')
//     .insert(...) in useWiseActions. That is the only write path in the app
//     that skipped the metering in the edge function, so items created this
//     way were free and invisible to usage.
//
// WHAT IT IS. The same `useChat` the chat page runs on, pointed at the same
// `chat` edge function with all of its tools. Typing here and typing at
// /chat now reach the same assistant with the same abilities; the only
// difference is how much room the answer gets.
//
// THE CONVERSATION. One rolling thread, held for as long as the app is open.
// The Header this lives in is mounted once by AppShell and survives every
// route change, so the thread survives with it: ask on the dashboard, refine
// it on the goals page. A reload starts fresh, which is the right default for
// a one-line box — you do not want yesterday's half-finished exchange as
// context for "add milk to my list".

import { useState, useRef, useCallback, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  Box, InputBase, IconButton, alpha, Tooltip,
} from '@mui/material'
import { AutoAwesomeRounded, SendRounded, StopRounded } from '@mui/icons-material'
import { AnimatePresence } from 'framer-motion'
import { tokens } from '@/theme'
import { useChat } from '@/hooks/useChat'
import WiseAnswerCard from './WiseAnswerCard'

// Examples, and also a quiet statement of range: two of these are questions,
// which the old bar could not answer at all.
const PLACEHOLDER_PROMPTS = [
  'Ask anything, or tell WISE what to do…',
  "What's on my plate today?",
  'Add 5 health tasks for this week…',
  'Break my Work goals into tasks…',
  'How am I tracking against my goals?',
  'Move everything left today to tomorrow…',
]

export default function WiseActionBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const inputRef = useRef(null)
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const [cardOpen, setCardOpen] = useState(false)
  const [placeholderIdx] = useState(() => Math.floor(Math.random() * PLACEHOLDER_PROMPTS.length))

  const {
    messages, streaming, activeTools, conversationId,
    sendMessage, stopStreaming,
  } = useChat()

  // The last exchange is all the card shows. Everything before it is still in
  // the thread and still sent as context — it is just not worth the pixels in
  // a header.
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  // useChat writes the failure into the message's own content and flags the
  // status, so a failed turn must be shown as an error and NOT also as the
  // answer — otherwise the card prints the same sentence twice.
  const failed = lastAssistant?.status === 'error'

  const closeCard = useCallback(() => setCardOpen(false), [])

  // The header survives every route change, so without this the card stays
  // pinned under the bar on whatever page you navigate to next — and while
  // streaming it will not even close on a click, because click-away is
  // suppressed mid-answer.
  useEffect(() => { setCardOpen(false) }, [location.pathname])

  const handleSubmit = async (e) => {
    e?.preventDefault()
    const value = text.trim()
    if (!value || streaming) return
    setText('')
    // Opened only once the turn has actually started. sendMessage returns
    // false when it has not — an expired session, most often — and opening
    // regardless showed the PREVIOUS exchange as though it were the answer to
    // what had just been typed.
    const started = await sendMessage(value)
    if (started !== false) setCardOpen(true)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  // Hand the thread to the chat page rather than starting a new one there.
  // ChatPage consumes the id once and strips it from the URL, so a refresh
  // does not yank you back into this conversation forever.
  const openInChat = useCallback(() => {
    setCardOpen(false)
    navigate(conversationId ? `/chat?c=${conversationId}` : '/chat')
  }, [navigate, conversationId])

  return (
    // position: relative so the answer card can hang off the bar. The header
    // sets `display: contents` on the wrapper around this component, so this
    // Box is itself the flex child and carries the width constraints.
    <Box sx={{ position: 'relative', maxWidth: 560, width: '100%' }}>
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
          // Not disabled while streaming. You can type the next thing while
          // it answers, and the send button becomes Stop. Enter does nothing
          // until the turn ends — the text stays in the box, so nothing is
          // lost; a disabled field would have thrown away whatever you had
          // half typed when an answer took a while.
          fullWidth
          inputProps={{ 'aria-label': 'Ask WISE' }}
          sx={{
            fontSize: '0.84rem',
            color: tokens.text.primary,
            '& .MuiInputBase-input::placeholder': {
              color: tokens.text.muted,
              opacity: 0.7,
            },
          }}
        />

        {streaming ? (
          <Tooltip title="Stop" placement="top">
            <IconButton
              size="small"
              onClick={stopStreaming}
              aria-label="Stop WISE"
              sx={{
                color: tokens.text.secondary,
                '&:hover': { bgcolor: alpha(tokens.status.error, 0.1), color: tokens.status.error },
              }}
            >
              <StopRounded sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        ) : (
          <Tooltip title="Ask WISE" placement="top">
            <span>
              <IconButton
                type="submit"
                size="small"
                disabled={!text.trim()}
                aria-label="Send to WISE"
                sx={{
                  color: text.trim() ? tokens.gold[400] : tokens.text.muted,
                  '&:hover': { bgcolor: alpha(tokens.gold[400], 0.1) },
                }}
              >
                <SendRounded sx={{ fontSize: 16 }} />
              </IconButton>
            </span>
          </Tooltip>
        )}
      </Box>

      <AnimatePresence>
        {cardOpen && (lastAssistant || streaming) && (
          <WiseAnswerCard
            question={lastUser?.content}
            answer={failed ? null : lastAssistant?.content}
            streaming={streaming}
            error={failed ? lastAssistant.content : null}
            tools={activeTools}
            canOpenInChat={Boolean(conversationId)}
            onOpenInChat={openInChat}
            onClose={closeCard}
          />
        )}
      </AnimatePresence>
    </Box>
  )
}
