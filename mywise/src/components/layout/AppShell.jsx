import { useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Box } from '@mui/material'
import { motion, AnimatePresence } from 'framer-motion'
import Sidebar from './Sidebar'
import Header from './Header'
import BottomNav from './BottomNav'
import CommandPalette from '../common/CommandPalette'
import FloatingAgentTracker from '../common/FloatingAgentTracker'
import { useUIStore } from '@/store/ui'
import { useIsAdmin } from '@/hooks/useBilling'

const PAGE_TITLES = {
  '/':             'Dashboard',
  '/chat':         'WISE Chat',
  '/tasks':        'Tasks',
  '/goals':        'Goals',
  '/calendar':     'Calendar',
  '/agents':       'Agents',
  '/journal':      'Journal',
  '/habits':       'Habits',
  '/analytics':    'Analytics',
  '/integrations': 'Integrations',
  '/settings':     'Settings',
  // These four were missing, so the header and the browser tab both read
  // "MY WISE" on Journey, Memory, Plans and Admin — every page in the app
  // named itself except the ones nobody had got round to adding.
  '/journey':      'Spiritual Journey',
  '/memory':       'WISE Memory',
  '/plans':        'Plans & billing',
  '/handbook':     'Handbook',
  '/admin':        'Admin',
}

export default function AppShell() {
  const location = useLocation()
  const { setPageTitle } = useUIStore()
  // Only decides whether Admin appears under More; the edge function
  // re-checks server-side on every action.
  const { isAdmin } = useIsAdmin()

  useEffect(() => {
    const title = PAGE_TITLES[location.pathname] ?? 'MY WISE'
    setPageTitle(title)
    document.title = `${title} · MY WISE`
  }, [location.pathname, setPageTitle])

  return (
    <Box
      sx={{
        display: 'flex',
        // dvh, not vh. On mobile Safari `vh` excludes the address bar, so a
        // 100vh shell is permanently taller than the screen and its last row
        // sits under the browser chrome where nothing can reach it.
        height: ['100vh', '100dvh'],
        overflow: 'hidden',
        background: 'transparent',
        // The tab bar is fixed, so its height has to be declared here for
        // scrollable content to stop above it rather than behind it.
        '--bottom-nav': { xs: 'calc(56px + var(--safe-bottom))', md: '0px' },
      }}
    >
      {/* The sidebar is desktop only. On a phone its 240px is most of the
          screen, and putting it behind a hamburger would move every
          navigation to the corner furthest from a thumb. */}
      <Box sx={{ display: { xs: 'none', md: 'flex' } }}>
        <Sidebar />
      </Box>

      {/* Main content area */}
      <Box
        sx={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minWidth: 0,
        }}
      >
        <Header />

        {/* Page content with animated transitions */}
        <Box
          sx={{
            flex: 1,
            overflow: 'auto',
            position: 'relative',
            // Clear of the tab bar and the home indicator.
            pb: { xs: 'var(--bottom-nav)', md: 0 },
            // A scroll inside the page must not drag the page itself, or iOS
            // rubber-bands the whole app and shows the background behind it.
            overscrollBehaviorY: 'contain',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18, ease: [0.4, 0, 0.2, 1] }}
              style={{ height: '100%' }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </Box>
      </Box>

      {/* Global overlays.
          ToastContainer used to be mounted here too. It renders store/ui's
          `toasts` array — and nothing anywhere calls addToast(), because every
          toast in the app goes through lib/toast.js to sonner (<WiseToaster/>
          in App.jsx). So it was a fixed, empty, bottom-right element on every
          page that could never show anything. The component is still in the
          tree if that store is ever wired up; it is just not mounted. */}
      <CommandPalette />
      <FloatingAgentTracker />

      <BottomNav isAdmin={isAdmin} />
    </Box>
  )
}
