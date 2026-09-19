// src/components/common/ThemeToggle.jsx
//
// Two shapes, one preference:
//   <ThemeToggle />        a single icon button for the header
//   <ThemeModeSelect />    the three-way choice for Settings
//
// Both read the same context, so changing one updates the other immediately.

import {
  IconButton, Tooltip, Box, Typography, ToggleButton, ToggleButtonGroup, alpha,
} from '@mui/material'
import {
  LightModeRounded, DarkModeRounded, SettingsBrightnessRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useAppTheme } from '@/theme/ThemeModeContext'

// Settings keeps all three. 'System' belongs to an explicit choice, not to a
// one-press toggle.
const OPTIONS = [
  { key: 'light',  label: 'Light',  Icon: LightModeRounded },
  { key: 'dark',   label: 'Dark',   Icon: DarkModeRounded },
  { key: 'system', label: 'System', Icon: SettingsBrightnessRounded },
]

/**
 * Always-present header button. One press flips light ↔ dark, the next flips
 * it back — it never lands on "system", so it cannot leave the screen looking
 * unchanged after a press. The icon shows the mode you are switching TO.
 */
export default function ThemeToggle({ size = 'small' }) {
  const theme = useAppTheme()
  if (!theme) return null

  const { resolved, next, toggle } = theme
  const goingLight = next === 'light'
  const Icon = goingLight ? LightModeRounded : DarkModeRounded
  const label = goingLight ? 'Switch to light' : 'Switch to dark'

  return (
    <Tooltip title={label}>
      <IconButton
        size={size}
        onClick={toggle}
        aria-label={label}
        // A screen reader announces the state, not just the destination.
        aria-pressed={resolved === 'light'}
        sx={{
          color: tokens.text.secondary,
          transition: 'color 0.15s, background 0.15s',
          '&:hover': {
            color: tokens.gold[400],
            background: alpha(tokens.gold[400], 0.1),
          },
        }}
      >
        <Icon sx={{ fontSize: 18 }} />
      </IconButton>
    </Tooltip>
  )
}

/** The explicit three-way control, for Settings. */
export function ThemeModeSelect() {
  const theme = useAppTheme()
  if (!theme) return null

  const { preference, resolved, system, setMode } = theme

  return (
    <Box>
      <ToggleButtonGroup
        exclusive
        value={preference}
        onChange={(_, v) => v && setMode(v)}
        size="small"
        sx={{
          '& .MuiToggleButton-root': {
            px: 2, py: 0.85,
            fontSize: '0.82rem',
            textTransform: 'none',
            color: tokens.text.secondary,
            borderColor: tokens.border.default,
            '&.Mui-selected': {
              color: tokens.gold[400],
              background: alpha(tokens.gold[400], 0.1),
              borderColor: alpha(tokens.gold[400], 0.35),
              '&:hover': { background: alpha(tokens.gold[400], 0.14) },
            },
          },
        }}
      >
        {OPTIONS.map(({ key, label, Icon }) => (
          <ToggleButton key={key} value={key}>
            <Icon sx={{ fontSize: 16, mr: 0.75 }} />
            {label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mt: 1.25, lineHeight: 1.6 }}>
        {preference === 'system'
          ? `Following your device, which is currently set to ${system}. It will change with your system through the day.`
          : `Always ${resolved}, whatever your device is set to.`}
      </Typography>
    </Box>
  )
}
