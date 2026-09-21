import { Fragment } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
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
  WorkspacePremiumRounded, MenuBookRounded,
  AddRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { useAuthStore } from '@/store/auth'
import { useUIStore } from '@/store/ui'
import { useIsAdmin } from '@/hooks/useBilling'
import { useProjects } from '@/hooks/useProjects'
import { tokens } from '@/theme'

// How many folders the sidebar will show before it stops and offers the rest
// on the Tasks page. Somebody with thirty folders has a scrolling sidebar and
// no navigation; the cap keeps this a shortcut rather than a second app.
const MAX_SIDEBAR_FOLDERS = 8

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
      { label: 'Handbook', icon: MenuBookRounded, path: '/handbook', key: 'handbook' },
      { label: 'Settings', icon: SettingsRounded, path: '/settings', key: 'settings' },
      // Hidden unless the signed-in user is in admin_users. This only hides the
      // link — the admin edge function re-checks is_admin() on every action.
      { label: 'Admin', icon: ShieldRounded, path: '/admin', key: 'admin', adminOnly: true },
    ],
  },
]

const SIDEBAR_WIDTH = 220
const SIDEBAR_COLLAPSED_WIDTH = 64

/**
 * The folders, indented under Tasks.
 *
 * Every entry is a link to /tasks?project=<id> rather than a route of its
 * own. A folder is a view of the task list, not a different page, and giving
 * it a URL of its own would mean a second copy of the whole list screen that
 * has to be kept in step with the first.
 *
 * Nothing renders at all when there are no folders — an empty heading with a
 * lone "+" under Tasks is clutter for the majority who never make one. The
 * way to make the first folder is on the Tasks page itself, where the tasks
 * that want filing are already in front of you.
 */
function FolderLinks({ collapsed, navigate }) {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const { projects, progressById } = useProjects()

  if (collapsed || projects.length === 0) return null

  const activeId = location.pathname.startsWith('/tasks')
    ? searchParams.get('project')
    : null
  const shown = projects.slice(0, MAX_SIDEBAR_FOLDERS)
  const hidden = projects.length - shown.length

  return (
    <List dense disablePadding sx={{ ml: 1.5, mb: 0.25 }}>
      {shown.map((p) => {
        const on = p.id === activeId
        const open = progressById?.get(p.id)?.open ?? 0
        return (
          <ListItemButton
            key={p.id}
            onClick={() => navigate(`/tasks?project=${p.id}`)}
            selected={on}
            sx={{
              borderRadius: '7px', px: 1, py: 0.4, mb: 0.1, minHeight: 28,
              '&.Mui-selected': {
                background: alpha(p.color || tokens.gold[400], 0.12),
                '& .folder-text': { color: tokens.text.primary, fontWeight: 600 },
              },
            }}
          >
            <Box component="span" sx={{ fontSize: '0.8rem', mr: 0.9, flexShrink: 0 }}>
              {p.icon ?? '\uD83D\uDCC1'}
            </Box>
            <ListItemText
              primary={p.name}
              className="folder-text"
              primaryTypographyProps={{
                fontSize: '0.78rem',
                color: on ? tokens.text.primary : tokens.text.muted,
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}
              sx={{ my: 0, minWidth: 0 }}
            />
            {/* Only when there is something left to do. A "0" beside every
                finished folder is a row of noughts you learn to ignore. */}
            {open > 0 && (
              <Typography sx={{
                fontSize: '0.67rem', color: tokens.text.muted, ml: 0.5,
                flexShrink: 0, fontVariantNumeric: 'tabular-nums',
              }}>
                {open}
              </Typography>
            )}
          </ListItemButton>
        )
      })}

      {hidden > 0 && (
        <ListItemButton
          onClick={() => navigate('/tasks')}
          sx={{ borderRadius: '7px', px: 1, py: 0.4, minHeight: 26 }}
        >
          <ListItemText
            primary={`${hidden} more\u2026`}
            primaryTypographyProps={{ fontSize: '0.74rem', color: tokens.text.muted }}
            sx={{ my: 0, ml: 2.6 }}
          />
        </ListItemButton>
      )}

      {/* Quieter than the folders above it, but never faded out and revealed
          on hover — there is no hover on a phone, and this would be the only
          way to make a folder from the sidebar. */}
      <ListItemButton
        // Keeps ?project= if it is there. Navigating to a bare
        // '/tasks?new-folder=1' drops it, and since the URL is what decides
        // the folder filter, opening the create drawer would silently reset
        // the list behind it to every task.
        onClick={() => {
          const next = new URLSearchParams(searchParams)
          next.set('new-folder', '1')
          navigate(`/tasks?${next}`)
        }}
        sx={{
          borderRadius: '7px', px: 1, py: 0.4, minHeight: 26,
          '&:hover .new-folder-text': { color: tokens.text.secondary },
        }}
      >
        <AddRounded sx={{ fontSize: 14, mr: 0.9, color: tokens.text.muted, flexShrink: 0 }} />
        <ListItemText
          primary="New folder"
          className="new-folder-text"
          primaryTypographyProps={{ fontSize: '0.74rem', color: tokens.text.muted }}
          sx={{ my: 0 }}
        />
      </ListItemButton>
    </List>
  )
}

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

                  const entry = collapsed ? (
                    <Tooltip key={item.key} title={item.label} placement="right">
                      {button}
                    </Tooltip>
                  ) : (
                    button
                  )

                  // Folders hang off Tasks, so they are rendered here rather
                  // than as their own nav group — they belong to that item.
                  if (item.key !== 'tasks') return entry
                  return (
                    <Fragment key={item.key}>
                      {entry}
                      <FolderLinks collapsed={collapsed} navigate={navigate} />
                    </Fragment>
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
