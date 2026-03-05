import { RouterProvider } from 'react-router-dom'
import { ThemeProvider, CssBaseline } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { Provider as JotaiProvider } from 'jotai'
import { useEffect, Suspense, lazy, Component } from 'react'
import { theme } from '@/theme'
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
    initialize()
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        setSession(session)
        // Ensure loading resolves even if initialize() is slow
        const store = useAuthStore.getState()
        if (!store.initialized) {
          useAuthStore.setState({ loading: false, initialized: true })
        }
        if (session?.user) {
          await loadProfile(session.user.id)
          queryClient.invalidateQueries()
        } else {
          queryClient.clear()
        }
      }
    )
    return () => subscription.unsubscribe()
  }, [])

  return children
}

export default function App() {
  return (
    <JotaiProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme}>
          <CssBaseline />
          <AuthProvider>
            <Suspense fallback={null}>
              <ParticleBackground />
            </Suspense>
            <RouterProvider router={router} future={{ v7_startTransition: true }} />
            <WiseToaster />
          </AuthProvider>
        </ThemeProvider>
        {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
      </QueryClientProvider>
    </JotaiProvider>
  )
}
