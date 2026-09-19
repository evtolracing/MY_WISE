import { describe, it, expect, afterEach } from 'vitest'
import { DARK, LIGHT, PALETTES, tokens, applyTokens } from '../index'
import { resolveMode, nextMode, THEME_MODES } from '../useThemeMode'

// ─── WCAG contrast ────────────────────────────────────────────────────────────

function relLuminance(hex) {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function contrast(a, b) {
  const [la, lb] = [relLuminance(a), relLuminance(b)]
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

const AA = 4.5        // normal text
const AA_UI = 3.0     // large text, icons, non-text UI

describe('contrast helper', () => {
  it('matches the known extremes', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 1)
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5)
  })
})

// Every colour that carries real text, against both surfaces it sits on.
const TEXT_TOKENS = (p) => ({
  'text.primary':   p.text.primary,
  'text.secondary': p.text.secondary,
  'gold.400':       p.gold[400],
  'sage.400':       p.sage[400],
  'ice.400':        p.ice[400],
  'status.success': p.status.success,
  'status.warning': p.status.warning,
  'status.error':   p.status.error,
  'status.info':    p.status.info,
})

describe.each([['LIGHT', LIGHT], ['DARK', DARK]])('%s palette contrast', (name, p) => {
  const surfaces = { base: p.bg.base, surface: p.bg.surface }

  for (const [token, colour] of Object.entries(TEXT_TOKENS(p))) {
    for (const [surfaceName, surface] of Object.entries(surfaces)) {
      it(`${token} clears AA on bg.${surfaceName}`, () => {
        const ratio = contrast(colour, surface)
        expect(
          ratio,
          `${name} ${token} (${colour}) on ${surface} is ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(AA)
      })
    }
  }

  it('text.muted clears the 3:1 bar for de-emphasised UI', () => {
    // muted is used for hints, icons and timestamps rather than body copy, so
    // it is held to the large-text/UI bar rather than 4.5:1.
    const ratio = contrast(p.text.muted, p.bg.base)
    expect(ratio, `${name} text.muted is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_UI)
  })

  it('the filled-button label is readable on its gold', () => {
    // The gradient runs 500→400 in light and 400→300 in dark; check the end
    // with the least contrast against the label colour.
    const ends = name === 'LIGHT' ? [p.gold[500], p.gold[400]] : [p.gold[400], p.gold[300]]
    const worst = Math.min(...ends.map((g) => contrast(p.text.inverse, g)))
    expect(worst, `${name} button label is ${worst.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA)
  })

  it('separates its background layers so depth is visible', () => {
    expect(p.bg.base).not.toBe(p.bg.subtle)
    expect(contrast(p.bg.base, p.text.primary)).toBeGreaterThan(AA)
  })
})

// ─── Structure ────────────────────────────────────────────────────────────────

describe('palette structure', () => {
  const groups = ['bg', 'border', 'gold', 'sage', 'ice', 'status', 'text']

  it('gives both palettes exactly the same keys', () => {
    // A key present in one and missing in the other renders as `undefined`,
    // which CSS silently drops — an invisible element rather than an error.
    for (const g of groups) {
      expect(Object.keys(LIGHT[g]).sort(), `group ${g}`).toEqual(Object.keys(DARK[g]).sort())
    }
  })

  it('declares its own mode', () => {
    expect(DARK.meta.mode).toBe('dark')
    expect(LIGHT.meta.mode).toBe('light')
  })

  it('gives every palette a shadow function and a page glow', () => {
    for (const p of Object.values(PALETTES)) {
      expect(typeof p.meta.shadow).toBe('function')
      expect(p.meta.shadow(2)).toMatch(/^0 2px/)
      expect(p.meta.pageGlow).toContain('radial-gradient')
    }
  })

  it('uses real colour strings, never CSS variables', () => {
    // alpha() from MUI cannot parse var(--x); if one ever sneaks in, every
    // alpha() call site silently produces an invalid colour.
    for (const p of Object.values(PALETTES)) {
      for (const g of groups) {
        for (const v of Object.values(p[g])) {
          expect(String(v)).not.toContain('var(')
        }
      }
    }
  })
})

// ─── applyTokens ──────────────────────────────────────────────────────────────

describe('applyTokens', () => {
  it('rewrites the shared object in place, preserving identity', () => {
    // ~500 call sites hold this exact reference via `import { tokens }`.
    // Replacing the object instead of mutating it would strand every one.
    const ref = tokens
    const bgRef = tokens.bg
    applyTokens('light')
    expect(tokens).toBe(ref)
    expect(tokens.bg).toBe(bgRef)
  })

  it('actually swaps the values', () => {
    applyTokens('light')
    expect(tokens.bg.base).toBe(LIGHT.bg.base)
    expect(tokens.text.primary).toBe(LIGHT.text.primary)

    applyTokens('dark')
    expect(tokens.bg.base).toBe(DARK.bg.base)
    expect(tokens.text.primary).toBe(DARK.text.primary)
  })

  it('leaves no stale keys behind when switching', () => {
    applyTokens('light')
    const lightKeys = Object.keys(tokens.gold).sort()
    applyTokens('dark')
    expect(Object.keys(tokens.gold).sort()).toEqual(lightKeys)
  })

  it('falls back to dark for an unknown mode rather than breaking', () => {
    applyTokens('chartreuse')
    expect(tokens.bg.base).toBe(DARK.bg.base)
  })

  afterEach(() => applyTokens('dark'))
})

// ─── Preference resolution ────────────────────────────────────────────────────

describe('resolveMode', () => {
  it('passes an explicit choice straight through', () => {
    expect(resolveMode('light', 'dark')).toBe('light')
    expect(resolveMode('dark', 'light')).toBe('dark')
  })

  it('defers to the system when set to system', () => {
    expect(resolveMode('system', 'light')).toBe('light')
    expect(resolveMode('system', 'dark')).toBe('dark')
  })

  it('offers exactly the three modes', () => {
    expect(THEME_MODES).toEqual(['system', 'light', 'dark'])
  })
})

// ─── The header toggle ────────────────────────────────────────────────────────

describe('nextMode — the header button', () => {
  it('flips dark to light and light to dark', () => {
    expect(nextMode('dark')).toBe('light')
    expect(nextMode('light')).toBe('dark')
  })

  it('round-trips, so two presses return you to where you started', () => {
    for (const start of ['light', 'dark']) {
      expect(nextMode(nextMode(start))).toBe(start)
    }
  })

  it('never returns system', () => {
    // A press that lands on 'system' can leave the screen looking identical,
    // which reads as a dead button. Settings owns that choice instead.
    expect(nextMode('dark')).not.toBe('system')
    expect(nextMode('light')).not.toBe('system')
  })

  it('escapes system on the first press, in the visible direction', () => {
    // Preference 'system', OS dark -> resolved dark -> one press gives light.
    const resolved = resolveMode('system', 'dark')
    expect(nextMode(resolved)).toBe('light')

    const resolvedLight = resolveMode('system', 'light')
    expect(nextMode(resolvedLight)).toBe('dark')
  })

  it('always names a mode the app actually supports', () => {
    for (const r of ['light', 'dark']) {
      expect(THEME_MODES).toContain(nextMode(r))
    }
  })
})
