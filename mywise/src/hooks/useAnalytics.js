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
  const todayStr  = format(new Date(), 'yyyy-MM-dd')

  const [tasksRes, habitsRes, habitLogsRes, goalsRes] = await Promise.all([
    // Tasks completed this week
    supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'done')
      .gte('updated_at', `${weekStart}T00:00:00`)
      .lte('updated_at', `${weekEnd}T23:59:59`),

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
      .in('status', ['active', 'in_progress']),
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
    .in('status', ['active', 'in_progress'])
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
async function fetchTimeFlow() {
  const weekStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd')

  const [tasksRes, eventsRes, areasRes] = await Promise.all([
    supabase
      .from('tasks')
      .select('id, title, life_area_id, status, life_areas(name)')
      .gte('updated_at', `${weekStart}T00:00:00`),

    supabase
      .from('events')
      .select('id, title, start_at, end_at, life_area_id, life_areas(name)')
      .gte('start_at', `${weekStart}T00:00:00`),

    supabase.from('life_areas').select('id, name, color'),
  ])

  const tasks  = tasksRes.data ?? []
  const events = eventsRes.data ?? []
  const areas  = areasRes.data ?? []

  // Count items per life area
  const areaActivity = {}
  for (const t of tasks) {
    const area = t.life_areas?.name ?? 'Unassigned'
    areaActivity[area] = (areaActivity[area] ?? 0) + 1
  }
  for (const e of events) {
    const area   = e.life_areas?.name ?? 'Unassigned'
    // Estimate hours from event duration
    const start  = new Date(e.start_at)
    const end    = new Date(e.end_at)
    const hours  = Math.max(0.5, (end - start) / 3_600_000)
    areaActivity[area] = (areaActivity[area] ?? 0) + Math.round(hours)
  }

  // Build Sankey nodes & links
  const nodes = [{ name: 'Your Time' }]
  const links = []

  // Area color map
  const colorMap = Object.fromEntries(areas.map((a) => [a.name, a.color]))

  for (const [area, value] of Object.entries(areaActivity)) {
    if (value < 1) continue
    nodes.push({ name: area, itemStyle: { color: colorMap[area] } })
    links.push({ source: 'Your Time', target: area, value })
  }

  // Sub-categories from tasks (group by status within area)
  const doneByArea = {}
  const activeByArea = {}
  for (const t of tasks) {
    const area = t.life_areas?.name ?? 'Unassigned'
    if (t.status === 'done') {
      doneByArea[area] = (doneByArea[area] ?? 0) + 1
    } else {
      activeByArea[area] = (activeByArea[area] ?? 0) + 1
    }
  }

  for (const [area, val] of Object.entries(doneByArea)) {
    const nodeName = `${area} — Done`
    nodes.push({ name: nodeName })
    links.push({ source: area, target: nodeName, value: val })
  }
  for (const [area, val] of Object.entries(activeByArea)) {
    const nodeName = `${area} — Active`
    nodes.push({ name: nodeName })
    links.push({ source: area, target: nodeName, value: val })
  }

  // If empty, return sensible default
  if (links.length === 0) {
    return {
      nodes: [{ name: 'Your Time' }, { name: 'No data yet' }],
      links: [{ source: 'Your Time', target: 'No data yet', value: 1 }],
    }
  }

  return { nodes, links }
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

    isLoading: weeklyStats.isLoading || goalProgress.isLoading ||
               heatmapData.isLoading || timeFlowData.isLoading,
  }
}
