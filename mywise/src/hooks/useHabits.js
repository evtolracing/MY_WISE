import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { format, subDays, eachDayOfInterval } from 'date-fns'

// How much log history rides along with the habits list. The list needs
// "done today" and the 21-day mini heatmap; anything older belongs to the
// per-habit log query, which asks for its own range.
export const HABIT_LOG_WINDOW_DAYS = 30

export const habitKeys = {
  all:    ['habits'],
  list:   () => ['habits', 'list'],
  logs:   (habitId, days) => ['habits', 'logs', habitId, days],
  today:  () => ['habits', 'today'],
}

// ─── useHabits ────────────────────────────────────────────────────────────────
export function useHabits() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  // Fetch all habits with today's logs
  const query = useQuery({
    queryKey: habitKeys.list(),
    queryFn: async () => {
      const todayStr = format(new Date(), 'yyyy-MM-dd')

      // Only the recent window comes down with the habits.
      //
      // This nested select had no date filter, so opening the Habits page
      // downloaded every log a person had ever written — ten habits kept for a
      // year is ~3,650 rows — and all of it to answer two questions: was this
      // done today, and which of the last three weeks were. On a phone that is
      // the difference between the page appearing and the page arriving.
      //
      // 30 days, not 21, so the mini heatmap (which draws the last 21) still
      // has a margin either side of a timezone boundary.
      const sinceStr = format(subDays(new Date(), HABIT_LOG_WINDOW_DAYS), 'yyyy-MM-dd')

      const { data: habits, error } = await supabase
        .from('habits')
        .select(`
          *,
          life_areas(id, name, color),
          habit_logs(id, logged_date, value, note)
        `)
        .eq('active', true)
        .gte('habit_logs.logged_date', sinceStr)
        .order('sort_order')

      if (error) throw error

      // Mark each habit as done today
      return (habits ?? []).map((h) => ({
        ...h,
        doneToday: h.habit_logs?.some((l) => l.logged_date === todayStr) ?? false,
        todayLog:  h.habit_logs?.find((l) => l.logged_date === todayStr) ?? null,
      }))
    },
    enabled: !!user,
    staleTime: 30_000,
  })

  // ── Create habit ────────────────────────────────────────────────────────
  const createHabit = useMutation({
    mutationFn: async (data) => {
      const { data: habit, error } = await supabase
        .from('habits')
        .insert({
          user_id:      user.id,
          name:         data.name,
          description:  data.description ?? null,
          frequency:    data.frequency ?? 'daily',
          color:        data.color ?? '#D4AF37',
          icon:         data.icon ?? '⚡',
          target_count: data.target_count ?? 1,
          unit:         data.unit ?? null,
          cue:          data.cue ?? null,
          reward:       data.reward ?? null,
          life_area_id: data.life_area_id ?? null,
        })
        .select()
        .single()
      if (error) throw error
      return habit
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: habitKeys.all }); toast.success('Habit created') },
    onError: (err) => toast.error(err.message),
  })

  // ── Update habit ────────────────────────────────────────────────────────
  const updateHabit = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      const { data, error } = await supabase
        .from('habits').update(updates).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: habitKeys.all }),
  })

  // ── Delete habit ────────────────────────────────────────────────────────
  const deleteHabit = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('habits').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: habitKeys.all }); toast.success('Habit deleted') },
  })

  // ── Log habit (mark done today) ─────────────────────────────────────────
  const logHabit = useMutation({
    mutationFn: async ({ habitId, value = null, note = null }) => {
      const todayStr = format(new Date(), 'yyyy-MM-dd')
      const { data, error } = await supabase
        .from('habit_logs')
        .upsert({
          user_id:      user.id,
          habit_id:     habitId,
          logged_date:  todayStr,
          value,
          note,
          completed_at: new Date().toISOString(),
        }, { onConflict: 'habit_id,logged_date' })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onMutate: async ({ habitId }) => {
      // Optimistic update
      const prev = qc.getQueryData(habitKeys.list())
      qc.setQueryData(habitKeys.list(), (old = []) =>
        old.map((h) => h.id === habitId ? { ...h, doneToday: true } : h)
      )
      return { prev }
    },
    onError: (_, __, ctx) => qc.setQueryData(habitKeys.list(), ctx?.prev),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: habitKeys.all })
      toast.success('Habit logged ✓')
    },
  })

  // ── Unlog habit ─────────────────────────────────────────────────────────
  const unlogHabit = useMutation({
    mutationFn: async (habitId) => {
      const todayStr = format(new Date(), 'yyyy-MM-dd')
      const { error } = await supabase
        .from('habit_logs')
        .delete()
        .eq('habit_id', habitId)
        .eq('logged_date', todayStr)
      if (error) throw error
    },
    onMutate: async (habitId) => {
      const prev = qc.getQueryData(habitKeys.list())
      qc.setQueryData(habitKeys.list(), (old = []) =>
        old.map((h) => h.id === habitId ? { ...h, doneToday: false } : h)
      )
      return { prev }
    },
    onError: (_, __, ctx) => qc.setQueryData(habitKeys.list(), ctx?.prev),
    onSuccess: () => qc.invalidateQueries({ queryKey: habitKeys.all }),
  })

  const habits     = query.data ?? []
  const doneToday  = habits.filter((h) => h.doneToday).length
  const totalToday = habits.length
  const pctToday   = totalToday > 0 ? Math.round((doneToday / totalToday) * 100) : 0

  return {
    habits,
    isLoading: query.isLoading,
    doneToday, totalToday, pctToday,
    createHabit: createHabit.mutate,
    updateHabit: updateHabit.mutate,
    deleteHabit: deleteHabit.mutate,
    logHabit:    logHabit.mutate,
    unlogHabit:  unlogHabit.mutate,
  }
}

// ─── useHabitHistory — last N days for heatmap ───────────────────────────────
export function useHabitHistory(habitId, days = 90) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: habitKeys.logs(habitId, days),
    queryFn: async () => {
      const start = format(subDays(new Date(), days), 'yyyy-MM-dd')
      const { data, error } = await supabase
        .from('habit_logs')
        .select('logged_date, value')
        .eq('habit_id', habitId)
        .gte('logged_date', start)
        .order('logged_date')
      if (error) throw error

      // Build full date array
      const logMap = Object.fromEntries((data ?? []).map((l) => [l.logged_date, l]))
      const allDays = eachDayOfInterval({ start: subDays(new Date(), days), end: new Date() })
      return allDays.map((d) => {
        const key = format(d, 'yyyy-MM-dd')
        return { date: key, done: !!logMap[key], value: logMap[key]?.value ?? 0 }
      })
    },
    enabled: !!user && !!habitId,
    staleTime: 60_000,
  })
}
