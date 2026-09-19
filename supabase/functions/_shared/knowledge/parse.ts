// supabase/functions/_shared/knowledge/parse.ts
//
// Turning an uploaded file into plain text that the chunker can cite.
//
// EVERYTHING HERE IS PURE. No Deno, no npm, no network — the byte-level
// extractors that need those live in extract.ts and call into this file. The
// split exists so the part most likely to be wrong is the part that can be
// tested against real files' contents without a container.
//
// THE GOAL IS NOT "TEXT". It is text whose structure survives, because the
// chunker derives citations from structure. A CSV Bible with book/chapter/verse
// columns can produce perfect references; flattened into prose it produces
// none. So each format is converted into the shape that preserves the most
// citable structure, which for verse data means emitting lines the existing
// verse parser already understands.

import { estimateTokens } from './chunk.ts'

export type SourceFormat =
  | 'text' | 'markdown' | 'csv' | 'tsv' | 'json' | 'html' | 'xml'
  | 'docx' | 'epub' | 'pdf' | 'unknown'

// ─── What kind of file is this? ──────────────────────────────────────────────

const EXT_FORMAT: Record<string, SourceFormat> = {
  txt: 'text', text: 'text', log: 'text',
  md: 'markdown', markdown: 'markdown', mdown: 'markdown',
  csv: 'csv', tsv: 'tsv', tab: 'tsv',
  json: 'json', jsonl: 'json', ndjson: 'json',
  html: 'html', htm: 'html', xhtml: 'html',
  xml: 'xml', usfx: 'xml', osis: 'xml',
  docx: 'docx',
  epub: 'epub',
  pdf: 'pdf',
}

const MIME_FORMAT: Record<string, SourceFormat> = {
  'text/plain': 'text',
  'text/markdown': 'markdown',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'text/html': 'html',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/pdf': 'pdf',
  'application/epub+zip': 'epub',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
}

/**
 * The extension wins over the MIME type, on purpose.
 *
 * Browsers report 'application/octet-stream' for anything they do not
 * recognise, and Windows reports odd types for .md and .epub. The filename is
 * the more reliable signal in practice; the MIME type is the fallback.
 */
export function detectFormat(fileName?: string | null, mimeType?: string | null): SourceFormat {
  const ext = (fileName ?? '').toLowerCase().split('.').pop() ?? ''
  if (ext && EXT_FORMAT[ext]) return EXT_FORMAT[ext]

  const mime = (mimeType ?? '').toLowerCase().split(';')[0].trim()
  if (mime && MIME_FORMAT[mime]) return MIME_FORMAT[mime]
  if (mime.startsWith('text/')) return 'text'

  return 'unknown'
}

/** Formats whose bytes are a zip archive, so extract.ts knows to unzip. */
export const ZIP_FORMATS: SourceFormat[] = ['docx', 'epub']

/** Whether a format is read as UTF-8 text without any unpacking. */
export function isPlainTextFormat(f: SourceFormat): boolean {
  return f === 'text' || f === 'markdown' || f === 'csv' || f === 'tsv' ||
         f === 'json' || f === 'html' || f === 'xml'
}

// ─── Cleaning up ─────────────────────────────────────────────────────────────

/**
 * Normalise whitespace and the small disfigurements that extracted text
 * always carries.
 *
 * The hyphen rule is the one that matters for PDFs: a word broken across a
 * line as "right-\neousness" must rejoin, or the index contains "right" and
 * "eousness" and a search for righteousness finds nothing. It only rejoins
 * when the next line starts lowercase, so "Anglo-\nSaxon" and a genuine
 * end-of-line dash survive.
 */
export function normaliseText(raw: string): string {
  let s = raw

  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)          // BOM
  s = s.replace(/\r\n?/g, '\n')                            // CRLF, and old Mac CR
  s = s.replace(/[   ]/g, ' ')              // non-breaking spaces
  s = s.replace(/[​-‍﻿]/g, '')              // zero-width junk
  s = s.replace(/­/g, '')                             // soft hyphens
  s = s.replace(/([A-Za-z])-\n([a-z])/g, '$1$2')           // rejoin split words
  s = s.replace(/[ \t]+\n/g, '\n')                         // trailing spaces
  s = s.replace(/[ \t]{2,}/g, ' ')                         // runs of spaces
  s = s.replace(/\n{3,}/g, '\n\n')                         // runs of blank lines

  return s.trim()
}

