import { useEffect } from 'react'
import { useSpring, animated, config } from '@react-spring/web'
import { Box, Typography, alpha } from '@mui/material'
import { tokens } from '@/theme'

// ─── Animated number counter ─────────────────────────────────────────────────
export function SpringCounter({ value, prefix = '', suffix = '', decimals = 0, sx = {} }) {
  const [spring, api] = useSpring(() => ({ val: 0 }))

  useEffect(() => {
    api.start({ val: value, config: config.slow })
  }, [value])

  return (
    <animated.span style={{ display: 'inline-block', ...sx }}>
      {spring.val.to((v) =>
        `${prefix}${decimals > 0 ? v.toFixed(decimals) : Math.round(v)}${suffix}`
      )}
    </animated.span>
  )
}

// ─── Animated progress bar with spring physics ───────────────────────────────
export function SpringProgress({ value, color = tokens.gold[400], height = 5, sx = {} }) {
  const spring = useSpring({
    width: `${value}%`,
    config: { tension: 90, friction: 22 },
  })

  return (
    <Box
      sx={{
        height,
        borderRadius: height,
        background: tokens.border.subtle,
        overflow: 'hidden',
        ...sx,
      }}
    >
      <animated.div
        style={{
          height: '100%',
          borderRadius: height,
          background: `linear-gradient(90deg, ${color}CC, ${color})`,
          boxShadow: `0 0 8px ${color}55`,
          ...spring,
        }}
      />
    </Box>
  )
}

// ─── Agent pulse indicator — organic breathing animation ─────────────────────
export function AgentPulse({ status = 'idle', size = 10 }) {
  const colorMap = {
    idle:      tokens.text.muted,
    running:   tokens.sage[400],
    scheduled: tokens.ice[400],
    error:     tokens.status.error,
    paused:    tokens.status.warning,
  }
  const color = colorMap[status] ?? tokens.text.muted
  const isRunning = status === 'running'

  const { scale, opacity } = useSpring({
    from: { scale: 1, opacity: 0.7 },
    to: isRunning
      ? [
          { scale: 1.5, opacity: 0.2 },
          { scale: 1,   opacity: 0.7 },
        ]
      : { scale: 1, opacity: 1 },
    loop: isRunning,
    config: { duration: 1200 },
  })

  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      {/* Pulse ring */}
      {isRunning && (
        <animated.div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            background: color,
            scale,
            opacity,
          }}
        />
      )}
      {/* Core dot */}
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          borderRadius: '50%',
          bgcolor: color,
          boxShadow: isRunning ? `0 0 ${size}px ${color}` : 'none',
        }}
      />
    </Box>
  )
}

// ─── Spring card hover effect ─────────────────────────────────────────────────
export function SpringCard({ children, onClick, sx = {} }) {
  const [spring, api] = useSpring(() => ({
    y: 0,
    scale: 1,
    shadow: 0,
    config: { tension: 280, friction: 20 },
  }))

  return (
    <animated.div
      onClick={onClick}
      onMouseEnter={() => api.start({ y: -3, scale: 1.01, shadow: 16 })}
      onMouseLeave={() => api.start({ y: 0, scale: 1, shadow: 0 })}
      style={{
        translateY: spring.y,
        scale: spring.scale,
        boxShadow: spring.shadow.to((s) => `0 ${s}px ${s * 2.5}px rgba(0,0,0,${s * 0.025})`),
        cursor: onClick ? 'pointer' : 'default',
        borderRadius: 12,
        ...sx,
      }}
    >
      {children}
    </animated.div>
  )
}
