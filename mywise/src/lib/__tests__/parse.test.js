import { describe, it, expect } from 'vitest'

import {
  detectFormat, normaliseText, stripPageFurniture, decodeEntities,
  textFromHtml, textFromDocxXml, parseDelimited, textFromDelimited,
  textFromJson, parseTextual, mainContentFromHtml,
} from '../../../../supabase/functions/_shared/knowledge/parse.ts'
import { chunkText } from '../../../../supabase/functions/_shared/knowledge/chunk.ts'

// ─── Choosing a reader ────────────────────────────────────────────────────────

describe('detectFormat', () => {
  it('reads the extension first', () => {
    expect(detectFormat('kjv.txt', 'text/plain')).toBe('text')
    expect(detectFormat('notes.md')).toBe('markdown')
    expect(detectFormat('bible.csv')).toBe('csv')
    expect(detectFormat('systematic-theology.pdf')).toBe('pdf')
    expect(detectFormat('institutes.epub')).toBe('epub')
    expect(detectFormat('lesson.docx')).toBe('docx')
  })

  it('prefers the extension when the browser guesses badly', () => {
    // Chrome on Windows reports octet-stream for .md and .epub constantly. If
    // the MIME type won, those files would be read as raw bytes and refused.
    expect(detectFormat('commentary.epub', 'application/octet-stream')).toBe('epub')
    expect(detectFormat('outline.md', 'application/octet-stream')).toBe('markdown')
  })

  it('falls back to the MIME type when there is no useful extension', () => {
    expect(detectFormat('download', 'application/pdf')).toBe('pdf')
    expect(detectFormat(null, 'text/csv')).toBe('csv')
    expect(detectFormat('export', 'text/something-odd')).toBe('text')
  })

  it('admits when it does not know', () => {
    expect(detectFormat('mystery.bin', 'application/octet-stream')).toBe('unknown')
  })
})

// ─── Cleaning ─────────────────────────────────────────────────────────────────

describe('normaliseText', () => {
  it('strips a BOM and normalises line endings', () => {
    expect(normaliseText('﻿one\r\ntwo\rthree')).toBe('one\ntwo\nthree')
  })

  it('rejoins a word broken across a line', () => {
    // The specific failure this prevents: indexing "right" and "eousness", so
    // a search for righteousness finds nothing in a book that is about it.
    expect(normaliseText('the right-\neousness of God')).toBe('the righteousness of God')
  })

  it('leaves a real hyphenated word alone when the next line is capitalised', () => {
    expect(normaliseText('Anglo-\nSaxon')).toBe('Anglo-\nSaxon')
  })

  it('collapses runs of blank lines but keeps paragraph breaks', () => {
    expect(normaliseText('a\n\n\n\n\nb')).toBe('a\n\nb')
    expect(normaliseText('a\n\nb')).toBe('a\n\nb')
  })

  it('removes zero-width and non-breaking junk', () => {
    expect(normaliseText('a​b c')).toBe('ab c')
  })
})

describe('stripPageFurniture', () => {
  it('drops bare page numbers', () => {
    const text = 'Real content here.\n\n42\n\nMore real content.'
    expect(stripPageFurniture(text, 50)).not.toMatch(/^42$/m)
    expect(stripPageFurniture(text, 50)).toContain('More real content.')
  })

  it('drops a running head that repeats on most pages', () => {
    const head = 'A HISTORY OF THE CHURCH'
    const body = Array.from({ length: 10 }, (_, i) => `${head}\nPage body ${i}.`).join('\n')
    const out = stripPageFurniture(body, 10)
    expect(out).not.toContain(head)
    expect(out).toContain('Page body 7.')
  })

  it('keeps a short line that recurs only a few times', () => {
    // "Selah" is content, not furniture. Deleting text to tidy the margins is
    // the wrong trade, so the threshold is deliberately high.
    const body = ['Verse one.', 'Selah', 'Verse two.', 'Selah', 'Verse three.'].join('\n')
    expect(stripPageFurniture(body, 60)).toContain('Selah')
  })
})

describe('decodeEntities', () => {
  it('handles named, decimal and hex entities', () => {
    expect(decodeEntities('a &amp; b')).toBe('a & b')
    expect(decodeEntities('&#8212;')).toBe('—')
    expect(decodeEntities('&#x2014;')).toBe('—')
    expect(decodeEntities('&nbsp;')).toBe(' ')
  })

  it('knows the Latin-1 letters', () => {
    // German and Latin theology is full of these, and "&uuml;" left in place
    // indexes as a word nobody will ever search for.
    expect(decodeEntities('B&uuml;cher')).toBe('Bücher')
    expect(decodeEntities('Gr&uuml;&szlig;e')).toBe('Grüße')
    expect(decodeEntities('&Eacute;glise')).toBe('Église')
  })

  it('leaves an entity it does not know exactly as it found it', () => {
    // Better a visible oddity than a silently mangled word.
    expect(decodeEntities('&notarealentity;')).toBe('&notarealentity;')
  })
})

// ─── HTML ─────────────────────────────────────────────────────────────────────

