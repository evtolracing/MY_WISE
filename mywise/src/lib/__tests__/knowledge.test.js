import { describe, it, expect } from 'vitest'

import {
  parseVerseLine, looksLikeVerses, chunkVerses, chunkProse, chunkText,
  formatReference, estimateTokens, importEstimate,
} from '../../../../supabase/functions/_shared/knowledge/chunk.ts'
import {
  batchTexts, toVectorLiteral,
} from '../../../../supabase/functions/_shared/knowledge/embed.ts'
import {
  fuseRankings, formatForModel,
} from '../../../../supabase/functions/_shared/knowledge/search.ts'

// ─── Parsing a verse line ─────────────────────────────────────────────────────
//
// Every assertion here is a citation that would otherwise be wrong. A chunk
// with a wrong reference is worse than no chunk: the assistant quotes real
// words and attributes them to the wrong place, and the person repeats it.

describe('parseVerseLine', () => {
  it('reads the ordinary case', () => {
    expect(parseVerseLine('John 3:16 For God so loved the world')).toEqual({
      book: 'John', chapter: 3, verseStart: 16, verseEnd: 16,
      text: 'For God so loved the world',
    })
  })

  it('handles a book whose name begins with a number', () => {
    // '1 John 3:16' must not parse as chapter 1 of a book called nothing.
    expect(parseVerseLine('1 John 3:16 Hereby perceive we the love of God')).toMatchObject({
      book: '1 John', chapter: 3, verseStart: 16,
    })
    expect(parseVerseLine('2 Corinthians 12:9 My grace is sufficient')).toMatchObject({
      book: '2 Corinthians', chapter: 12, verseStart: 9,
    })
  })

  it('handles a multi-word book name', () => {
    expect(parseVerseLine('Song of Solomon 2:1 I am the rose of Sharon')).toMatchObject({
      book: 'Song of Solomon', chapter: 2, verseStart: 1,
    })
  })

  it('handles roman numerals', () => {
    expect(parseVerseLine('II Timothy 1:7 For God hath not given us')).toMatchObject({
      book: 'II Timothy', chapter: 1, verseStart: 7,
    })
  })

  it('reads a verse range on one line', () => {
    expect(parseVerseLine('Psalm 23:1-3 The LORD is my shepherd')).toMatchObject({
      verseStart: 1, verseEnd: 3,
    })
  })

  it('carries the book forward on a bare verse', () => {
    // Most plain-text Bibles name the book once and then number verses alone.
    // Without this the continuation lines are silently dropped.
    expect(parseVerseLine('3:17 For God sent not his Son', 'John')).toMatchObject({
      book: 'John', chapter: 3, verseStart: 17,
    })
  })

  it('returns null for a bare verse with no book to inherit', () => {
    // Better to drop the line than to attribute it to nothing.
    expect(parseVerseLine('3:17 For God sent not his Son', null)).toBeNull()
  })

  it('refuses lines that merely look numeric', () => {
    // A citation minted from a timestamp or a page header is exactly the kind
    // of wrong reference this whole design exists to prevent.
    expect(parseVerseLine('Meeting at 3:30 with the elders')).toBeNull()
    expect(parseVerseLine('John 3:0 something')).toBeNull()
    expect(parseVerseLine('John 3:16-12 backwards range')).toBeNull()
    expect(parseVerseLine('')).toBeNull()
    expect(parseVerseLine('CHAPTER THREE')).toBeNull()
  })

  it('does not treat a verse number as text', () => {
    const v = parseVerseLine('Genesis 1:1 In the beginning God created')
    expect(v.text).toBe('In the beginning God created')
    expect(v.text).not.toMatch(/^1/)
  })
})