/**
 * Drop the furniture a PDF extractor leaves behind: bare page numbers, and
 * the header or footer line that repeats on every page.
 *
 * The repetition threshold is deliberately high. A line has to appear on most
 * pages before it is treated as a running head, because a short line that
 * genuinely recurs — a refrain, a chapter formula, "Selah" — is content, and
 * deleting content to tidy the margins is the wrong trade.
 */
export function stripPageFurniture(text: string, pageCount = 0): string {
  const lines = text.split('\n')

  const counts = new Map<string, number>()
  for (const l of lines) {
    const t = l.trim()
    if (t.length > 0 && t.length <= 80) counts.set(t, (counts.get(t) ?? 0) + 1)
  }

  const threshold = Math.max(4, Math.floor(pageCount * 0.6))
  const running = new Set<string>()
  for (const [line, n] of counts) {
    if (n >= threshold && line.length <= 80) running.add(line)
  }

  const out = lines.filter((l) => {
    const t = l.trim()
    if (t === '') return true
    if (/^[-–—\s]*\d{1,4}[-–—\s]*$/.test(t)) return false      // a page number alone
    if (/^page\s+\d{1,4}(\s+of\s+\d{1,4})?$/i.test(t)) return false
    if (running.has(t)) return false
    return true
  })

  return out.join('\n')
}

// ─── HTML and XML ────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', copy: '©', deg: '°', sect: '§', para: '¶',
  dagger: '†', Dagger: '‡', bull: '•', prime: '′', Prime: '″',
}

// The Latin-1 letters, built rather than typed out. Older EPUBs and scanned-
// then-marked-up HTML are full of these, and a German or Latin theology text
// left as "&uuml;" indexes as a word nobody will ever search for.
for (const [letter, marks] of Object.entries({
  a: 'grave:à acute:á circ:â tilde:ã uml:ä ring:å',
  e: 'grave:è acute:é circ:ê uml:ë',
  i: 'grave:ì acute:í circ:î uml:ï',
  o: 'grave:ò acute:ó circ:ô tilde:õ uml:ö slash:ø',
  u: 'grave:ù acute:ú circ:û uml:ü',
  y: 'acute:ý uml:ÿ',
  n: 'tilde:ñ',
  c: 'cedil:ç',
})) {
  for (const pair of marks.split(' ')) {
    const [mark, ch] = pair.split(':')
    ENTITIES[letter + mark] = ch
    ENTITIES[letter.toUpperCase() + mark] = ch.toUpperCase()
  }
}
Object.assign(ENTITIES, { szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ' })

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole
    }
    return ENTITIES[body] ?? whole
  })
}

/**
 * Text out of HTML or XHTML, keeping paragraph boundaries.
 *
 * Block-level tags become blank lines rather than nothing, because the prose
 * chunker splits on paragraphs — strip the structure and a chapter becomes one
 * undifferentiated wall that gets cut at arbitrary points mid-sentence.
 */
export function textFromHtml(html: string): string {
  let s = html

  // Script and style hold no reading matter and plenty of braces.
  s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  s = s.replace(/<!--[\s\S]*?-->/g, ' ')

  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/(p|div|section|article|h[1-6]|li|tr|blockquote|pre)\s*>/gi, '\n\n')
  s = s.replace(/<(p|div|section|article|h[1-6]|li|tr|blockquote|pre)\b[^>]*>/gi, '\n')
  s = s.replace(/<[^>]+>/g, '')

  return normaliseText(decodeEntities(s))
}

/**
 * Text out of a .docx's word/document.xml.
 *
 * `<w:p>` is a paragraph and `<w:t>` a run of text inside it. Tabs are kept as
 * spaces; everything else in the XML is formatting nobody reading the indexed
 * text will miss.
 */
export function textFromDocxXml(xml: string): string {
  const paragraphs: string[] = []
  const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g
  let m: RegExpExecArray | null

  while ((m = pRe.exec(xml)) !== null) {
    const body = m[1]
    let text = ''
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g
    let t: RegExpExecArray | null
    while ((t = tRe.exec(body)) !== null) text += decodeEntities(t[1])
    if (/<w:tab\b/.test(body) && text) text += ' '
    if (text.trim()) paragraphs.push(text.trim())
  }

  // A .docx with no <w:p> at all is not a Word document we understand; say so
  // by returning nothing rather than returning the XML.
  return normaliseText(paragraphs.join('\n\n'))
}


