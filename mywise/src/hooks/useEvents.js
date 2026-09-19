import { useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { startOfMonth, endOfMonth, startOfWeek, endOfWeek, addMonths, format as fmtDate } from 'date-fns'
import { useCalendarFeed, DEFAULT_LAYERS } from '@/hooks/useCalendarFeed'

export const eventKeys = {
  all:    ['events'],
  range:  (start, end) => ['events', 'range', start, end],
  detail: (id) => ['events', 'detail', id],
}

// ─── Calendar-item type markers ──────────────────────────────────────────────
export const CAL_TYPES = {
  event: 'event',
  task:  'task',
  goal:  'goal',
  // Everything below is DERIVED by the calendar_feed function rather than
  // stored: a habit's occurrence on a Tuesday is not a row anywhere, it is
  // the habit plus the Tuesday. See useCalendarFeed.
  habit:     'habit',
  path_step: 'path_step',
  mission:   'mission',
  reminder:  'reminder',
  review:    'review',
  reading:   'reading',
  rhythm:    'rhythm',
  prayer:    'prayer',
}

// Colours used for task / goal pills when no life-area colour exists
const TASK_COLOR = '#5EB8E8'   // ice-blue
const GOAL_COLOR = '#E8A93C'   // amber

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

// ─── Fetch tasks with a due_date / scheduled_at in range ─────────────────────
async function fetchTasksForRange(rangeStart, rangeEnd) {
  const startStr = fmtDate(rangeStart, 'yyyy-MM-dd')
  const endStr   = fmtDate(rangeEnd, 'yyyy-MM-dd')

  // Fetch tasks with due_date OR scheduled_at in range
  const [byDue, byScheduled] = await Promise.all([
    supabase
      .from('tasks')
      .select('id, title, status, priority, due_date, scheduled_at, life_areas(id, name, color, icon)')
      .neq('status', 'cancelled')
      .gte('due_date', startStr)
      .lte('due_date', endStr),
    supabase
      .from('tasks')
      .select('id, title, status, priority, due_date, scheduled_at, life_areas(id, name, color, icon)')
      .neq('status', 'cancelled')
      .gte('scheduled_at', rangeStart.toISOString())
      .lte('scheduled_at', rangeEnd.toISOString()),
  ])

  if (byDue.error) throw byDue.error
  if (byScheduled.error) throw byScheduled.error

  // Deduplicate (a task could appear in both by due_date and scheduled_at)
  const map = new Map()
  for (const t of [...(byDue.data ?? []), ...(byScheduled.data ?? [])]) {
    if (!map.has(t.id)) map.set(t.id, t)
  }
  return Array.from(map.values())
}

// ─── Fetch goals with target_date in range ───────────────────────────────────
async function fetchGoalsForRange(rangeStart, rangeEnd) {
  const startStr = fmtDate(rangeStart, 'yyyy-MM-dd')
  const endStr   = fmtDate(rangeEnd, 'yyyy-MM-dd')

  const { data, error } = await supabase
    .from('goals')
    .select('id, title, status, target_date, progress, life_areas(id, name, color, icon)')
    .in('status', ['active', 'paused'])
    .gte('target_date', startStr)
    .lte('target_date', endStr)

  if (error) throw error
  return data ?? []
}

// ─── Normalise tasks / goals into calendar-event shapes ──────────────────────
function taskToCalItem(t) {
  // Use scheduled_at when available (has time), fall back to due_date (all-day)
  const hasTime = !!t.scheduled_at
  const dateStr = hasTime ? t.scheduled_at : `${t.due_date}T00:00:00`
  const endStr  = hasTime
    ? new Date(new Date(t.scheduled_at).getTime() + 30 * 60_000).toISOString() // 30 min block
    : `${t.due_date}T23:59:59`

  return {
    id:        `task-${t.id}`,
    _sourceId: t.id,
    _calType:  CAL_TYPES.task,
    title:     t.title,
    start_at:  dateStr,
    end_at:    endStr,
    all_day:   !hasTime,
    color:     t.life_areas?.color ?? TASK_COLOR,
    status:    t.status,
    priority:  t.priority,
    _icon:     t.status === 'done' ? '✅' : '☑️',
    _lifeArea: t.life_areas,
    source:    'wise-task',
  }
}

function goalToCalItem(g) {
  return {
    id:        `goal-${g.id}`,
    _sourceId: g.id,
    _calType:  CAL_TYPES.goal,
    title:     g.title,
    start_at:  `${g.target_date}T00:00:00`,
    end_at:    `${g.target_date}T23:59:59`,
    all_day:   true,
    color:     g.life_areas?.color ?? GOAL_COLOR,
    progress:  g.progress,
    _icon:     '🎯',
    _lifeArea: g.life_areas,
    source:    'wise-goal',
  }
}

// ─── useEvents ────────────────────────────────────────────────────────────────
export function useEvents(viewDate = new Date(), viewMode = 'month', layers = DEFAULT_LAYERS) {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  // Compute range based on view
  const rangeStart = viewMode === 'week'
    ? startOfWeek(viewDate, { weekStartsOn: 1 })
    : startOfMonth(viewDate)
  const rangeEnd = viewMode === 'week'
    ? endOfWeek(viewDate, { weekStartsOn: 1 })
    : endOfMonth(addMonths(viewDate, 0))

  const query = useQuery({
    queryKey: eventKeys.range(rangeStart.toISOString(), rangeEnd.toISOString()),
    queryFn:  async () => {
      // Fetch events, tasks, and goals in parallel
      const [events, tasks, goals] = await Promise.all([
        fetchEvents(rangeStart, rangeEnd),
        fetchTasksForRange(rangeStart, rangeEnd),
        fetchGoalsForRange(rangeStart, rangeEnd),
      ])

      // Normalise and merge
      const taskItems = tasks.map(taskToCalItem)
      const goalItems = goals.map(goalToCalItem)
      const eventItems = events.map((e) => ({ ...e, _calType: CAL_TYPES.event }))

      return [...eventItems, ...taskItems, ...goalItems]
        .sort((a, b) => new Date(a.start_at) - new Date(b.start_at))
    },
    enabled:  !!user,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })

  // Habits, path steps, missions, reminders, reviews, reading plans, the
  // rhythm and the prayer list — one call for the lot. Kept as a separate
  // query rather than folded into the one above so that toggling a layer, or
  // a habit being ticked off, refreshes only what changed.
  const feed = useCalendarFeed(rangeStart, rangeEnd, layers)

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
      // Get fresh session — autoRefreshToken:true means getSession() will
      // silently refresh an expired token if a refresh_token is available
      const { data: { session: freshSession } } = await supabase.auth.getSession()
      if (!freshSession?.access_token) throw new Error('Not authenticated')

      // Fetch the stored Google provider token from integrations table
      // Use maybeSingle() so we get null (not 406) when no row exists yet
      const { data: integration } = await supabase
        .from('integrations')
        .select('credentials')
        .eq('provider', 'google')
        .maybeSingle()

      const providerToken = integration?.credentials?.access_token ?? null

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/google-calendar-sync`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshSession.access_token}`,
          },
          body: JSON.stringify({
            action: 'sync',
            calendarId,
            provider_token: providerToken,
          }),
        }
      )
      const data = await res.json()
      if (!res.ok) {
        if (data.needsReauth) throw new Error('needsReauth')
        throw new Error(data.error ?? 'Sync failed')
      }
      return data
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: eventKeys.all })
      const parts = []
      if (data.pulled) parts.push(`${data.pulled} pulled from Google`)
      if (data.pushed) parts.push(`${data.pushed} pushed to Google`)
      if (!parts.length) parts.push('Everything is up to date')
      toast.success(`Sync complete: ${parts.join(', ')}`)
    },
    onError: (err) => {
      if (err.message === 'needsReauth') {
        toast.error('Please reconnect Google in Integrations to sync')
      } else {
        toast.error(`Sync failed: ${err.message}`)
      }
    },
  })

  // Merged and re-sorted, so a 6:30 rhythm sits above an all-day habit on the
  // same square rather than wherever the two queries happened to return.
  const events = useMemo(() => {
    const merged = [...(query.data ?? []), ...feed.items]
    return merged.sort((a, b) => {
      const byTime = new Date(a.start_at) - new Date(b.start_at)
      if (byTime !== 0) return byTime
      // Same moment: timed things before all-day ones, because a 6:30 sit is a
      // point in the day and a habit is the whole of it.
      if (a.all_day !== b.all_day) return a.all_day ? 1 : -1
      return 0
    })
  }, [query.data, feed.items])

  return {
    events,
    // Only the stored half gates the spinner. The derived half arriving a
    // moment later should not blank a calendar that already has the month on
    // it — nothing is more irritating than a view that flickers as you page.
    isLoading:   query.isLoading,
    feedLoading: feed.isLoading,
    rangeStart,
    rangeEnd,
    createEvent: createEvent.mutate,
    updateEvent: updateEvent.mutate,
    deleteEvent: deleteEvent.mutate,
    syncGoogle:  syncGoogle.mutate,
    isSyncing:   syncGoogle.isPending,
  }
}