describe('looksLikeVerses', () => {
  const bible = [
    'John 3:16 For God so loved the world',
    '3:17 For God sent not his Son',
    '3:18 He that believeth on him is not condemned',
    '3:19 And this is the condemnation',
  ].join('\n')

  it('recognises a verse-numbered text', () => {
    expect(looksLikeVerses(bible)).toBe(true)
  })

  it('does not mistake prose for scripture', () => {
    expect(looksLikeVerses(
      'Prayer is the practice of attention.\n\nIt asks little and gives much.\n\nBegin where you are.',
    )).toBe(false)
  })

  it('tolerates headings between verses', () => {
    expect(looksLikeVerses([
      'THE GOSPEL ACCORDING TO JOHN', '', 'CHAPTER 3', '',
      'John 3:16 For God so loved the world',
      '3:17 For God sent not his Son',
      '3:18 He that believeth on him',
    ].join('\n'))).toBe(true)
  })

  it('says no to something too short to judge', () => {
    expect(looksLikeVerses('John 3:16 For God so loved')).toBe(false)
  })
})

// ─── Chunking verses ──────────────────────────────────────────────────────────

describe('chunkVerses', () => {
  const psalm = Array.from({ length: 20 }, (_, i) =>
    `Psalm 119:${i + 1} ${'word '.repeat(30)}`).join('\n')

  it('gives every chunk a reference', () => {
    // A chunk with no reference cannot be quoted safely, so it must not exist
    // in verse-structured text.
    for (const c of chunkVerses(psalm)) {
      expect(c.reference, JSON.stringify(c.content.slice(0, 40))).toBeTruthy()
    }
  })

  it('builds the reference from the verses it actually contains', () => {
    const chunks = chunkVerses(psalm, 100)
    for (const c of chunks) {
      expect(c.reference).toBe(formatReference(c.book, c.chapter, c.verseStart, c.verseEnd))
      expect(c.verseEnd).toBeGreaterThanOrEqual(c.verseStart)
    }
  })

  it('never spans two chapters', () => {
    // A chunk covering John 3:30 through 4:2 cannot be honestly cited, because
    // there is no single reference that names it.
    const text = [
      'John 3:35 The Father loveth the Son',
      'John 3:36 He that believeth on the Son',
      'John 4:1 When therefore the Lord knew',
      'John 4:2 Though Jesus himself baptized not',
    ].join('\n')
    const chunks = chunkVerses(text, 10_000)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].chapter).toBe(3)
    expect(chunks[1].chapter).toBe(4)
  })

  it('never spans two books', () => {
    const text = [
      'Jude 1:24 Now unto him that is able',
      'Revelation 1:1 The Revelation of Jesus Christ',
    ].join('\n')
    const chunks = chunkVerses(text, 10_000)
    expect(chunks.map((c) => c.book)).toEqual(['Jude', 'Revelation'])
  })

  it('keeps verses in order and loses none', () => {
    const chunks = chunkVerses(psalm, 60)
    const covered = new Set()
    for (const c of chunks) {
      for (let v = c.verseStart; v <= c.verseEnd; v++) covered.add(v)
    }
    expect(covered.size).toBe(20)
  })

  it('numbers chunks consecutively from zero', () => {
    // ordinal is the key embeddings are matched back on, so a gap or a repeat
    // attaches the wrong vector to a passage.
    const chunks = chunkVerses(psalm, 60)
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i))
  })

  it('drops headings rather than folding them into a quotation', () => {
    const chunks = chunkVerses([
      'THE BOOK OF PSALMS',
      'Psalm 1:1 Blessed is the man',
      'Psalm 1:2 But his delight is in the law',
    ].join('\n'))
    expect(chunks[0].content).not.toMatch(/THE BOOK OF PSALMS/)
  })
})

describe('formatReference', () => {
  it('writes a single verse without a range', () => {
    expect(formatReference('John', 3, 16, 16)).toBe('John 3:16')
  })
  it('writes a range with one', () => {
    expect(formatReference('Psalm', 23, 1, 3)).toBe('Psalm 23:1-3')
  })
})

// ─── Chunking prose ───────────────────────────────────────────────────────────

