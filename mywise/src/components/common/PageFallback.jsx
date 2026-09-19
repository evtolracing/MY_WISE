import { Box, CircularProgress } from '@mui/material'
import { tokens } from '@/theme'

/**
 * The gap while a page's code arrives.
 *
 * Delayed by 200ms before it shows anything. A chunk on a warm connection
 * lands in 30–80ms, and a spinner that appears and vanishes inside a tenth of
 * a second reads as a flicker — worse than a moment of stillness. Slower than
 * that and the spinner is genuinely wanted.
 */
export default function PageFallback() {
  return (
    <Box sx={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      minHeight: 240, width: '100%',
      animation: 'wise-fade-in 120ms ease-out 200ms both',
      '@keyframes wise-fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
    }}>
      <CircularProgress size={22} sx={{ color: tokens.gold[400] }} />
    </Box>
  )
}
