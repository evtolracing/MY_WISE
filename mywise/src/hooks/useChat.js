import { useState, useCallback, useRef, useEffect } from 'react'
import { supabase, db } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '@/components/common/WiseToaster'

// ─── Types ────────────────────────────────────────────────────────────────────
// Message roles: 'user' | 'assistant' | 'tool_result'
// Message status: 'sending' | 'streaming' | 'done' | 'error'

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

// ─── Build context object injected into WISE system prompt ───────────────────
async function buildContext(userId) {
  try {
    const [profileRes, tasksRes, eventsRes, goalsRes] = await Promise.allSettled([
      db.profile.get(userId),
      supabase.from('tasks').select('title,status,priority,due_date').neq('status','done').order('priority').limit(15),
      supabase.from('events').select('title,start_at,end_at').gte('start_at', new Date().toISOString()).order('start_at').limit(8),
      supabase.from('goals').select('title,progress,status').eq('status','active').limit(6),
    ])

    return {
      profile: profileRes.status === 'fulfilled' ? profileRes.value.data : null,
      tasks:   tasksRes.status   === 'fulfilled' ? tasksRes.value.data  : [],
      events:  eventsRes.status  === 'fulfilled' ? eventsRes.value.data : [],
      goals:   goalsRes.status   === 'fulfilled' ? goalsRes.value.data  : [],
    }
  } catch {
    return { profile: null, tasks: [], events: [], goals: [] }
  }
}

