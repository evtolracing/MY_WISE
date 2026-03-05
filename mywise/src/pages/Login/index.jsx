import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import {
  Box, Typography, TextField, Button, Divider,
  InputAdornment, IconButton, Alert, alpha,
} from '@mui/material'
import {
  EmailRounded, LockRounded, VisibilityRounded,
  VisibilityOffRounded, LightbulbRounded, GoogleRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { useAuthStore } from '@/store/auth'
import { tokens } from '@/theme'

export default function LoginPage() {
  const { user, signInWithGoogle, signInWithEmail } = useAuthStore()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  if (user) return <Navigate to="/" replace />

  const handleEmail = async (e) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      await signInWithEmail(email, password)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const handleGoogle = async () => {
    setError(null)
    setLoading(true)
    try {
      await signInWithGoogle()
    } catch (err) {
      setError(err.message)
      setLoading(false)
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: tokens.bg.base,
        backgroundImage: `
          radial-gradient(ellipse 60% 50% at 15% 20%, ${alpha(tokens.gold[400], 0.06)} 0%, transparent 60%),
          radial-gradient(ellipse 50% 60% at 85% 80%, ${alpha(tokens.sage[400], 0.04)} 0%, transparent 60%)
        `,
        px: 2,
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.4, 0, 0.2, 1] }}
      >
        <Box sx={{ width: 400 }}>
          {/* Logo */}
          <Box sx={{ textAlign: 'center', mb: 4 }}>
            <Box
              sx={{
                width: 56,
                height: 56,
                borderRadius: '16px',
                background: `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                mx: 'auto',
                mb: 2.5,
                boxShadow: `0 0 40px ${tokens.gold.glowStrong}`,
              }}
            >
              <LightbulbRounded sx={{ fontSize: 28, color: '#0D0D0D' }} />
            </Box>
            <Typography
              sx={{
                fontFamily: '"Instrument Serif", serif',
                fontSize: '2rem',
                fontWeight: 400,
                color: tokens.text.primary,
                mb: 0.5,
              }}
            >
              MY WISE
            </Typography>
            <Typography variant="body2">
              Your personal AI life command center
            </Typography>
          </Box>

          {/* Form card */}
          <Box
            sx={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: '16px',
              p: 3.5,
              boxShadow: '0 24px 80px rgba(0,0,0,0.4)',
            }}
          >
            <Typography variant="h3" sx={{ mb: 0.5 }}>
              Welcome back
            </Typography>
            <Typography variant="body2" sx={{ mb: 3 }}>
              Sign in to access your intelligence hub
            </Typography>

            {error && (
              <Alert severity="error" sx={{ mb: 2, fontSize: '0.8rem' }}>
                {error}
              </Alert>
            )}

            {/* Google Sign In */}
            <Button
              fullWidth
              variant="outlined"
              startIcon={<GoogleRounded />}
              onClick={handleGoogle}
              disabled={loading}
              sx={{
                mb: 2.5,
                py: 1.1,
                fontSize: '0.875rem',
                borderColor: tokens.border.default,
                color: tokens.text.primary,
                '&:hover': {
                  borderColor: tokens.border.strong,
                  background: tokens.border.subtle,
                },
              }}
            >
              Continue with Google
            </Button>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2.5 }}>
              <Divider sx={{ flex: 1 }} />
              <Typography variant="caption">or</Typography>
              <Divider sx={{ flex: 1 }} />
            </Box>

            <Box component="form" onSubmit={handleEmail}>
              <TextField
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                fullWidth
                required
                sx={{ mb: 1.5 }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <EmailRounded sx={{ fontSize: 18, color: tokens.text.muted }} />
                    </InputAdornment>
                  ),
                }}
              />

              <TextField
                label="Password"
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                fullWidth
                required
                sx={{ mb: 2.5 }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <LockRounded sx={{ fontSize: 18, color: tokens.text.muted }} />
                    </InputAdornment>
                  ),
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        size="small"
                        onClick={() => setShowPass((s) => !s)}
                        edge="end"
                      >
                        {showPass ? (
                          <VisibilityOffRounded sx={{ fontSize: 16 }} />
                        ) : (
                          <VisibilityRounded sx={{ fontSize: 16 }} />
                        )}
                      </IconButton>
                    </InputAdornment>
                  ),
                }}
              />

              <Button
                type="submit"
                fullWidth
                variant="contained"
                disabled={loading}
                sx={{ py: 1.25, fontSize: '0.9rem' }}
              >
                {loading ? 'Signing in…' : 'Sign In'}
              </Button>
            </Box>

            <Typography
              variant="caption"
              sx={{ display: 'block', textAlign: 'center', mt: 2.5, color: tokens.text.muted }}
            >
              This is your private system. No account sharing.
            </Typography>
          </Box>
        </Box>
      </motion.div>
    </Box>
  )
}
