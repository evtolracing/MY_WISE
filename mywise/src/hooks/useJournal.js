import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'

export const journalKeys = {
  all:    ['journal'],
  list:   (search) => ['journal', 'list', search],
  detail: (id)     => ['journal', 'detail', id],
}

export function useJournal(search = '') {
  const { user, session } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: journalKeys.list(search),
    queryFn: async () => {
      let q = supabase
        .from('journal_entries')
        .select('id, title, content, mood, tags, created_at, word_count, prompt_used')
        .order('created_at', { ascending: false })

      if (search) q = q.ilike('content', `%${search}%`)

      const { data, error } = await q.limit(50)
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 30_000,
  })

  // ── Create entry ────────────────────────────────────────────────────────
  const createEntry = useMutation({
    mutationFn: async (data) => {
      const wordCount = data.content?.trim().split(/\s+/).length ?? 0
      const { data: entry, error } = await supabase
        .from('journal_entries')
        .insert({
          user_id:     user.id,
          title:       data.title || null,
          content:     data.content,
          mood:        data.mood ?? null,
          tags:        data.tags ?? [],
          word_count:  wordCount,
          prompt_used: data.prompt ?? null,
        })
        .select()
        .single()
      if (error) throw error
      return entry
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: journalKeys.all })
      toast.success('Entry saved')
    },
    onError: (err) => toast.error(err.message),
  })

  // ── Update entry ────────────────────────────────────────────────────────
  const updateEntry = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      if (updates.content) updates.word_count = updates.content.trim().split(/\s+/).length
      const { data, error } = await supabase
        .from('journal_entries').update(updates).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: journalKeys.all }),
  })

  // ── Delete entry ────────────────────────────────────────────────────────
  const deleteEntry = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('journal_entries').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: journalKeys.all })
      toast.success('Entry deleted')
    },
  })

  // ── AI writing prompt ───────────────────────────────────────────────────
  const generatePrompt = async (theme = null) => {
    const { data: { session: freshSession } } = await supabase.auth.getSession()
    const token = freshSession?.access_token || session?.access_token
    if (!token) return null
    try {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            messages: [{
              role: 'user',
              content: `Give me one thoughtful, specific journal prompt for today${theme ? ` focused on: ${theme}` : ''}. Return ONLY the prompt as a single sentence, no preamble.`,
            }],
            context: {},
          }),
        }
      )
      const reader  = res.body.getReader()
      const decoder = new TextDecoder()
      let   text    = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        for (const line of decoder.decode(value, { stream: true }).split('\n')) {
          if (!line.startsWith('data: ')) continue
          try {
            const ev = JSON.parse(line.slice(6))
            if (ev.type === 'text') text += ev.delta
          } catch {
            // A keep-alive or partial SSE chunk; nothing to parse yet.
          }
        }
      }
      return text.replace(/^["']|["']$/g, '').trim()
    } catch {
      return null
    }
  }

  return {
    entries:       query.data ?? [],
    isLoading:     query.isLoading,
    createEntry:   createEntry.mutate,
    updateEntry:   updateEntry.mutate,
    deleteEntry:   deleteEntry.mutate,
    generatePrompt,
  }
}
