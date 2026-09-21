// Rules that came out of a full style audit.
//
// Every one of these was a real bug that shipped, and every one of them was
// invisible: no console warning, no failed build, no failed test. They are the
// kind that are found by someone using the app on a phone, months later. The
// point of this file is that they are found here instead.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { palette } from '@/lib/palette'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const read = (p) => readFileSync(join(SRC, p), 'utf8')

function sourceFiles(dir = SRC, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === '__tests__') continue
      sourceFiles(full, out)
    } else if (/\.(js|jsx)$/.test(name)) {
      out.push(relative(SRC, full).split(sep).join('/'))
    }
  }
  return out
}

/** Source with whole-line comments and block comments removed. */
const stripped = (p) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n')

const FILES = sourceFiles()

describe('viewport units', () => {
  // `vh` on mobile Safari is the height with the address bar HIDDEN, so a
  // 100vh element is always taller than what is actually on screen and its
  // last row — a Save button, the end of a list — cannot be reached.
  it('uses dvh, not vh', () => {
    const offenders = []
    for (const f of FILES) {
      const code = stripped(f)
      for (const m of code.matchAll(/(\d+)vh\b/g)) {
        // AppShell deliberately ships the pair ['100vh', '100dvh'] as a
        // progressive-enhancement fallback for browsers without dvh.
        if (f === 'components/layout/AppShell.jsx') continue
        offenders.push(`${f}: ${m[0]}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('nothing floats over the phone tab bar', () => {
  // The tab bar is fixed at the bottom below md. Anything else pinned there
  // has to sit above it, and --bottom-nav is what says how tall it is
  // (calc(56px + safe-bottom) below md, 0px above — so one expression works
  // for both, which matters for inline styles that cannot hold a media query).
  it('the bulk action bar clears it', () => {
    expect(stripped('components/tasks/BulkActionBar.jsx'))
      .toMatch(/bottom:\s*'calc\(24px \+ var\(--bottom-nav, 0px\)\)'/)
  })

  it('toasts clear it', () => {
    // sonner goes full width along the bottom below 600px, straight over the
    // navigation, unless it is told otherwise.
    expect(stripped('components/common/WiseToaster.jsx')).toMatch(/mobileOffset=/)
  })
})

describe('touch has no hover', () => {
  // A control revealed only by :hover does not exist on a phone. Every
  // hover-reveal needs an @media (hover: none) escape hatch, or its actions
  // are unreachable — which is what happened to every memory row's promote,
  // demote and forget buttons.
  it('every hover-reveal has a touch fallback', () => {
    const offenders = []
    for (const f of FILES) {
      const code = stripped(f)
      // A REVEAL, specifically: something at opacity 0 that hover brings to 1.
      // `opacity: 0.75` lifting to 1 on hover is emphasis, not a reveal — the
      // control is visible and tappable either way, so it needs no fallback.
      // Requiring an exact `opacity: 0` is what tells the two apart.
      if (!/opacity:\s*0\s*[,}]/.test(code)) continue
      if (!/&:hover[^{]*\{\s*opacity:\s*1/.test(code)) continue
      if (!/@media \(hover: none\)/.test(code)) offenders.push(f)
    }
    expect(offenders).toEqual([])
  })
})

describe('a hairline divider is 1px, not 100%', () => {
  // `width: 1` in MUI's sx is ONE HUNDRED PERCENT, not one pixel — sx treats
  // values between 0 and 1 for width as fractions. Written beside a small
  // pixel height it is always a vertical divider that meant 1px, and the
  // result is an invisible full-width block shoving its siblings sideways.
  //
  // This shipped. Three of them in the task selection bar made its contents
  // 2751px wide inside a 933px window, which put Start, Pause, Complete,
  // Move to… and Delete off the right-hand edge of the screen at every
  // window size. Nothing errored; the bar simply looked like it had two
  // buttons on it.
  it('has no sx setting width: 1 beside a small height', () => {
    const offenders = []
    for (const f of FILES) {
      const code = stripped(f)
      for (const m of code.matchAll(/width:\s*1\s*,([^}]{0,80}?)height:\s*(\d+)/g)) {
        if (Number(m[2]) <= 48) offenders.push(`${f}: width: 1 with height: ${m[2]}`)
      }
      // And the other order.
      for (const m of code.matchAll(/height:\s*(\d+)\s*,([^}]{0,80}?)width:\s*1\s*[,}]/g)) {
        if (Number(m[1]) <= 48) offenders.push(`${f}: width: 1 with height: ${m[1]}`)
      }
    }
    expect(offenders, "these mean '1px'").toEqual([])
  })
})

describe('nothing is centred with a transform that framer-motion will overwrite', () => {
  // A `motion.div` that animates `x` or `y` WRITES the element's transform.
  // An inline `transform: translateX(-50%)` used for centring is gone the
  // moment the entrance animation runs, and the element's left edge lands at
  // whatever `left` says — 50% of the viewport, in the case that shipped.
  //
  // The selection bar was centred exactly this way and every action on it was
  // off-screen. Centre with insets and `margin: auto` instead.
  it('the selection bar is not', () => {
    const code = stripped('components/tasks/BulkActionBar.jsx')
    const animatesY = /animate=\{\{[^}]*\by\b/.test(code)
    const centresWithTransform = /transform:\s*'translateX\(-50%\)'/.test(code)
    expect(animatesY && centresWithTransform,
      'the entrance animation overwrites the centring transform').toBe(false)
  })
})

describe('tooltips are measured against a real box', () => {
  // floating-ui positions the bubble from the reference element's
  // getBoundingClientRect(). `display: contents` generates no box, so that
  // returns 0,0,0,0 and every tooltip in the app rendered at the top-left
  // corner of the screen rather than next to its trigger.
  it('the tooltip reference element is not display:contents', () => {
    const code = stripped('components/common/WiseTooltip.jsx')
    expect(code).not.toMatch(/display:\s*'contents'/)
    expect(code).toMatch(/setReference/)
  })
})

describe('colours follow the theme', () => {
  // buildTheme() REWRITES the shared tokens object rather than returning a new
  // one, and theme/index.js calls buildTheme('dark') at module load. So a
  // colour read at module scope stores the dark hex forever — remounting does
  // not help, because the capture already happened. Fifteen maps did this.
  it('no module-scope object literal reads tokens without palette()', () => {
    const offenders = []
    for (const f of FILES) {
      if (f === 'lib/palette.js' || f.startsWith('theme/')) continue
      const code = stripped(f)
      // A top-level `const NAME = { … }` whose body mentions tokens.
      //
      // `get x() { return tokens.… }` is exempt and common in this codebase:
      // a getter re-reads on every access, which is the same laziness
      // palette() provides. It is the plain `x: tokens.…` form that freezes.
      for (const m of code.matchAll(/^const ([A-Z][A-Z0-9_]*) = \{\n([\s\S]*?)^\}/gm)) {
        const body = m[2]
        // Two lazy forms are fine and both appear in this codebase:
        //   get x() { return tokens.… }     — a getter, re-read on access
        //   x: () => tokens.…               — a thunk, called at use
        // Only `x: tokens.…` freezes, because that evaluates at module load.
        const eager = body
          .split('\n')
          .filter((l) => l.includes('tokens.')
            && !/^\s*get\s+\w+\s*\(/.test(l)
            && !/=>\s*[^,]*tokens\./.test(l))
        if (eager.length) offenders.push(`${f}:${m[1]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  // tokens has no `accent` group — it never has. So `tokens.accent?.primary`
  // was always undefined and always fell through to a hardcoded dark gold,
  // which is about 2:1 on the light theme's white surfaces.
  it('nothing reads a token group that does not exist', () => {
    for (const f of FILES) {
      expect(/tokens\.accent\b/.test(stripped(f)), `${f} reads tokens.accent`).toBe(false)
    }
  })

  // The swatch pickers drew the "selected" ring in literal white, standing in
  // for the surface behind the swatch. In the light theme the surface IS
  // white, so there was no way to see which colour was selected.
  it('swatch selection rings use the surface token, not white', () => {
    for (const f of ['components/agents/AgentForm.jsx',
                     'components/calendar/EventForm.jsx',
                     'pages/Habits/index.jsx']) {
      const code = stripped(f)
      expect(code, `${f} still rings in literal white`).not.toMatch(/\?\s*'#fff'\s*:\s*'transparent'/)
      expect(code).toMatch(/\?\s*tokens\.bg\.surface\s*:\s*'transparent'/)
    }
  })
})

describe('palette()', () => {
  // The helper itself, since the fix above depends on it behaving like a
  // plain object at every call site that was left unchanged.
  let current = 'dark'
  const swatch = palette(() => (current === 'dark'
    ? { high: '#E05F5F', low: '#7A8BA0' }
    : { high: '#B3261E', low: '#4A5568' }))

  it('reads through to the current value', () => {
    current = 'dark'
    expect(swatch.high).toBe('#E05F5F')
    current = 'light'
    expect(swatch.high).toBe('#B3261E')
  })

  it('supports dynamic keys, the way every call site uses it', () => {
    current = 'dark'
    const k = 'low'
    expect(swatch[k]).toBe('#7A8BA0')
  })

  it('supports `in`, Object.keys, entries and spread', () => {
    current = 'light'
    expect('high' in swatch).toBe(true)
    expect('nope' in swatch).toBe(false)
    expect(Object.keys(swatch).sort()).toEqual(['high', 'low'])
    expect(Object.entries(swatch)).toEqual([['high', '#B3261E'], ['low', '#4A5568']])
    expect({ ...swatch }).toEqual({ high: '#B3261E', low: '#4A5568' })
  })

  it('returns undefined for a missing key rather than throwing', () => {
    expect(swatch.missing).toBeUndefined()
  })

  // The end-to-end proof, against the real theme rather than a stand-in:
  // a map built the old way freezes, the same map built with palette() does
  // not. If this ever fails, light mode is painting dark-theme colours again.
  it('follows a real theme switch, where a plain object literal does not', async () => {
    const { tokens, buildTheme } = await import('@/theme')

    buildTheme('dark')
    const frozen = { danger: tokens.status.error }        // the old way
    const live = palette(() => ({ danger: tokens.status.error }))
    const darkValue = tokens.status.error

    buildTheme('light')
    const lightValue = tokens.status.error

    // Guard the premise: if the two palettes ever define the same error
    // colour, this test proves nothing and should be given another token.
    expect(lightValue).not.toBe(darkValue)

    expect(frozen.danger, 'a plain literal keeps the palette it was built in').toBe(darkValue)
    expect(live.danger, 'palette() follows the switch').toBe(lightValue)

    buildTheme('dark') // leave the shared tokens as the rest of the suite found them
  })
})
