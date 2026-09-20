import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { format, subDays, startOfWeek, endOfWeek, eachDayOfInterval } from 'date-fns'

// ─── Query keys ───────────────────────────────────────────────────────────────
export const analyticsKeys = {
  all:       ['analytics'],
  weekly:    () => ['analytics', 'weekly'],
  goals:     () => ['analytics', 'goals'],
  heatmap:   () => ['analytics', 'heatmap'],
  timeFlow:  () => ['analytics', 'timeFlow'],
  streaks:   () => ['analytics', 'streaks'],
}

// ─── Weekly stats ─────────────────────────────────────────────────────────────
// Tasks completed this week, habit completion %, goal progress avg, best streak
async function fetchWeeklyStats() {
  const weekStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd')
  const weekEnd   = format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd')

  const [tasksRes, habitsRes, habitLogsRes, goalsRes] = await Promise.all([
    // Tasks completed this week.
    //
    // By `completed_at`, not `updated_at`. Dated off updated_at, ANY edit to
    // an already-finished task re-dated it into the current week — so a task
    // you finished a fortnight ago and retagged this morning counted as
    // completed today. It also disagreed with the Dashboard's weekly chart,
    // which has always used completed_at, and two screens giving different
    // answers to "how much did I get done" is worse than either being wrong
    // on its own.
    supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'done')
      .gte('completed_at', `${weekStart}T00:00:00`)
      .lte('completed_at', `${weekEnd}T23:59:59`),

    // Active habits (for completion rate)
    supabase
      .from('habits')
      .select('id, current_streak')
      .eq('active', true),

    // Habit logs this week
    supabase
      .from('habit_logs')
      .select('id, habit_id, logged_date')
      .gte('logged_date', weekStart)
      .lte('logged_date', weekEnd),

    // Active goals with progress
    supabase
      .from('goals')
      .select('id, progress')
      .in('status', ['active', 'paused']),
  ])

  const tasksCompleted = tasksRes.count ?? 0

  // Habit completion rate this week
  const activeHabits = habitsRes.data ?? []
  const habitLogs    = habitLogsRes.data ?? []
  const daysSoFar    = Math.min(
    7,
    eachDayOfInterval({ start: new Date(weekStart), end: new Date() }).length
  )
  const expectedLogs = activeHabits.length * daysSoFar
  const habitPct     = expectedLogs > 0
    ? Math.round((habitLogs.length / expectedLogs) * 100)
    : 0

  // Average goal progress
  const goals         = goalsRes.data ?? []
  const avgGoalPct    = goals.length > 0
    ? Math.round(goals.reduce((sum, g) => sum + (g.progress ?? 0), 0) / goals.length)
    : 0

  // Best current streak
  const bestStreak = activeHabits.reduce(
    (max, h) => Math.max(max, h.current_streak ?? 0),
    0
  )

  return {
    tasksCompleted,
    habitPct,
    avgGoalPct,
    bestStreak,
  }
}

// ─── Goal progress list ──────────────────────────────────────────────────────
async function fetchGoalProgress() {
  const { data, error } = await supabase
    .from('goals')
    .select(`
      id, title, progress, status,
      life_areas(id, name, color, icon)
    `)
    .in('status', ['active', 'paused'])
    .order('progress', { ascending: false })
    .limit(8)

  if (error) throw error
  return (data ?? []).map((g) => ({
    id:       g.id,
    name:     g.title,
    progress: g.progress ?? 0,
    area:     g.life_areas?.name ?? 'General',
    color:    g.life_areas?.color ?? '#D4AF52',
  }))
}

// ─── Habit heatmap — aggregated across all habits, 365 days ──────────────────
async function fetchHabitHeatmap() {
  const startDate = format(subDays(new Date(), 364), 'yyyy-MM-dd')

  const { data, error } = await supabase
    .from('habit_logs')
    .select('logged_date')
    .gte('logged_date', startDate)
    .order('logged_date')

  if (error) throw error

  // Count how many habits completed per day
  const countByDate = {}
  for (const log of data ?? []) {
    countByDate[log.logged_date] = (countByDate[log.logged_date] ?? 0) + 1
  }

  // Build full 365-day array for ECharts calendar heatmap
  const allDays = eachDayOfInterval({
    start: subDays(new Date(), 364),
    end:   new Date(),
  })

  return allDays.map((d) => {
    const key = format(d, 'yyyy-MM-dd')
    return [key, countByDate[key] ?? 0]
  })
}

// ─── Time flow — derive from tasks/events by life area this week ─────────────
/**
 * Where this week's hours are going, by life area.
 *
 * THIS USED TO BE A LIE, in three separate ways, and they are worth writing
 * down because every one of them is the kind that never throws.
 *
 *   1. It counted TASKS (one each) and added EVENT HOURS into the same
 *      number, then the chart's tooltip printed the total as "12h/week". A
 *      life area with twelve tasks and no events reported twelve hours
 *      having consumed no measured time at all.
 *   2. The second level split each area into "Done" and "Active", which is
 *      task status, not a breakdown of where time went.
 *   3. When this query FAILED the chart fell back to a hardcoded demo
 *      dataset — Work 38, Health 14, Deep Work 20 — and drew it without a
 *      word. Someone whose query errored saw a complete, plausible chart of
 *      a week that never happened.
 *
 * So now it measures hours, from the only two places this app actually holds
 * a duration: the length of a calendar event, and the estimate on a task. A
 * task with no estimate contributes nothing, which is why the chart says so
 * underneath rather than quietly rounding it in.
 *
 * Returns null when there is nothing to draw. Not an empty shape, not a
 * placeholder — null, so the chart shows an empty state instead of a picture.
 */
