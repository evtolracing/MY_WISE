import { Navigate } from 'react-router-dom'
import { Box, CircularProgress } from '@mui/material'
import { useAuthStore } from '@/store/auth'
import { tokens } from '@/theme'

export default function ProtectedRoute({ children }) {
  const { user, loading, initialized } = useAuthStore()

  if (!initialized || loading) {
    return (
      <Box
        sx={{
          height: '100vh',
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

  if (!user) {
    return <Navigate to="/login" replace />
  }

  return children
}
