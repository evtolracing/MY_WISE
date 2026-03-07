import { useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Box } from '@mui/material'
import { motion, AnimatePresence } from 'framer-motion'
import Sidebar from './Sidebar'
import Header from './Header'
import ToastContainer from '../common/ToastContainer'
import CommandPalette from '../common/CommandPalette'
import FloatingAgentTracker from '../common/FloatingAgentTracker'
import { useUIStore } from '@/store/ui'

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
}

export default function AppShell() {
  const location = useLocation()
  const { setPageTitle } = useUIStore()

  useEffect(() => {
    const title = PAGE_TITLES[location.pathname] ?? 'MY WISE'
    setPageTitle(title)
    document.title = `${title} · MY WISE`
  }, [location.pathname, setPageTitle])

  return (
    <Box
      sx={{
        display: 'flex',
        height: '100vh',
        overflow: 'hidden',
        background: 'transparent',
      }}
    >
      {/* Sidebar */}
      <Sidebar />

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

      {/* Global overlays */}
      <ToastContainer />
      <CommandPalette />
      <FloatingAgentTracker />
    </Box>
  )
}