describe('textFromHtml', () => {
  it('keeps paragraph boundaries', () => {
    // Structure is not decoration here: the prose chunker splits on blank
    // lines, so flattening a chapter gives one wall cut at arbitrary points.
    const out = textFromHtml('<p>First thought.</p><p>Second thought.</p>')
    expect(out).toBe('First thought.\n\nSecond thought.')
  })

  it('discards script and style', () => {
    const out = textFromHtml('<style>.a{color:red}</style><p>Kept.</p><script>x=1</script>')
    expect(out).toBe('Kept.')
  })

  it('turns breaks into newlines and decodes entities', () => {
    expect(textFromHtml('<p>a<br>b &amp; c</p>')).toBe('a\nb & c')
  })
})

describe('mainContentFromHtml', () => {
  const page = `
    <html><head><title>John 3 — Commentary</title></head><body>
      <nav><a href="/">Home</a><a href="/about">About</a></nav>
      <div class="cookie-banner">We use cookies. Accept?</div>
      <article>
        <h1>John 3</h1>
        <p>${'The discourse with Nicodemus begins at night, and the darkness is not incidental. '.repeat(6)}</p>
        <p>${'Being born from above is not a metaphor the hearer was expected to find comfortable. '.repeat(6)}</p>
      </article>
      <aside><a href="/next">Related reading</a></aside>
      <footer>Copyright 1908. All rights reserved.</footer>
    </body></html>`

  it('keeps the article and drops the furniture', () => {
    // Indexed whole, a site's menu becomes a retrievable passage that comes
    // back for half the questions asked of it.
    const r = mainContentFromHtml(page)
    expect(r.text).toContain('Nicodemus')
    expect(r.text).not.toContain('Accept?')
    expect(r.text).not.toContain('Related reading')
    expect(r.text).not.toContain('All rights reserved')
    expect(r.text).not.toContain('About')
  })

  it('reads the page title, for naming the source', () => {
    expect(mainContentFromHtml(page).title).toBe('John 3 — Commentary')
  })

  it('keeps the whole page when the article tag holds only a teaser', () => {
    // A site that wraps a summary in <article> would otherwise cost us the
    // real content — losing text silently is the worse failure.
    const teaser = `<html><body><article><p>Short summary.</p></article>
      <div>${'The full chapter text carries on at length down here instead. '.repeat(30)}</div>
      </body></html>`
    const r = mainContentFromHtml(teaser)
    expect(r.text).toContain('carries on at length')
    expect(r.note).toMatch(/too short/)
  })

  it('copes with a page that has no article markup at all', () => {
    const plain = `<html><body><p>${'Just a long paragraph of real text. '.repeat(20)}</p></body></html>`
    expect(mainContentFromHtml(plain).text).toContain('Just a long paragraph')
  })
})

// ─── Word ─────────────────────────────────────────────────────────────────────

describe('textFromDocxXml', () => {
  it('reads paragraphs and the runs inside them', () => {
    const xml = `
      <w:document><w:body>
        <w:p><w:r><w:t>Grace </w:t></w:r><w:r><w:t>and peace.</w:t></w:r></w:p>
        <w:p><w:r><w:t>A second paragraph.</w:t></w:r></w:p>
      </w:body></w:document>`
    expect(textFromDocxXml(xml)).toBe('Grace and peace.\n\nA second paragraph.')
  })

  it('skips empty paragraphs', () => {
    const xml = '<w:p></w:p><w:p><w:r><w:t>Only this.</w:t></w:r></w:p><w:p> </w:p>'
    expect(textFromDocxXml(xml)).toBe('Only this.')
  })

  it('returns nothing for XML that is not a Word body', () => {
    expect(textFromDocxXml('<root><thing>hello</thing></root>')).toBe('')
  })
})

// ─── Delimited ────────────────────────────────────────────────────────────────

describe('parseDelimited', () => {
  it('respects quoted fields containing the delimiter', () => {
    // The failure this exists to prevent is silent and enormous: thousands of
    // verses contain commas, and a naive split loses everything after one.
    const rows = parseDelimited('a,"b, still b",c')
    expect(rows).toEqual([['a', 'b, still b', 'c']])
  })

  it('handles escaped quotes', () => {
    expect(parseDelimited('x,"he said ""no""",y')).toEqual([['x', 'he said "no"', 'y']])
  })

  it('handles newlines inside quotes', () => {
    expect(parseDelimited('a,"line one\nline two"')).toEqual([['a', 'line one\nline two']])
  })

  it('skips wholly empty rows', () => {
    expect(parseDelimited('a,b\n\n\nc,d')).toEqual([['a', 'b'], ['c', 'd']])
  })
})