describe('chunkProse', () => {
  it('splits on paragraphs and keeps them whole', () => {
    const text = ['First paragraph.', 'Second paragraph.', 'Third paragraph.'].join('\n\n')
    const chunks = chunkProse(text, 10_000, 'A Book')
    expect(chunks).toHaveLength(1)
    expect(chunks[0].content).toContain('First')
    expect(chunks[0].content).toContain('Third')
  })

  it('references prose by part, never by an invented verse', () => {
    // Prose has no verse numbers. Manufacturing one would be a fabricated
    // citation, which is the thing being guarded against throughout.
    const chunks = chunkProse('a '.repeat(3000), 200, 'The Cloud of Unknowing')
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) {
      expect(c.reference).toMatch(/^The Cloud of Unknowing, part \d+$/)
      expect(c.reference).not.toMatch(/\d+:\d+/)
    }
  })

  it('leaves the reference null when there is no title to cite', () => {
    expect(chunkProse('Some text here.', 500)[0].reference).toBeNull()
  })

  it('breaks an oversized paragraph on sentence ends', () => {
    const long = Array.from({ length: 60 }, (_, i) => `This is sentence number ${i}.`).join(' ')
    const chunks = chunkProse(long, 100, 'Book')
    expect(chunks.length).toBeGreaterThan(1)
    // A chunk starting mid-sentence reads as a misquotation even when every
    // word is right.
    for (const c of chunks) {
      expect(c.content.trim()).toMatch(/^This is sentence/)
    }
  })

  it('numbers chunks consecutively', () => {
    const chunks = chunkProse('a '.repeat(3000), 200, 'Book')
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i))
  })
})

// ─── The entry point ──────────────────────────────────────────────────────────

describe('chunkText', () => {
  it('detects verses without being told', () => {
    const chunks = chunkText([
      'Matthew 5:3 Blessed are the poor in spirit',
      '5:4 Blessed are they that mourn',
      '5:5 Blessed are the meek',
    ].join('\n'))
    expect(chunks[0].book).toBe('Matthew')
    expect(chunks[0].reference).toMatch(/^Matthew 5:/)
  })

  it('detects prose without being told', () => {
    const chunks = chunkText('Prayer is attention.\n\nIt asks little.\n\nBegin here.', { title: 'Notes' })
    expect(chunks[0].book).toBeUndefined()
  })

  it('can be overridden', () => {
    const verses = 'John 3:16 For God so loved the world'
    expect(chunkText(verses, { format: 'prose', title: 'X' })[0].book).toBeUndefined()
  })

  it('falls back to prose rather than importing nothing', () => {
    // A file that looked verse-shaped but yielded no verses — a contents page,
    // a preface — must not import as an empty source that silently answers
    // nothing at all.
    const chunks = chunkText('1:1\n2:2\n3:3', { title: 'Odd file' })
    expect(chunks.length).toBeGreaterThan(0)
  })

  it('never returns a chunk with empty content', () => {
    for (const input of ['John 3:16 x', 'a\n\nb\n\nc', '   \n\n   \n\n']) {
      for (const c of chunkText(input, { title: 'T' })) {
        expect(c.content.trim().length).toBeGreaterThan(0)
      }
    }
  })
})

describe('estimateTokens and importEstimate', () => {
  it('scales with length', () => {
    expect(estimateTokens('a'.repeat(400))).toBe(100)
    expect(estimateTokens('')).toBe(0)
  })

  it('prices an import from its own chunks', () => {
    const chunks = [{ tokenCount: 500_000 }, { tokenCount: 500_000 }]
    // 1M tokens at $0.02/MTok = 20,000 micros.
    expect(importEstimate(chunks, 20_000)).toEqual({
      chunks: 2, tokens: 1_000_000, costMicros: 20_000,
    })
  })

  it('never prices a real import at zero', () => {
    expect(importEstimate([{ tokenCount: 1 }], 20_000).costMicros).toBeGreaterThan(0)
  })
})

// ─── Embedding batches ────────────────────────────────────────────────────────

