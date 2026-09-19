import { createTheme, alpha } from '@mui/material/styles'

// ─── Obsidian Intelligence Palette ───────────────────────────────────────────
// Deep obsidian blacks · Warm amber gold · Radix sage · Ice blue accents
// NOT purple gradients. NOT generic AI. Something genuinely new.
//
// TWO PALETTES, ONE OBJECT.
// `tokens` is a live, MUTABLE object. Roughly five hundred call sites across the
// app read `tokens.bg.surface`, `alpha(tokens.gold[400], 0.1)` and friends
// directly, so the values have to stay real colour strings — MUI's alpha()
// cannot parse a CSS custom property, which rules out the usual var(--x)
// approach. Instead, applyTokens() rewrites this same object in place and the
// tree re-renders, so every one of those call sites picks up the new palette
// without a single component change.

export const DARK = {
  bg: {
    base:    '#080B10',   // true base — deepest layer
    surface: '#0D1117',   // cards, panels
    raised:  '#131923',   // elevated surfaces
    overlay: '#1A2130',   // modals, popovers
    subtle:  '#0F1520',   // hover states
  },
  border: {
    subtle:  'rgba(255,255,255,0.04)',
    default: 'rgba(255,255,255,0.07)',
    strong:  'rgba(255,255,255,0.12)',
    focus:   'rgba(212,175,82,0.5)',
  },
  gold: {
    50: '#FDF8E7', 100: '#F9EEB8', 200: '#F3DC82', 300: '#ECC94B',
    400: '#D4AF52',  // ← primary gold
    500: '#B8960E', 600: '#956C00',
    glow: 'rgba(212,175,82,0.15)',
    glowStrong: 'rgba(212,175,82,0.25)',
  },
  sage: {
    100: '#D5E3DC', 200: '#9BBDAD', 300: '#6BA08A',
    400: '#4A8870', 500: '#2E6B54',
    glow: 'rgba(74,136,112,0.12)',
  },
  ice: {
    100: '#C8E8F5', 200: '#93CEEA', 300: '#5AAFDB', 400: '#2E94C4',
    glow: 'rgba(46,148,196,0.12)',
  },
  status: {
    success: '#3EBA7C', warning: '#E8A93C', error: '#E05F5F', info: '#5EB8E8',
  },
  text: {
    primary:   '#EDF2F7',
    secondary: '#7A8BA0',
    // Nudged up from #475568, which was only 2.60:1 on the base background —
    // below even the 3:1 bar for de-emphasised UI. This is 3.6:1 and reads as
    // the same slate.
    muted:     '#5A6B82',
    inverse:   '#080B10',   // text ON an accent fill
  },
  // Not a colour: things the theme itself needs to branch on.
  meta: {
    mode: 'dark',
    shadow: (n) => `0 ${n}px ${n * 4}px rgba(0,0,0,${0.3 + n * 0.04})`,
    pageGlow: `
      radial-gradient(ellipse 80% 50% at 20% -10%, rgba(212,175,82,0.04) 0%, transparent 60%),
      radial-gradient(ellipse 60% 40% at 80% 100%, rgba(74,136,112,0.03) 0%, transparent 60%)
    `,
  },
}

// ─── Daylight ────────────────────────────────────────────────────────────────
// Warm paper rather than clinical white, so it reads as the same product in
// daylight rather than a different one. Every foreground colour here clears
// WCAG AA (4.5:1) against both #FAF8F4 and #FFFFFF — asserted in
// theme.test.js, because a light theme is exactly where contrast quietly rots.
//
// The gold had to move a long way: #D4AF52 is 9.4:1 on obsidian but only
// 2.2:1 on white, which is unreadable. The daylight gold is darker and the
// filled-button text flips to white to compensate.