/**
 * The readable part of a web page.
 *
 * A fetched page is mostly not the article: navigation, a cookie banner, a
 * sidebar of related links, a footer of legal text. Indexed whole, a site's
 * menu becomes a retrievable "passage" that comes back for half the questions
 * asked of it, and the answer quotes a navigation bar as if it were teaching.
 *
 * The approach is deliberately simple and predictable rather than clever:
 * strip the elements that are never content, then prefer <main> or <article>
 * if the page has one and it is substantial. No scoring heuristics — those
 * work brilliantly until the day they silently drop half a chapter, and a
 * knowledge base that quietly loses content is worse than one that keeps a
 * little furniture.
 */
export function mainContentFromHtml(html: string): { text: string; title: string | null; note: string } {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '')
    .replace(/\s+/g, ' ').trim() || null

  let s = html

  // Never content, on any page.
  s = s.replace(
    /<(nav|header|footer|aside|form|button|select|noscript|iframe|svg|figure)\b[^>]*>[\s\S]*?<\/\1>/gi,
    ' ',
  )
  // Elements a site has told us are furniture.
  s = s.replace(/<[^>]+\brole=["'](navigation|banner|contentinfo|complementary|search)["'][^>]*>[\s\S]*?<\/[a-z]+>/gi, ' ')
  // Cookie and consent overlays, by the class names everyone uses.
  s = s.replace(/<div\b[^>]*\b(?:id|class)=["'][^"']*(cookie|consent|gdpr|newsletter|subscribe|paywall|advert)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, ' ')

  let note = 'Read the page text; navigation and footers removed.'

  // Prefer the marked-up article, but only when it is actually the bulk of the
  // page — a site that wraps a teaser in <article> would otherwise cost us the
  // real content.
  const whole = textFromHtml(s)
  const region = s.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i)
  if (region) {
    const inner = textFromHtml(region[2])
    if (inner.length > 400 && inner.length >= whole.length * 0.4) {
      return { text: inner, title, note: `Read the <${region[1]}> section of the page.` }
    }
    note = 'Read the page text; the marked-up article looked too short to be the whole thing, so the full page was kept.'
  }

  return { text: whole, title, note }
}

// ─── Delimited data ──────────────────────────────────────────────────────────

/**
 * A CSV/TSV row reader that respects quotes.
 *
 * Written out rather than pulled from a library because the failure mode of a
 * naive split is silent and specific: any verse containing a comma —
 * thousands of them — loses everything after it.
 */
export function parseDelimited(text: string, delimiter = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const c = text[i]

    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ }   // an escaped quote
        else quoted = false
      } else field += c
      continue
    }

    if (c === '"') { quoted = true; continue }
    if (c === delimiter) { row.push(field); field = ''; continue }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue }
    if (c === '\r') continue
    field += c
  }

  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((f) => f.trim() !== ''))
}

/** Column names real Bible exports actually use, lowercased. */
const COL = {
  book: ['book', 'book_name', 'bookname', 'b', 'book_id', 'booknum'],
  chapter: ['chapter', 'chap', 'c', 'chapter_number'],
  verse: ['verse', 'v', 'verse_number', 'versenum'],
  text: ['text', 'verse_text', 'content', 'scripture', 'body', 'words'],
}

function columnIndex(header: string[], names: string[]): number {
  const lower = header.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'))
  for (const n of names) {
    const i = lower.indexOf(n)
    if (i !== -1) return i
  }
  return -1
}

export interface DelimitedResult {
  text: string
  /** True when book/chapter/verse columns were found and used. */
  structured: boolean
  rows: number
  note: string
}

/**
 * A delimited file into text.
 *
 * When the header names book, chapter, verse and text columns, each row is
 * emitted as `Book 3:16 In the beginning…` — a line the existing verse parser
 * already reads, so a CSV Bible ends up with exact citations rather than
 * approximate ones. That is the whole reason this format is worth supporting
 * separately instead of treating it as prose.
 */
