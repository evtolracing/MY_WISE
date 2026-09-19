import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { addDays } from 'date-fns'

export const memoryKeys = {
  all:   ['memories'],
  list:  (term) => ['memories', 'list', term],
}

const SHORT_TERM_TTL_DAYS = 7

// A ceiling, not a pagination scheme. The memory list is ordered by term then
// importance, so the 500 that come back are the 500 that matter most; the
// alternative was an unbounded select that grows for the life of the account.
const MEMORY_PAGE_SIZE = 500

export const CATEGORIES = ['identity','goal','preference','relationship','context','health','work']
export const CATEGORY_META = {
  identity:     { label: 'Who I am',    color: '#D4AF37', emoji: '👤' },
  goal:         { label: 'My goals',    color: '#4CAF82', emoji: '🎯' },
  preference:   { label: 'Preferences', color: '#5BC4E8', emoji: '⚙️' },
  relationship: { label: 'People',      color: '#9B8EFF', emoji: '👥' },
  context:      { label: 'Context',     color: '#FF8C42', emoji: '🌍' },
  health:       { label: 'Health',      color: '#69F0AE', emoji: '💪' },
  work:         { label: 'Work',        color: '#F5A623', emoji: '💼' },
}

export const TERM_META = {
  short: {
    label:   'Short-term',
    desc:    `Fades in ${SHORT_TERM_TTL_DAYS} days unless promoted.`,
    color:   '#5BC4E8',
    emoji:   '⏱️',
  },
  long: {
    label:   'Long-term',
    desc:    'Persists permanently. Core facts WISE always knows.',
    color:   '#D4AF37',
    emoji:   '🧠',
  },
}

export function inferTerm(category, importance) {
  if (['identity', 'relationship', 'preference'].includes(category)) return 'long'
  if (importance >= 7) return 'long'
  if (category === 'context') return 'short'
  return 'long'
}

