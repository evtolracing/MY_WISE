import { Box, Typography } from '@mui/material'
import { tokens } from '@/theme'

export default function IntegrationsPage() {
  return (
    <Box sx={{ p: 3 }}>
      <Typography
        sx={{
          fontFamily: '"Instrument Serif", serif',
          fontSize: '2rem',
          color: tokens.text.primary,
          mb: 1,
        }}
      >
        Integrations
      </Typography>
      <Typography variant="body2">
        This module is being built in the next stage. Stay tuned.
      </Typography>
    </Box>
  )
}