async function fetchTimeFlow() {
  const weekStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd')
  const weekEnd   = format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd')
  const now       = new Date()

  const [tasksRes, eventsRes, areasRes] = await Promise.all([
    supabase
      .from('tasks')
      .select('id, status, estimated_minutes, life_areas(name)')
      .not('estimated_minutes', 'is', null)
      .neq('status', 'cancelled')
      .gte('updated_at', `${weekStart}T00:00:00`),

    supabase
      .from('events')
      .select('id, start_at, end_at, life_areas(name)')
      .gte('start_at', `${weekStart}T00:00:00`)
      .lte('start_at', `${weekEnd}T23:59:59`),

    supabase.from('life_areas').select('id, name, color'),
  ])

  // A failed query must not be mistaken for an empty week.
  if (tasksRes.error || eventsRes.error) {
    throw tasksRes.error ?? eventsRes.error
  }

  const tasks  = tasksRes.data ?? []
  const events = eventsRes.data ?? []
  const areas  = areasRes.data ?? []

  // area -> { done, todo } in hours
  const byArea = {}
  const add = (area, bucket, hours) => {
    if (!(hours > 0)) return
    byArea[area] ??= { done: 0, todo: 0 }
    byArea[area][bucket] += hours
  }

  for (const t of tasks) {
    const hours = Number(t.estimated_minutes) / 60
    add(t.life_areas?.name ?? 'Unassigned', t.status === 'done' ? 'done' : 'todo', hours)
  }

  for (const e of events) {
    const start = new Date(e.start_at)
    const end   = new Date(e.end_at)
    const hours = (end - start) / 3_600_000
    if (!Number.isFinite(hours) || hours <= 0) continue
    // An event that has already ended is time spent; one still to come is
    // time set aside. Both are real hours, which is the point.
    add(e.life_areas?.name ?? 'Unassigned', end < now ? 'done' : 'todo', hours)
  }

  const colorMap = Object.fromEntries(areas.map((a) => [a.name, a.color]))
  const round = (h) => Math.round(h * 10) / 10

  const nodes = [{ name: 'Your week' }]
  const links = []

  for (const [area, { done, todo }] of Object.entries(byArea)) {
    const total = round(done + todo)
    if (total <= 0) continue

    nodes.push({ name: area, itemStyle: { color: colorMap[area] } })
    links.push({ source: 'Your week', target: area, value: total })

    // Only split an area that has both sides. A single child hanging off a
    // parent with the identical number is a line that says nothing.
    if (round(done) > 0 && round(todo) > 0) {
      nodes.push({ name: `${area} · done` }, { name: `${area} · still to do` })
      links.push(
        { source: area, target: `${area} · done`,         value: round(done) },
        { source: area, target: `${area} · still to do`,  value: round(todo) },
      )
    }
  }

  if (!links.length) return null

  // How many tasks are NOT in the picture, so the caption can say so.
  const { count: unestimated } = await supabase
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .is('estimated_minutes', null)
    .neq('status', 'cancelled')
    .gte('updated_at', `${weekStart}T00:00:00`)

  return { nodes, links, unestimatedTasks: unestimated ?? 0 }
}

// ─── Main hook ────────────────────────────────────────────────────────────────
export function useAnalytics() {
  const { user } = useAuthStore()

  const weeklyStats = useQuery({
    queryKey: analyticsKeys.weekly(),
    queryFn:  fetchWeeklyStats,
    enabled:  !!user,
    staleTime: 60_000,
  })

  const goalProgress = useQuery({
    queryKey: analyticsKeys.goals(),
    queryFn:  fetchGoalProgress,
    enabled:  !!user,
    staleTime: 60_000,
  })

  const heatmapData = useQuery({
    queryKey: analyticsKeys.heatmap(),
    queryFn:  fetchHabitHeatmap,
    enabled:  !!user,
    staleTime: 120_000,
  })

  const timeFlowData = useQuery({
    queryKey: analyticsKeys.timeFlow(),
    queryFn:  fetchTimeFlow,
    enabled:  !!user,
    staleTime: 60_000,
  })

  return {
    // Weekly stats
    stats:       weeklyStats.data,
    statsLoading: weeklyStats.isLoading,

    // Goal progress
    goals:       goalProgress.data ?? [],
    goalsLoading: goalProgress.isLoading,

    // Heatmap (365-day array)
    heatmap:     heatmapData.data ?? [],
    heatmapLoading: heatmapData.isLoading,

    // Time flow sankey
    timeFlow:    timeFlowData.data,
    timeFlowLoading: timeFlowData.isLoading,
    // Surfaced so the chart can say a query failed. Without it, a failure and
    // an empty week are the same `undefined` — which is how a hardcoded demo
    // dataset ended up standing in for a broken query.
    timeFlowError: timeFlowData.error,

    isLoading: weeklyStats.isLoading || goalProgress.isLoading ||
               heatmapData.isLoading || timeFlowData.isLoading,
  }
}
