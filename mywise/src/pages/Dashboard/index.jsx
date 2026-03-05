import { useEffect, useRef, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box, Grid, Typography, Card, CardContent,
  LinearProgress, Chip, alpha, IconButton,
} from '@mui/material'
import {
  TaskAltRounded, TrackChangesRounded, SmartToyRounded,
  TrendingUpRounded, CalendarTodayRounded, AutoAwesomeRounded,
  ArrowForwardRounded, AddRounded,
  CheckCircleOutlineRounded, RadioButtonUncheckedRounded,
} from '@mui/icons-material'
import {
  AreaChart, Area, XAxis, YAxis,
  ResponsiveContainer, Tooltip as RechartsTooltip,
} from 'recharts'
import { format } from 'date-fns'
import { tokens } from '@/theme'
import { useAuthStore } from '@/store/auth'
import { useStaggerAnimation, useCountAnimation, gsap } from '@/lib/gsap'
import { SpringProgress, SpringCounter, AgentPulse, SpringCard } from '@/components/common/SpringAnimations'
import { WiseTooltip } from '@/components/common/WiseTooltip'
import AnimatedList from '@/components/common/AnimatedList'

const LifeBalanceOrb = lazy(() =>
  import('@/components/three/LifeBalanceOrb').catch(() => ({
    default: () => null,
  }))
)

const ACTIVITY_DATA = [
  { day: 'Mon', tasks: 3,  focus: 4.5 },
  { day: 'Tue', tasks: 7,  focus: 6.2 },
  { day: 'Wed', tasks: 5,  focus: 5.8 },
  { day: 'Thu', tasks: 9,  focus: 7.1 },
  { day: 'Fri', tasks: 6,  focus: 5.0 },
  { day: 'Sat', tasks: 2,  focus: 2.5 },
  { day: 'Sun', tasks: 4,  focus: 3.8 },
]

const LIFE_BALANCE = [
  { area: 'Work',     value: 85 },
  { area: 'Health',   value: 78 },
  { area: 'Learning', value: 90 },
  { area: 'Finance',  value: 70 },
  { area: 'Family',   value: 62 },
  { area: 'Social',   value: 55 },
]

const TODAY_TASKS = [
  { id: 1, title: 'Review Q2 planning document', priority: 'high',   done: false, area: 'Work'     },
  { id: 2, title: 'Morning workout — 45 min',    priority: 'medium', done: true,  area: 'Health'   },
  { id: 3, title: 'Call with design team 2pm',   priority: 'high',   done: false, area: 'Work'     },
  { id: 4, title: 'Read 30 pages current book',  priority: 'low',    done: false, area: 'Learning' },
  { id: 5, title: 'Prepare weekly budget review',priority: 'medium', done: true,  area: 'Finance'  },
]

const UPCOMING_EVENTS = [
  { id: 1, title: 'Design Review',       time: '2:00 PM', duration: '1h',  today: true  },
  { id: 2, title: 'Team Standup',        time: '9:00 AM', duration: '30m', today: false },
  { id: 3, title: 'Dentist Appointment', time: '11:30 AM',duration: '1h',  today: false },
]

const ACTIVE_AGENTS = [
  { id: 1, name: 'Morning Briefing', status: 'idle',      lastRun: '6:00 AM today' },
  { id: 2, name: 'Task Prioritizer', status: 'running',   lastRun: 'Running now'   },
  { id: 3, name: 'Weekly Digest',    status: 'scheduled', lastRun: 'In 2 days'     },
]

const PRIORITY_COLORS = {
  high: tokens.status.error, medium: tokens.status.warning, low: tokens.text.muted,
}

const AREA_COLORS = ['#D4AF52','#4A8870','#2E94C4','#E8A93C','#E05F5F','#9B8EFF']

