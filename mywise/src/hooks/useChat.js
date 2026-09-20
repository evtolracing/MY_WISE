import { useState, useCallback, useRef, useEffect } from 'react'
import { supabase, db } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '@/lib/toast'

// ─── Types ────────────────────────────────────────────────────────────────────
// Message roles: 'user' | 'assistant' | 'tool_result'
// Message status: 'sending' | 'streaming' | 'done' | 'error'

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

// ─── Build context object injected into WISE system prompt ───────────────────
async function buildContext(userId) {
  try {
    const [profileRes, tasksRes, eventsRes, goalsRes, memoriesRes] = await Promise.allSettled([
      db.profile.get(userId),
      supabase.from('tasks').select('id,title,status,priority,due_date,scheduled_at').neq('status','done').neq('status','cancelled').order('priority').limit(30),
      supabase.from('events').select('title,start_at,end_at').gte('start_at', new Date().toISOString()).order('start_at').limit(8),
      supabase.from('goals').select('title,progress,status').eq('status','active').limit(6),
      // The whole point of the Memory page, and it was missing.
      //
      // Until now this fetched four things and buildSystemPrompt destructured
      // the same four. Nothing anywhere put a memory in front of the model —
      // not this context, not a tool, not the prompt. Somebody could save "I
      // am allergic to shellfish" and WISE would suggest a seafood place that
      // afternoon.
      //
      // Ordered by the RPC: long-term first, then importance. Thirty is what
      // the prompt renders; the assistant has search_memory for the rest.
      supabase.rpc('recall_memories', { p_limit: 30 }),
    ])

    return {
      profile: profileRes.status === 'fulfilled' ? profileRes.value.data : null,
      tasks:   tasksRes.status   === 'fulfilled' ? tasksRes.value.data  : [],
      events:  eventsRes.status  === 'fulfilled' ? eventsRes.value.data : [],
      goals:   goalsRes.status   === 'fulfilled' ? goalsRes.value.data  : [],
      // allSettled throughout, so a database that has not run the memory
      // migration yet costs the memories and nothing else. Chat keeps working.
      memories: memoriesRes.status === 'fulfilled' ? (memoriesRes.value.data ?? []) : [],
    }
  } catch {
    return { profile: null, tasks: [], events: [], goals: [], memories: [] }
  }
}