export const LIGHT = {
  bg: {
    base:    '#FAF8F4',   // warm paper
    surface: '#FFFFFF',
    raised:  '#FFFFFF',
    overlay: '#FFFFFF',
    subtle:  '#F1EDE6',
  },
  border: {
    subtle:  'rgba(16,20,28,0.06)',
    default: 'rgba(16,20,28,0.11)',
    strong:  'rgba(16,20,28,0.18)',
    focus:   'rgba(138,109,18,0.45)',
  },
  gold: {
    50: '#FDF9EC', 100: '#F6EDC9', 200: '#DCC471', 300: '#A5851F',
    400: '#8A6D12',  // ← primary gold, 4.9:1 on white
    500: '#6E5609', 600: '#553F04',
    glow: 'rgba(138,109,18,0.10)',
    glowStrong: 'rgba(138,109,18,0.18)',
  },
  sage: {
    100: '#E3EEE8', 200: '#A9C7B8', 300: '#5C8E77',
    400: '#2F6B54', 500: '#1F5340',
    glow: 'rgba(47,107,84,0.10)',
  },
  ice: {
    100: '#DFF0F8', 200: '#9CCBE2', 300: '#4E92B5', 400: '#1E6E96',
    glow: 'rgba(30,110,150,0.10)',
  },
  status: {
    success: '#1F7A4D', warning: '#8A5E04', error: '#B5352A', info: '#1E6E96',
  },
  text: {
    primary:   '#191E27',
    secondary: '#4C5869',
    muted:     '#626D84',
    inverse:   '#FFFFFF',
  },
  meta: {
    mode: 'light',
    // Daylight shadows are tighter and far softer; the dark theme's heavy
    // drop shadows look like smudges on paper.
    shadow: (n) => `0 ${n}px ${n * 3}px rgba(16,20,28,${0.04 + n * 0.012})`,
    pageGlow: `
      radial-gradient(ellipse 80% 50% at 20% -10%, rgba(138,109,18,0.05) 0%, transparent 60%),
      radial-gradient(ellipse 60% 40% at 80% 100%, rgba(47,107,84,0.04) 0%, transparent 60%)
    `,
  },
}

export const PALETTES = { dark: DARK, light: LIGHT }

/**
 * The live palette. Mutated in place by applyTokens so that every existing
 * `import { tokens }` keeps working and keeps pointing at the current mode.
 */
export const tokens = JSON.parse(JSON.stringify(
  { bg: DARK.bg, border: DARK.border, gold: DARK.gold, sage: DARK.sage,
    ice: DARK.ice, status: DARK.status, text: DARK.text },
))
tokens.meta = { ...DARK.meta }

/** Overwrite `tokens` in place with the named palette. Returns the mode used. */
export function applyTokens(mode) {
  const next = PALETTES[mode] ?? DARK
  for (const group of Object.keys(next)) {
    if (group === 'meta') { tokens.meta = { ...next.meta }; continue }
    // Replace the group's contents rather than the group object, so anything
    // holding a reference to tokens.bg (etc.) still sees the update.
    for (const key of Object.keys(tokens[group] ?? {})) delete tokens[group][key]
    Object.assign(tokens[group], next[group])
  }
  return next.meta.mode
}

