import { useRef, useEffect, useState } from 'react'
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

  const {
    messages, streaming, activeTools, loading,
    conversationId, sendMessage, stopStreaming,
    newConversation, loadConversation,
  } = useChat()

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
