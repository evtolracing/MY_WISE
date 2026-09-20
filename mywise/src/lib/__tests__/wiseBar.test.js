// The header bar is the assistant, not a form.
//
// It used to post to the `wise-actions` edge function's `instruction` mode,
// which could only ever answer with lists of goals, tasks, milestones and
// events to tick. Three things followed, and this file is here so none of
// them can come back quietly:
//
//   1. A QUESTION GOT NOTHING. "what's on my plate today" produced empty
//      lists and a toast reading "WISE didn't generate any items for that
//      instruction." There was no more specific.
//
//   2. IT COULD ONLY TOUCH FOUR TABLES. No habits, journal, memory,
//      rescheduling, deleting or looking anything up — all of which the chat
//      page could already do, through the same account, one screen away.
//
//   3. CONFIRMING WROTE FROM THE BROWSER. useWiseActions called
//      supabase.from('goals').insert(...) directly. It was the one write path
//      in the app that went around the edge function, so everything created
//      from the header bar was unmetered and unbilled. That is the one worth
//      a test even if the other two were only ever annoyances.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const read = (p) => readFileSync(join(SRC, p), 'utf8')

/** Source with comments stripped, so prose about a bug cannot trip a rule. */
function code(path) {
  return read(path)
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n')
}

describe('the bar talks to the assistant', () => {
  const bar = code('components/wise/WiseActionBar.jsx')

  it('goes through useChat', () => {
    expect(bar).toMatch(/from '@\/hooks\/useChat'/)
    expect(bar).toMatch(/useChat\(/)
  })

  it('does not go back to the old instruction endpoint', () => {
    expect(bar).not.toMatch(/useWiseActions/)
    expect(bar).not.toMatch(/wise-actions/)
  })

  it('shows what came back', () => {
    // A bar that can answer and then drops the answer on the floor is the
    // same bar as before.
    expect(bar).toMatch(/WiseAnswerCard/)
  })

  it('can hand the thread to the chat page', () => {
    expect(bar, 'open in chat must carry the conversation id').toMatch(/\/chat\?c=\$\{conversationId\}/)
  })
})

describe('nothing in the header bar writes to the database', () => {
  // The metering lives in the edge function. A write issued from the browser
  // is a write nobody charged for and nobody recorded.
  const wiseDir = join(SRC, 'components', 'wise')
  const files = readdirSync(wiseDir).filter((f) => /\.jsx?$/.test(f))

  it('finds the components it is guarding', () => {
    expect(files.length).toBeGreaterThan(2)
  })

  for (const file of files) {
    it(`${file} issues no insert, update or delete`, () => {
      const src = code(`components/wise/${file}`)
      expect(src, 'writes belong in the edge function').not.toMatch(/\.from\([^)]*\)\s*\.\s*(insert|update|delete|upsert)/)
      expect(src).not.toMatch(/supabase\s*\n?\s*\.from\(/)
    })
  }
})

describe('the answer card stays out of the way', () => {
  const card = code('components/wise/WiseAnswerCard.jsx')

  it('is not a modal', () => {
    // A dialog in the header covers the page whose answer you just asked for.
    expect(card).not.toMatch(/<Dialog|<Modal|<Backdrop/)
  })

  it('can be dismissed with the keyboard', () => {
    expect(card).toMatch(/'Escape'/)
  })

  it('does not close itself mid-answer', () => {
    // Dismissing does not cancel the request, so a stray click landing while
    // it works would hide an answer that is still arriving.
    expect(card).toMatch(/onClickAway=\{\(\)\s*=>\s*\{\s*if\s*\(!streaming\)/)
  })

  it('caps its own height rather than growing down the page', () => {
    expect(card).toMatch(/maxHeight:\s*\d+/)
    expect(card).toMatch(/overflowY:\s*'auto'/)
  })
})

describe('the old path is gone, not just unused', () => {
  const REPO = join(SRC, '..', '..')

  it('useWiseActions no longer exists', () => {
    // Left on disk it is a working browser-side write path one import away
    // from being used again, and it is the only one in the app that skips
    // metering.
    expect(existsSync(join(SRC, 'hooks', 'useWiseActions.js'))).toBe(false)
  })

  it('ActionReviewModal no longer exists', () => {
    // Its replacement is TaskProposalSheet, which is editable rather than
    // read-only chips with a checkbox.
    expect(existsSync(join(SRC, 'components', 'wise', 'ActionReviewModal.jsx'))).toBe(false)
  })

  it('nothing imports either of them', () => {
    const offenders = []
    const walk = (dir) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        if (name.isDirectory()) { walk(join(dir, name.name)); continue }
        if (!/\.jsx?$/.test(name.name)) continue
        const src = readFileSync(join(dir, name.name), 'utf8')
        if (/from '[^']*(useWiseActions|ActionReviewModal)'/.test(src)) offenders.push(name.name)
      }
    }
    walk(SRC)
    expect(offenders).toEqual([])
  })

  it('the edge function no longer serves free-text instructions', () => {
    // The mode the bar used to call. Keeping it alive would mean two
    // assistants answering the same kind of sentence differently, and only
    // one of them billing for it.
    const fn = readFileSync(join(REPO, 'supabase', 'functions', 'wise-actions', 'index.ts'), 'utf8')
      .split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n')
    expect(fn).not.toMatch(/mode === 'instruction'/)
    expect(fn, 'and an old bundle asking for it gets a 400').toMatch(/unknown_mode/)
  })

  it('still serves the two modes that are triggered by a button', () => {
    // Deleting too much is the other way to get this wrong. breakdown and
    // suggest are correct: a subject the person picked, a proposal to review.
    const fn = readFileSync(join(REPO, 'supabase', 'functions', 'wise-actions', 'index.ts'), 'utf8')
    expect(fn).toMatch(/mode === 'breakdown'/)
    expect(fn).toMatch(/mode === 'suggest'/)
  })
})

describe('the chat page accepts a handed-over conversation', () => {
  const chat = code('pages/Chat/index.jsx')

  it('reads the id from the URL', () => {
    expect(chat).toMatch(/useSearchParams/)
    expect(chat).toMatch(/searchParams\.get\('c'\)/)
  })

  it('consumes it once', () => {
    // Left in place, the sidebar could put you in a different conversation
    // while the address bar still named the old one, and a refresh would drag
    // you back into the handed-over thread forever.
    expect(chat).toMatch(/setSearchParams\(\{\},\s*\{\s*replace:\s*true\s*\}\)/)
  })
})
