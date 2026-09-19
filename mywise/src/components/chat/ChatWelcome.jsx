import { useEffect, useRef } from 'react'
import { Box, Typography, Grid, alpha } from '@mui/material'
import {
  TaskAltRounded, CalendarTodayRounded, AutoStoriesRounded,
  TrendingUpRounded, SearchRounded, SmartToyRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { tokens } from '@/theme'
import { gsap } from '@/lib/gsap'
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
  const titleRef = useRef(null)
  const gridRef  = useRef(null)

  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo(titleRef.current,
        { opacity: 0, y: 20 },
        { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out' }
      )
      gsap.fromTo(
        gridRef.current?.querySelectorAll('[data-cap]') ?? [],
        { opacity: 0, y: 20 },
        { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out', stagger: 0.06, delay: 0.3 }
      )
    })
    return () => ctx.revert()
  }, [])

  return (
    <Box sx={{
      flex: 1, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      px: 4, py: 6, textAlign: 'center',
      maxWidth: 760, mx: 'auto', width: '100%',
    }}>
      {/* WISE logo */}
      <Box ref={titleRef} sx={{ opacity: 0, mb: 4 }}>
        <motion.div
          animate={{ rotate: [0, 5, -5, 0] }}
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
        >
          <Box sx={{
            width: 64, height: 64, borderRadius: '18px', mx: 'auto', mb: 2.5,
            background: `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: `0 0 40px ${tokens.gold.glowStrong}, 0 8px 32px rgba(0,0,0,0.4)`,
          }}>
            <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '1.8rem', color: '#0D0D0D', lineHeight: 1 }}>
              W
            </Typography>
          </Box>
        </motion.div>

        <Typography sx={{
          fontFamily: '"Instrument Serif", serif', fontSize: '2rem',
          fontWeight: 400, color: tokens.text.primary, mb: 0.75,
        }}>
          Good to see you, {name}
        </Typography>
        <Typography sx={{ fontSize: '0.95rem', color: tokens.text.secondary, maxWidth: 460, mx: 'auto', lineHeight: 1.6 }}>
          I&apos;m WISE — your personal AI. I know your tasks, goals, and schedule.
          Ask me anything or tell me what to do.
        </Typography>
      </Box>

      {/* Capability cards */}
      <Grid ref={gridRef} container spacing={1.5} sx={{ maxWidth: 660 }}>
        {CAPABILITIES.map((cap) => {
          const Icon = cap.icon
          return (
            <Grid item xs={12} sm={6} key={cap.title} data-cap>
              <Box
                onClick={() => onPrompt?.(cap.desc.replace(/"/g, ''))}
                sx={{
                  p: 1.75, borderRadius: '12px', textAlign: 'left',
                  background: tokens.bg.surface,
                  border: `1px solid ${tokens.border.subtle}`,
                  cursor: 'pointer', transition: 'all 0.15s',
                  opacity: 0,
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
                    <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, lineHeight: 1.3, mt: 0.2 }}>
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
