import { Box, Typography, Grid, alpha } from '@mui/material'
import {
  TaskAltRounded, CalendarTodayRounded, AutoStoriesRounded,
  TrendingUpRounded, SearchRounded, SmartToyRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { tokens } from '@/theme'
import { useEntrance, useStaggerAnimation } from '@/lib/entrance'
import { useAuthStore } from '@/store/auth'

const CAPABILITIES = [
  { icon: TaskAltRounded,     color: tokens.gold[400],      title: 'Manage Tasks',    desc: '"Add a high priority task to review the Q2 report"'   },
  { icon: CalendarTodayRounded,color: tokens.ice[400],      title: 'Schedule Events', desc: '"Block 2 hours for deep work tomorrow morning"'         },
  { icon: AutoStoriesRounded, color: tokens.sage[400],      title: 'Journal Entry',   desc: '"Write a journal entry about my goals for this week"'  },
  { icon: TrendingUpRounded,  color: tokens.status.success, title: 'Track Goals',     desc: '"Update my fitness goal progress to 60%"'              },
  { icon: SearchRounded,      color: tokens.ice[400],       title: 'Research',        desc: '"What are the best productivity frameworks for 2025?"'  },
  { icon: SmartToyRounded,    color: tokens.gold[400],      title: 'Life Insights',   desc: '"Analyze my task completion rate this week"'           },
]

export default function ChatWelcome({ onPrompt }) {
  const { profile, user } = useAuthStore()
  const name    = profile?.name ?? user?.email?.split('@')[0] ?? 'there'
  const titleRef = useEntrance({ y: 20, duration: 600 })
  const gridRef  = useStaggerAnimation('[data-cap]')

  return (
    <Box sx={{
      flex: 1, display: 'flex', flexDirection: 'column',
      alignItems: 'center',
      // flex-start on a phone, deliberately.
      //
      // This is about 800px of content in a message area of maybe 500px, and
      // `justify-content: center` on an overflowing flex column pushes the
      // content out past BOTH edges — the part above the top cannot be
      // scrolled back to at all. The greeting was simply unreachable, and what
      // was left filled the screen. Centring is only safe when it fits.
      justifyContent: { xs: 'flex-start', md: 'center' },
      px: { xs: 2, md: 4 },
      py: { xs: 3, md: 6 },
      textAlign: 'center',
      maxWidth: 760, mx: 'auto', width: '100%',
    }}>
      {/* WISE logo */}
      <Box ref={titleRef} sx={{ mb: { xs: 2.5, md: 4 } }}>
        <motion.div
          animate={{ rotate: [0, 5, -5, 0] }}
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
        >
          <Box sx={{
            width: { xs: 48, md: 64 }, height: { xs: 48, md: 64 },
            borderRadius: '18px', mx: 'auto', mb: { xs: 1.5, md: 2.5 },
            background: `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: `0 0 40px ${tokens.gold.glowStrong}, 0 8px 32px rgba(0,0,0,0.4)`,
          }}>
            <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: { xs: '1.35rem', md: '1.8rem' }, color: '#0D0D0D', lineHeight: 1 }}>
              W
            </Typography>
          </Box>
        </motion.div>

        <Typography sx={{
          fontFamily: '"Instrument Serif", serif',
          fontSize: { xs: '1.5rem', md: '2rem' },
          fontWeight: 400, color: tokens.text.primary, mb: 0.75,
        }}>
          Good to see you, {name}
        </Typography>
        {/* Three lines of preamble is a luxury of a wide screen. On a phone
            it is the difference between the suggestions fitting and not. */}
        <Typography sx={{
          display: { xs: 'none', sm: 'block' },
          fontSize: '0.95rem', color: tokens.text.secondary,
          maxWidth: 460, mx: 'auto', lineHeight: 1.6,
        }}>
          I&apos;m WISE — your personal AI. I know your tasks, goals, and schedule.
          Ask me anything or tell me what to do.
        </Typography>
      </Box>

      {/* Capability cards */}
      <Grid ref={gridRef} container spacing={1.5} sx={{ maxWidth: 660 }}>
        {CAPABILITIES.map((cap, i) => {
          const Icon = cap.icon
          return (
            <Grid
              item xs={12} sm={6} key={cap.title} data-cap
              // Four on a phone, six everywhere else. These are examples, not
              // a feature list — the fifth and sixth earn nothing and cost a
              // third of a small screen. Hidden in CSS rather than sliced in
              // JavaScript so the same markup serves both and nothing reflows
              // when the window is resized across the breakpoint.
              sx={{ display: { xs: i < 4 ? 'block' : 'none', sm: 'block' } }}
            >
              <Box
                onClick={() => onPrompt?.(cap.desc.replace(/"/g, ''))}
                sx={{
                  p: 1.75, borderRadius: '12px', textAlign: 'left',
                  background: tokens.bg.surface,
                  border: `1px solid ${tokens.border.subtle}`,
                  cursor: 'pointer', transition: 'all 0.15s',
                  '&:hover': {
                    borderColor: alpha(cap.color, 0.4),
                    background: alpha(cap.color, 0.04),
                    transform: 'translateY(-1px)',
                  },
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                  <Box sx={{
                    width: 30, height: 30, borderRadius: '8px', flexShrink: 0,
                    background: alpha(cap.color, 0.12),
                    border: `1px solid ${alpha(cap.color, 0.2)}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Icon sx={{ fontSize: 15, color: cap.color }} />
                  </Box>
                  <Box>
                    <Typography sx={{ fontSize: '0.82rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.3 }}>
                      {cap.title}
                    </Typography>
                    {/* One line on a phone. These example prompts are long
                        enough to wrap to three lines at phone width, which
                        triples the height of every card. */}
                    <Typography sx={{
                      fontSize: '0.72rem', color: tokens.text.muted,
                      lineHeight: 1.3, mt: 0.2,
                      display: '-webkit-box',
                      WebkitBoxOrient: 'vertical',
                      WebkitLineClamp: { xs: 1, sm: 'unset' },
                      overflow: 'hidden',
                    }}>
                      {cap.desc}
                    </Typography>
                  </Box>
                </Box>
              </Box>
            </Grid>
          )
        })}
      </Grid>
    </Box>
  )
}
