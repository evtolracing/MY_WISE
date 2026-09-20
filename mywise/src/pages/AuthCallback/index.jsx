import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Box, CircularProgress, Typography } from '@mui/material'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { tokens } from '@/theme'

export default function AuthCallback() {
  const navigate = useNavigate()

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (event === 'SIGNED_IN' && session) {
          // Capture and persist Google OAuth provider tokens before navigating
          // provider_token is only available in this callback — lost after navigation
          if (session.provider_token) {
            await useAuthStore.getState().persistProviderTokens(session)
          }
          navigate('/', { replace: true })
        } else if (event === 'SIGNED_OUT') {
          navigate('/login', { replace: true })
        }
      }
    )
    return () => subscription.unsubscribe()
  }, [navigate])

  return (
    <Box
      sx={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: tokens.bg.base,
        gap: 2,
      }}
    >
      <CircularProgress size={28} sx={{ color: tokens.gold[400] }} />
      <Typography variant="body2">Completing authentication…</Typography>
    </Box>
  )
}