// ─── Main useChat hook ────────────────────────────────────────────────────────
export function useChat(conversationId = null) {
  const queryClient       = useQueryClient()

  const [messages, setMessages]             = useState([])
  const [streaming, setStreaming]            = useState(false)
  const [activeTools, setActiveTools]        = useState([])
  const [currentConvId, setCurrentConvId]    = useState(conversationId)
  const [loading, setLoading]               = useState(false)
  const abortRef     = useRef(null)
  const messagesRef  = useRef(messages)      // avoid stale closure in sendMessage
  const toolsRef     = useRef([])            // track tools used during a single response

  // Keep messagesRef in sync without re-creating sendMessage
  useEffect(() => { messagesRef.current = messages }, [messages])

  // ── Load existing conversation messages ──────────────────────────────────
  const loadMessages = useCallback(async (convId) => {
    if (!convId) return
    setLoading(true)
    try {
      const { data, error } = await db.messages.list(convId)
      if (error) {
        console.error('[useChat] loadMessages error:', error)
        toast.error('Failed to load messages')
        return
      }
      setMessages(
        (data ?? []).map((m) => ({
          id:        m.id,
          role:      m.role,
          content:   m.content,
          createdAt: m.created_at,
          metadata:  m.metadata,
          status:    'done',
        }))
      )
    } catch (err) {
      console.error('[useChat] loadMessages exception:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!currentConvId) return
    loadMessages(currentConvId)
  }, [currentConvId, loadMessages])

  // ── Send message ──────────────────────────────────────────────────────────
  const sendMessage = useCallback(async (userText) => {
    if (!userText.trim() || streaming) return
    // Read latest auth directly from store to avoid stale closures
    const { user: u, session: s } = useAuthStore.getState()
    if (!u || !s) { toast.error('Please sign in first'); return }

    // Abort any existing stream
    abortRef.current?.abort()
    abortRef.current = new AbortController()

    const userMsgId      = makeId()
    const assistantMsgId = makeId()

    // Optimistically add user message + streaming placeholder
    setMessages((prev) => [
      ...prev,
      { id: userMsgId,      role: 'user',      content: userText, createdAt: new Date().toISOString(), status: 'done' },
      { id: assistantMsgId, role: 'assistant',  content: '',       createdAt: new Date().toISOString(), status: 'streaming' },
    ])

    setStreaming(true)
    setActiveTools([])
    toolsRef.current = []

    let convId = currentConvId

    try {
      // ── Ensure conversation exists ──────────────────────────────────────
      if (!convId) {
        const title = userText.slice(0, 60) + (userText.length > 60 ? '…' : '')
        const { data: conv, error: convErr } = await db.conversations.create({
          user_id: u.id,
          title,
          model: 'claude-opus-4-6',
        })
        if (convErr || !conv) throw new Error(convErr?.message ?? 'Failed to create conversation')
        convId = conv.id
        setCurrentConvId(convId)
        queryClient.invalidateQueries({ queryKey: ['conversations'] })
      }

      // ── Persist user message ────────────────────────────────────────────
      const { error: msgErr } = await db.messages.create({
        conversation_id: convId,
        user_id:         u.id,
        role:            'user',
        content:         userText,
      })
      if (msgErr) console.error('[useChat] save user msg error:', msgErr)

      // ── Build context + history ─────────────────────────────────────────
      const context = await buildContext(u.id)

      // Use ref to get current messages without stale closure
      const apiMessages = messagesRef.current
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .filter((m) => m.content?.trim())
        .map((m) => ({ role: m.role, content: m.content }))
      // The current message is already in messagesRef via the setMessages above,
      // but there may be a race. Ensure it's included:
      if (!apiMessages.length || apiMessages[apiMessages.length - 1].content !== userText) {
        apiMessages.push({ role: 'user', content: userText })
      }

      // ── Fresh auth token ────────────────────────────────────────────────
      const { data: { session: freshSession } } = await supabase.auth.getSession()
      const token = freshSession?.access_token || s.access_token

      // ── Call edge function ──────────────────────────────────────────────
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method:  'POST',
          headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify({ messages: apiMessages, context, conversationId: convId }),
          signal: abortRef.current.signal,
        }
      )

      if (!response.ok) {
        const body = await response.text().catch(() => '')
        throw new Error(`Edge function ${response.status}: ${body || response.statusText}`)
      }

      // ── Parse SSE stream ────────────────────────────────────────────────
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
                  m.id === assistantMsgId ? { ...m, content: fullText, status: 'streaming' } : m
                )
              )
              break

            case 'tool_start':
              toolsRef.current.push(event.name)
              setActiveTools((prev) => [...prev, { name: event.name, id: event.id, status: 'running' }])
              break

            case 'tool_result':
              setActiveTools((prev) =>
                prev.map((t) => t.name === event.name ? { ...t, status: 'done', result: event.result } : t)
              )
              if (event.name === 'create_task' || event.name === 'get_tasks' || event.name === 'update_task' || event.name === 'delete_task' || event.name === 'bulk_reschedule_tasks' || event.name === 'reschedule_all_tasks')
                queryClient.invalidateQueries({ queryKey: ['tasks'] })
              if (event.name === 'create_event' || event.name === 'get_events' || event.name === 'update_event' || event.name === 'delete_event')
                queryClient.invalidateQueries({ queryKey: ['events'] })
              if (event.name === 'create_journal_entry')
                queryClient.invalidateQueries({ queryKey: ['journal'] })
              if (event.name === 'create_goal' || event.name === 'get_goals' || event.name === 'create_milestone' || event.name === 'update_goal_progress')
                queryClient.invalidateQueries({ queryKey: ['goals'] })
              break

            case 'done':
              setMessages((prev) =>
                prev.map((m) => m.id === assistantMsgId ? { ...m, status: 'done' } : m)
              )
              break

            case 'error':
              throw new Error(event.message)
          }
        }
      }

      // ── Persist assistant reply (after stream completes) ────────────────
      if (fullText) {
        const { error: aErr } = await db.messages.create({
          conversation_id: convId,
          user_id:         u.id,
          role:            'assistant',
          content:         fullText,
          metadata:        { tools_used: toolsRef.current },
        })
        if (aErr) console.error('[useChat] save assistant msg error:', aErr)
      }
      await db.conversations.update(convId, { updated_at: new Date().toISOString() })
      queryClient.invalidateQueries({ queryKey: ['conversations'] })

    } catch (err) {
      if (err.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) => m.id === assistantMsgId ? { ...m, status: 'done' } : m)
        )
        return
      }

      console.error('[useChat] sendMessage error:', err)
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, content: `Something went wrong: ${err.message}. Please try again.`, status: 'error' }
            : m
        )
      )
      toast.error('WISE encountered an error')
    } finally {
      setStreaming(false)
      setActiveTools([])
    }
  }, [streaming, currentConvId, queryClient])

  // ── Stop generation ───────────────────────────────────────────────────────
  const stopStreaming = useCallback(() => {
    abortRef.current?.abort()
    setStreaming(false)
  }, [])

  // ── New conversation ──────────────────────────────────────────────────────
  const newConversation = useCallback(() => {
    abortRef.current?.abort()
    setMessages([])
    setCurrentConvId(null)
    setStreaming(false)
    setActiveTools([])
  }, [])

  // ── Load / switch conversation ────────────────────────────────────────────
  const loadConversation = useCallback((id) => {
    if (id === currentConvId) {
      // Re-load even if same id (user may want to refresh)
      loadMessages(id)
    } else {
      setMessages([])
      setCurrentConvId(id)
    }
  }, [currentConvId, loadMessages])

  return {
    messages,
    streaming,
    activeTools,
    loading,
    conversationId: currentConvId,
    sendMessage,
    stopStreaming,
    newConversation,
    loadConversation,
  }
}