// ─── Main useChat hook ────────────────────────────────────────────────────────
export function useChat(conversationId = null) {
  const { user, session } = useAuthStore()
  const queryClient       = useQueryClient()

  const [messages, setMessages]             = useState([])
  const [streaming, setStreaming]           = useState(false)
  const [activeTools, setActiveTools]       = useState([])  // tools currently running
  const [currentConvId, setCurrentConvId]   = useState(conversationId)
  const [loading, setLoading]               = useState(false)
  const abortRef = useRef(null)

  // ── Load existing conversation messages ──────────────────────────────────
  useEffect(() => {
    if (!currentConvId) return
    loadMessages(currentConvId)
  }, [currentConvId])

  const loadMessages = useCallback(async (convId) => {
    setLoading(true)
    try {
      const { data } = await db.messages.list(convId)
      if (data) {
        setMessages(data.map((m) => ({
          id:        m.id,
          role:      m.role,
          content:   m.content,
          createdAt: m.created_at,
          metadata:  m.metadata,
          status:    'done',
        })))
      }
    } finally {
      setLoading(false)
    }
  }, [])

  // ── Create or get conversation ────────────────────────────────────────────
  const ensureConversation = useCallback(async (firstMessage) => {
    if (currentConvId) return currentConvId

    // Auto-title from first message (truncated)
    const title = firstMessage.slice(0, 60) + (firstMessage.length > 60 ? '…' : '')

    const { data } = await db.conversations.create({
      user_id: user.id,
      title,
      model: 'claude-opus-4-6',
    })

    if (data) {
      setCurrentConvId(data.id)
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      return data.id
    }
    return null
  }, [currentConvId, queryClient])

  // ── Save message to Supabase ──────────────────────────────────────────────
  const saveMessage = useCallback(async (convId, role, content, metadata = {}) => {
    if (!convId || !user) return null
    const { data } = await db.messages.create({
      conversation_id: convId,
      user_id:         user.id,
      role,
      content,
      metadata,
    })
    return data
  }, [user])

  // ── Send message ──────────────────────────────────────────────────────────
  const sendMessage = useCallback(async (userText) => {
    if (!userText.trim() || streaming || !user || !session) return

    // Abort any existing stream
    abortRef.current?.abort()
    abortRef.current = new AbortController()

    const userMsgId = makeId()

    // Optimistically add user message
    setMessages((prev) => [
      ...prev,
      {
        id:        userMsgId,
        role:      'user',
        content:   userText,
        createdAt: new Date().toISOString(),
        status:    'done',
      },
    ])

    // Add streaming placeholder for assistant
    const assistantMsgId = makeId()
    setMessages((prev) => [
      ...prev,
      {
        id:        assistantMsgId,
        role:      'assistant',
        content:   '',
        createdAt: new Date().toISOString(),
        status:    'streaming',
      },
    ])

    setStreaming(true)
    setActiveTools([])

    try {
      // Ensure conversation exists
      const convId = await ensureConversation(userText)

      // Persist user message
      await saveMessage(convId, 'user', userText)

      // Build context for WISE
      const context = await buildContext(user.id)

      // Build message history for API (only role + content)
      const apiMessages = messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .filter((m) => m.content?.trim())
        .map((m) => ({ role: m.role, content: m.content }))
        .concat([{ role: 'user', content: userText }])

      // Ensure we have a fresh access token
      const { data: { session: freshSession } } = await supabase.auth.getSession()
      const token = freshSession?.access_token || session?.access_token

      // Call edge function with SSE streaming
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages:       apiMessages,
            context,
            conversationId: convId,
          }),
          signal: abortRef.current.signal,
        }
      )

      if (!response.ok) {
        throw new Error(`Edge function error: ${response.status}`)
      }

      // ── Parse SSE stream ─────────────────────────────────────────────────
      const reader   = response.body.getReader()
      const decoder  = new TextDecoder()
      let   buffer   = ''
      let   fullText = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const raw = line.slice(6).trim()
          if (!raw) continue

          let event
          try { event = JSON.parse(raw) } catch { continue }

          switch (event.type) {
            case 'text':
              fullText += event.delta
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: fullText, status: 'streaming' }
                    : m
                )
              )
              break

            case 'tool_start':
              setActiveTools((prev) => [...prev, { name: event.name, id: event.id, status: 'running' }])
              break

            case 'tool_result':
              setActiveTools((prev) =>
                prev.map((t) =>
                  t.name === event.name ? { ...t, status: 'done', result: event.result } : t
                )
              )
              // Invalidate relevant queries so UI updates
              if (event.name === 'create_task' || event.name === 'get_tasks') {
                queryClient.invalidateQueries({ queryKey: ['tasks'] })
              }
              if (event.name === 'create_event' || event.name === 'get_events') {
                queryClient.invalidateQueries({ queryKey: ['events'] })
              }
              if (event.name === 'create_journal_entry') {
                queryClient.invalidateQueries({ queryKey: ['journal'] })
              }
              break

            case 'done':
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, status: 'done' }
                    : m
                )
              )
              // Persist final assistant message
              await saveMessage(convId, 'assistant', fullText, {
                tools_used: activeTools.map((t) => t.name),
              })
              // Update conversation timestamp
              await db.conversations.update(convId, { updated_at: new Date().toISOString() })
              queryClient.invalidateQueries({ queryKey: ['conversations'] })
              break

            case 'error':
              throw new Error(event.message)
          }
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        // User cancelled — clean up streaming message
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, status: 'done' } : m
          )
        )
        return
      }

      console.error('Chat error:', err)
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: `Something went wrong: ${err.message}. Please try again.`,
                status:  'error',
              }
            : m
        )
      )
      toast.error('WISE encountered an error')
    } finally {
      setStreaming(false)
      setActiveTools([])
    }
  }, [streaming, user, session, messages, ensureConversation, saveMessage, queryClient])

  // ── Stop generation ───────────────────────────────────────────────────────
  const stopStreaming = useCallback(() => {
    abortRef.current?.abort()
    setStreaming(false)
  }, [])

  // ── Clear / new conversation ──────────────────────────────────────────────
  const newConversation = useCallback(() => {
    abortRef.current?.abort()
    setMessages([])
    setCurrentConvId(null)
    setStreaming(false)
    setActiveTools([])
  }, [])

  return {
    messages,
    streaming,
    activeTools,
    loading,
    conversationId: currentConvId,
    sendMessage,
    stopStreaming,
    newConversation,
    loadConversation: (id) => { setCurrentConvId(id); setMessages([]) },
  }
}
