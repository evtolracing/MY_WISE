// The handbook has to hold together.
//
// It is content rather than code, which makes it the easiest thing in the app
// to break quietly: a chip on the "How do I…" row whose search finds nothing,
// two entries sharing a title and therefore a React key, a body that throws
// the markdown renderer. None of those fail a build, and all of them are
// visible to whoever opened the help page because they were already stuck.

import { describe, it, expect } from 'vitest'
import { CHAPTERS, HOW_DO_I, SEARCH_INDEX, NOTE } from '../handbook'
import { renderMarkdown } from '../markdown'

describe('the shape of it', () => {
  it('has chapters with unique ids', () => {
    const ids = CHAPTERS.map((c) => c.id)
    expect(ids.length).toBeGreaterThan(5)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives every chapter a title and something in it', () => {
    for (const c of CHAPTERS) {
      expect(c.title, JSON.stringify(c.id)).toBeTruthy()
      expect(c.entries.length, c.title).toBeGreaterThan(0)
    }
  })

  it('gives every entry a title and a body', () => {
    for (const c of CHAPTERS) {
      for (const e of c.entries) {
        expect(e.title, `${c.title} has an untitled entry`).toBeTruthy()
        expect(e.body, `${c.title} › ${e.title} has no body`).toBeTruthy()
      }
    }
  })

  it('keeps entry titles unique within a chapter', () => {
    // The page keys entries by title. Two the same and React renders one.
    for (const c of CHAPTERS) {
      const titles = c.entries.map((e) => e.title)
      expect(new Set(titles).size, `${c.title} has a duplicate entry title`).toBe(titles.length)
    }
  })

  it('uses a tone the page knows how to colour', () => {
    const tones = new Set(Object.values(NOTE))
    for (const c of CHAPTERS) {
      for (const e of c.entries) {
        if (!e.note) continue
        expect(tones.has(e.note.tone), `${e.title}: unknown tone ${e.note.tone}`).toBe(true)
        expect(e.note.label, `${e.title}: a callout needs a label`).toBeTruthy()
        expect(e.note.text, `${e.title}: a callout needs text`).toBeTruthy()
      }
    }
  })
})

describe('every body renders', () => {
  for (const chapter of CHAPTERS) {
    for (const entry of chapter.entries) {
      it(`${chapter.title} › ${entry.title}`, () => {
        expect(() => renderMarkdown(entry.body)).not.toThrow()
        const out = renderMarkdown(entry.body)
        expect(out, 'rendered to nothing').toBeTruthy()
      })
    }
  }
})

describe('the search index', () => {
  it('covers every entry exactly once', () => {
    const entries = CHAPTERS.reduce((n, c) => n + c.entries.length, 0)
    expect(SEARCH_INDEX.length).toBe(entries)
  })

  it('points at entries that exist', () => {
    for (const item of SEARCH_INDEX) {
      const chapter = CHAPTERS.find((c) => c.id === item.chapterId)
      expect(chapter, item.chapterId).toBeTruthy()
      expect(chapter.entries[item.index], `${item.chapterId}[${item.index}]`).toBeTruthy()
    }
  })

  it('is lower-cased, so matching does not have to be', () => {
    for (const item of SEARCH_INDEX) {
      expect(item.text).toBe(item.text.toLowerCase())
    }
  })
})

/** The page's search, reimplemented in one line — this is all it does. */
function search(query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter((t) => t.length > 1)
  return SEARCH_INDEX.filter((item) => terms.every((t) => item.text.includes(t)))
}

describe('the "How do I…" chips all find something', () => {
  // A chip that runs a search with no results is a dead control on a help
  // page, offered to somebody who is already stuck.
  it('has some chips', () => {
    expect(HOW_DO_I.length).toBeGreaterThan(5)
  })

  for (const chip of HOW_DO_I) {
    it(`“${chip.label}” finds an answer`, () => {
      const hits = search(chip.query)
      expect(hits.length, `“${chip.query}” matches nothing`).toBeGreaterThan(0)
      // And not the whole handbook — a chip that matches forty entries has
      // not answered anything either.
      expect(hits.length, `“${chip.query}” matches almost everything`).toBeLessThan(12)
    })
  }
})

describe('searching for the obvious things works', () => {
  // Words somebody would actually type, and the thing they are looking for.
  const cases = [
    ['streak', 'habits'],
    ['milestone', 'goals'],
    ['webhook', 'agents'],
    ['timezone', 'account'],
    ['folder', 'folders'],
    ['archive', 'folders'],
    ['group by', null],
    ['delete', null],
    ['overdue', null],
  ]

  for (const [term, expectedChapter] of cases) {
    it(`“${term}” finds something${expectedChapter ? ` in ${expectedChapter}` : ''}`, () => {
      const hits = search(term)
      expect(hits.length, `nothing matches "${term}"`).toBeGreaterThan(0)
      if (expectedChapter) {
        expect(hits.map((h) => h.chapterId)).toContain(expectedChapter)
      }
    })
  }
})

describe('it does not describe things that are gone', () => {
  const all = SEARCH_INDEX.map((i) => i.text).join(' ')

  it('does not still promise scheduled agents are broken', () => {
    // They work now. A help page claiming otherwise sends someone to press
    // Run Now every morning.
    const gaps = CHAPTERS.find((c) => c.id === 'gaps')
    const gapText = gaps.entries.map((e) => `${e.title} ${e.body}`).join(' ').toLowerCase()
    expect(gapText).not.toContain('scheduled agent')
    expect(gapText).not.toContain('webhook')
  })

  it('still warns about the things that really are not built', () => {
    expect(all).toContain('google')
    expect(all).toContain('slack')
  })

  it('no longer says life areas cannot be changed', () => {
    // They are editable in Settings now. A help page still saying otherwise
    // sends somebody looking for a screen, giving up, and never filing
    // anything again.
    expect(all).not.toMatch(/cannot (be )?(re)?name|no way to (add|rename|edit) (a )?life area/)
    expect(all).toContain('settings › life areas')
  })
})

describe('the folders chapter earns its place', () => {
  const folders = CHAPTERS.find((c) => c.id === 'folders')
  // Callouts count. They are on the page, they are the part people actually
  // read, and the sentence this chapter most needs to land is in one.
  const text = folders.entries
    .map((e) => [e.title, e.body, e.note?.label, e.note?.text].filter(Boolean).join(' '))
    .join(' ')
    .toLowerCase()

  it('exists, between tasks and goals', () => {
    const ids = CHAPTERS.map((c) => c.id)
    expect(ids.indexOf('folders')).toBeGreaterThan(ids.indexOf('tasks'))
    expect(ids.indexOf('folders')).toBeLessThan(ids.indexOf('goals'))
  })

  it('explains the distinction that makes folders worth having', () => {
    // If somebody cannot tell a folder from a life area they will use
    // neither, which is exactly where this feature started.
    expect(text).toContain('life area')
    expect(text).toMatch(/permanent/)
    expect(text).toMatch(/finite|finishes|has an end/)
  })

  it('says outright that deleting a folder keeps the tasks', () => {
    // The single most important sentence in the chapter: without it people
    // will not archive, will not delete, and will accumulate dead folders.
    expect(text).toMatch(/never deletes the tasks|not deleted|stay in your list/)
  })

  it('covers all three ways of filing a task', () => {
    expect(text).toContain('move to')
    expect(text).toContain('edit')
    expect(text).toContain('new task')
  })

  it('is honest about what folders do not do', () => {
    expect(text).toMatch(/no folders inside folders|at most one folder/)
  })
})
