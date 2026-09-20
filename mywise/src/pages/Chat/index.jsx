import { useRef, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Box, Typography, IconButton, Tooltip, useMediaQuery } from '@mui/material'
import { MenuOpenRounded, MenuRounded, ContentCopyRounded } from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import * as ScrollArea from '@radix-ui/react-scroll-area'
import { tokens } from '@/theme'
import { useChat } from '@/hooks/useChat'
import MessageBubble from '@/components/chat/MessageBubble'
import ChatInput from '@/components/chat/ChatInput'
import ChatWelcome from '@/components/chat/ChatWelcome'
import ConversationSidebar from '@/components/chat/ConversationSidebar'
import { AgentPulse } from '@/components/common/SpringAnimations'

export default function ChatPage() {
  const isMobile = useMediaQuery('(max-width:768px)')
  const [sidebarOpen, setSidebarOpen] = useState(!isMobile)
  const bottomRef = useRef(null)

  // ── Handing a conversation over from the header bar ──────────────────────
  //
  // "Open in chat" on the header bar's answer card navigates to /chat?c=<id>
  // so the thread you started up there continues here instead of restarting.
  //
  // The id is consumed ONCE and then stripped from the URL, which matters for
  // two reasons: picking a different conversation in the sidebar would
  // otherwise leave a stale ?c= in the address bar pointing at a conversation
  // you are no longer in, and a refresh would drag you back into the handed-
  // over thread forever. replace: true keeps it out of the back stack too, so
  // Back goes where you came from rather than re-opening the same thread.
  const [searchParams, setSearchParams] = useSearchParams()
  const handedOver = searchParams.get('c')
  const [initialConvId] = useState(handedOver)
  // Which handoff has been dealt with. A ref rather than the mount-time id,
  // because the same conversation can be handed over more than once: open A
  // from the bar, start a new conversation here, ask a follow-up in the bar
  // (still thread A) and hand it over again. Comparing against the mount
  // value said "already loaded" and silently dropped it, leaving the user in
  // the empty conversation with no way back but a reload.
  const consumedRef = useRef(null)

  const {
    messages, streaming, activeTools, loading,
    conversationId, sendMessage, stopStreaming,
    newConversation, loadConversation,
  } = useChat(initialConvId)

  // Held in a ref because loadConversation is rebuilt whenever the active
  // conversation changes; as a dependency it would re-run this effect after
  // the load it just did.
  const loadRef = useRef(loadConversation)
  useEffect(() => { loadRef.current = loadConversation })

  useEffect(() => {
    // Cleared as soon as the parameter is gone, so handing the SAME
    // conversation over again later is honoured rather than treated as the
    // one already dealt with.
    if (!handedOver) { consumedRef.current = null; return }
    if (consumedRef.current === handedOver) return
    consumedRef.current = handedOver

    // On a fresh mount useChat already opened this id, so loading it again
    // would be a wasted round trip. Every other case needs the explicit load:
    // being handed a thread while ALREADY on /chat does not change the path,
    // so nothing remounts.
    const alreadyOpen = handedOver === initialConvId && handedOver === conversationId
    if (!alreadyOpen) loadRef.current(handedOver)
    setSearchParams({}, { replace: true })
  }, [handedOver, initialConvId, conversationId, setSearchParams])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, streaming])

  return (
    <Box sx={{ display: 'flex', height: '100%', overflow: 'hidden' }}>

      {/* Sidebar */}
      <AnimatePresence>
        {sidebarOpen && (
          <motion.div
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 260, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
            style={{ overflow: 'hidden', flexShrink: 0 }}
          >
            <ConversationSidebar
              activeId={conversationId}
              onSelect={loadConversation}
              onNew={newConversation}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Chat area */}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>

        {/* Header */}
        <Box sx={{
          px: 2.5, py: 1.5, flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderBottom: `1px solid ${tokens.border.subtle}`,
          background: `${tokens.bg.surface}CC`, backdropFilter: 'blur(12px)',
        }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <IconButton size="small" onClick={() => setSidebarOpen((s) => !s)}>
              {sidebarOpen
                ? <MenuOpenRounded sx={{ fontSize: 18, color: tokens.text.muted }} />
                : <MenuRounded     sx={{ fontSize: 18, color: tokens.text.muted }} />
              }
            </IconButton>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <AgentPulse status={streaming ? 'running' : 'idle'} size={8} />
              <Typography sx={{ fontSize: '0.88rem', fontWeight: 600, color: tokens.text.primary }}>
                WISE Chat
              </Typography>
              {streaming && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <Typography sx={{ fontSize: '0.72rem', color: tokens.sage[400] }}>
                    thinking…
                  </Typography>
                </motion.div>
              )}
            </Box>
          </Box>
          <Tooltip title="New conversation">
            <IconButton size="small" onClick={newConversation}>
              <ContentCopyRounded sx={{ fontSize: 16, color: tokens.text.muted }} />
            </IconButton>
          </Tooltip>
        </Box>

        {/* Messages */}
        <Box sx={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
          <ScrollArea.Root style={{ height: '100%' }}>
            <ScrollArea.Viewport style={{ height: '100%' }}>
              {messages.length === 0 && !loading ? (
                <ChatWelcome onPrompt={sendMessage} />
              ) : (
                <Box sx={{ px: { xs: 2, md: 4 }, py: 3, maxWidth: 800, mx: 'auto', width: '100%' }}>
                  <AnimatePresence initial={false}>
                    {messages.map((msg, i) => (
                      <MessageBubble
                        key={msg.id}
                        message={msg}
                        tools={
                          msg.role === 'assistant' && i === messages.length - 1 && streaming
                            ? activeTools : []
                        }
                      />
                    ))}
                  </AnimatePresence>
                  <div ref={bottomRef} />
                </Box>
              )}
            </ScrollArea.Viewport>
            <ScrollArea.Scrollbar orientation="vertical" style={{ width: 4 }}>
              <ScrollArea.Thumb style={{ background: tokens.border.strong, borderRadius: 2 }} />
            </ScrollArea.Scrollbar>
          </ScrollArea.Root>
          <Box sx={{
            position: 'absolute', top: 0, left: 0, right: 0, height: 32,
            pointerEvents: 'none',
            background: `linear-gradient(to bottom, ${tokens.bg.base}, transparent)`,
          }} />
        </Box>

        {/* Input */}
        <Box sx={{
          px: { xs: 2, md: 4 }, py: 2.5, flexShrink: 0,
          borderTop: `1px solid ${tokens.border.subtle}`,
          background: `${tokens.bg.base}CC`, backdropFilter: 'blur(12px)',
        }}>
          <Box sx={{ maxWidth: 800, mx: 'auto' }}>
            <ChatInput
              onSend={sendMessage}
              onStop={stopStreaming}
              streaming={streaming}
              disabled={loading}
            />
          </Box>
        </Box>

      </Box>
    </Box>
  )
}