describe('batchTexts', () => {
  it('caps a batch by count', () => {
    const batches = batchTexts(Array(250).fill('x'), 96)
    expect(batches).toHaveLength(3)
    expect(batches[0]).toHaveLength(96)
  })

  it('caps a batch by size, not only by count', () => {
    // One request carrying a whole book hits the provider's payload limit and
    // fails the entire import, where several smaller ones each succeed.
    const batches = batchTexts(Array(10).fill('y'.repeat(20_000)), 96, 90_000)
    expect(batches.length).toBeGreaterThan(1)
    for (const b of batches) {
      expect(b.join('').length).toBeLessThanOrEqual(90_000 + 20_000)
    }
  })

  it('loses nothing and keeps order', () => {
    const texts = Array.from({ length: 200 }, (_, i) => `text-${i}`)
    expect(batchTexts(texts, 30).flat()).toEqual(texts)
  })

  it('handles an empty input', () => {
    expect(batchTexts([])).toEqual([])
  })

  it('never emits an empty batch', () => {
    for (const b of batchTexts(Array(100).fill('z'.repeat(50_000)), 96, 90_000)) {
      expect(b.length).toBeGreaterThan(0)
    }
  })
})

describe('toVectorLiteral', () => {
  it('writes the format pgvector parses', () => {
    expect(toVectorLiteral([0.1, -0.2, 0])).toBe('[0.1,-0.2,0]')
  })
})

// ─── Ranking ──────────────────────────────────────────────────────────────────

describe('fuseRankings', () => {
  const p = (id) => ({
    chunk_id: id, source_id: 's', source_title: 'T',
    reference: id, content: id, score: 0,
  })

  it('rewards a passage both methods liked', () => {
    // The point of fusing: agreement is the signal. A cosine similarity and a
    // ts_rank live on different scales and cannot sensibly be averaged.
    const out = fuseRankings([
      [p('a'), p('b'), p('c')],
      [p('c'), p('a'), p('d')],
    ])
    expect(out[0].chunk_id).toBe('a')
  })

  it('keeps a passage only one method found', () => {
    const out = fuseRankings([[p('a')], [p('b')]])
    expect(out.map((x) => x.chunk_id).sort()).toEqual(['a', 'b'])
  })

  it('never returns the same passage twice', () => {
    const out = fuseRankings([[p('a'), p('b')], [p('a'), p('b')]])
    expect(out).toHaveLength(2)
  })

  it('respects the limit', () => {
    const many = Array.from({ length: 30 }, (_, i) => p(`p${i}`))
    expect(fuseRankings([many], 60, 6)).toHaveLength(6)
  })

  it('handles empty lists', () => {
    expect(fuseRankings([[], []])).toEqual([])
  })
})

// ─── What the model is told ───────────────────────────────────────────────────

describe('formatForModel', () => {
  const passage = {
    chunk_id: '1', source_id: 's', source_title: 'KJV',
    reference: 'John 3:16', content: 'For God so loved the world', score: 0.9,
  }

  it('tells the model to say nothing rather than invent, when nothing was found', () => {
    // This is the sentence standing between a person and a fabricated verse.
    const out = formatForModel({ passages: [], method: 'text' }, 'forgiveness')
    expect(out).toMatch(/No passage/i)
    expect(out).toMatch(/do NOT supply a verse/i)
    expect(out).toMatch(/from memory/i)
  })

  it('carries the instruction alongside the passages, not only in the prompt', () => {
    // A rule 4,000 tokens earlier competes with everything since. One sitting
    // directly above the text does not.
    const out = formatForModel({ passages: [passage], method: 'semantic' }, 'love')
    expect(out).toMatch(/QUOTE ONLY FROM THE TEXT BELOW/)
    expect(out).toMatch(/exactly/)
  })

  it('includes every passage with its reference and source', () => {
    const out = formatForModel({ passages: [passage], method: 'semantic' }, 'love')
    expect(out).toContain('John 3:16')
    expect(out).toContain('KJV')
    expect(out).toContain('For God so loved the world')
  })

  it('tells the model not to tidy the translation', () => {
    // Someone who keeps the KJV wants the KJV, not a smoothed paraphrase of it.
    const out = formatForModel({ passages: [passage], method: 'semantic' }, 'love')
    expect(out).toMatch(/do not\s+correct, modernise or smooth/i)
  })

  it('passes a degradation note through so the caller can be honest', () => {
    const out = formatForModel(
      { passages: [passage], method: 'text', note: 'Searched by words only.' }, 'love',
    )
    expect(out).toContain('Searched by words only.')
  })
})
