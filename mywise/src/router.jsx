import { createBrowserRouter, Navigate } from 'react-router-dom'
import AppShell from '@/components/layout/AppShell'
import LoginPage from '@/pages/Login'
import AuthCallback from '@/pages/AuthCallback'
import Dashboard from '@/pages/Dashboard'
import ChatPage from '@/pages/Chat'
import TasksPage from '@/pages/Tasks'
import GoalsPage from '@/pages/Goals'
import CalendarPage from '@/pages/Calendar'
import AgentsPage from '@/pages/Agents'
import JournalPage from '@/pages/Journal'
import HabitsPage from '@/pages/Habits'
import AnalyticsPage from '@/pages/Analytics'
import IntegrationsPage from '@/pages/Integrations'
import SettingsPage from '@/pages/Settings'
import MemoryPage from '@/pages/Memory'
import JourneyPage from '@/pages/Journey'
import SharedPathPage from '@/pages/SharedPath'
import AdminPage from '@/pages/Admin'
import ProtectedRoute from '@/components/common/ProtectedRoute'

export const router = createBrowserRouter([
  {
    path: '/shared/:token',
    element: <SharedPathPage />,
  },
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/auth/callback',
    element: <AuthCallback />,
  },
  {
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'chat', element: <ChatPage /> },
      { path: 'tasks', element: <TasksPage /> },
      { path: 'goals', element: <GoalsPage /> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'agents', element: <AgentsPage /> },
      { path: 'journal', element: <JournalPage /> },
      { path: 'habits', element: <HabitsPage /> },
      { path: 'journey', element: <JourneyPage /> },
      { path: 'analytics', element: <AnalyticsPage /> },
      { path: 'integrations', element: <IntegrationsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'memory', element: <MemoryPage /> },
      // Rendering is gated by useIsAdmin(); the admin edge function re-checks
      // is_admin() server-side on every action.
      { path: 'admin', element: <AdminPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
], {
  future: {
    v7_startTransition: true,
    v7_relativeSplatPath: true,
  },
})
