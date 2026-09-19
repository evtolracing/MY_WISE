// src/hooks/usePractice.js
//
// Prayer, rhythm, stillness, lectio, highlights, daily bread, memorisation,
// read-throughs and sharing.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'

const key = (name, userId) => [name, userId]

/**
 * Today, as the person's calendar has it.
 *
 * NOT toISOString().slice(0,10) — that is the UTC date, so a user at UTC+10
 * sees their review queue and prayer ticks roll over mid-morning, and a user
 * at UTC-5 sees them roll over before midnight. Both read as the app being
 * confused about what day it is.
 */
export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// ─── Prayer ───────────────────────────────────────────────────────────────────

export function usePrayers() {
  const { user } = useAuthStore()

  return useQuery({
    queryKey: key('prayers', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('prayer_requests')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
  })
}

export function usePrayerActions() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['prayers'] })
    qc.invalidateQueries({ queryKey: ['rhythm'] })
  }

  const create = useMutation({
    mutationFn: async (fields) => {
      const { data, error } = await supabase
        .from('prayer_requests')
        .insert({ ...fields, user_id: user.id })
        .select().single()
      if (error) throw error
      return data
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const update = useMutation({
    mutationFn: async ({ id, ...patch }) => {
      const { error } = await supabase.from('prayer_requests').update(patch).eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const answer = useMutation({
    mutationFn: async ({ id, note }) => {
      const { error } = await supabase
        .from('prayer_requests')
        .update({ status: 'answered', answered_note: note ?? null, answered_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      invalidate()
      toast.success('Marked answered. It stays in your history.')
    },
    onError: (e) => toast.error(e.message),
  })

  const markPrayed = useMutation({
    mutationFn: async (id) => {
      const { data, error } = await supabase.rpc('mark_prayed', { target: id })
      if (error) throw error
      return data?.[0] ?? null
    },
    onSuccess: (res) => {
      invalidate()
      // Silent when it did not count — a toast saying "already counted today"
      // turns a small kindness into a correction.
      if (res?.counted) supabase.rpc('log_rhythm', { kind: 'prayer' }).then(() => {})
    },
    onError: (e) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('prayer_requests').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  return { create, update, answer, markPrayed, remove }
}

// ─── Rhythm ───────────────────────────────────────────────────────────────────

export function useRhythm() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const settings = useQuery({
    queryKey: key('rhythm-settings', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('rhythm_settings').select('*').maybeSingle()
      if (error) throw error
      return data
    },
  })

  const calendar = useQuery({
    queryKey: key('rhythm', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rhythm_calendar', { days_back: 120 })
      if (error) throw error
      return data ?? []
    },
  })

  const save = useMutation({
    mutationFn: async (patch) => {
      const { error } = await supabase
        .from('rhythm_settings')
        .upsert({
          user_id: user.id,
          // The browser knows the zone; asking would be a question with an
          // obvious answer.
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...patch,
        }, { onConflict: 'user_id' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rhythm-settings'] }),
    onError: (e) => toast.error(e.message),
  })

  const log = useMutation({
    mutationFn: async ({ kind, minutes = 0 }) => {
      const { error } = await supabase.rpc('log_rhythm', {
        kind, on_day: null, add_minutes: minutes,
      })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rhythm'] }),
  })

  return { settings, calendar, save, log }
}

// ─── Daily bread ──────────────────────────────────────────────────────────────

export function useDailyBread() {
  const { user } = useAuthStore()

  return useQuery({
    queryKey: key('daily-bread', user?.id),
    enabled: Boolean(user?.id),
    // It is the same all day by design, so there is nothing to refetch for.
    staleTime: 1000 * 60 * 60,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_daily_bread', { for_day: null })
      if (error) throw error
      // No rows means an empty library, which is a state to invite into rather
      // than an error to report.
      return data?.[0] ?? null
    },
  })
}

// ─── Highlights and collections ───────────────────────────────────────────────

export function useHighlights() {
  const { user } = useAuthStore()

  return useQuery({
    queryKey: key('highlights', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('highlights').select('*').order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
  })
}

export function useHighlightActions() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['highlights'] })
    qc.invalidateQueries({ queryKey: ['memory-cards'] })
  }

  const save = useMutation({
    mutationFn: async ({ chunk_id, reference, content, source_title, note, colour }) => {
      const row = {
        user_id: user.id, chunk_id: chunk_id ?? null,
        reference: reference ?? null, content,
        source_title: source_title ?? null,
        note: note ?? null, colour: colour ?? 'gold',
      }

      // NOT an upsert.
      //
      // The unique index is PARTIAL — `(user_id, chunk_id) WHERE chunk_id IS
      // NOT NULL` — and Postgres requires the index predicate in the ON
      // CONFLICT clause to infer a partial index. PostgREST can only send the
      // column list, so `.upsert({ onConflict: 'user_id,chunk_id' })` fails
      // outright with "no unique or exclusion constraint matching the ON
      // CONFLICT specification". Every bookmark button in the feature goes
      // through this one call, so it failed everywhere.
      //
      // Look first, then insert or update. One extra round trip, and it works.
      if (chunk_id) {
        const { data: existing } = await supabase
          .from('highlights').select('id')
          .eq('chunk_id', chunk_id).maybeSingle()

        if (existing) {
          const { data, error } = await supabase
            .from('highlights').update(row).eq('id', existing.id).select().single()
          if (error) throw error
          return data
        }
      }

      const { data, error } = await supabase.from('highlights').insert(row).select().single()
      if (error) throw error
      return data
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('highlights').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  /** Promote a highlight into the memorisation queue. */
  const memorise = useMutation({
    mutationFn: async (highlight) => {
      const { error } = await supabase.from('memory_cards').insert({
        user_id: user.id,
        highlight_id: highlight.id,
        reference: highlight.reference ?? 'untitled passage',
        content: highlight.content,
        source_title: highlight.source_title ?? null,
      })
      // Already in the queue is not a failure worth interrupting anyone for.
      if (error && !String(error.message).includes('duplicate')) throw error
    },
    onSuccess: () => {
      invalidate()
      toast.success('Added to your review queue.')
    },
    onError: (e) => toast.error(e.message),
  })

  return { save, remove, memorise }
}

export function useCollections() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: key('collections', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('collections')
        .select('*, collection_items(highlight_id, position)')
        .order('created_at')
      if (error) throw error
      return data ?? []
    },
  })

  const create = useMutation({
    mutationFn: async ({ name, description, icon }) => {
      const { data, error } = await supabase
        .from('collections')
        .insert({ user_id: user.id, name, description: description ?? null, icon: icon ?? '✦' })
        .select().single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collections'] }),
    onError: (e) => toast.error(e.message),
  })

  const addItem = useMutation({
    mutationFn: async ({ collectionId, highlightId }) => {
      const { error } = await supabase
        .from('collection_items')
        .upsert({ collection_id: collectionId, highlight_id: highlightId })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collections'] }),
    onError: (e) => toast.error(e.message),
  })

  const removeItem = useMutation({
    mutationFn: async ({ collectionId, highlightId }) => {
      const { error } = await supabase
        .from('collection_items').delete()
        .eq('collection_id', collectionId).eq('highlight_id', highlightId)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collections'] }),
    onError: (e) => toast.error(e.message),
  })

  return { ...query, create, addItem, removeItem }
}

// ─── Memorisation ─────────────────────────────────────────────────────────────

export function useMemoryCards() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: key('memory-cards', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('memory_cards').select('*').order('due_on')
      if (error) throw error
      return data ?? []
    },
  })

  const review = useMutation({
    mutationFn: async ({ id, grade }) => {
      const { data, error } = await supabase.rpc('review_card', { target: id, grade })
      if (error) throw error
      return data?.[0] ?? null
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['memory-cards'] })
      qc.invalidateQueries({ queryKey: ['rhythm'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('memory_cards').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['memory-cards'] }),
    onError: (e) => toast.error(e.message),
  })

  const cards = query.data ?? []
  const today = localDate()

  return {
    ...query,
    cards,
    due: cards.filter((c) => c.due_on <= today),
    review,
    remove,
  }
}

// ─── Read-throughs ────────────────────────────────────────────────────────────

export function useReadThroughs() {
  const { user } = useAuthStore()
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['read-throughs'] })

  const query = useQuery({
    queryKey: key('read-throughs', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('read_throughs')
        .select('*, read_through_days(*)')
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []).map((r) => ({
        ...r,
        read_through_days: [...(r.read_through_days ?? [])].sort((a, b) => a.day - b.day),
      }))
    },
  })

  const create = useMutation({
    mutationFn: async ({ sourceId, days, book, title }) => {
      const { data, error } = await supabase.rpc('create_read_through', {
        target_source: sourceId, days,
        only_book: book ?? null, plan_title: title ?? null,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => { invalidate(); toast.success('Plan created.') },
    onError: (e) => toast.error(e.message),
  })

  /**
   * Load the passages for one day.
   *
   * Goes through read_through_passages() rather than querying chunks by
   * ordinal range directly. The range alone is wrong for a single-book plan:
   * the selected ordinals are sparse, so a range built from them both serves
   * passages from OTHER books that fall inside it and drops ones that fall
   * between days. The function applies the same book filter the plan was
   * built with, and caps the result so a seven-day whole-Bible plan cannot
   * return four thousand passages into one dialog.
   */
  const readDay = async (dayId) => {
    const { data, error } = await supabase.rpc('read_through_passages', {
      target_day: dayId,
    })
    if (error) throw error
    return (data ?? []).map((r) => ({
      id: r.chunk_id, ordinal: r.ordinal, reference: r.reference, content: r.content,
    }))
  }

  const markRead = useMutation({
    mutationFn: async ({ dayId, readThroughId, day, totalDays }) => {
      const { error } = await supabase
        .from('read_through_days')
        .update({ status: 'read', read_at: new Date().toISOString() })
        .eq('id', dayId)
      if (error) throw error

      const done = day >= totalDays
      await supabase.from('read_throughs').update({
        current_day: Math.min(day + 1, totalDays),
        ...(done ? { status: 'completed', completed_at: new Date().toISOString() } : {}),
      }).eq('id', readThroughId)

      await supabase.rpc('log_rhythm', { kind: 'reading', on_day: null, add_minutes: 0 })
    },
    onSuccess: () => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['rhythm'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('read_throughs').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  return { ...query, create, readDay, markRead, remove }
}

// ─── Stillness ────────────────────────────────────────────────────────────────

export function useStillness() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const sessions = useQuery({
    queryKey: key('stillness', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stillness_sessions').select('*')
        .order('started_at', { ascending: false }).limit(30)
      if (error) throw error
      return data ?? []
    },
  })

  const record = useMutation({
    mutationFn: async ({ kind, plannedMinutes, actualSeconds, completed, intention, note }) => {
      const { error } = await supabase.from('stillness_sessions').insert({
        user_id: user.id,
        kind: kind ?? 'silence',
        planned_minutes: plannedMinutes,
        actual_seconds: actualSeconds,
        completed: Boolean(completed),
        intention: intention ?? null,
        note: note ?? null,
        ended_at: new Date().toISOString(),
      })
      if (error) throw error

      // Round up: 90 seconds of stillness is a minute of practice, not zero.
      await supabase.rpc('log_rhythm', {
        kind: 'stillness', on_day: null,
        add_minutes: Math.max(1, Math.round(actualSeconds / 60)),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stillness'] })
      qc.invalidateQueries({ queryKey: ['rhythm'] })
    },
    onError: (e) => toast.error(e.message),
  })

  return { sessions, record }
}

// ─── Lectio divina ────────────────────────────────────────────────────────────

export const LECTIO_STAGES = [
  {
    key: 'lectio', name: 'Read',
    prompt: 'Read it slowly, twice. What does it actually say?',
    field: 'lectio_note',
  },
  {
    key: 'meditatio', name: 'Reflect',
    prompt: 'Which word or phrase stays with you? Sit with that one.',
    field: 'meditatio_note',
  },
  {
    key: 'oratio', name: 'Respond',
    prompt: 'What do you want to say back?',
    field: 'oratio_note',
  },
  {
    key: 'contemplatio', name: 'Rest',
    prompt: 'Stop talking. Stay a while. Write only if something remains.',
    field: 'contemplatio_note',
  },
]

export function useLectio() {
  const { user } = useAuthStore()
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['lectio'] })

  const sessions = useQuery({
    queryKey: key('lectio', user?.id),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lectio_sessions').select('*')
        .order('started_at', { ascending: false }).limit(50)
      if (error) throw error
      return data ?? []
    },
  })

  const begin = useMutation({
    mutationFn: async ({ reference, passage, sourceTitle, chunkId }) => {
      const { data, error } = await supabase.from('lectio_sessions').insert({
        user_id: user.id,
        reference: reference ?? null,
        passage,
        source_title: sourceTitle ?? null,
        chunk_id: chunkId ?? null,
      }).select().single()
      if (error) throw error
      return data
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const update = useMutation({
    mutationFn: async ({ id, ...patch }) => {
      const { error } = await supabase.from('lectio_sessions').update(patch).eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const finish = useMutation({
    mutationFn: async ({ id }) => {
      const { error } = await supabase.from('lectio_sessions').update({
        stage: 'done', completed_at: new Date().toISOString(),
      }).eq('id', id)
      if (error) throw error
      await supabase.rpc('log_rhythm', { kind: 'lectio', on_day: null, add_minutes: 0 })
    },
    onSuccess: () => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['rhythm'] })
    },
    onError: (e) => toast.error(e.message),
  })

  return { sessions, begin, update, finish }
}

// ─── Sharing ──────────────────────────────────────────────────────────────────

export function usePathSharing() {
  const qc = useQueryClient()

  const share = useMutation({
    mutationFn: async (pathId) => {
      const { data, error } = await supabase.rpc('share_path', { target_path: pathId })
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['paths'] }),
    onError: (e) => toast.error(e.message),
  })

  const revoke = useMutation({
    mutationFn: async (pathId) => {
      const { error } = await supabase.rpc('revoke_path_share', { target_path: pathId })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['paths'] })
      toast.info('That link no longer works.')
    },
    onError: (e) => toast.error(e.message),
  })

  return { share, revoke }
}

export function shareUrl(token) {
  return `${window.location.origin}/shared/${token}`
}