export function buildTheme(mode = 'dark') {
  applyTokens(mode)
  const t = tokens
  return createTheme({
  palette: {
    mode: t.meta.mode,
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
        // ── The phone ────────────────────────────────────────────────────
        //
        // Most of this app is read on a phone, and four of the five things
        // below are invisible until they are missing.
        ':root': {
          // The notch, the home indicator, the rounded corners. Exposed as
          // variables so components can respect them without every one of
          // them repeating the env() incantation — and so they are 0 on a
          // desktop rather than needing a media query.
          '--safe-top': 'env(safe-area-inset-top, 0px)',
          '--safe-bottom': 'env(safe-area-inset-bottom, 0px)',
          '--safe-left': 'env(safe-area-inset-left, 0px)',
          '--safe-right': 'env(safe-area-inset-right, 0px)',
          // The bottom tab bar's height, so scrollable content can end above
          // it instead of behind it.
          '--bottom-nav': '0px',
        },

        html: {
          height: '100%',
          // iOS Safari zooms the whole page when a control smaller than 16px
          // is focused, and never zooms back out. Fixed at the input instead
          // (see MuiInputBase below); this stops a stray pinch leaving someone
          // stranded at 3x with no way back.
          WebkitTextSizeAdjust: '100%',
        },
        body: {
          height: '100%',
          background: tokens.bg.base,
          backgroundImage: t.meta.pageGlow,
          // Tells the browser to render native scrollbars, form controls and
          // the like for this mode. Without it the daylight theme gets dark
          // scrollbars and a dark autofill background.
          colorScheme: t.meta.mode,
          backgroundAttachment: 'fixed',
          // Stops the whole page rubber-banding when an inner list is scrolled
          // to its end — on iOS that bounce reveals the page background behind
          // the app and looks broken.
          overscrollBehaviorY: 'none',
        },
        '#root': {
          // NOT 100vh. On mobile Safari `vh` is the height WITHOUT the address
          // bar, so a full-height layout is always taller than the screen and
          // the bottom of the app sits permanently under the browser chrome.
          // dvh is the live height; the vh line is the fallback for anything
          // that has not caught up.
          height: '100%',
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
        },
        '::selection': {
          background: alpha(tokens.gold[400], 0.25),
          color: tokens.text.primary,
        },

        // ── Entrance animation ───────────────────────────────────────────
        //
        // Every "fade up into place" in this app runs off this one keyframe.
        // It replaces GSAP, which was 150kB (58kB gzipped) of animation engine
        // — with ScrollTrigger, Flip and TextPlugin all registered and none of
        // them used — imported by ten pages including the one people land on,
        // to do exactly this and nothing else.
        //
        // The distance and scale are per-element, set inline as custom
        // properties by src/lib/entrance.js. The fallbacks here are what an
        // element gets if it sets neither.
        '@keyframes wise-rise-in': {
          from: {
            opacity: 0,
            transform: 'translate3d(var(--wise-rise-x, 0px), var(--wise-rise-y, 24px), 0) scale(var(--wise-rise-scale, 1))',
          },
          to: { opacity: 1, transform: 'none' },
        },

        // An entrance animation is decoration, and this is the one preference
        // that says decoration is unwelcome. GSAP never checked; CSS can, for
        // free, and the content is simply there instead.
        '@media (prefers-reduced-motion: reduce)': {
          '[data-wise-entrance]': {
            animation: 'none !important',
            opacity: '1 !important',
            transform: 'none !important',
          },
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
          '&.MuiPaper-elevation1': { boxShadow: t.meta.shadow(1) },
          '&.MuiPaper-elevation2': { boxShadow: t.meta.shadow(2) },
          '&.MuiPaper-elevation4': { boxShadow: t.meta.shadow(4) },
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
          // In the dark theme the gold is light, so it carries dark text and
          // the gradient runs toward the lighter end. In daylight the gold is
          // dark enough to read on white, which means white text and a
          // gradient toward the DARKER end — running it lighter would drop the
          // label to 3.5:1.
          background: t.meta.mode === 'light'
            ? `linear-gradient(135deg, ${tokens.gold[500]} 0%, ${tokens.gold[400]} 100%)`
            : `linear-gradient(135deg, ${tokens.gold[400]} 0%, ${tokens.gold[300]} 100%)`,
          color: tokens.text.inverse,
          boxShadow: `0 2px 12px ${tokens.gold.glow}`,
          '&:hover': {
            background: t.meta.mode === 'light'
              ? `linear-gradient(135deg, ${tokens.gold[600]} 0%, ${tokens.gold[500]} 100%)`
              : `linear-gradient(135deg, ${tokens.gold[300]} 0%, ${tokens.gold[200]} 100%)`,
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
          // 44px is Apple's minimum touch target, on phones only.
          '@media (max-width: 600px)': {
            minWidth: 44,
            minHeight: 44,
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
          boxShadow: t.meta.shadow(4),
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
          '@media (max-width: 600px)': { minHeight: 44 },
        },
      },
    },

    // ── MuiInputBase ─────────────────────────────────────────────────────────
    MuiInputBase: {
      styleOverrides: {
        input: {
          // 16px exactly, on phones only.
          //
          // Below 16px, iOS Safari zooms the page in when the field is focused
          // and does NOT zoom back out afterwards — the person is left looking
          // at a magnified app with no obvious way back. It is the single most
          // common reason a web app feels broken on an iPhone, and the fix is
          // this one line.
          '@media (max-width: 600px)': {
            fontSize: '16px',
          },
        },
      },
    },

    // ── Touch targets ────────────────────────────────────────────────────────
    // 44px is Apple's minimum and roughly the width of an adult fingertip.
    // Applied on phones only, so a dense desktop toolbar is not blown apart.
    MuiTab: {
      styleOverrides: {
        root: {
          '@media (max-width: 600px)': { minHeight: 44 },
        },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          '@media (max-width: 600px)': { minHeight: 44 },
        },
      },
    },

    // ── MuiDialog ────────────────────────────────────────────────────────────
    MuiDialog: {
      styleOverrides: {
        paper: {
          // A dialog on a phone should use the screen, not sit in the middle
          // of it with 32px of wasted margin on each side.
          '@media (max-width: 600px)': {
            margin: 8,
            width: 'calc(100% - 16px)',
            maxWidth: 'calc(100% - 16px)',
            maxHeight: 'calc(100dvh - 16px - var(--safe-top) - var(--safe-bottom))',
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
}

// Back-compat: the dark theme, as before.
export const theme = buildTheme('dark')

export default theme
