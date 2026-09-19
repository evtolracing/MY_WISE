import { RouterProvider } from 'react-router-dom'
import { ThemeProvider, CssBaseline } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { Provider as JotaiProvider } from 'jotai'
import { useEffect, useMemo, Suspense, lazy, Component, createContext, useContext } from 'react'
import { buildTheme } from '@/theme'
import { useThemeMode } from '@/theme/useThemeMode'
import { router } from '@/router'
import { useAuthStore } from '@/store/auth'
import { supabase } from '@/lib/supabase'
import { WiseToaster } from '@/components/common/WiseToaster'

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
  const { initialize, setSession, loadProfile } = useAuthStore()

  useEffect(() => {
    // Subscribe first, then do the initial getSession.
    // onAuthStateChange fires INITIAL_SESSION synchronously for the
    // first call, so we don't need a separate initialize() race.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        setSession(session)
        useAuthStore.setState({ loading: false, initialized: true })
        if (session?.user) {
          // Persist Google OAuth tokens when they appear (only available
          // on the SIGNED_IN event right after OAuth redirect)
          if (session.provider_token) {
            useAuthStore.getState().persistProviderTokens(session)
          }
          await loadProfile(session.user.id)
          queryClient.invalidateQueries()
        } else {
          queryClient.clear()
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
  }, [])

  return children
}

/** Lets any component read or change the theme preference. */
export const ThemeModeContext = createContext(null)
export const useAppTheme = () => useContext(ThemeModeContext)

export default function App() {
  const mode = useThemeMode()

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
            <Suspense fallback={null}>
              <ParticleBackground />
            </Suspense>
            <RouterProvider router={router} future={{ v7_startTransition: true }} />
            <WiseToaster />
          </AuthProvider>
        </ThemeProvider>
        </ThemeModeContext.Provider>
        {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
      </QueryClientProvider>
    </JotaiProvider>
  )
}
