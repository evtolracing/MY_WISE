// Typing on a phone.
//
// Three separate bugs got the journal editor into a state where the keyboard
// was up, the page was zoomed, and you could not see what you were typing.
// None of them threw, none of them failed a build, and two of them were
// invisible on a desktop. They are written down here so they stay fixed.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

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

describe('no field is small enough to make iOS zoom', () => {
  // Below 16px, mobile Safari zooms the page in when a field is focused and
  // does not zoom back out. The theme enforces 16px for MuiInputBase, but a
  // raw <textarea> never goes through MUI, so both of the app's
  // TextareaAutosize fields sat at 0.9rem — 14.4px — and tapping into either
  // one left the whole app magnified with the caret off-screen.
  const rawFields = sourceFiles().filter((f) => /TextareaAutosize|<textarea/.test(read(f)))

  it('finds the raw text fields it is meant to be guarding', () => {
    // If this list ever empties, the rest of this block is passing vacuously.
    expect(rawFields.length).toBeGreaterThan(0)
  })

  for (const file of rawFields) {
    it(`${file} sets 16px on phones`, () => {
      const src = read(file)
      // The phone branch has to be an explicit 16px — a rem value is a
      // multiplier over a root size we do not control.
      expect(src, 'should ask whether this is a phone').toMatch(/useMediaQuery\('\(max-width:\s*600px\)'\)/)
      expect(src, 'and use 16px when it is').toMatch(/fontSize:\s*isPhone\s*\?\s*'16px'/)
    })
  }
})

describe('the bottom sheet', () => {
  const drawer = read('components/common/WiseDrawer.jsx')

  // `defaultSnap` is not a vaul prop. It was passed anyway, silently ignored,
  // and every sheet opened at its FIRST snap point rather than its largest.
  // React does not warn about unknown props on a component, so this was
  // invisible for as long as it existed.
  it('does not pass props vaul has never had', () => {
    const code = drawer.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
    expect(code).not.toMatch(/defaultSnap=/)
  })

  // With snap points, vaul takes a different branch when the keyboard opens:
  // it keeps the snap height and applies a negative `bottom`, which fought the
  // sheet's maxHeight. The sheet did not reflow, so the field being typed into
  // stayed underneath the keyboard. Without them, vaul resizes to the visual
  // viewport, which is what is wanted.
  it('uses no snap points anywhere', () => {
    for (const file of sourceFiles()) {
      const code = read(file).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
      expect(/snapPoints=/.test(code), `${file} passes snapPoints`).toBe(false)
    }
  })

  it('still lets vaul lift itself above the keyboard', () => {
    expect(drawer).toMatch(/repositionInputs/)
  })

  // On mobile Safari `vh` excludes the address bar, so a 96vh sheet is taller
  // than the screen showing it and its last rows — where every form keeps Save
  // — cannot be scrolled to.
  it('measures itself in dvh, not vh', () => {
    expect(drawer).toMatch(/maxHeight:\s*'96dvh'/)
    expect(drawer).not.toMatch(/maxHeight:\s*'\d+vh'/)
  })
})

describe('the chat does not bury itself on a phone', () => {
  const input = read('components/chat/ChatInput.jsx')
  const welcome = read('components/chat/ChatWelcome.jsx')

  // Six chips wrapping at phone width made five or six rows, and the panel is
  // anchored to bottom:100% — so it grew upwards over the conversation, with
  // no way to dismiss it.
  it('keeps the suggestion chips to one scrolling row on a phone', () => {
    expect(input).toMatch(/flexWrap:\s*\{\s*xs:\s*'nowrap'/)
    expect(input).toMatch(/overflowX:\s*\{\s*xs:\s*'auto'/)
  })

  it('does not open them just because the field was focused on a phone', () => {
    expect(input).toMatch(/if\s*\(!isPhone\s*&&\s*!value\)\s*setShowSuggestions\(true\)/)
  })

  it('lets Escape close them', () => {
    expect(input).toMatch(/e\.key === 'Escape'/)
  })

  // Opening Chat threw the keyboard up unasked, over half the screen.
  it('does not grab focus on mount on a phone', () => {
    expect(input).toMatch(/if\s*\(isPhone\)\s*return\s*\n\s*textareaRef\.current\?\.focus\(\)/)
  })

  // `justify-content: center` on an overflowing flex column pushes content out
  // past both edges, and the part above the top cannot be scrolled back to.
  // The welcome screen is ~800px of content in a ~500px area on a phone, so
  // its greeting was simply unreachable.
  it('aligns the welcome screen to the top when it cannot fit', () => {
    expect(welcome).toMatch(/justifyContent:\s*\{\s*xs:\s*'flex-start'/)
  })
})
