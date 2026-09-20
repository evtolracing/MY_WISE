import { Navigate } from 'react-router-dom'
import { Box, CircularProgress } from '@mui/material'
import { useAuthStore } from '@/store/auth'
import { tokens } from '@/theme'

export default function ProtectedRoute({ children }) {
  const { user, loading, initialized } = useAuthStore()

  // If we have a user, always render — don't block on loading
  if (user) return children

  // Still initializing (no user yet) — show spinner
  if (!initialized || loading) {
    return (
      <Box
        sx={{
          height: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: tokens.bg.base,
        }}
      >
        <CircularProgress size={28} sx={{ color: tokens.gold[400] }} />
      </Box>
    )
  }

  // Initialized, not loading, no user — redirect to login
  return <Navigate to="/login" replace />
}
