import { Box, Grid, Typography, Card, alpha, Skeleton } from '@mui/material'
import { tokens } from '@/theme'
import { HabitHeatmap, LifeSankeyChart } from '@/components/analytics/EChartsWidgets'
import { SpringCounter, SpringProgress } from '@/components/common/SpringAnimations'
import { useStaggerAnimation } from '@/lib/entrance'
import { useAnalytics } from '@/hooks/useAnalytics'

function StatCard({ label, value, suffix, color, decimals = 0, loading }) {
  return (
    <Card sx={{
      p: 2.5, position: 'relative', overflow: 'hidden',
      '&::after': {
        content: '""', position: 'absolute', bottom: 0, left: 0, right: 0, height: 2,
        background: `linear-gradient(90deg, transparent, ${alpha(color, 0.8)}, transparent)`,
      },
    }}>
      {loading ? (
        <Skeleton variant="text" width={80} sx={{ fontSize: '2.2rem', mb: 0.5 }} />
      ) : (
        <Typography sx={{
          fontFamily: '"Instrument Serif", serif', fontSize: '2.2rem',
          fontWeight: 400, color: tokens.text.primary, lineHeight: 1, mb: 0.5,
        }}>
          <SpringCounter value={value} suffix={suffix} decimals={decimals} />
        </Typography>
      )}
      <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>{label}</Typography>
      <Box sx={{
        position: 'absolute', top: 16, right: 16,
        width: 6, height: 6, borderRadius: '50%',
        bgcolor: color, boxShadow: `0 0 8px ${color}`,
      }} />
    </Card>
  )
}

export default function AnalyticsPage() {
  const containerRef = useStaggerAnimation('[data-sa]')
  const {
    stats, statsLoading,
    goals, goalsLoading,
    heatmap, heatmapLoading,
    timeFlow, timeFlowLoading, timeFlowError,
  } = useAnalytics()

  const weekStats = [
    { label: 'Tasks Completed', value: stats?.tasksCompleted ?? 0,  suffix: '',       color: tokens.gold[400] },
    { label: 'Habit Score',     value: stats?.habitPct ?? 0,        suffix: '%',      color: tokens.sage[400] },
    { label: 'Goals Progress',  value: stats?.avgGoalPct ?? 0,      suffix: '%',      color: tokens.ice[400] },
    { label: 'Best Streak',     value: stats?.bestStreak ?? 0,      suffix: ' days',  color: tokens.status.success },
  ]

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1200, mx: 'auto' }}>
      <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, mb: 0.75 }}>
        Analytics
      </Typography>
      <Typography variant="body2" sx={{ mb: 3 }}>
        Your life at a glance — this week, this year.
      </Typography>

      {/* Stat cards */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        {weekStats.map((s) => (
          <Grid item xs={6} md={3} key={s.label} data-sa>
            <StatCard {...s} loading={statsLoading} />
          </Grid>
        ))}
      </Grid>

      {/* Charts row */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        {/* Habit heatmap */}
        <Grid item xs={12} md={8} data-sa>
          <Card sx={{ p: 2.5 }}>
            {heatmapLoading ? (
              <Skeleton variant="rectangular" height={140} sx={{ borderRadius: 1 }} />
            ) : (
              <HabitHeatmap data={heatmap} title="Activity Heatmap" />
            )}
            <Typography variant="caption" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
              365-day habit completion · darker = more completed
            </Typography>
          </Card>
        </Grid>

        {/* Goal progress */}
        <Grid item xs={12} md={4} data-sa>
          <Card sx={{ p: 2.5, height: '100%' }}>
            <Typography variant="h4" sx={{ mb: 2 }}>Goal Progress</Typography>
            {goalsLoading ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {[1,2,3].map((i) => <Skeleton key={i} variant="rectangular" height={28} sx={{ borderRadius: 1 }} />)}
              </Box>
            ) : goals.length === 0 ? (
              <Typography variant="body2" sx={{ color: tokens.text.muted, textAlign: 'center', py: 4 }}>
                No active goals yet. Create one to see progress here.
              </Typography>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {goals.map((goal) => (
                  <Box key={goal.id}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                      <Typography sx={{ fontSize: '0.8rem', color: tokens.text.primary, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', pr: 1 }}>
                        {goal.name}
                      </Typography>
                      <Typography sx={{ fontSize: '0.78rem', color: goal.color, fontWeight: 700, flexShrink: 0 }}>
                        {goal.progress}%
                      </Typography>
                    </Box>
                    <SpringProgress value={goal.progress} color={goal.color} height={4} />
                  </Box>
                ))}
              </Box>
            )}
          </Card>
        </Grid>
      </Grid>

      {/* Sankey — time flow */}
      <Grid container spacing={2}>
        <Grid item xs={12} data-sa>
          <Card sx={{ p: 2.5 }}>
            {timeFlowLoading ? (
              <Skeleton variant="rectangular" height={300} sx={{ borderRadius: 1 }} />
            ) : (
              /* `error` matters as much as `data` here. The skeleton only ever
                 covered the loading state, so a FAILED query fell through to
                 the chart with nothing — and the chart used to answer that
                 with a hardcoded demo week. */
              <LifeSankeyChart data={timeFlow} error={timeFlowError} />
            )}
          </Card>
        </Grid>
      </Grid>
    </Box>
  )
}
