import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'
import { startOfMonth, endOfMonth, startOfWeek, endOfWeek, addMonths, subMonths } from 'date-fns'

export const eventKeys = {
  all:    ['events'],
  range:  (start, end) => ['events', 'range', start, end],
  detail: (id) => ['events', 'detail', id],
}

// ─── Fetch events for a date range ───────────────────────────────────────────
async function fetchEvents(rangeStart, rangeEnd) {
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .gte('start_at', rangeStart.toISOString())
    .lte('start_at', rangeEnd.toISOString())
    .order('start_at')

  if (error) throw error
  return data ?? []
}

// ─── useEvents ────────────────────────────────────────────────────────────────
export function useEvents(viewDate = new Date(), viewMode = 'month') {
  const { user, session } = useAuthStore()
  const qc = useQueryClient()

  // Compute range based on view
  const rangeStart = viewMode === 'week'
    ? startOfWeek(viewDate, { weekStartsOn: 1 })
    : startOfMonth(viewDate)
  const rangeEnd = viewMode === 'week'
    ? endOfWeek(viewDate, { weekStartsOn: 1 })
    : endOfMonth(addMonths(viewDate, 0))

  // Prefetch adjacent months
  const prevStart = startOfMonth(subMonths(viewDate, 1))
  const nextEnd   = endOfMonth(addMonths(viewDate, 1))

  const query = useQuery({
    queryKey: eventKeys.range(rangeStart.toISOString(), rangeEnd.toISOString()),
    queryFn:  () => fetchEvents(rangeStart, rangeEnd),
    enabled:  !!user,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })

  // ── Create event ────────────────────────────────────────────────────────
  const createEvent = useMutation({
    mutationFn: async (data) => {
      const { data: ev, error } = await supabase
        .from('events')
        .insert({
          user_id:     user.id,
          title:       data.title,
          description: data.description ?? null,
          start_at:    data.start_at,
          end_at:      data.end_at,
          all_day:     data.all_day ?? false,
          location:    data.location ?? null,
          meeting_url: data.meeting_url ?? null,
          color:       data.color ?? null,
          event_type:  data.event_type ?? 'personal',
          source:      'wise',
        })
        .select()
        .single()
      if (error) throw error
      return ev
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: eventKeys.all })
      toast.success('Event created')
    },
    onError: (err) => toast.error(`Failed: ${err.message}`),
  })

  // ── Update event ────────────────────────────────────────────────────────
  const updateEvent = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      const { data, error } = await supabase
        .from('events').update(updates).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onMutate: async ({ id, ...updates }) => {
      const key = eventKeys.range(rangeStart.toISOString(), rangeEnd.toISOString())
      const prev = qc.getQueryData(key)
      qc.setQueryData(key, (old = []) => old.map((e) => e.id === id ? { ...e, ...updates } : e))
      return { prev, key }
    },
    onError: (_, __, ctx) => ctx?.prev && qc.setQueryData(ctx.key, ctx.prev),
    onSuccess: () => qc.invalidateQueries({ queryKey: eventKeys.all }),
  })

  // ── Delete event ────────────────────────────────────────────────────────
  const deleteEvent = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('events').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: eventKeys.all })
      toast.success('Event deleted')
    },
  })

  // ── Google Calendar sync ────────────────────────────────────────────────
  const syncGoogle = useMutation({
    mutationFn: async (calendarId = 'primary') => {
      if (!session?.access_token) throw new Error('Not authenticated')

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/google-calendar-sync`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ action: 'sync', calendarId }),
        }
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Sync failed')
      return data
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: eventKeys.all })
      toast.success(`Synced ${data.synced} events from Google Calendar`)
    },
    onError: (err) => {
      if (err.message?.includes('needsReauth')) {
        toast.error('Please reconnect Google Calendar in Settings')
      } else {
        toast.error(`Sync failed: ${err.message}`)
      }
    },
  })

  return {
    events:      query.data ?? [],
    isLoading:   query.isLoading,
    rangeStart,
    rangeEnd,
    createEvent: createEvent.mutate,
    updateEvent: updateEvent.mutate,
    deleteEvent: deleteEvent.mutate,
    syncGoogle:  syncGoogle.mutate,
    isSyncing:   syncGoogle.isPending,
  }
}

// ─── Upcoming events (for dashboard, WISE context) ───────────────────────────
export function useUpcomingEvents(limit = 10) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['events', 'upcoming', limit],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .gte('start_at', new Date().toISOString())
        .order('start_at')
        .limit(limit)
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })
}
