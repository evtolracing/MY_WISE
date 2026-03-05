import { Box, Grid, Typography, Card, alpha } from '@mui/material'
import { tokens } from '@/theme'
import { HabitHeatmap, LifeSankeyChart } from '@/components/analytics/EChartsWidgets'
import { SpringCounter, SpringProgress } from '@/components/common/SpringAnimations'
import { useStaggerAnimation } from '@/lib/gsap'

const WEEK_STATS = [
  { label: 'Tasks Completed', value: 24,  suffix: '',   color: tokens.gold[400]      },
  { label: 'Focus Hours',     value: 34.5,suffix: 'h',  color: tokens.sage[400],  decimals: 1 },
  { label: 'Goals Progress',  value: 68,  suffix: '%',  color: tokens.ice[400]       },
  { label: 'Habit Streak',    value: 12,  suffix: ' days', color: tokens.status.success },
]

const GOAL_PROGRESS = [
  { name: 'Ship WISE v1.0',          progress: 72, area: 'Work',     color: tokens.gold[400]      },
  { name: 'Run 5K under 25 minutes', progress: 48, area: 'Health',   color: tokens.sage[400]      },
  { name: 'Read 24 books this year', progress: 62, area: 'Learning', color: tokens.ice[400]       },
  { name: 'Save $20k emergency fund',progress: 55, area: 'Finance',  color: tokens.status.warning },
]

function StatCard({ label, value, suffix, color, decimals = 0 }) {
  return (
    <Card sx={{
      p: 2.5, position: 'relative', overflow: 'hidden',
      '&::after': {
        content: '""', position: 'absolute', bottom: 0, left: 0, right: 0, height: 2,
        background: `linear-gradient(90deg, transparent, ${alpha(color, 0.8)}, transparent)`,
      },
    }}>
      <Typography sx={{
        fontFamily: '"Instrument Serif", serif', fontSize: '2.2rem',
        fontWeight: 400, color: tokens.text.primary, lineHeight: 1, mb: 0.5,
      }}>
        <SpringCounter value={value} suffix={suffix} decimals={decimals} />
      </Typography>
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
        {WEEK_STATS.map((s) => (
          <Grid item xs={6} md={3} key={s.label} data-sa>
            <StatCard {...s} />
          </Grid>
        ))}
      </Grid>

      {/* Charts row */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        {/* Habit heatmap */}
        <Grid item xs={12} md={8} data-sa>
          <Card sx={{ p: 2.5 }}>
            <HabitHeatmap title="Activity Heatmap" />
            <Typography variant="caption" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
              365-day habit completion · darker = more completed
            </Typography>
          </Card>
        </Grid>

        {/* Goal progress */}
        <Grid item xs={12} md={4} data-sa>
          <Card sx={{ p: 2.5, height: '100%' }}>
            <Typography variant="h4" sx={{ mb: 2 }}>Goal Progress</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {GOAL_PROGRESS.map((goal) => (
                <Box key={goal.name}>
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
          </Card>
        </Grid>
      </Grid>

      {/* Sankey — time flow */}
      <Grid container spacing={2}>
        <Grid item xs={12} data-sa>
          <Card sx={{ p: 2.5 }}>
            <LifeSankeyChart />
            <Typography variant="caption" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
              How your time flows across life areas this week
            </Typography>
          </Card>
        </Grid>
      </Grid>
    </Box>
  )
}
