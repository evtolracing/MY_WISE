import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import {
  Box, Typography, TextField, Button, Divider,
  InputAdornment, IconButton, Alert, Link, alpha,
} from '@mui/material'
import {
  EmailRounded, LockRounded, VisibilityRounded,
  VisibilityOffRounded, LightbulbRounded, Google,
  MarkEmailReadRounded,
} from '@mui/icons-material'
import { motion } from 'framer-motion'
import { useAuthStore } from '@/store/auth'
import { tokens } from '@/theme'

// signin | signup | reset
const MODES = {
  signin: {
    heading: 'Welcome back',
    sub:     'Sign in to your intelligence hub',
    cta:     'Sign In',
    busy:    'Signing in…',
  },
  signup: {
    heading: 'Create your account',
    sub:     'Free to start. The AI is what Pro unlocks.',
    cta:     'Create account',
    busy:    'Creating account…',
  },
  reset: {
    heading: 'Reset your password',
    sub:     'We will email you a link to set a new one.',
    cta:     'Send reset link',
    busy:    'Sending…',
  },
}

export default function LoginPage() {
  const {
    user, signInWithGoogle, signInWithEmail, signUp, requestPasswordReset,
  } = useAuthStore()

  const [mode, setMode]         = useState('signin')
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)
  const [notice, setNotice]     = useState(null)

  if (user) return <Navigate to="/" replace />

  const copy = MODES[mode]

  const switchMode = (next) => {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)
    setNotice(null)
    setLoading(true)

    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password)
      } else if (mode === 'signup') {
        const { needsConfirmation } = await signUp(email, password)
        if (needsConfirmation) {
          setNotice(
            `Check ${email} for a confirmation link. Your account is ready once you click it.`,
          )
          setPassword('')
        }
      } else {
        await requestPasswordReset(email)
        // Deliberately the same message whether or not the address exists —
        // telling a stranger which emails have accounts is an information leak.
        setNotice(
          `If an account exists for ${email}, a reset link is on its way.`,
        )
      }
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
        // dvh, and start-aligned when it cannot fit.
        //
        // Two bugs shared this one node. `100vh` on mobile Safari is the
        // height with the address bar hidden, so the card sat lower than the
        // visible area. And `alignItems: center` on a flex column that
        // overflows pushes content past BOTH edges — with the keyboard up the
        // viewport halves, and the logo and heading scrolled off the top with
        // no way to reach them again.
        minHeight: '100dvh',
        display: 'flex',
        alignItems: { xs: 'flex-start', sm: 'center' },
        justifyContent: 'center',
        background: tokens.bg.base,
        backgroundImage: `
          radial-gradient(ellipse 60% 50% at 15% 20%, ${alpha(tokens.gold[400], 0.06)} 0%, transparent 60%),
          radial-gradient(ellipse 50% 60% at 85% 80%, ${alpha(tokens.sage[400], 0.04)} 0%, transparent 60%)
        `,
        px: 2,
        py: 6,
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.4, 0, 0.2, 1] }}
      >
        {/* maxWidth, not a bare width. The parent's px:2 leaves 358px on a
            390px phone, so a hard 400 overflowed the screen sideways on the
            very first page anyone sees. */}
        <Box sx={{ width: 400, maxWidth: '100%' }}>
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
              {copy.heading}
            </Typography>
            <Typography variant="body2" sx={{ mb: 3 }}>
              {copy.sub}
            </Typography>

            {error && (
              <Alert severity="error" sx={{ mb: 2, fontSize: '0.8rem' }}>
                {error}
              </Alert>
            )}

            {notice && (
              <Alert
                severity="success"
                icon={<MarkEmailReadRounded sx={{ fontSize: 19 }} />}
                sx={{ mb: 2, fontSize: '0.8rem' }}
              >
                {notice}
              </Alert>
            )}

            {mode !== 'reset' && (
              <>
                <Button
                  fullWidth
                  variant="outlined"
                  startIcon={<Google />}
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
              </>
            )}

            <Box component="form" onSubmit={handleSubmit}>
              <TextField
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                fullWidth
                required
                autoComplete="email"
                sx={{ mb: 1.5 }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <EmailRounded sx={{ fontSize: 18, color: tokens.text.muted }} />
                    </InputAdornment>
                  ),
                }}
              />

              {mode !== 'reset' && (
                <TextField
                  label="Password"
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  fullWidth
                  required
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  helperText={mode === 'signup' ? 'At least 8 characters.' : undefined}
                  inputProps={mode === 'signup' ? { minLength: 8 } : undefined}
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
                          aria-label={showPass ? 'Hide password' : 'Show password'}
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
              )}

              <Button
                type="submit"
                fullWidth
                variant="contained"
                disabled={loading}
                sx={{ py: 1.25, fontSize: '0.9rem' }}
              >
                {loading ? copy.busy : copy.cta}
              </Button>
            </Box>

            {/* Mode switching */}
            <Box sx={{ mt: 2.5, textAlign: 'center' }}>
              {mode === 'signin' && (
                <>
                  <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted }}>
                    New here?{' '}
                    <Link component="button" type="button" onClick={() => switchMode('signup')}
                      sx={{ fontSize: 'inherit', color: tokens.gold[400] }}>
                      Create an account
                    </Link>
                  </Typography>
                  <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: tokens.text.muted }}>
                    <Link component="button" type="button" onClick={() => switchMode('reset')}
                      sx={{ fontSize: 'inherit', color: tokens.text.muted }}>
                      Forgot your password?
                    </Link>
                  </Typography>
                </>
              )}

              {mode === 'signup' && (
                <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted }}>
                  Already have an account?{' '}
                  <Link component="button" type="button" onClick={() => switchMode('signin')}
                    sx={{ fontSize: 'inherit', color: tokens.gold[400] }}>
                    Sign in
                  </Link>
                </Typography>
              )}

              {mode === 'reset' && (
                <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted }}>
                  <Link component="button" type="button" onClick={() => switchMode('signin')}
                    sx={{ fontSize: 'inherit', color: tokens.gold[400] }}>
                    Back to sign in
                  </Link>
                </Typography>
              )}
            </Box>

            {mode === 'signup' && (
              <Typography
                variant="caption"
                sx={{ display: 'block', textAlign: 'center', mt: 2, color: tokens.text.muted, lineHeight: 1.6 }}
              >
                By creating an account you agree to the{' '}
                <Link href="/terms" target="_blank" rel="noopener" sx={{ color: tokens.text.secondary }}>
                  Terms
                </Link>{' '}
                and{' '}
                <Link href="/privacy" target="_blank" rel="noopener" sx={{ color: tokens.text.secondary }}>
                  Privacy Policy
                </Link>.
              </Typography>
            )}
          </Box>
        </Box>
      </motion.div>
    </Box>
  )
}
