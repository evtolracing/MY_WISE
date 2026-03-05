import { createTheme, alpha } from '@mui/material/styles'

// ─── Obsidian Intelligence Palette ───────────────────────────────────────────
// Deep obsidian blacks · Warm amber gold · Radix sage · Ice blue accents
// NOT purple gradients. NOT generic AI. Something genuinely new.

export const tokens = {
  // Backgrounds — layered depth
  bg: {
    base:    '#080B10',   // true base — deepest layer
    surface: '#0D1117',   // cards, panels
    raised:  '#131923',   // elevated surfaces
    overlay: '#1A2130',   // modals, popovers
    subtle:  '#0F1520',   // hover states
  },
  // Borders — barely-there structure
  border: {
    subtle:  'rgba(255,255,255,0.04)',
    default: 'rgba(255,255,255,0.07)',
    strong:  'rgba(255,255,255,0.12)',
    focus:   'rgba(212,175,82,0.5)',
  },
  // Gold — the signature accent
  gold: {
    50:  '#FDF8E7',
    100: '#F9EEB8',
    200: '#F3DC82',
    300: '#ECC94B',
    400: '#D4AF52',  // ← primary gold
    500: '#B8960E',
    600: '#956C00',
    glow: 'rgba(212,175,82,0.15)',
    glowStrong: 'rgba(212,175,82,0.25)',
  },
  // Sage — secondary accent (Radix-inspired)
  sage: {
    100: '#D5E3DC',
    200: '#9BBDAD',
    300: '#6BA08A',
    400: '#4A8870',  // ← primary sage
    500: '#2E6B54',
    glow: 'rgba(74,136,112,0.12)',
  },
  // Ice — tertiary accent for data/analytics
  ice: {
    100: '#C8E8F5',
    200: '#93CEEA',
    300: '#5AAFDB',
    400: '#2E94C4',  // ← primary ice
    glow: 'rgba(46,148,196,0.12)',
  },
  // Semantic
  status: {
    success: '#3EBA7C',
    warning: '#E8A93C',
    error:   '#E05F5F',
    info:    '#5EB8E8',
  },
  // Text
  text: {
    primary:   '#EDF2F7',
    secondary: '#7A8BA0',
    muted:     '#475568',
    inverse:   '#080B10',
  },
}