export function textFromDelimited(raw: string, delimiter = ','): DelimitedResult {
  const rows = parseDelimited(normaliseText(raw), delimiter)
  if (rows.length === 0) {
    return { text: '', structured: false, rows: 0, note: 'The file had no rows.' }
  }

  const header = rows[0]
  const bi = columnIndex(header, COL.book)
  const ci = columnIndex(header, COL.chapter)
  const vi = columnIndex(header, COL.verse)
  const ti = columnIndex(header, COL.text)

  if (ci !== -1 && vi !== -1 && ti !== -1) {
    const lines: string[] = []
    let lastBook = ''
    for (const r of rows.slice(1)) {
      const book = bi === -1 ? lastBook : (r[bi] ?? '').trim()
      const chapter = (r[ci] ?? '').trim()
      const verse = (r[vi] ?? '').trim()
      const body = (r[ti] ?? '').trim()
      if (!body || !/^\d+$/.test(chapter) || !/^\d+$/.test(verse)) continue

      // The book name is repeated only when it changes — the verse parser
      // carries the last book forward, and repeating it on all 31,000 lines
      // is a third of a megabyte of nothing.
      const prefix = book && book !== lastBook ? `${book} ` : ''
      if (book) lastBook = book
      lines.push(`${prefix}${chapter}:${verse} ${body}`)
    }

    if (lines.length) {
      return {
        text: lines.join('\n'),
        structured: true,
        rows: lines.length,
        note: `Read ${lines.length.toLocaleString()} verses from the ` +
              `${bi === -1 ? 'chapter, verse and text' : 'book, chapter, verse and text'} columns.`,
      }
    }
  }

  // No verse structure: join every cell of each row into a paragraph. Crude,
  // but honest — and the note says so, so nobody wonders why the references
  // are missing.
  const body = rows.slice(header.every((h) => h.trim()) ? 1 : 0)
    .map((r) => r.map((f) => f.trim()).filter(Boolean).join(' · '))
    .filter(Boolean)
    .join('\n\n')

  return {
    text: normaliseText(body),
    structured: false,
    rows: rows.length - 1,
    note: 'No book/chapter/verse columns were found, so each row was indexed as ' +
          'a paragraph and passages will not carry verse references.',
  }
}

// ─── JSON ────────────────────────────────────────────────────────────────────

interface VerseRecord { book?: string; chapter?: number; verse?: number; text: string }

const pick = (o: Record<string, unknown>, names: string[]): unknown => {
  for (const k of Object.keys(o)) {
    if (names.includes(k.toLowerCase().replace(/[\s-]+/g, '_'))) return o[k]
  }
  return undefined
}

const asInt = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/**
 * Walk any JSON looking for verse-shaped objects.
 *
 * There is no standard for Bible JSON. Some ship a flat array of
 * {book, chapter, verse, text}; some nest books → chapters → verses; some wrap
 * the lot in {"verses": [...]}. Rather than support a list of named schemas
 * and fail on the next one, this looks for the shape — an object with text and
 * a verse number — wherever it appears, and remembers the book and chapter
 * names it passed through on the way down.
 */
function collectVerses(
  node: unknown,
  out: VerseRecord[],
  book?: string,
  chapter?: number,
  depth = 0,
): void {
  if (out.length >= 250_000 || depth > 12) return   // a guard, not a limit anyone meets

  if (Array.isArray(node)) {
    for (const item of node) collectVerses(item, out, book, chapter, depth + 1)
    return
  }
  if (!node || typeof node !== 'object') return

  const o = node as Record<string, unknown>
  const text = pick(o, COL.text)
  const verse = asInt(pick(o, COL.verse))
  const thisBook = (pick(o, COL.book) as string | undefined) ?? book
  const thisChapter = asInt(pick(o, COL.chapter)) ?? chapter

  if (typeof text === 'string' && text.trim()) {
    out.push({
      book: typeof thisBook === 'string' ? thisBook : undefined,
      chapter: thisChapter,
      verse,
      text: text.trim(),
    })
    return
  }

  // Not a verse itself: descend, carrying the book and chapter down with us.
  for (const [k, v] of Object.entries(o)) {
    if (v === null || typeof v !== 'object') continue
    const asNum = asInt(k)
    // A numeric key under a book is a chapter number — how nested Bibles are
    // usually shaped.
    collectVerses(v, out, thisBook, asNum ?? thisChapter, depth + 1)
  }
}