export function useMemory() {
  const { user, session } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: memoryKeys.list('all'),
    queryFn: async () => {
      const nowIso = new Date().toISOString()
      const { data, error } = await supabase
        .from('wise_memories')
        .select('*')
        .eq('confirmed', true)
        // Expired rows are dropped by the database rather than downloaded and
        // then thrown away here. `or` is needed because a null expires_at
        // means "never expires" and a plain gt() would exclude those rows.
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('memory_term')
        .order('importance', { ascending: false })
        .order('last_accessed', { ascending: false })
        .limit(MEMORY_PAGE_SIZE)
      if (error) throw error
      // Belt and braces: the clock moves between the request and the render,
      // and a row can expire in that gap.
      const now = new Date()
      return (data ?? []).filter((m) => !m.expires_at || new Date(m.expires_at) > now)
    },
    enabled: !!user,
    staleTime: 60_000,
    // Was 5 minutes, on a select('*') with no limit. Memories are written by
    // the assistant during a conversation, so they do change under you — but
    // the mutations in this hook already invalidate the key, so the poll only
    // catches writes made in another tab or by a background agent. Fifteen
    // minutes is often enough for that, and refetchIntervalInBackground stays
    // off by default so a backgrounded tab stops asking entirely.
    refetchInterval: 15 * 60_000,
  })

  const addMemory = useMutation({
    mutationFn: async ({ content, category = 'context', importance = 5, memory_term = null }) => {
      const term = memory_term ?? inferTerm(category, importance)
      const expires_at = term === 'short' ? addDays(new Date(), SHORT_TERM_TTL_DAYS).toISOString() : null
      const { data, error } = await supabase
        .from('wise_memories')
        .insert({ user_id: user.id, content, category, importance, memory_term: term, expires_at, source_type: 'manual' })
        .select().single()
      if (error) throw error
      return data
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: memoryKeys.all })
      toast.success(`${TERM_META[data.memory_term].emoji} ${TERM_META[data.memory_term].label} memory saved`)
    },
    onError: (err) => toast.error(err.message),
  })

  const promoteMemory = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('wise_memories')
        .update({ memory_term: 'long', expires_at: null }).eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => {
      qc.setQueryData(memoryKeys.list('all'), (old = []) =>
        old.map((m) => m.id === id ? { ...m, memory_term: 'long', expires_at: null } : m))
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: memoryKeys.all }); toast.success('🧠 Promoted to long-term') },
  })

  const demoteMemory = useMutation({
    mutationFn: async (id) => {
      const expires_at = addDays(new Date(), SHORT_TERM_TTL_DAYS).toISOString()
      const { error } = await supabase.from('wise_memories')
        .update({ memory_term: 'short', expires_at }).eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => {
      const expires_at = addDays(new Date(), SHORT_TERM_TTL_DAYS).toISOString()
      qc.setQueryData(memoryKeys.list('all'), (old = []) =>
        old.map((m) => m.id === id ? { ...m, memory_term: 'short', expires_at } : m))
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: memoryKeys.all }); toast.success('⏱️ Moved to short-term') },
  })

  const deleteMemory = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('wise_memories').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => {
      qc.setQueryData(memoryKeys.list('all'), (old = []) => old.filter((m) => m.id !== id))
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: memoryKeys.all }),
  })

  const updateImportance = useMutation({
    mutationFn: async ({ id, importance }) => {
      const { error } = await supabase.from('wise_memories').update({ importance }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: memoryKeys.all }),
  })

  const extractFromConversation = async (conversationText) => {
    const { data: { session: freshSession } } = await supabase.auth.getSession()
    const token = freshSession?.access_token ?? session?.access_token
    if (!token) return 0
    try {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            messages: [{
              role: 'user',
              content: `Extract important facts about the user from this conversation.

Classify each as:
- "short": temporary context (today's mood, current situation, something happening this week, recent event)
- "long": persistent fact (identity, values, goals, relationships, job, health conditions, strong preferences)

Return ONLY JSON: [{ "content": "...", "category": "identity|goal|preference|relationship|context|health|work", "importance": 1-10, "memory_term": "short|long" }]

Return [] if nothing worth remembering.

Conversation:
${conversationText.slice(0, 3000)}`,
            }],
            context: {},
          }),
        }
      )
      let full = ''
      const reader = res.body.getReader(); const decoder = new TextDecoder()
      while (true) {
        const { done, value } = await reader.read(); if (done) break
        for (const line of decoder.decode(value, { stream: true }).split('\n')) {
          if (!line.startsWith('data: ')) continue
          try { const ev = JSON.parse(line.slice(6)); if (ev.type === 'text') full += ev.delta } catch {
            // A keep-alive or partial SSE chunk; nothing to parse yet.
          }
        }
      }
      const memories = JSON.parse(full.replace(/```json|```/g, '').trim())
      if (memories.length) {
        await Promise.all(memories.map((m) => {
          const expires_at = m.memory_term === 'short' ? addDays(new Date(), SHORT_TERM_TTL_DAYS).toISOString() : null
          return supabase.from('wise_memories').upsert(
            { user_id: user.id, content: m.content, category: m.category, importance: m.importance,
              memory_term: m.memory_term ?? 'long', expires_at, source_type: 'chat', confirmed: true },
            { onConflict: 'content' }
          )
        }))
        qc.invalidateQueries({ queryKey: memoryKeys.all })
      }
      return memories.length
    } catch (err) { console.error('Memory extraction failed:', err); return 0 }
  }

  const memories  = query.data ?? []
  const shortTerm = memories.filter((m) => m.memory_term === 'short')
  const longTerm  = memories.filter((m) => m.memory_term === 'long')
  const byCategory = CATEGORIES.reduce((acc, cat) => {
    acc[cat] = memories.filter((m) => m.category === cat); return acc
  }, {})

  return {
    memories, shortTerm, longTerm, byCategory,
    isLoading: query.isLoading,
    addMemory: addMemory.mutate,
    deleteMemory: deleteMemory.mutate,
    promoteMemory: promoteMemory.mutate,
    demoteMemory: demoteMemory.mutate,
    updateImportance: updateImportance.mutate,
    extractFromConversation,
  }
}
