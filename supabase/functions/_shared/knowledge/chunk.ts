// supabase/functions/_shared/knowledge/chunk.ts
//
// Splitting a text into retrievable pieces, and keeping each piece's reference
// attached to it.
//
// THE REFERENCE IS THE WHOLE JOB.
//
// A chunk of scripture with the wrong reference is worse than no chunk at all:
// the assistant will quote real words and attribute them to the wrong place,
// which is the kind of error a person repeats out loud to someone else. So the
// reference is derived from the text's own structure, never guessed, and a
// chunk whose reference cannot be determined says so rather than inventing one.
//
// Everything here is pure, so the parsing can be tested against real verse
// formats without a database or a network.

export interface Chunk {
  ordinal: number
  reference: string | null
  content: string
  book?: string
  chapter?: number
  verseStart?: number
  verseEnd?: number
  tokenCount: number
}

/**
 * Tokens, roughly.
 *
 * Deliberately an estimate. An exact count needs the model's tokenizer, which
 * is a large dependency for a number used to decide where to break a paragraph
 * and to show an approximate import cost. ~4 characters per token is close
 * enough for English prose and biblical English alike; it is never used for
 * billing, which counts what the provider actually reports.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

// ── Verse-structured text ────────────────────────────────────────────────────

/**
 * Lines that look like `John 3:16 For God so loved...`, which is how most
 * plain-text Bibles are distributed.
 *
 * Handles the awkward ones on purpose:
 *   "1 John 3:16"    — a book whose name starts with a number
 *   "Song of Songs"  — a multi-word name
 *   "Psalm 23:1-3"   — a range on one line
 *   "3:16"           — a bare verse, continuing the previous book
 */
