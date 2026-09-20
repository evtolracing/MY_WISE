import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p) => readFileSync(resolve(SRC, p), 'utf8')

/**
 * The bottom tab bar must sit UNDER every overlay.
 *
 * This is a regression test for a bug that made the app unusable on a phone
 * and produced no error at all: the bar shipped at z-index 1200, the bottom
 * sheet renders at 1001, so the bar was drawn ON TOP of every open sheet. The
 * Save button at the foot of each edit form sat behind it, and no goal, task
 * or event could be saved on a phone. Everything "worked" — the button was
 * simply not reachable.
 *
 * Read from the source rather than rendered, because the number is the whole
 * bug and a render test would need the whole app up to catch it.
 */
describe('the tab bar sits below every overlay', () => {
  const bottomNav = read('components/layout/BottomNav.jsx')
  const drawer = read('components/common/WiseDrawer.jsx')

  const barZ = Number(bottomNav.match(/zIndex:\s*(\d+)/)?.[1])
  const sheetZ = [...drawer.matchAll(/zIndex:\s*(\d+)/g)].map((m) => Number(m[1]))

  it('finds the numbers at all', () => {
    // If these stop matching, the rest of the file is asserting nothing.
    expect(Number.isFinite(barZ)).toBe(true)
    expect(sheetZ.length).toBeGreaterThan(0)
  })

  it('is below the bottom sheet and its backdrop', () => {
    for (const z of sheetZ) {
      expect(barZ, `tab bar (${barZ}) must be under the sheet layer (${z})`).toBeLessThan(z)
    }
  })

  it('is below MUI dialogs, drawers, popovers and snackbars', () => {
    // MUI's defaults. A bar above any of them covers something someone is
    // trying to press.
    const MUI = { drawer: 1200, modal: 1300, snackbar: 1400, tooltip: 1500 }
    for (const [name, z] of Object.entries(MUI)) {
      expect(barZ, `tab bar must be under MUI ${name} (${z})`).toBeLessThan(z)
    }
  })

  it('is still above ordinary page content', () => {
    // The header is at 100; a bar below that would be hidden by the page.
    expect(barZ).toBeGreaterThan(100)
  })
})

/**
 * Anything that fills the screen has to use dvh.
 *
 * `vh` on mobile Safari excludes the address bar, so a 100vh (or 96vh) element
 * is taller than the screen showing it and its bottom cannot be scrolled to.
 * That was the second half of the same unsaveable-form bug.
 */
describe('full-height surfaces use dvh', () => {
  const files = [
    'components/common/WiseDrawer.jsx',
    'components/layout/AppShell.jsx',
    'components/layout/BottomNav.jsx',
  ]

  for (const f of files) {
    it(`${f.split('/').pop()} has no bare vh height`, () => {
      const src = read(f)
      // A `vh` value is allowed only where a `dvh` sits beside it as the
      // modern value and the vh is the fallback.
      const offenders = [...src.matchAll(/(?:maxHeight|height|minHeight):\s*'(\d+)vh'/g)]
        .map((m) => m[0])
        .filter(() => !/dvh/.test(src))
      expect(offenders).toEqual([])
    })
  }
})

/**
 * A form inside a sheet keeps its actions reachable.
 *
 * On a phone the form is taller than the screen, and with the keyboard open
 * there may be nowhere left to scroll — so the buttons are sticky rather than
 * sitting at the end of a scroll.
 */
describe('form actions stay reachable', () => {
  const forms = [
    'components/goals/GoalForm.jsx',
    'components/tasks/TaskForm.jsx',
    'components/calendar/EventForm.jsx',
  ]

  for (const f of forms) {
    it(`${f.split('/').pop()} pins its buttons and clears the home indicator`, () => {
      const src = read(f)
      expect(src, 'actions should be sticky').toMatch(/position:\s*'sticky'/)
      expect(src, 'and clear of the home indicator').toMatch(/--safe-bottom/)
    })
  }
})

/**
 * Nothing else may float over the tab bar.
 *
 * The agent tracker sat fixed in the bottom-right at z-index 1200 — which on a
 * phone is exactly where the bar's last button is, so More could not be
 * tapped. Anything else pinned to a corner will land in the same place.
 */
describe('nothing floats over the tab bar on a phone', () => {
  const tracker = read('components/common/FloatingAgentTracker.jsx')

  it('the agent tracker is hidden on phones', () => {
    // Hidden, not moved: the corner it wants does not exist on a phone. Its
    // counts move into the More sheet instead, from the same summary.
    expect(tracker).toMatch(/display:\s*\{\s*xs:\s*'none'/)
  })

  // The display rule alone was not enough — the bubble kept appearing over the
  // tab bar on phones. A `display` declaration is a suggestion that anything
  // later in the cascade can overrule, and this component is a fixed-position
  // element inside a Tooltip and two framer-motion divs, all of which write
  // their own styles. So it does not render at all below md; that cannot be
  // overruled by CSS, and it stops the breathing interval too.
  it('the agent tracker does not render at all below md', () => {
    // Bounded rather than greedy: the callback form is
    // `useMediaQuery((t) => t.breakpoints.up('md'), …)`, so the pattern has to
    // step over the arrow function's own parentheses.
    expect(tracker, 'should ask the breakpoint').toMatch(/useMediaQuery\([\s\S]{0,40}breakpoints\.up\('md'\)/)
    expect(tracker, 'and bail out before rendering').toMatch(/if\s*\([\s\S]{0,30}!isDesktop\)\s*return null/)
  })

  it('and stops its timer when it is not rendering', () => {
    expect(tracker).toMatch(/if\s*\(!isDesktop\)\s*return undefined/)
  })

  it('and the counts it used to show are still reachable', () => {
    const nav = read('components/layout/BottomNav.jsx')
    expect(nav, 'More should carry the agent summary').toMatch(/summariseAgents/)
    // The dot now also covers a waiting suggestion — More carries both, and
    // one dot for "something over here" is the right amount of noise for a
    // 70px tab.
    expect(nav, 'and flag it on the tab itself').toMatch(/dot=\{activity\.busy/)
  })

  // React Query Devtools v5 put its toggle in the bottom-right at z-index
  // 99999 — on top of the agent tracker, which could then not be opened at all
  // in development. There is no z-index that wins against 99999, so the fix is
  // the corner, not the layer.
  it('the query devtools button keeps out of the tracker corner', () => {
    const app = read('App.jsx')
    expect(app).toMatch(/ReactQueryDevtools[^>]*buttonPosition="bottom-left"/s)
  })
})