export interface JsonResult { text: string; structured: boolean; rows: number; note: string }

export function textFromJson(raw: string): JsonResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // JSON Lines: one object per line. Common for exported datasets.
    const objs: unknown[] = []
    for (const line of raw.split('\n')) {
      const t = line.trim()
      if (!t) continue
      try { objs.push(JSON.parse(t)) } catch { /* skip the bad line */ }
    }
    if (objs.length === 0) {
      return { text: '', structured: false, rows: 0, note: 'That file is not valid JSON.' }
    }
    parsed = objs
  }

  const verses: VerseRecord[] = []
  collectVerses(parsed, verses)

  const citable = verses.filter((v) => v.chapter && v.verse)
  if (citable.length >= Math.max(10, verses.length * 0.8)) {
    const lines: string[] = []
    let lastBook = ''
    for (const v of citable) {
      const prefix = v.book && v.book !== lastBook ? `${v.book} ` : ''
      if (v.book) lastBook = v.book
      lines.push(`${prefix}${v.chapter}:${v.verse} ${v.text}`)
    }
    return {
      text: lines.join('\n'),
      structured: true,
      rows: lines.length,
      note: `Read ${lines.length.toLocaleString()} verses with references.`,
    }
  }

  if (verses.length) {
    return {
      text: normaliseText(verses.map((v) => v.text).join('\n\n')),
      structured: false,
      rows: verses.length,
      note: `Read ${verses.length.toLocaleString()} text fields, but without ` +
            'chapter and verse numbers, so passages will not carry references.',
    }
  }

  // Nothing verse-shaped. Fall back to every string in the document, which at
  // least indexes the words.
  const strings: string[] = []
  const walk = (n: unknown, d = 0) => {
    if (d > 12 || strings.length > 200_000) return
    if (typeof n === 'string') { if (n.trim().length > 40) strings.push(n.trim()); return }
    if (Array.isArray(n)) { n.forEach((x) => walk(x, d + 1)); return }
    if (n && typeof n === 'object') Object.values(n).forEach((x) => walk(x, d + 1))
  }
  walk(parsed)

  return {
    text: normaliseText(strings.join('\n\n')),
    structured: false,
    rows: strings.length,
    note: strings.length
      ? 'No verse structure was recognised, so the text fields were indexed as paragraphs.'
      : 'No readable text was found in that JSON.',
  }
}

// ─── The shape the worker consumes ───────────────────────────────────────────

export interface ParsedDocument {
  text: string
  format: SourceFormat
  /** True when references can be derived — verse data, not flattened prose. */
  structured: boolean
  /** Plain-language account of what happened, shown in the library. */
  note: string
  tokens: number
  /** The document's own title, where it has one — a web page's <title>. */
  title?: string | null
}

export function parsedFrom(
  text: string,
  format: SourceFormat,
  structured: boolean,
  note: string,
  title?: string | null,
): ParsedDocument {
  const clean = normaliseText(text)
  return { text: clean, format, structured, note, tokens: estimateTokens(clean), title }
}

/**
 * Everything that is just text, dispatched by format.
 *
 * The binary formats (pdf, docx, epub) are not here — they need bytes and
 * their unpackers, and live in extract.ts.
 */
export function parseTextual(raw: string, format: SourceFormat): ParsedDocument {
  switch (format) {
    case 'csv': {
      const r = textFromDelimited(raw, ',')
      return parsedFrom(r.text, 'csv', r.structured, r.note)
    }
    case 'tsv': {
      const r = textFromDelimited(raw, '\t')
      return parsedFrom(r.text, 'tsv', r.structured, r.note)
    }
    case 'json': {
      const r = textFromJson(raw)
      return parsedFrom(r.text, 'json', r.structured, r.note)
    }
    case 'html':
      return parsedFrom(textFromHtml(raw), 'html', false, 'Read the page text, tags removed.')
    case 'xml':
      // Verse-tagged XML (OSIS, USFX) still reads usefully as stripped text,
      // and the verse parser picks up references that survive in the prose.
      return parsedFrom(textFromHtml(raw), 'xml', false, 'Read the text between the tags.')
    case 'markdown':
      return parsedFrom(raw, 'markdown', false, 'Read as Markdown.')
    default:
      return parsedFrom(raw, 'text', false, 'Read as plain text.')
  }
}