export const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: {
      main:        tokens.gold[400],
      light:       tokens.gold[300],
      dark:        tokens.gold[500],
      contrastText: tokens.text.inverse,
    },
    secondary: {
      main:        tokens.sage[400],
      light:       tokens.sage[300],
      dark:        tokens.sage[500],
      contrastText: '#fff',
    },
    info: {
      main: tokens.ice[400],
    },
    success: {
      main: tokens.status.success,
    },
    warning: {
      main: tokens.status.warning,
    },
    error: {
      main: tokens.status.error,
    },
    background: {
      default: tokens.bg.base,
      paper:   tokens.bg.surface,
    },
    text: {
      primary:   tokens.text.primary,
      secondary: tokens.text.secondary,
      disabled:  tokens.text.muted,
    },
    divider: tokens.border.default,
  },

  typography: {
    fontFamily: '"Geist", -apple-system, sans-serif',
    fontWeightLight:   300,
    fontWeightRegular: 400,
    fontWeightMedium:  500,
    fontWeightBold:    700,

    h1: {
      fontFamily: '"Instrument Serif", Georgia, serif',
      fontSize: '2.75rem',
      fontWeight: 400,
      lineHeight: 1.15,
      letterSpacing: '-0.02em',
      color: tokens.text.primary,
    },
    h2: {
      fontFamily: '"Instrument Serif", Georgia, serif',
      fontSize: '2.1rem',
      fontWeight: 400,
      lineHeight: 1.2,
      letterSpacing: '-0.015em',
    },
    h3: {
      fontFamily: '"Geist", sans-serif',
      fontSize: '1.35rem',
      fontWeight: 600,
      lineHeight: 1.3,
      letterSpacing: '-0.01em',
    },
    h4: {
      fontFamily: '"Geist", sans-serif',
      fontSize: '1.1rem',
      fontWeight: 600,
      lineHeight: 1.4,
    },
    h5: {
      fontFamily: '"Geist", sans-serif',
      fontSize: '0.95rem',
      fontWeight: 600,
      letterSpacing: '0.02em',
      textTransform: 'uppercase',
      color: tokens.text.secondary,
    },
    h6: {
      fontFamily: '"Geist", sans-serif',
      fontSize: '0.8rem',
      fontWeight: 600,
      letterSpacing: '0.08em',
      textTransform: 'uppercase',
      color: tokens.text.muted,
    },
    body1: {
      fontSize: '0.9rem',
      lineHeight: 1.6,
      color: tokens.text.primary,
    },
    body2: {
      fontSize: '0.8rem',
      lineHeight: 1.55,
      color: tokens.text.secondary,
    },
    caption: {
      fontSize: '0.72rem',
      letterSpacing: '0.04em',
      color: tokens.text.muted,
    },
    overline: {
      fontSize: '0.68rem',
      fontWeight: 600,
      letterSpacing: '0.12em',
      textTransform: 'uppercase',
    },
    button: {
      fontFamily: '"Geist", sans-serif',
      fontWeight: 500,
      letterSpacing: '0.02em',
      textTransform: 'none',
    },
  },

  shape: {
    borderRadius: 10,
  },

  spacing: 8,

  components: {
    // ── MuiCssBaseline ──────────────────────────────────────────────────────
    MuiCssBaseline: {
      styleOverrides: {
        '*': {
          boxSizing: 'border-box',
          scrollbarWidth: 'thin',
          scrollbarColor: `${tokens.border.strong} transparent`,
        },
        '*::-webkit-scrollbar': { width: '4px', height: '4px' },
        '*::-webkit-scrollbar-track': { background: 'transparent' },
        '*::-webkit-scrollbar-thumb': {
          background: tokens.border.strong,
          borderRadius: '4px',
        },
        html: { height: '100%' },
        body: {
          height: '100%',
          background: tokens.bg.base,
          backgroundImage: `
            radial-gradient(ellipse 80% 50% at 20% -10%, rgba(212,175,82,0.04) 0%, transparent 60%),
            radial-gradient(ellipse 60% 40% at 80% 100%, rgba(74,136,112,0.03) 0%, transparent 60%)
          `,
          backgroundAttachment: 'fixed',
        },
        '#root': { height: '100%', display: 'flex', flexDirection: 'column' },
        '::selection': {
          background: alpha(tokens.gold[400], 0.25),
          color: tokens.text.primary,
        },
      },
    },

    // ── MuiPaper ─────────────────────────────────────────────────────────────
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: 'none',
          backgroundColor: tokens.bg.surface,
          border: `1px solid ${tokens.border.subtle}`,
          '&.MuiPaper-elevation1': {
            boxShadow: '0 1px 3px rgba(0,0,0,0.4), 0 1px 2px rgba(0,0,0,0.3)',
          },
          '&.MuiPaper-elevation2': {
            boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
          },
          '&.MuiPaper-elevation4': {
            boxShadow: '0 8px 32px rgba(0,0,0,0.6), 0 2px 8px rgba(0,0,0,0.4)',
          },
        },
      },
    },

    // ── MuiCard ──────────────────────────────────────────────────────────────
    MuiCard: {
      styleOverrides: {
        root: {
          backgroundImage: 'none',
          backgroundColor: tokens.bg.surface,
          border: `1px solid ${tokens.border.subtle}`,
          borderRadius: 12,
          transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
          '&:hover': {
            borderColor: tokens.border.default,
          },
        },
      },
    },

    // ── MuiButton ────────────────────────────────────────────────────────────
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          padding: '8px 18px',
          fontSize: '0.85rem',
          fontWeight: 500,
          transition: 'all 0.15s ease',
        },
        contained: {
          background: `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
          color: '#0D0D0D',
          boxShadow: `0 2px 12px ${tokens.gold.glow}`,
          '&:hover': {
            background: `linear-gradient(135deg, ${tokens.gold[300]} 0%, ${tokens.gold[200]} 100%)`,
            boxShadow: `0 4px 20px ${tokens.gold.glowStrong}`,
            transform: 'translateY(-1px)',
          },
          '&:active': { transform: 'translateY(0)' },
        },
        outlined: {
          borderColor: tokens.border.default,
          color: tokens.text.secondary,
          '&:hover': {
            borderColor: tokens.gold[400],
            color: tokens.gold[400],
            backgroundColor: tokens.gold.glow,
          },
        },
        text: {
          color: tokens.text.secondary,
          '&:hover': {
            color: tokens.text.primary,
            backgroundColor: tokens.border.subtle,
          },
        },
      },
    },

    // ── MuiIconButton ────────────────────────────────────────────────────────
    MuiIconButton: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          transition: 'all 0.15s ease',
          '&:hover': {
            backgroundColor: tokens.border.subtle,
          },
        },
      },
    },

    // ── MuiTextField ─────────────────────────────────────────────────────────
    MuiTextField: {
      defaultProps: { variant: 'outlined', size: 'small' },
      styleOverrides: {
        root: {
          '& .MuiOutlinedInput-root': {
            backgroundColor: tokens.bg.overlay,
            borderRadius: 8,
            fontSize: '0.875rem',
            '& fieldset': { borderColor: tokens.border.default },
            '&:hover fieldset': { borderColor: tokens.border.strong },
            '&.Mui-focused fieldset': { borderColor: tokens.gold[400] },
          },
          '& .MuiInputLabel-root': {
            fontSize: '0.875rem',
            color: tokens.text.muted,
            '&.Mui-focused': { color: tokens.gold[400] },
          },
        },
      },
    },

    // ── MuiChip ──────────────────────────────────────────────────────────────
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 6,
          fontSize: '0.75rem',
          fontWeight: 500,
          height: 24,
          border: `1px solid ${tokens.border.default}`,
          backgroundColor: tokens.bg.overlay,
        },
      },
    },

    // ── MuiTooltip ───────────────────────────────────────────────────────────
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          backgroundColor: tokens.bg.overlay,
          border: `1px solid ${tokens.border.default}`,
          borderRadius: 6,
          fontSize: '0.75rem',
          color: tokens.text.primary,
          boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
        },
        arrow: {
          color: tokens.bg.overlay,
        },
      },
    },

    // ── MuiLinearProgress ────────────────────────────────────────────────────
    MuiLinearProgress: {
      styleOverrides: {
        root: {
          borderRadius: 4,
          backgroundColor: tokens.border.subtle,
          height: 4,
        },
        bar: {
          borderRadius: 4,
          background: `linear-gradient(90deg, ${tokens.gold[400]}, ${tokens.gold[300]})`,
        },
      },
    },

    // ── MuiDivider ───────────────────────────────────────────────────────────
    MuiDivider: {
      styleOverrides: {
        root: {
          borderColor: tokens.border.subtle,
        },
      },
    },

    // ── MuiListItemButton ────────────────────────────────────────────────────
    MuiListItemButton: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          margin: '1px 0',
          transition: 'all 0.15s ease',
          '&:hover': {
            backgroundColor: tokens.border.subtle,
          },
          '&.Mui-selected': {
            backgroundColor: alpha(tokens.gold[400], 0.1),
            borderLeft: `2px solid ${tokens.gold[400]}`,
            '&:hover': {
              backgroundColor: alpha(tokens.gold[400], 0.15),
            },
          },
        },
      },
    },

    // ── MuiBadge ─────────────────────────────────────────────────────────────
    MuiBadge: {
      styleOverrides: {
        badge: {
          fontSize: '0.65rem',
          fontWeight: 700,
          minWidth: 16,
          height: 16,
          padding: '0 4px',
        },
      },
    },
  },
})

export default theme