// ─── Today's calendar events (for dashboard "Today's Schedule") ──────────────
export function useTodayEvents() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['events', 'today'],
    queryFn: async () => {
      const todayStart = new Date()
      todayStart.setHours(0, 0, 0, 0)
      const todayEnd = new Date()
      todayEnd.setHours(23, 59, 59, 999)

      const { data, error } = await supabase
        .from('events')
        .select('*')
        .gte('start_at', todayStart.toISOString())
        .lte('start_at', todayEnd.toISOString())
        .order('start_at')

      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })
}

// ─── Upcoming events (for dashboard, WISE context) ───────────────────────────
export function useUpcomingEvents(limit = 10) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['events', 'upcoming', limit],
    queryFn: async () => {
      // Fetch both events and scheduled tasks
      const now = new Date().toISOString()
      const [eventsRes, tasksRes] = await Promise.all([
        supabase
          .from('events')
          .select('*')
          .gte('start_at', now)
          .order('start_at')
          .limit(limit),
        supabase
          .from('tasks')
          .select('id, title, status, priority, scheduled_at, due_date, life_areas(id, name, color, icon)')
          .neq('status', 'cancelled')
          .neq('status', 'done')
          .not('scheduled_at', 'is', null)
          .gte('scheduled_at', now)
          .order('scheduled_at')
          .limit(limit),
      ])
      if (eventsRes.error) throw eventsRes.error

      const events = eventsRes.data ?? []
      // Convert scheduled tasks to event-like shape
      const taskEvents = (tasksRes.data ?? []).map(t => ({
        id:        `task-${t.id}`,
        _sourceId: t.id,
        _calType:  'task',
        title:     `☑️ ${t.title}`,
        start_at:  t.scheduled_at,
        end_at:    new Date(new Date(t.scheduled_at).getTime() + 30 * 60_000).toISOString(),
        all_day:   false,
        color:     t.life_areas?.color ?? '#5EB8E8',
        status:    t.status,
        priority:  t.priority,
        source:    'wise-task',
      }))

      return [...events, ...taskEvents]
        .sort((a, b) => new Date(a.start_at) - new Date(b.start_at))
        .slice(0, limit)
    },
    enabled: !!user,
    staleTime: 60_000,
  })
}
