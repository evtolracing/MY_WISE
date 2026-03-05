import { useState } from 'react'
import {
  Box, Typography, IconButton, Tooltip, Badge,
  InputBase, Avatar, Chip, alpha,
} from '@mui/material'
import {
  SearchRounded, NotificationsRounded, KeyboardCommandKeyRounded,
  WbSunnyRounded, NightsStayRounded, MenuRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { useAuthStore } from '@/store/auth'
import { useUIStore } from '@/store/ui'
import { tokens } from '@/theme'
import { format } from 'date-fns'
import NotificationsPanel from './NotificationsPanel'

export default function Header() {
  const { user, profile } = useAuthStore()
  const {
    pageTitle,
    sidebarCollapsed,
    toggleSidebar,
    notificationsOpen,
    toggleNotifications,
    toggleCommandPalette,
  } = useUIStore()

  const [searchFocused, setSearchFocused] = useState(false)
  const now = new Date()
  const greeting = getGreeting()

  function getGreeting() {
    const h = now.getHours()
    if (h < 12) return 'Good morning'
    if (h < 17) return 'Good afternoon'
    return 'Good evening'
  }

  return (
    <>
      <Box
        component="header"
        sx={{
          height: 64,
          display: 'flex',
          alignItems: 'center',
          px: 3,
          gap: 2,
          background: `${tokens.bg.surface}CC`,
          backdropFilter: 'blur(12px)',
          borderBottom: `1px solid ${tokens.border.subtle}`,
          position: 'sticky',
          top: 0,
          zIndex: 100,
          flexShrink: 0,
        }}
      >
        {/* ── Page title + greeting ─────────────────────────── */}
        <Box sx={{ flex: 1, display: 'flex', alignItems: 'baseline', gap: 2 }}>
          <Typography
            sx={{
              fontFamily: '"Instrument Serif", serif',
              fontSize: '1.3rem',
              fontWeight: 400,
              color: tokens.text.primary,
              lineHeight: 1,
            }}
          >
            {pageTitle}
          </Typography>
          <Typography
            variant="caption"
            sx={{ color: tokens.text.muted, display: { xs: 'none', sm: 'block' } }}
          >
            {format(now, 'EEEE, MMMM d')}
          </Typography>
        </Box>

        {/* ── Search / Command palette trigger ─────────────── */}
        <Box
          onClick={toggleCommandPalette}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            px: 1.5,
            py: 0.75,
            borderRadius: '8px',
            border: `1px solid ${tokens.border.default}`,
            background: tokens.bg.overlay,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            width: { xs: 120, sm: 220 },
            '&:hover': {
              borderColor: tokens.border.strong,
              background: tokens.bg.raised,
            },
          }}
        >
          <SearchRounded sx={{ fontSize: 15, color: tokens.text.muted }} />
          <Typography
            sx={{
              fontSize: '0.8rem',
              color: tokens.text.muted,
              flex: 1,
              display: { xs: 'none', sm: 'block' },
            }}
          >
            Search or ask WISE…
          </Typography>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.25,
              display: { xs: 'none', md: 'flex' },
            }}
          >
            <Chip
              label="⌘K"
              size="small"
              sx={{
                height: 18,
                fontSize: '0.68rem',
                bgcolor: tokens.bg.raised,
                border: `1px solid ${tokens.border.default}`,
                '& .MuiChip-label': { px: 0.75 },
              }}
            />
          </Box>
        </Box>

        {/* ── Right actions ─────────────────────────────────── */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          {/* WISE status indicator */}
          <Tooltip title="WISE is online" placement="bottom">
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                px: 1.25,
                py: 0.5,
                borderRadius: '20px',
                border: `1px solid ${alpha(tokens.sage[400], 0.3)}`,
                background: alpha(tokens.sage[400], 0.06),
                mr: 0.5,
                display: { xs: 'none', md: 'flex' },
              }}
            >
              <motion.div
                animate={{ scale: [1, 1.3, 1], opacity: [1, 0.7, 1] }}
                transition={{ duration: 2, repeat: Infinity }}
              >
                <Box
                  sx={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    bgcolor: tokens.sage[400],
                    boxShadow: `0 0 6px ${tokens.sage[400]}`,
                  }}
                />
              </motion.div>
              <Typography sx={{ fontSize: '0.72rem', color: tokens.sage[300], fontWeight: 500 }}>
                WISE online
              </Typography>
            </Box>
          </Tooltip>

          <Tooltip title="Notifications" placement="bottom">
            <IconButton
              size="small"
              onClick={toggleNotifications}
              sx={{
                color: notificationsOpen ? tokens.gold[400] : tokens.text.secondary,
                bgcolor: notificationsOpen ? alpha(tokens.gold[400], 0.1) : 'transparent',
              }}
            >
              <Badge badgeContent={3} color="primary" variant="dot">
                <NotificationsRounded sx={{ fontSize: 20 }} />
              </Badge>
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      <NotificationsPanel />
    </>
  )
}
