import { useLocation, useNavigate } from 'react-router-dom'
import {
  Box, List, ListItemButton, ListItemIcon,
  ListItemText, Typography, Divider, Avatar, Tooltip,
  IconButton, Badge, alpha,
} from '@mui/material'
import {
  DashboardRounded, ChatRounded, TaskAltRounded,
  TrackChangesRounded, CalendarMonthRounded, SmartToyRounded,
  AutoStoriesRounded, FitnessCenterRounded, BarChartRounded,
  SelfImprovementRounded,
  PowerRounded, SettingsRounded,
  ChevronLeftRounded, ChevronRightRounded, LightbulbRounded,
  PsychologyRounded, ShieldRounded,
  WorkspacePremiumRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { useAuthStore } from '@/store/auth'
import { useUIStore } from '@/store/ui'
import { useIsAdmin } from '@/hooks/useBilling'
import { tokens } from '@/theme'

const NAV_ITEMS = [
  {
    section: 'Command',
    items: [
      { label: 'Dashboard', icon: DashboardRounded, path: '/', key: 'dashboard' },
      { label: 'WISE Chat', icon: ChatRounded, path: '/chat', key: 'chat', badge: null },
    ],
  },
  {
    section: 'Life Management',
    items: [
      { label: 'Tasks', icon: TaskAltRounded, path: '/tasks', key: 'tasks' },
      { label: 'Goals', icon: TrackChangesRounded, path: '/goals', key: 'goals' },
      { label: 'Calendar', icon: CalendarMonthRounded, path: '/calendar', key: 'calendar' },
    ],
  },
  {
    section: 'Intelligence',
    items: [
      { label: 'Agents', icon: SmartToyRounded, path: '/agents', key: 'agents' },
      { label: 'Memory', icon: PsychologyRounded, path: '/memory', key: 'memory' },
      { label: 'Analytics', icon: BarChartRounded, path: '/analytics', key: 'analytics' },
    ],
  },
  {
    section: 'Personal',
    items: [
      { label: 'Journal', icon: AutoStoriesRounded, path: '/journal', key: 'journal' },
      { label: 'Habits', icon: FitnessCenterRounded, path: '/habits', key: 'habits' },
      // Sits with Journal and Habits rather than under Intelligence: this is
      // something the person does, not something the system does for them.
      { label: 'Spiritual Journey', icon: SelfImprovementRounded, path: '/journey', key: 'journey' },
    ],
  },
  {
    section: 'System',
    items: [
      { label: 'Integrations', icon: PowerRounded, path: '/integrations', key: 'integrations' },
      { label: 'Plans & billing', icon: WorkspacePremiumRounded, path: '/plans', key: 'plans' },
      { label: 'Settings', icon: SettingsRounded, path: '/settings', key: 'settings' },
      // Hidden unless the signed-in user is in admin_users. This only hides the
      // link — the admin edge function re-checks is_admin() on every action.
      { label: 'Admin', icon: ShieldRounded, path: '/admin', key: 'admin', adminOnly: true },
    ],
  },
]

const SIDEBAR_WIDTH = 220
const SIDEBAR_COLLAPSED_WIDTH = 64

export default function Sidebar() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, profile } = useAuthStore()
  const { sidebarCollapsed, collapseSidebar } = useUIStore()
  const { isAdmin } = useIsAdmin()

  const collapsed = sidebarCollapsed
  const width = collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_WIDTH

  const isActive = (path) => {
    if (path === '/') return location.pathname === '/'
    return location.pathname.startsWith(path)
  }

  return (
    <motion.div
      animate={{ width }}
      transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
      style={{
        height: '100%',
        flexShrink: 0,
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          width,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: tokens.bg.surface,
          borderRight: `1px solid ${tokens.border.subtle}`,
          overflow: 'hidden',
        }}
      >
        {/* ── Logo / Header ─────────────────────────────────── */}
        <Box
          sx={{
            px: collapsed ? 1 : 2.5,
            py: 2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: collapsed ? 'center' : 'space-between',
            minHeight: 64,
            borderBottom: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <AnimatePresence mode="wait">
            {!collapsed && (
              <motion.div
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.15 }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <Box
                    sx={{
                      width: 32,
                      height: 32,
                      borderRadius: '8px',
                      background: `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: `0 0 16px ${tokens.gold.glow}`,
                    }}
                  >
                    <LightbulbRounded sx={{ fontSize: 18, color: '#0D0D0D' }} />
                  </Box>
                  <Box>
                    <Typography
                      sx={{
                        fontFamily: '"Instrument Serif", serif',
                        fontSize: '1.1rem',
                        fontWeight: 400,
                        letterSpacing: '0.02em',
                        lineHeight: 1,
                        color: tokens.text.primary,
                      }}
                    >
                      MY WISE
                    </Typography>
                    <Typography variant="caption" sx={{ color: tokens.gold[400], fontWeight: 500 }}>
                      AI Life Assistant
                    </Typography>
                  </Box>
                </Box>
              </motion.div>
            )}
          </AnimatePresence>

          {collapsed && (
            <Box
              sx={{
                width: 32,
                height: 32,
                borderRadius: '8px',
                background: `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <LightbulbRounded sx={{ fontSize: 18, color: '#0D0D0D' }} />
            </Box>
          )}

          {!collapsed && (
            <IconButton size="small" onClick={collapseSidebar} sx={{ ml: 'auto' }}>
              <ChevronLeftRounded sx={{ fontSize: 18 }} />
            </IconButton>
          )}
        </Box>

        {/* ── Navigation ───────────────────────────────────── */}
        <Box sx={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', py: 1.5, px: collapsed ? 0.5 : 1.5 }}>
          {NAV_ITEMS.map((group) => (
            <Box key={group.section} sx={{ mb: 0.5 }}>
              <AnimatePresence>
                {!collapsed && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                  >
                    <Typography
                      variant="h6"
                      sx={{ px: 1, py: 0.75, mb: 0.25 }}
                    >
                      {group.section}
                    </Typography>
                  </motion.div>
                )}
              </AnimatePresence>

              <List dense disablePadding>
                {group.items.filter((i) => !i.adminOnly || isAdmin).map((item) => {
                  const active = isActive(item.path)
                  const Icon = item.icon

                  const button = (
                    <ListItemButton
                      key={item.key}
                      onClick={() => navigate(item.path)}
                      selected={active}
                      sx={{
                        borderRadius: '8px',
                        px: collapsed ? 0 : 1.25,
                        py: 0.75,
                        mb: 0.25,
                        justifyContent: collapsed ? 'center' : 'flex-start',
                        minHeight: 38,
                        '&.Mui-selected': {
                          background: alpha(tokens.gold[400], 0.1),
                          borderLeft: 'none',
                          '& .nav-icon': { color: tokens.gold[400] },
                          '& .nav-text': { color: tokens.text.primary, fontWeight: 600 },
                          '&::before': {
                            content: '""',
                            position: 'absolute',
                            left: -6,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            width: 3,
                            height: 18,
                            borderRadius: 2,
                            background: tokens.gold[400],
                            boxShadow: `0 0 8px ${tokens.gold.glow}`,
                          },
                        },
                        position: 'relative',
                        overflow: 'visible',
                      }}
                    >
                      <ListItemIcon
                        sx={{
                          minWidth: collapsed ? 'auto' : 32,
                          justifyContent: 'center',
                        }}
                      >
                        <Badge
                          badgeContent={item.badge}
                          color="primary"
                          variant={item.badge ? 'dot' : undefined}
                        >
                          <Icon
                            className="nav-icon"
                            sx={{
                              fontSize: 18,
                              color: active ? tokens.gold[400] : tokens.text.muted,
                              transition: 'color 0.15s ease',
                            }}
                          />
                        </Badge>
                      </ListItemIcon>

                      <AnimatePresence>
                        {!collapsed && (
                          <motion.div
                            initial={{ opacity: 0, width: 0 }}
                            animate={{ opacity: 1, width: 'auto' }}
                            exit={{ opacity: 0, width: 0 }}
                            transition={{ duration: 0.15 }}
                            style={{ overflow: 'hidden' }}
                          >
                            <ListItemText
                              primary={item.label}
                              className="nav-text"
                              primaryTypographyProps={{
                                fontSize: '0.84rem',
                                fontWeight: active ? 600 : 400,
                                color: active ? tokens.text.primary : tokens.text.secondary,
                                whiteSpace: 'nowrap',
                              }}
                              sx={{ my: 0, ml: 0.25 }}
                            />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </ListItemButton>
                  )

                  return collapsed ? (
                    <Tooltip key={item.key} title={item.label} placement="right">
                      {button}
                    </Tooltip>
                  ) : (
                    button
                  )
                })}
              </List>

              {group.section !== 'System' && (
                <Box sx={{ my: 0.5, mx: 1 }}>
                  <Divider />
                </Box>
              )}
            </Box>
          ))}
        </Box>

        {/* ── User profile + collapse toggle ───────────────── */}
        <Box
          sx={{
            borderTop: `1px solid ${tokens.border.subtle}`,
            p: collapsed ? 1 : 1.5,
          }}
        >
          {collapsed && (
            <Tooltip title="Expand sidebar" placement="right">
              <IconButton
                size="small"
                onClick={collapseSidebar}
                sx={{ width: '100%', borderRadius: '8px', py: 0.75 }}
              >
                <ChevronRightRounded sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          )}

          {!collapsed && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                p: 1,
                borderRadius: '10px',
                cursor: 'pointer',
                transition: 'background 0.15s',
                '&:hover': { background: tokens.border.subtle },
              }}
              onClick={() => navigate('/settings')}
            >
              <Avatar
                src={user?.user_metadata?.avatar_url}
                alt={profile?.name ?? user?.email}
                sx={{
                  width: 32,
                  height: 32,
                  fontSize: '0.8rem',
                  background: `linear-gradient(135deg, ${tokens.gold[500]}, ${tokens.sage[400]})`,
                  border: `1px solid ${tokens.border.default}`,
                }}
              >
                {(profile?.name ?? user?.email ?? 'W')[0].toUpperCase()}
              </Avatar>
              <Box sx={{ flex: 1, overflow: 'hidden' }}>
                <Typography
                  sx={{
                    fontSize: '0.82rem',
                    fontWeight: 500,
                    color: tokens.text.primary,
                    lineHeight: 1.2,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {profile?.name ?? 'My WISE'}
                </Typography>
                <Typography
                  sx={{
                    fontSize: '0.7rem',
                    color: tokens.text.muted,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {user?.email}
                </Typography>
              </Box>
            </Box>
          )}
        </Box>
      </Box>
    </motion.div>
  )
}
