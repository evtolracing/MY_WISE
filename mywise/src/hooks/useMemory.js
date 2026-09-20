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
  const { user } = useAuthStore()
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

  // extractFromConversation lived here and was never called by anything.
  //
  // It asked the chat function for JSON in prose, parsed it with no try/catch,
  // and upserted with `onConflict: 'content'` — a constraint that does not
  // exist, since the unique key is (user_id, content). So it would have thrown
  // 42P10 on the first duplicate had anything ever run it.
  //
  // Its job is now the assistant's `save_memory` tool, which decides what is
  // worth keeping while it is reading the conversation rather than afterwards,
  // returns a validated tool call instead of hopeful JSON, and goes through
  // the `remember()` function so a repeat strengthens a memory rather than
  // erroring. Deleted rather than left in place: dead code that looks like a
  // working feature is what made this one hard to diagnose.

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
  }
}
