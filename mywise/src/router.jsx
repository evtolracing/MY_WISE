// src/router.jsx
//
// Every page is loaded on demand.
//
// WHY. These eighteen imports used to be static, which meant one 2.3MB
// JavaScript file: opening the app downloaded the Admin console, the analytics
// charts, the agent editor and everything else, whether or not the person ever
// went near them. On a phone that is several seconds of download before
// anything appears, and then several more of parsing — mobile CPUs are where
// bundle size really hurts, not the network.
//
// Lazy, the initial download is the shell and the one page being opened.
//
// Login and AuthCallback stay STATIC on purpose. They are the first thing a
// signed-out visitor sees, and making the sign-in screen wait for a second
// round trip is exactly the wrong place to save a few kilobytes.

import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'

import AppShell from '@/components/layout/AppShell'
import ProtectedRoute from '@/components/common/ProtectedRoute'
import PlansWelcomeGate from '@/components/common/PlansWelcomeGate'
import PageFallback from '@/components/common/PageFallback'

// The two screens a signed-out person can reach. Not lazy — see above.
import LoginPage from '@/pages/Login'
import AuthCallback from '@/pages/AuthCallback'

const Dashboard        = lazy(() => import('@/pages/Dashboard'))
const ChatPage         = lazy(() => import('@/pages/Chat'))
const TasksPage        = lazy(() => import('@/pages/Tasks'))
const GoalsPage        = lazy(() => import('@/pages/Goals'))
const CalendarPage     = lazy(() => import('@/pages/Calendar'))
const AgentsPage       = lazy(() => import('@/pages/Agents'))
const JournalPage      = lazy(() => import('@/pages/Journal'))
const HabitsPage       = lazy(() => import('@/pages/Habits'))
const AnalyticsPage    = lazy(() => import('@/pages/Analytics'))
const IntegrationsPage = lazy(() => import('@/pages/Integrations'))
const SettingsPage     = lazy(() => import('@/pages/Settings'))
const MemoryPage       = lazy(() => import('@/pages/Memory'))
const JourneyPage      = lazy(() => import('@/pages/Journey'))
const SharedPathPage   = lazy(() => import('@/pages/SharedPath'))
const AdminPage        = lazy(() => import('@/pages/Admin'))
const PlansPage        = lazy(() => import('@/pages/Plans'))
const HandbookPage     = lazy(() => import('@/pages/Handbook'))

/**
 * The gap while a page's code arrives.
 *
 * Delayed by 200ms before it shows anything. A chunk on a warm connection
 * lands in 30–80ms, and a spinner that appears and vanishes inside a tenth of
 * a second reads as a flicker — worse than a moment of stillness. Slower than
 * that and the spinner is genuinely wanted.
 */

/** Wrap a lazy page in its own boundary, so one slow chunk blanks one page. */
const page = (Component) => (
  <Suspense fallback={<PageFallback />}>
    <Component />
  </Suspense>
)

export const router = createBrowserRouter([
  {
    path: '/shared/:token',
    element: page(SharedPathPage),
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
        {/* Sends a brand-new account to the plans page once, and never
            again. See PlansWelcomeGate. */}
        <PlansWelcomeGate>
          <AppShell />
        </PlansWelcomeGate>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: page(Dashboard) },
      { path: 'chat', element: page(ChatPage) },
      { path: 'tasks', element: page(TasksPage) },
      { path: 'goals', element: page(GoalsPage) },
      { path: 'calendar', element: page(CalendarPage) },
      { path: 'agents', element: page(AgentsPage) },
      { path: 'journal', element: page(JournalPage) },
      { path: 'habits', element: page(HabitsPage) },
      { path: 'journey', element: page(JourneyPage) },
      { path: 'analytics', element: page(AnalyticsPage) },
      { path: 'integrations', element: page(IntegrationsPage) },
      { path: 'settings', element: page(SettingsPage) },
      { path: 'memory', element: page(MemoryPage) },
      // Reachable any time, not only at signup — every Upgrade button in the
      // app should land here rather than throwing someone straight at Stripe.
      { path: 'plans', element: page(PlansPage) },
      // The manual. Lazy like every other page, so its content only downloads
      // for someone who opens it.
      { path: 'handbook', element: page(HandbookPage) },
      // Rendering is gated by useIsAdmin(); the admin edge function re-checks
      // is_admin() server-side on every action.
      { path: 'admin', element: page(AdminPage) },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
], {
  future: {
    v7_startTransition: true,
    v7_relativeSplatPath: true,
  },
})