function StatCard({ icon: Icon, label, value, sub, color, trend, delay = 0 }) {
  const cardRef = useRef(null)
  useEffect(() => {
    if (!cardRef.current) return
    const ctx = gsap.context(() => {
      gsap.fromTo(cardRef.current,
        { opacity: 0, y: 28, scale: 0.96 },
        { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: 'power3.out', delay }
      )
    })
    return () => ctx.revert()
  }, [])

  return (
    <SpringCard sx={{ height: '100%' }}>
      <Card ref={cardRef} sx={{
        height: '100%', position: 'relative', overflow: 'hidden', opacity: 0,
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
  const navigate = useNavigate()
  const { profile, user } = useAuthStore()
  const greetingRef  = useRef(null)
  const insightRef   = useRef(null)
  const containerRef = useStaggerAnimation('[data-stagger]')

  const now      = new Date()
  const hour     = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const name     = profile?.name ?? user?.email?.split('@')[0] ?? 'there'

  const completedToday = TODAY_TASKS.filter((t) => t.done).length
  const completionPct  = Math.round((completedToday / TODAY_TASKS.length) * 100)

  useEffect(() => {
    if (!greetingRef.current) return
    const ctx = gsap.context(() => {
      gsap.fromTo(greetingRef.current,
        { opacity: 0, y: -16 },
        { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out', delay: 0.1 }
      )
    })
    return () => ctx.revert()
  }, [])

  useEffect(() => {
    if (!insightRef.current) return
    const ctx = gsap.context(() => {
      gsap.fromTo(insightRef.current,
        { opacity: 0, x: -20 },
        { opacity: 1, x: 0, duration: 0.6, ease: 'power3.out', delay: 0.35 }
      )
    })
    return () => ctx.revert()
  }, [])

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1400, mx: 'auto' }}>

      {/* Welcome header */}
      <Box ref={greetingRef} sx={{ mb: 3, opacity: 0 }}>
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
                {completedToday} of {TODAY_TASKS.length} tasks done today
              </Box>
            </Typography>
          </Box>
          <Box>
            <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mb: 0.75 }}>
              Today's Progress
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
      <Box ref={insightRef} sx={{ mb: 3, opacity: 0 }}>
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
              You're trending{' '}
              <Box component="span" sx={{ color: tokens.status.success, fontWeight: 600 }}>23% more productive</Box>{' '}
              this week. Peak focus window is 9–11 AM — 3 high-priority tasks are best scheduled then.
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
          { icon: TaskAltRounded,     label: 'Tasks This Week',   value: '24', sub: '5 overdue',         color: tokens.gold[400],      trend: 12, delay: 0.0  },
          { icon: TrackChangesRounded,label: 'Active Goals',      value: '6',  sub: '2 near completion', color: tokens.sage[400],      trend: 8,  delay: 0.07 },
          { icon: SmartToyRounded,    label: 'Agent Runs Today',  value: '12', sub: '3 agents active',   color: tokens.ice[400],       trend: 31, delay: 0.14 },
          { icon: TrendingUpRounded,  label: 'Productivity Score',value: '87', sub: 'vs last week',      color: tokens.status.success, trend: 5,  delay: 0.21 },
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
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={ACTIVITY_DATA} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="tg" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={tokens.gold[400]} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={tokens.gold[400]} stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="fg" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={tokens.sage[400]} stopOpacity={0.25} />
                      <stop offset="95%" stopColor={tokens.sage[400]} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: tokens.text.muted }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: tokens.text.muted }} axisLine={false} tickLine={false} />
                  <RechartsTooltip contentStyle={{ background: tokens.bg.raised, border: `1px solid ${tokens.border.default}`, borderRadius: 8, fontSize: 12 }} labelStyle={{ color: tokens.text.primary }} />
                  <Area type="monotone" dataKey="tasks" stroke={tokens.gold[400]} strokeWidth={2} fill="url(#tg)" dot={false} name="Tasks" />
                  <Area type="monotone" dataKey="focus" stroke={tokens.sage[400]} strokeWidth={2} fill="url(#fg)" dot={false} name="Focus hrs" />
                </AreaChart>
              </ResponsiveContainer>
              <Box sx={{ display: 'flex', gap: 3, mt: 1 }}>
                {[{ color: tokens.gold[400], label: 'Tasks completed' }, { color: tokens.sage[400], label: 'Focus hours' }].map(({ color, label }) => (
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
              <Suspense fallback={<Box sx={{ height: 220, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Typography variant="caption" sx={{ color: tokens.text.muted }}>Loading 3D...</Typography></Box>}>
                <LifeBalanceOrb data={LIFE_BALANCE} height={220} />
              </Suspense>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1 }}>
                {LIFE_BALANCE.map((item, i) => (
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

        {/* Today's Tasks */}
        <Grid item xs={12} md={5} data-stagger>
          <SectionCard title="Today's Tasks" actionLabel="All tasks" onAction={() => navigate('/tasks')}>
            <AnimatedList sx={{ py: 0.5 }}>
              {TODAY_TASKS.map((task) => (
                <Box key={task.id} sx={{
                  display: 'flex', alignItems: 'center', gap: 1.5,
                  px: 2.5, py: 1.25, cursor: 'pointer',
                  transition: 'background 0.12s', opacity: task.done ? 0.5 : 1,
                  '&:hover': { background: tokens.border.subtle },
                }}>
                  {task.done
                    ? <CheckCircleOutlineRounded sx={{ fontSize: 16, color: tokens.status.success, flexShrink: 0 }} />
                    : <RadioButtonUncheckedRounded sx={{ fontSize: 16, color: tokens.text.muted, flexShrink: 0 }} />
                  }
                  <Typography sx={{
                    fontSize: '0.83rem', flex: 1, overflow: 'hidden',
                    color: task.done ? tokens.text.muted : tokens.text.primary,
                    textDecoration: task.done ? 'line-through' : 'none',
                    whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                  }}>
                    {task.title}
                  </Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                    <Chip label={task.area} size="small" sx={{ height: 18, fontSize: '0.65rem', opacity: 0.7 }} />
                    <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: PRIORITY_COLORS[task.priority] }} />
                  </Box>
                </Box>
              ))}
            </AnimatedList>
            <Box sx={{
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
            <AnimatedList sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {UPCOMING_EVENTS.map((event) => (
                <SpringCard key={event.id}>
                  <Box sx={{
                    display: 'flex', gap: 1.5, p: 1.5, borderRadius: '10px',
                    background: tokens.bg.overlay, border: `1px solid ${tokens.border.subtle}`, cursor: 'pointer',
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
                        {event.today ? 'Today' : 'Tomorrow'} · {event.time} · {event.duration}
                      </Typography>
                    </Box>
                  </Box>
                </SpringCard>
              ))}
            </AnimatedList>
          </SectionCard>
        </Grid>

        {/* Active Agents */}
        <Grid item xs={12} md={3} data-stagger>
          <SectionCard title="Active Agents" actionLabel="All agents" onAction={() => navigate('/agents')}>
            <AnimatedList sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {ACTIVE_AGENTS.map((agent) => (
                <SpringCard key={agent.id}>
                  <Box sx={{
                    p: 1.5, borderRadius: '10px', background: tokens.bg.overlay,
                    border: `1px solid ${tokens.border.subtle}`, cursor: 'pointer',
                  }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                      <AgentPulse status={agent.status} size={8} />
                      <Typography sx={{ fontSize: '0.83rem', fontWeight: 500, color: tokens.text.primary, flex: 1 }}>
                        {agent.name}
                      </Typography>
                      <Chip label={agent.status} size="small" sx={{
                        height: 16, fontSize: '0.6rem', fontWeight: 600, border: 'none',
                        bgcolor: alpha(agent.status === 'running' ? tokens.sage[400] : agent.status === 'scheduled' ? tokens.ice[400] : tokens.text.muted, 0.12),
                        color: agent.status === 'running' ? tokens.sage[400] : agent.status === 'scheduled' ? tokens.ice[400] : tokens.text.muted,
                      }} />
                    </Box>
                    <Typography variant="caption" sx={{ display: 'block', pl: 2 }}>
                      {agent.lastRun}
                    </Typography>
                  </Box>
                </SpringCard>
              ))}
            </AnimatedList>
          </SectionCard>
        </Grid>

      </Grid>
    </Box>
  )
}