const VERSE_LINE =
  /^\s*(?:(?<book>(?:[1-4]|I{1,3}|IV)?\s*[A-Za-z][A-Za-z'’.\- ]*?)\s+)?(?<chapter>\d{1,3}):(?<verse>\d{1,3})(?:\s*[-–]\s*(?<verseEnd>\d{1,3}))?\s+(?<text>\S.*)$/

export interface VerseLine {
  book: string | null
  chapter: number
  verseStart: number
  verseEnd: number
  text: string
}

export function parseVerseLine(line: string, lastBook: string | null = null): VerseLine | null {
  const m = VERSE_LINE.exec(line)
  if (!m?.groups) return null

  const book = m.groups.book?.trim().replace(/\s+/g, ' ') || lastBook
  if (!book) return null

  const chapter = Number(m.groups.chapter)
  const verseStart = Number(m.groups.verse)
  const verseEnd = m.groups.verseEnd ? Number(m.groups.verseEnd) : verseStart

  // A "verse" numbered zero, or a range that runs backwards, means the line was
  // matched by accident — a date, a time, a cross-reference. Better to treat it
  // as prose than to mint a citation from it.
  if (!chapter || !verseStart || verseEnd < verseStart) return null

  // The book's LAST word must be capitalised.
  //
  // Without this, "Meeting at 3:30 with the elders" parses cleanly as book
  // "Meeting at", chapter 3, verse 30 — and a stray line in an imported file
  // becomes a citation that looks exactly like a real one. Every actual book
  // name ends in a capitalised word ("1 John", "Song of Solomon", "II
  // Timothy"); the accidental matches are almost always a trailing
  // preposition, which is lowercase.
  //
  // Checked only when the book came from THIS line: an inherited book has
  // already been validated, and re-checking it would drop every continuation
  // line under a book whose name somehow failed.
  if (m.groups.book) {
    const lastWord = book.split(' ').filter(Boolean).at(-1) ?? ''
    if (!/^[A-Z]/.test(lastWord)) return null
  }

  return { book, chapter, verseStart, verseEnd, text: m.groups.text.trim() }
}

export function looksLikeVerses(text: string, sampleLines = 40): boolean {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, sampleLines)
  if (lines.length < 3) return false
  let hits = 0
  let lastBook: string | null = null
  for (const line of lines) {
    const v = parseVerseLine(line, lastBook)
    if (v) { hits++; lastBook = v.book }
  }
  // A third is enough: real Bibles carry headings, book titles and blank lines
  // between the verses.
  return hits / lines.length >= 0.33
}

/**
 * Group consecutive verses into chunks of roughly `targetTokens`.
 *
 * Verses are grouped rather than stored one by one because a single verse is
 * usually too little context to answer with, and because one embedding per
 * verse is 31,000 embeddings for a Bible instead of about 3,000.
 *
 * A chunk never spans two books or two chapters. That costs a few undersized
 * chunks at chapter ends and buys a reference that is always expressible as
 * "Book C:V-V" — no chunk that has to be cited as "John 3:30 through 4:2".
 */
export function chunkVerses(text: string, targetTokens = 220): Chunk[] {
  const chunks: Chunk[] = []
  let lastBook: string | null = null

  let cur: {
    book: string; chapter: number; start: number; end: number; lines: string[]; tokens: number
  } | null = null

  const flush = () => {
    if (!cur) return
    const content = cur.lines.join(' ')
    chunks.push({
      ordinal: chunks.length,
      reference: formatReference(cur.book, cur.chapter, cur.start, cur.end),
      content,
      book: cur.book,
      chapter: cur.chapter,
      verseStart: cur.start,
      verseEnd: cur.end,
      tokenCount: estimateTokens(content),
    })
    cur = null
  }

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue

    const v = parseVerseLine(line, lastBook)

    if (!v) {
      // A heading or a stray line. It belongs to no verse, so it is dropped
      // rather than folded into a neighbouring chunk where it would end up
      // inside a quotation.
      continue
    }

    lastBook = v.book

    const breaksRun = cur && (cur.book !== v.book || cur.chapter !== v.chapter)
    if (breaksRun) flush()

    if (!cur) {
      cur = {
        book: v.book!, chapter: v.chapter, start: v.verseStart, end: v.verseEnd,
        lines: [v.text], tokens: estimateTokens(v.text),
      }
    } else {
      cur.lines.push(v.text)
      cur.end = v.verseEnd
      cur.tokens += estimateTokens(v.text)
    }

    if (cur.tokens >= targetTokens) flush()
  }

  flush()
  return chunks
}

export function formatReference(
  book: string, chapter: number, start: number, end: number,
): string {
  return start === end
    ? `${book} ${chapter}:${start}`
    : `${book} ${chapter}:${start}-${end}`
}

// ── Prose ────────────────────────────────────────────────────────────────────

/**
 * Split prose on paragraph boundaries, packing up to `targetTokens`.
 *
 * Paragraphs are never split mid-sentence unless one paragraph is on its own
 * larger than the target — a chunk that begins halfway through a thought reads
 * as a misquotation even when every word is right.
 */
export function chunkProse(
  text: string,
  targetTokens = 300,
  titleForReference?: string,
): Chunk[] {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  const chunks: Chunk[] = []
  let buf: string[] = []
  let tokens = 0

  const flush = () => {
    if (!buf.length) return
    const content = buf.join('\n\n')
    chunks.push({
      ordinal: chunks.length,
      // Prose has no verse numbers, so the honest reference is the work plus a
      // section number. Inventing anything finer would be a fabricated citation.
      reference: titleForReference ? `${titleForReference}, part ${chunks.length + 1}` : null,
      content,
      tokenCount: estimateTokens(content),
    })
    buf = []
    tokens = 0
  }

  for (const p of paragraphs) {
    const t = estimateTokens(p)

    if (t > targetTokens * 1.5) {
      flush()
      for (const piece of splitLongParagraph(p, targetTokens)) {
        buf = [piece]
        tokens = estimateTokens(piece)
        flush()
      }
      continue
    }

    if (tokens + t > targetTokens && buf.length) flush()
    buf.push(p)
    tokens += t
  }

  flush()
  return chunks
}

/**
 * Break an oversized paragraph on sentence ends, never mid-sentence.
 *
 * With one exception, and it matters: a "sentence" can itself be larger than
 * the target. Transcripts, verse with no full stops, and text pasted without
 * punctuation all produce one enormous run. Left alone it becomes a single
 * chunk too big to embed and useless to retrieve — one vector standing for
 * thousands of words matches nothing in particular. So an oversized sentence
 * is split on word boundaries as a last resort.
 */
function splitLongParagraph(p: string, targetTokens: number): string[] {
  const sentences = p.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [p]
  const out: string[] = []
  let buf: string[] = []
  let tokens = 0

  const flush = () => {
    if (!buf.length) return
    out.push(buf.join('').trim())
    buf = []
    tokens = 0
  }

  for (const s of sentences) {
    const t = estimateTokens(s)

    if (t > targetTokens) {
      flush()
      for (const piece of splitOnWords(s, targetTokens)) out.push(piece)
      continue
    }

    if (tokens + t > targetTokens && buf.length) flush()
    buf.push(s)
    tokens += t
  }
  flush()
  return out.filter(Boolean)
}

/** The last resort. Words, never mid-word. */
function splitOnWords(text: string, targetTokens: number): string[] {
  const words = text.split(/(\s+)/)
  const out: string[] = []
  let buf: string[] = []
  let tokens = 0

  for (const w of words) {
    const t = estimateTokens(w)
    if (tokens + t > targetTokens && buf.join('').trim()) {
      out.push(buf.join('').trim())
      buf = []
      tokens = 0
    }
    buf.push(w)
    tokens += t
  }
  const tail = buf.join('').trim()
  if (tail) out.push(tail)
  return out
}

// ── The one entry point ──────────────────────────────────────────────────────

export interface ChunkOptions {
  /** Used in prose references. */
  title?: string
  targetTokens?: number
  /** Override the auto-detected shape. */
  format?: 'verses' | 'prose'
}

export function chunkText(text: string, opts: ChunkOptions = {}): Chunk[] {
  const format = opts.format ?? (looksLikeVerses(text) ? 'verses' : 'prose')

  const chunks = format === 'verses'
    ? chunkVerses(text, opts.targetTokens ?? 220)
    : chunkProse(text, opts.targetTokens ?? 300, opts.title)

  // A verse-shaped file that yields nothing — a table of contents, a preface,
  // a file whose format was misread — must not import as an empty source that
  // silently answers nothing. Fall back and let prose handle it.
  if (chunks.length === 0 && format === 'verses') {
    return chunkProse(text, opts.targetTokens ?? 300, opts.title)
  }

  return chunks
}

/** What an import will cost to embed, before committing to it. */
export function importEstimate(chunks: Chunk[], microsPerMTok: number) {
  const tokens = chunks.reduce((n, c) => n + c.tokenCount, 0)
  return {
    chunks: chunks.length,
    tokens,
    costMicros: Math.ceil((tokens * microsPerMTok) / 1_000_000),
  }
}
