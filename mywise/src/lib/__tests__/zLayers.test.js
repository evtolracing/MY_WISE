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
