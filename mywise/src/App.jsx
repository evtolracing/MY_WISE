import { RouterProvider } from 'react-router-dom'
import { ThemeProvider, CssBaseline } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { Provider as JotaiProvider } from 'jotai'
import { useEffect, useMemo, Suspense, lazy } from 'react'
import { buildTheme } from '@/theme'
import { shouldRenderAmbient3D } from '@/lib/capability'
import { useThemeMode } from '@/theme/useThemeMode'
import { ThemeModeContext } from '@/theme/ThemeModeContext'
import { router } from '@/router'
import { useAuthStore } from '@/store/auth'
import { profileKeys } from '@/hooks/useProfile'
import { supabase } from '@/lib/supabase'
import { WiseToaster } from '@/components/common/WiseToaster'

// three.js and react-three-fiber are 811kB — a fifth of everything this app
// downloads — for a particle field behind the interface. Lazy was not enough:
// the component rendered unconditionally, so the chunk was fetched on every
// single page load anyway, phones included.
//
// Now the decision comes first and the import happens only if the answer is
// yes. See lib/capability.js; it fails closed.
const ParticleBackground = lazy(() =>
  import('@/components/three/ParticleBackground').catch(() => ({
    default: () => null,
  }))
)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2,
      gcTime: 1000 * 60 * 10,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

function AuthProvider({ children }) {
  const { setSession, loadProfile } = useAuthStore()

  useEffect(() => {
    // Whose data the query cache currently holds.
    //
    // `undefined` means nothing has been cached yet, which is NOT the same as
    // `null` (signed out) — the distinction is what stops the very first auth
    // event from throwing away a cache that is already filling.
    let cachedFor

    // Subscribe first, then do the initial getSession.
    // onAuthStateChange fires INITIAL_SESSION synchronously for the
    // first call, so we don't need a separate initialize() race.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const userId = session?.user?.id ?? null

        setSession(session)
        useAuthStore.setState({ loading: false, initialized: true })

        if (session?.user) {
          // Persist Google OAuth tokens when they appear (only available
          // on the SIGNED_IN event right after OAuth redirect)
          if (session.provider_token) {
            useAuthStore.getState().persistProviderTokens(session)
          }

          // Deliberately NOT awaited.
          //
          // Every query in the app is gated on `enabled: !!user`, and the
          // setSession above satisfies that synchronously — so they are all in
          // flight by now. Awaiting the profile here used to hold the handler
          // open for one round trip before anything else could happen, which
          // put the profile in front of the entire first paint.
          //
          // The result is handed to react-query as well as the store, because
          // useProfile() asks for exactly this row on its own. Seeding the
          // cache means that second request never leaves the browser.
          loadProfile(session.user.id).then((row) => {
            if (row) queryClient.setQueryData(profileKeys.profile, row)
          })
        }

        // Cache lifetime is tied to WHOSE data it is, not to auth events.
        //
        // This used to be an unfiltered invalidateQueries() on every event
        // with a user. Two things were wrong with that. On a cold load it
        // marked the entire cache stale moments after it had been filled, so
        // every query on the page ran twice — about a dozen duplicate requests
        // on the dashboard. And supabase re-emits SIGNED_IN / TOKEN_REFRESHED
        // on its own schedule (hourly, and whenever a backgrounded tab comes
        // back), so the whole app silently refetched at random — the exact
        // behaviour refetchOnWindowFocus:false was set to prevent.
        //
        // Nothing is thrown away while the same person stays signed in.
        if (userId !== cachedFor) {
          // Not on the first event: there is nothing cached to be wrong yet,
          // and clearing here would cancel the requests that just started.
          if (cachedFor !== undefined) queryClient.clear()
          cachedFor = userId
        }
      }
    )

    // Fallback: if onAuthStateChange hasn't resolved within 4s, force loading=false
    const timeout = setTimeout(() => {
      const s = useAuthStore.getState()
      if (!s.initialized) {
        useAuthStore.setState({ loading: false, initialized: true })
      }
    }, 4000)

    return () => {
      subscription.unsubscribe()
      clearTimeout(timeout)
    }
  }, [loadProfile, setSession])

  return children
}

export default function App() {
  const mode = useThemeMode()

  // Decided once, at startup. Re-deciding on resize would tear a WebGL canvas
  // down and rebuild it while someone drags a window, which is worse than
  // either answer.
  const ambient = useMemo(() => shouldRenderAmbient3D(), [])

  // buildTheme() rewrites the shared `tokens` object as a side effect, so it
  // must run during render, before children read tokens. The `key` on
  // ThemeProvider then remounts the tree, guaranteeing every component
  // re-reads the new palette — the ~500 direct `tokens.x` call sites do not
  // subscribe to anything, so a plain context change would leave stale colours
  // behind on any component that happened not to re-render.
  const muiTheme = useMemo(() => buildTheme(mode.resolved), [mode.resolved])

  return (
    <JotaiProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeModeContext.Provider value={mode}>
        <ThemeProvider key={mode.resolved} theme={muiTheme}>
          <CssBaseline />
          <AuthProvider>
            {ambient && (
              <Suspense fallback={null}>
                <ParticleBackground />
              </Suspense>
            )}
            <RouterProvider router={router} future={{ v7_startTransition: true }} />
            <WiseToaster />
          </AuthProvider>
        </ThemeProvider>
        </ThemeModeContext.Provider>
        {/* Bottom-LEFT, deliberately.
            React Query Devtools v5 moved its toggle to the bottom-right, which
            is where the agent tracker lives — and the devtools button renders
            at z-index 99999, so it sat on top of it and the tracker could not
            be opened. The dev tool is the thing that moves, not the product. */}
        {import.meta.env.DEV && (
          <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
        )}
      </QueryClientProvider>
    </JotaiProvider>
  )
}
