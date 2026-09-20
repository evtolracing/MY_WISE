import { useMemo, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box, Grid, Typography, Card, CardContent,
  Chip, alpha, Skeleton,
} from '@mui/material'
import {
  TaskAltRounded, TrackChangesRounded, SmartToyRounded,
  TrendingUpRounded, CalendarTodayRounded, AutoAwesomeRounded,
  ArrowForwardRounded, AddRounded,
  CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
  PauseCircleOutlineRounded, PlayArrowRounded, ScheduleRounded,
  EventRounded,
} from '@mui/icons-material'
import { format, isToday, isTomorrow, isPast, differenceInMinutes, subDays, isSameDay } from 'date-fns'
// Parse a date-only string ('2026-03-07') as local midnight, not UTC
function isDateToday(dateStr) {
  if (!dateStr) return false
  if (dateStr.length === 10 && dateStr[4] === '-') {
    const [y, m, d] = dateStr.split('-').map(Number)
    return isToday(new Date(y, m - 1, d))
  }
  return isToday(new Date(dateStr))
}

function parseDateLocal(dateStr) {
  if (!dateStr) return new Date(NaN)
  if (dateStr.length === 10 && dateStr[4] === '-') {
    const [y, m, d] = dateStr.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  return new Date(dateStr)
}
import { tokens } from '@/theme'
import { shouldRenderAmbient3D } from '@/lib/capability'
import { useAuthStore } from '@/store/auth'
import { useStaggerAnimation, useEntrance } from '@/lib/entrance'
import { SpringProgress, SpringCounter, AgentPulse, SpringCard } from '@/components/common/SpringAnimations'
import { WiseTooltip } from '@/components/common/WiseTooltip'
import AnimatedList from '@/components/common/AnimatedList'
import { useTasks } from '@/hooks/useTasks'
import { useGoals } from '@/hooks/useGoals'
import { useUpcomingEvents, useTodayEvents } from '@/hooks/useEvents'
import { useAgents } from '@/hooks/useAgents'
import { useSetAtom } from 'jotai'
import { selectedTaskAtom, taskDrawerOpenAtom } from '@/store/atoms'
import { palette } from '@/lib/palette'
import { describeCron } from '@/lib/cronLabel'

// Gated like the particle background: it shares the same 811kB three.js
// chunk, so on a phone this one component was the largest thing the Dashboard
// downloaded. A flat chart renders instead — see below.
const LifeBalanceOrb = lazy(() =>
  import('@/components/three/LifeBalanceOrb').catch(() => ({
    default: () => null,
  }))
)

// recharts is 375kB and the chart it draws is below the fold on the route
// people land on. Lazy, so the numbers at the top paint without waiting for it.
// See components/dashboard/ActivityChart.jsx.
const ActivityChart = lazy(() => import('@/components/dashboard/ActivityChart'))

const PRIORITY_COLORS = palette(() => ({
  high: tokens.status.error, medium: tokens.status.warning, low: tokens.text.muted,
}))

const AREA_COLORS = ['#D4AF52','#4A8870','#2E94C4','#E8A93C','#E05F5F','#9B8EFF']

function StatCard({ icon: Icon, label, value, sub, color, trend, delay = 0, onClick }) {
  // `delay` arrives in seconds from the caller's stagger table; useEntrance
  // takes milliseconds, like every other timing in the DOM.
  const cardRef = useEntrance({ y: 28, scale: 0.96, delay: delay * 1000, duration: 550 })

  return (
    <SpringCard sx={{ height: '100%' }}>
      <Card ref={cardRef} onClick={onClick} sx={{
        height: '100%', position: 'relative', overflow: 'hidden',
        cursor: onClick ? 'pointer' : 'default',
        transition: 'border-color 0.15s, box-shadow 0.15s',
        '&:hover': onClick ? { borderColor: alpha(color, 0.4), boxShadow: `0 0 24px ${alpha(color, 0.08)}` } : {},
        '&::after': {
          content: '""', position: 'absolute', top: 0, left: 0, right: 0, height: 2,
          background: `linear-gradient(90deg, transparent, ${alpha(color, 0.9)}, transparent)`,
        },
        '&::before': {
          content: '""', position: 'absolute', inset: 0,
          background: `radial-gradient(ellipse at top left, ${alpha(color, 0.05)} 0%, transparent 60%)`,
          pointerEvents: 'none',
        },
      }}>
        <CardContent sx={{ p: 2.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 2 }}>
            <Box sx={{
              width: 40, height: 40, borderRadius: '10px',
              background: alpha(color, 0.12), border: `1px solid ${alpha(color, 0.2)}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <Icon sx={{ fontSize: 20, color }} />
            </Box>
            {trend !== undefined && (
              <WiseTooltip content={`${trend}% increase vs last week`}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, cursor: 'default' }}>
                  <TrendingUpRounded sx={{ fontSize: 13, color: tokens.status.success }} />
                  <Typography sx={{ fontSize: '0.73rem', color: tokens.status.success, fontWeight: 700 }}>
                    +{trend}%
                  </Typography>
                </Box>
              </WiseTooltip>
            )}
          </Box>
          <Typography sx={{
            fontFamily: '"Instrument Serif", serif', fontSize: '2rem',
            fontWeight: 400, lineHeight: 1, color: tokens.text.primary, mb: 0.5,
          }}>
            <SpringCounter value={Number(value)} />
          </Typography>
          <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary, fontWeight: 500 }}>
            {label}
          </Typography>
          {sub && <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>{sub}</Typography>}
        </CardContent>
      </Card>
    </SpringCard>
  )
}

function SectionCard({ title, actionLabel, onAction, children, sx = {} }) {
  return (
    <Card sx={{ height: '100%', display: 'flex', flexDirection: 'column', ...sx }}>
      <Box sx={{
        px: 2.5, py: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        borderBottom: `1px solid ${tokens.border.subtle}`, flexShrink: 0,
      }}>
        <Typography variant="h4">{title}</Typography>
        {onAction && (
          <Box onClick={onAction} sx={{
            display: 'flex', alignItems: 'center', gap: 0.5,
            cursor: 'pointer', color: tokens.gold[400], fontSize: '0.78rem', fontWeight: 500,
            '&:hover': { color: tokens.gold[300] },
          }}>
            {actionLabel ?? 'View all'}
            <ArrowForwardRounded sx={{ fontSize: 14 }} />
          </Box>
        )}
      </Box>
      <Box sx={{ flex: 1, overflow: 'hidden' }}>{children}</Box>
    </Card>
  )
}

export default function Dashboard() {
  // See lib/capability.js — three.js is skipped on phones, slow links and
  // for anyone who asked for reduced motion.
  const orb3d = useMemo(() => shouldRenderAmbient3D(), [])

  const navigate = useNavigate()
  const { profile, user } = useAuthStore()
  const setSelectedTask   = useSetAtom(selectedTaskAtom)
  const setTaskDrawerOpen = useSetAtom(taskDrawerOpenAtom)
  const greetingRef  = useEntrance({ y: -16, delay: 100, duration: 700 })
  const insightRef   = useEntrance({ x: -20, y: 0, delay: 350, duration: 600 })
  const containerRef = useStaggerAnimation('[data-stagger]')

  // ── Hook into real Supabase data ──────────────────────────────────────────
  const { tasks, isLoading: tasksLoading }   = useTasks()
  const { goals }   = useGoals()
  const upcomingQuery                         = useUpcomingEvents(5)
  const todayEventsQuery                      = useTodayEvents()
  const { agents, isLoading: agentsLoading } = useAgents()
  const eventsLoading  = upcomingQuery.isLoading

  const now      = new Date()
  const hour     = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const name     = profile?.name ?? user?.email?.split('@')[0] ?? 'there'

  // ── Derived data ──────────────────────────────────────────────────────────
  const todayTasksOnly = useMemo(() =>
    (tasks ?? []).filter((t) => {
      if (t.status === 'cancelled') return false
      // Tasks due today (fixes timezone: due_date is DATE not TIMESTAMP)
      if (t.due_date && isDateToday(t.due_date)) return true
      // Tasks scheduled for today
      if (t.scheduled_at && isToday(new Date(t.scheduled_at))) return true
      // Tasks currently in progress (you're working on them today)
      if (t.status === 'in_progress') return true
      // Tasks created today that aren't done
      if (isToday(new Date(t.created_at)) && t.status !== 'done') return true
      // Overdue tasks (past due and not done — still need attention today)
      if (t.due_date && isPast(new Date(t.due_date + 'T23:59:59')) && t.status !== 'done') return true
      return false
    }),
  [tasks])

  // Merge today's calendar events with today's tasks into a unified schedule
  const todaySchedule = useMemo(() => {
    const todayEvents = todayEventsQuery.data ?? []
    const taskItems = todayTasksOnly.map((t) => ({
      ...t,
      _scheduleType: 'task',
      _sortTime: t.scheduled_at ? new Date(t.scheduled_at).getTime()
        : t.due_date ? parseDateLocal(t.due_date).getTime() + 86400000 - 1 // end of day
        : Infinity,
    }))
    const eventItems = todayEvents.map((e) => ({
      ...e,
      _scheduleType: 'event',
      _sortTime: new Date(e.start_at).getTime(),
    }))
    return [...taskItems, ...eventItems]
      .sort((a, b) => a._sortTime - b._sortTime)
      .slice(0, 14)
  }, [todayTasksOnly, todayEventsQuery.data])

  const completedToday = todayTasksOnly.filter((t) => t.status === 'done').length
  const totalTodayTasks = todayTasksOnly.length
  const completionPct  = totalTodayTasks > 0 ? Math.round((completedToday / totalTodayTasks) * 100) : 0

  const activeTasks = useMemo(() =>
    (tasks ?? []).filter((t) => t.status !== 'done' && t.status !== 'cancelled'),
  [tasks])

  const delayedTasks = useMemo(() =>
    (tasks ?? []).filter((t) => t.status === 'delayed'),
  [tasks])

  const inProgressTasks = useMemo(() =>
    (tasks ?? []).filter((t) => t.status === 'in_progress'),
  [tasks])

  const activeGoals = useMemo(() =>
    (goals ?? []).filter((g) => g.status === 'active'),
  [goals])

  const nearComplete = activeGoals.filter((g) => (g.progress ?? 0) >= 75).length

  const upcomingEvents = useMemo(() => {
    const rawUpcoming = upcomingQuery.data ?? []
    return rawUpcoming.map((e) => {
      const start = new Date(e.start_at)
      const end   = new Date(e.end_at)
      const mins  = differenceInMinutes(end, start)
      const dur   = mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`
      return { ...e, time: format(start, 'h:mm a'), duration: dur, today: isToday(start) }
    })
  }, [upcomingQuery.data])

  const activeAgents = useMemo(() =>
    // `a.active`, not `a.enabled`. There is no `enabled` column on agents —
    // `undefined !== false` is always true, so this counted and listed every
    // agent including the ones you had switched off, and the status chip
    // could never show one as paused.
    (agents ?? []).filter((a) => a.active !== false).slice(0, 5),
  [agents])

  // ── Weekly activity from real tasks ───────────────────────────────────────
  const activityData = useMemo(() => {
    const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
    const counts = Array.from({ length: 7 }, (_, i) => {
      const d = subDays(now, 6 - i)
      const completed = (tasks ?? []).filter((t) =>
        t.completed_at && isSameDay(new Date(t.completed_at), d)
      ).length
      const created = (tasks ?? []).filter((t) =>
        isSameDay(new Date(t.created_at), d)
      ).length
      return { day: dayNames[d.getDay()], tasks: completed, created }
    })
    return counts
    // `now` anchors the 7-day window to the moment the component mounted;
    // recomputing on every render as time passes would not change which day
    // bucket "today" falls into except right at a midnight boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks])

  // ── Life balance from goals per area ──────────────────────────────────────
  const lifeBalance = useMemo(() => {
    const areaMap = {}
    for (const g of activeGoals) {
      const areaName = g.life_areas?.name ?? 'General'
      if (!areaMap[areaName]) areaMap[areaName] = { total: 0, sum: 0 }
      areaMap[areaName].total += 1
      areaMap[areaName].sum   += (g.progress ?? 0)
    }
    const entries = Object.entries(areaMap).map(([area, { total, sum }]) => ({
      area,
      value: Math.round(sum / total),
    }))
    return entries.length > 0 ? entries : [{ area: 'No goals yet', value: 0 }]
  }, [activeGoals])

  const overdueTasks = (tasks ?? []).filter((t) => {
    if (!t.due_date || t.status === 'done' || t.status === 'cancelled') return false
    const d = isDateToday(t.due_date) ? false : isPast(parseDateLocal(t.due_date))
    return d
  }).length

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1400, mx: 'auto' }}>

      {/* Welcome header */}
      <Box ref={greetingRef} sx={{ mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
          <Box>
            <Typography sx={{
              fontFamily: '"Instrument Serif", serif',
              fontSize: { xs: '1.9rem', md: '2.5rem' },
              fontWeight: 400, lineHeight: 1.1, color: tokens.text.primary, mb: 0.5,
            }}>
              {greeting},{' '}
              <Box component="span" sx={{ color: tokens.gold[400], textShadow: `0 0 30px ${tokens.gold.glow}` }}>
                {name}
              </Box>
            </Typography>
            <Typography sx={{ color: tokens.text.secondary, fontSize: '0.9rem' }}>
              {format(now, "EEEE, MMMM d · h:mm a")} {' · '}
              <Box component="span" sx={{ color: tokens.sage[300] }}>
                {completedToday} of {totalTodayTasks} tasks done today
              </Box>
            </Typography>
          </Box>
          <Box>
            <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mb: 0.75 }}>
              Today&apos;s Progress
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <SpringProgress value={completionPct} height={6} sx={{ width: 120 }} />
              <Typography sx={{ fontSize: '0.85rem', fontWeight: 700, color: tokens.gold[400] }}>
                <SpringCounter value={completionPct} suffix="%" />
              </Typography>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* WISE Insight banner */}
      <Box ref={insightRef} sx={{ mb: 3 }}>
        <Box sx={{
          p: 2, borderRadius: '12px',
          background: `linear-gradient(135deg, ${alpha(tokens.gold[400], 0.07)} 0%, ${alpha(tokens.sage[400], 0.04)} 100%)`,
          border: `1px solid ${alpha(tokens.gold[400], 0.14)}`,
          display: 'flex', alignItems: 'center', gap: 2,
        }}>
          <Box sx={{
            width: 36, height: 36, borderRadius: '10px', flexShrink: 0,
            background: alpha(tokens.gold[400], 0.14), border: `1px solid ${alpha(tokens.gold[400], 0.28)}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <AutoAwesomeRounded sx={{ fontSize: 18, color: tokens.gold[400] }} />
          </Box>
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontSize: '0.83rem', fontWeight: 600, color: tokens.text.primary, mb: 0.25 }}>
              WISE Insight
            </Typography>
            <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary }}>
              You have{' '}
              <Box component="span" onClick={() => navigate('/tasks')} sx={{ color: tokens.gold[400], fontWeight: 600, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}>{activeTasks.length} active tasks</Box>{' '}
              and{' '}
              <Box component="span" onClick={() => navigate('/goals')} sx={{ color: tokens.sage[400], fontWeight: 600, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}>{activeGoals.length} active goals</Box>.
              {delayedTasks.length > 0 && (
                <>{' '}<Box component="span" onClick={() => navigate('/tasks')} sx={{ color: tokens.status.warning, fontWeight: 600, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}>{delayedTasks.length} delayed</Box> —{' '}</>
              )}
              {overdueTasks > 0 && (
                <>{delayedTasks.length === 0 ? ' ' : ''}<Box component="span" onClick={() => navigate('/tasks')} sx={{ color: tokens.status.error, fontWeight: 600, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}>{overdueTasks} overdue</Box>.{' '}</>
              )}
              {overdueTasks > 0 || delayedTasks.length > 0 ? 'Consider prioritizing those.' : ' Everything is on track!'}
            </Typography>
          </Box>
          <Chip label="Ask WISE" size="small" onClick={() => navigate('/chat')} sx={{
            background: alpha(tokens.gold[400], 0.12), border: `1px solid ${alpha(tokens.gold[400], 0.25)}`,
            color: tokens.gold[400], fontWeight: 600, fontSize: '0.72rem', flexShrink: 0, cursor: 'pointer',
            '&:hover': { background: alpha(tokens.gold[400], 0.2) },
          }} />
        </Box>
      </Box>

      {/* Stat cards */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        {[
          { icon: TaskAltRounded,     label: 'Active Tasks',       value: String(activeTasks.length),   sub: [overdueTasks > 0 && `${overdueTasks} overdue`, delayedTasks.length > 0 && `${delayedTasks.length} delayed`, inProgressTasks.length > 0 && `${inProgressTasks.length} in progress`].filter(Boolean).join(' · ') || 'All on track',  color: tokens.gold[400],      delay: 0.0,  onClick: () => navigate('/tasks')  },
          { icon: TrackChangesRounded,label: 'Active Goals',       value: String(activeGoals.length),   sub: nearComplete > 0 ? `${nearComplete} near completion` : '',       color: tokens.sage[400],      delay: 0.07, onClick: () => navigate('/goals')  },
          { icon: SmartToyRounded,    label: 'Agents',             value: String(activeAgents.length),  sub: activeAgents.filter(a => a.trigger_type === 'schedule').length > 0 ? `${activeAgents.filter(a => a.trigger_type === 'schedule').length} scheduled` : 'All manual',  color: tokens.ice[400],       delay: 0.14, onClick: () => navigate('/agents') },
          { icon: CalendarTodayRounded,label: 'Upcoming Events',   value: String(upcomingEvents.length),sub: upcomingEvents.length > 0 ? `Next: ${upcomingEvents[0]?.title?.slice(0, 20) ?? ''}` : 'None scheduled', color: tokens.status.success, delay: 0.21, onClick: () => navigate('/calendar') },
        ].map((stat) => (
          <Grid item xs={6} md={3} key={stat.label}>
            <StatCard {...stat} />
          </Grid>
        ))}
      </Grid>

      {/* Content grid */}
      <Grid container spacing={2}>

        {/* Activity chart */}
        <Grid item xs={12} md={8} data-stagger>
          <SectionCard title="Weekly Activity" actionLabel="Full analytics" onAction={() => navigate('/analytics')}>
            <Box sx={{ p: 2.5, pt: 2 }}>
              {/* 200px is reserved by the fallback, so the rest of the card
                  does not jump when the chart's chunk lands. */}
              <Suspense fallback={<Skeleton variant="rounded" height={200} sx={{ bgcolor: alpha(tokens.gold[400], 0.04) }} />}>
                <ActivityChart data={activityData} />
              </Suspense>
              <Box sx={{ display: 'flex', gap: 3, mt: 1 }}>
                {[{ color: tokens.gold[400], label: 'Tasks completed' }, { color: tokens.sage[400], label: 'Tasks created' }].map(({ color, label }) => (
                  <Box key={label} sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                    <Box sx={{ width: 10, height: 2, borderRadius: 1, bgcolor: color }} />
                    <Typography variant="caption">{label}</Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          </SectionCard>
        </Grid>

        {/* 3D Life Balance Orb */}
        <Grid item xs={12} md={4} data-stagger>
          <SectionCard title="Life Balance">
            <Box sx={{ px: 2, pt: 1, pb: 2 }}>
              {orb3d ? (
                <Suspense fallback={<Box sx={{ height: 220, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Typography variant="caption" sx={{ color: tokens.text.muted }}>Loading 3D...</Typography></Box>}>
                  <LifeBalanceOrb data={lifeBalance} height={220} />
                </Suspense>
              ) : (
                // The same information, drawn in CSS. Not a degraded fallback
                // so much as the honest version: the orb is a nice way to look
                // at six numbers, and six bars are a clearer one.
                <Box sx={{ height: 220, display: 'flex', flexDirection: 'column',
                           justifyContent: 'center', gap: 1.25, px: 0.5 }}>
                  {lifeBalance.map((item) => (
                    <Box key={item.area}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.4 }}>
                        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.secondary }}>
                          {item.area}
                        </Typography>
                        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted }}>
                          {item.value}%
                        </Typography>
                      </Box>
                      <Box sx={{ height: 5, borderRadius: 3, overflow: 'hidden',
                                 background: alpha(item.color ?? tokens.gold[400], 0.12) }}>
                        <Box sx={{
                          height: '100%', width: `${Math.max(0, Math.min(100, item.value))}%`,
                          background: item.color ?? tokens.gold[400],
                          borderRadius: 3, transition: 'width 400ms ease-out',
                        }} />
                      </Box>
                    </Box>
                  ))}
                </Box>
              )}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1 }}>
                {lifeBalance.map((item, i) => (
                  <WiseTooltip key={item.area} content={`${item.area}: ${item.value}%`}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, cursor: 'default' }}>
                      <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: AREA_COLORS[i] }} />
                      <Typography sx={{ fontSize: '0.7rem', color: tokens.text.muted }}>{item.area}</Typography>
                    </Box>
                  </WiseTooltip>
                ))}
              </Box>
            </Box>
          </SectionCard>
        </Grid>

        {/* Today's Schedule (Tasks + Calendar Events) */}
        <Grid item xs={12} md={5} data-stagger>
          <SectionCard title="Today's Schedule" actionLabel="Calendar" onAction={() => navigate('/calendar')}>
            {(tasksLoading && todayEventsQuery.isLoading) ? (
              <Box sx={{ p: 2.5 }}>
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} variant="text" sx={{ mb: 1 }} height={28} />
                ))}
              </Box>
            ) : todaySchedule.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted }}>Nothing scheduled for today</Typography>
              </Box>
            ) : (
            <AnimatedList sx={{ py: 0.5 }}>
              {todaySchedule.map((item) => {
                const isEvent = item._scheduleType === 'event'
                return (
                <Box key={isEvent ? `evt-${item.id}` : item.id} onClick={() => {
                  if (isEvent) { navigate('/calendar') }
                  else { setSelectedTask(item); setTaskDrawerOpen(true); navigate('/tasks') }
                }} sx={{
                  display: 'flex', alignItems: 'center', gap: 1.5,
                  px: 2.5, py: 1.25, cursor: 'pointer',
                  transition: 'background 0.12s',
                  opacity: (!isEvent && item.status === 'done') ? 0.5 : 1,
                  '&:hover': { background: tokens.border.subtle },
                }}>
                  {isEvent
                    ? <EventRounded sx={{ fontSize: 16, color: item.color ?? tokens.gold[400], flexShrink: 0 }} />
                    : item.status === 'done'
                    ? <CheckCircleOutlineRounded sx={{ fontSize: 16, color: tokens.status.success, flexShrink: 0 }} />
                    : item.status === 'delayed'
                    ? <PauseCircleOutlineRounded sx={{ fontSize: 16, color: tokens.status.warning, flexShrink: 0 }} />
                    : item.status === 'in_progress'
                    ? <PlayArrowRounded sx={{ fontSize: 16, color: tokens.ice[400], flexShrink: 0 }} />
                    : <RadioButtonUncheckedRounded sx={{ fontSize: 16, color: tokens.text.muted, flexShrink: 0 }} />
                  }
                  <Typography sx={{
                    fontSize: '0.83rem', flex: 1, overflow: 'hidden',
                    color: isEvent ? tokens.text.primary
                      : item.status === 'done' ? tokens.text.muted
                      : item.status === 'delayed' ? tokens.status.warning
                      : tokens.text.primary,
                    textDecoration: (!isEvent && item.status === 'done') ? 'line-through' : 'none',
                    fontStyle: (!isEvent && item.status === 'delayed') ? 'italic' : 'normal',
                    whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                  }}>
                    {item.title}
                  </Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                    {isEvent ? (
                      <Typography sx={{ fontSize: '0.7rem', color: item.color ?? tokens.gold[400], fontWeight: 600 }}>
                        {format(new Date(item.start_at), 'h:mm a')}
                      </Typography>
                    ) : item.scheduled_at ? (
                      <Typography sx={{ fontSize: '0.7rem', color: tokens.gold[400], fontWeight: 600 }}>
                        {new Date(item.scheduled_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                      </Typography>
                    ) : null}
                    {!isEvent && item.life_areas?.name && (
                      <Chip label={item.life_areas.name} size="small" sx={{ height: 18, fontSize: '0.65rem', opacity: 0.7 }} />
                    )}
                    {isEvent ? (
                      <Chip label={item.event_type ?? 'event'} size="small" sx={{ height: 18, fontSize: '0.65rem', opacity: 0.7, bgcolor: alpha(item.color ?? tokens.gold[400], 0.15) }} />
                    ) : (
                      <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: PRIORITY_COLORS[item.priority] ?? tokens.text.muted }} />
                    )}
                    {!isEvent && item.status === 'delayed' && item.delay_reason && (
                      <WiseTooltip content={item.delay_reason}>
                        <ScheduleRounded sx={{ fontSize: 13, color: tokens.status.warning, cursor: 'help' }} />
                      </WiseTooltip>
                    )}
                  </Box>
                </Box>
                )
              })}
            </AnimatedList>
            )}
            <Box onClick={() => navigate('/tasks')} sx={{
              display: 'flex', alignItems: 'center', gap: 1,
              px: 2.5, py: 1.25, cursor: 'pointer', color: tokens.text.muted,
              '&:hover': { color: tokens.gold[400], background: tokens.border.subtle },
              transition: 'all 0.12s',
            }}>
              <AddRounded sx={{ fontSize: 16 }} />
              <Typography sx={{ fontSize: '0.83rem' }}>Add task</Typography>
            </Box>
          </SectionCard>
        </Grid>

        {/* Upcoming Events */}
        <Grid item xs={12} md={4} data-stagger>
          <SectionCard title="Upcoming Events" actionLabel="Calendar" onAction={() => navigate('/calendar')}>
            {eventsLoading ? (
              <Box sx={{ p: 2.5 }}>
                {Array.from({ length: 2 }).map((_, i) => (
                  <Skeleton key={i} variant="rounded" sx={{ mb: 1 }} height={52} />
                ))}
              </Box>
            ) : upcomingEvents.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted }}>No upcoming events</Typography>
              </Box>
            ) : (
            <AnimatedList sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {upcomingEvents.map((event) => (
                <SpringCard key={event.id}>
                  <Box onClick={() => navigate('/calendar')} sx={{
                    display: 'flex', gap: 1.5, p: 1.5, borderRadius: '10px',
                    background: tokens.bg.overlay, border: `1px solid ${tokens.border.subtle}`, cursor: 'pointer',
                    transition: 'border-color 0.15s',
                    '&:hover': { borderColor: alpha(tokens.ice[400], 0.35) },
                  }}>
                    <Box sx={{
                      width: 36, height: 36, borderRadius: '8px', flexShrink: 0,
                      background: alpha(tokens.ice[400], 0.1), border: `1px solid ${alpha(tokens.ice[400], 0.2)}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      <CalendarTodayRounded sx={{ fontSize: 16, color: tokens.ice[400] }} />
                    </Box>
                    <Box>
                      <Typography sx={{ fontSize: '0.83rem', fontWeight: 500, color: tokens.text.primary, lineHeight: 1.3 }}>
                        {event.title}
                      </Typography>
                      <Typography variant="caption">
                        {event.today ? 'Today' : isTomorrow(new Date(event.start_at)) ? 'Tomorrow' : format(new Date(event.start_at), 'EEE, MMM d')} · {event.time} · {event.duration}
                      </Typography>
                    </Box>
                  </Box>
                </SpringCard>
              ))}
            </AnimatedList>
            )}
          </SectionCard>
        </Grid>

        {/* Active Agents */}
        <Grid item xs={12} md={3} data-stagger>
          <SectionCard title="Agents" actionLabel="All agents" onAction={() => navigate('/agents')}>
            {agentsLoading ? (
              <Box sx={{ p: 2.5 }}>
                {Array.from({ length: 2 }).map((_, i) => (
                  <Skeleton key={i} variant="rounded" sx={{ mb: 1 }} height={48} />
                ))}
              </Box>
            ) : activeAgents.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted }}>No agents configured</Typography>
              </Box>
            ) : (
            <AnimatedList sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {activeAgents.map((agent) => {
                const status = agent.enabled === false ? 'disabled' : (agent.trigger_type === 'schedule' ? 'scheduled' : 'idle')
                return (
                <SpringCard key={agent.id}>
                  <Box onClick={() => navigate('/agents')} sx={{
                    p: 1.5, borderRadius: '10px', background: tokens.bg.overlay,
                    border: `1px solid ${tokens.border.subtle}`, cursor: 'pointer',
                    transition: 'border-color 0.15s',
                    '&:hover': { borderColor: alpha(tokens.ice[400], 0.35) },
                  }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                      <AgentPulse status={status} size={8} />
                      <Typography sx={{ fontSize: '0.83rem', fontWeight: 500, color: tokens.text.primary, flex: 1 }}>
                        {agent.emoji ?? '🤖'} {agent.name}
                      </Typography>
                      <Chip label={status} size="small" sx={{
                        height: 16, fontSize: '0.6rem', fontWeight: 600, border: 'none',
                        bgcolor: alpha(status === 'scheduled' ? tokens.ice[400] : tokens.text.muted, 0.12),
                        color: status === 'scheduled' ? tokens.ice[400] : tokens.text.muted,
                      }} />
                    </Box>
                    <Typography variant="caption" sx={{ display: 'block', pl: 2 }}>
                      {/* `schedule` is a legacy JSONB column the app has
                          never written to, so every scheduled agent on this
                          card read the literal words "Schedule: null". The
                          expression lives in `schedule_cron`. */}
                      {agent.trigger_type === 'schedule'
                        ? describeCron(agent.schedule_cron)
                        : 'Manual trigger'}
                    </Typography>
                  </Box>
                </SpringCard>
                )
              })}
            </AnimatedList>
            )}
          </SectionCard>
        </Grid>

      </Grid>
    </Box>
  )
}