describe('textFromDelimited', () => {
  const csv = [
    'book,chapter,verse,text',
    'Genesis,1,1,"In the beginning God created the heaven and the earth."',
    'Genesis,1,2,"And the earth was without form, and void."',
    'Genesis,2,1,"Thus the heavens and the earth were finished."',
    'Exodus,1,1,"Now these are the names of the children of Israel."',
  ].join('\n')

  it('turns verse columns into lines the verse parser reads', () => {
    const r = textFromDelimited(csv)
    expect(r.structured).toBe(true)
    expect(r.rows).toBe(4)
    expect(r.text.split('\n')[0]).toBe('Genesis 1:1 In the beginning God created the heaven and the earth.')
  })

  it('repeats the book name only when it changes', () => {
    // The verse parser carries the last book forward. Repeating it on 31,000
    // lines is a third of a megabyte of nothing.
    const lines = textFromDelimited(csv).text.split('\n')
    expect(lines[1]).toMatch(/^1:2 /)
    expect(lines[2]).toMatch(/^2:1 /)
    expect(lines[3]).toMatch(/^Exodus 1:1 /)
  })

  it('round-trips through the chunker into correct citations', () => {
    // The whole reason CSV is handled separately rather than as prose.
    const chunks = chunkText(textFromDelimited(csv).text, { title: 'Test Bible' })
    expect(chunks[0].book).toBe('Genesis')
    expect(chunks[0].reference).toMatch(/^Genesis 1:1/)
    expect(chunks.at(-1).book).toBe('Exodus')
  })

  it('says so honestly when there is no verse structure', () => {
    const r = textFromDelimited('title,author\nSermon on prayer,Anon\nOn fasting,Anon')
    expect(r.structured).toBe(false)
    expect(r.note).toMatch(/will not carry verse references/)
    expect(r.text).toContain('Sermon on prayer')
  })

  it('works without a book column, carrying the book forward', () => {
    const r = textFromDelimited('chapter,verse,text\n3,16,For God so loved the world')
    expect(r.structured).toBe(true)
    expect(r.text).toBe('3:16 For God so loved the world')
  })

  it('skips rows whose chapter or verse is not a number', () => {
    const r = textFromDelimited('book,chapter,verse,text\nJohn,intro,x,Some preface\nJohn,1,1,In the beginning')
    expect(r.rows).toBe(1)
    expect(r.text).toBe('John 1:1 In the beginning')
  })

  it('reads tab-separated files too', () => {
    const r = textFromDelimited('book\tchapter\tverse\ttext\nMark\t1\t1\tThe beginning', '\t')
    expect(r.structured).toBe(true)
    expect(r.text).toBe('Mark 1:1 The beginning')
  })
})

// ─── JSON ─────────────────────────────────────────────────────────────────────

describe('textFromJson', () => {
  it('reads a flat array of verse objects', () => {
    const json = JSON.stringify(
      Array.from({ length: 12 }, (_, i) => ({
        book: 'Psalms', chapter: 23, verse: i + 1, text: `Line ${i + 1} of the psalm.`,
      })),
    )
    const r = textFromJson(json)
    expect(r.structured).toBe(true)
    expect(r.rows).toBe(12)
    expect(r.text.split('\n')[0]).toBe('Psalms 23:1 Line 1 of the psalm.')
  })

  it('reads a nested book → chapter → verse shape', () => {
    // There is no standard for Bible JSON, so the parser looks for the shape
    // wherever it is rather than supporting a list of named schemas.
    const json = JSON.stringify({
      John: {
        3: Array.from({ length: 10 }, (_, i) => ({ verse: i + 1, text: `Verse ${i + 1}.` })),
      },
    })
    const r = textFromJson(json)
    expect(r.structured).toBe(true)
    expect(r.text).toContain('3:1 Verse 1.')
  })

  it('reads JSON Lines', () => {
    const jsonl = Array.from({ length: 10 }, (_, i) =>
      JSON.stringify({ book: 'Acts', chapter: 2, verse: i + 1, text: `Then Peter said ${i}.` }),
    ).join('\n')
    const r = textFromJson(jsonl)
    expect(r.structured).toBe(true)
    expect(r.rows).toBe(10)
  })

  it('falls back to paragraphs when there are no verse numbers', () => {
    const json = JSON.stringify({
      lessons: [
        { text: 'A long enough passage of teaching material to be worth indexing on its own.' },
        { text: 'Another passage of teaching material, also long enough to matter here.' },
      ],
    })
    const r = textFromJson(json)
    expect(r.structured).toBe(false)
    expect(r.text).toContain('teaching material')
  })

  it('says plainly when the file is not JSON', () => {
    const r = textFromJson('this is not json at all')
    expect(r.text).toBe('')
    expect(r.note).toMatch(/not valid JSON/)
  })
})

// ─── Dispatch ─────────────────────────────────────────────────────────────────

describe('parseTextual', () => {
  it('routes each format to its reader and reports tokens', () => {
    const csv = parseTextual('book,chapter,verse,text\nRuth,1,1,Now it came to pass', 'csv')
    expect(csv.format).toBe('csv')
    expect(csv.structured).toBe(true)
    expect(csv.tokens).toBeGreaterThan(0)

    const html = parseTextual('<p>Hello</p>', 'html')
    expect(html.text).toBe('Hello')

    const plain = parseTextual('Just some words.', 'text')
    expect(plain.format).toBe('text')
    expect(plain.structured).toBe(false)
  })
})
