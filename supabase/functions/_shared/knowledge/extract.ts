// supabase/functions/_shared/knowledge/extract.ts
//
// Bytes in, readable text out.
//
// The half of parsing that needs a runtime: unzipping, and a PDF engine. The
// pure logic it leans on lives in parse.ts and is tested there; this file is
// the thin, awkward layer where third-party libraries and real-world file
// damage meet each other.
//
// Every extractor here fails the same deliberate way: it throws an
// ExtractError carrying a sentence a person can act on. "Failed to parse" tells
// someone nothing; "this PDF is a scan, so there is no text to read — run OCR
// on it first" tells them exactly what to do next.

import { unzipSync, strFromU8 } from 'npm:fflate@0.8.2'
import { extractText, getDocumentProxy } from 'npm:unpdf@0.12.1'

import {
  detectFormat, isPlainTextFormat, parseTextual, parsedFrom, textFromHtml,
  textFromDocxXml, stripPageFurniture, normaliseText, mainContentFromHtml,
  type ParsedDocument, type SourceFormat,
} from './parse.ts'

export class ExtractError extends Error {
  constructor(message: string, readonly kind = 'unreadable') {
    super(message)
    this.name = 'ExtractError'
  }
}

// ─── Zip helpers ─────────────────────────────────────────────────────────────

function unzip(bytes: Uint8Array, what: string): Record<string, Uint8Array> {
  try {
    return unzipSync(bytes)
  } catch (e) {
    throw new ExtractError(
      `That ${what} could not be opened — the file looks damaged or is not really a ${what}. ` +
      `(${(e as Error).message})`,
      'corrupt',
    )
  }
}

/** Zip entries are case-sensitive and some writers vary the case. */
function entry(files: Record<string, Uint8Array>, path: string): Uint8Array | undefined {
  if (files[path]) return files[path]
  const lower = path.toLowerCase()
  for (const k of Object.keys(files)) if (k.toLowerCase() === lower) return files[k]
  return undefined
}

// ─── .docx ───────────────────────────────────────────────────────────────────

export function extractDocx(bytes: Uint8Array): ParsedDocument {
  const files = unzip(bytes, 'Word document')
  const doc = entry(files, 'word/document.xml')
  if (!doc) {
    throw new ExtractError(
      'That .docx has no document body in it. If it was saved as .doc and renamed, ' +
      're-save it from Word as .docx.',
    )
  }

  const text = textFromDocxXml(strFromU8(doc))
  if (!text.trim()) {
    throw new ExtractError(
      'That Word document has no text in it — if the content is images or text boxes, ' +
      'it cannot be indexed.',
      'empty',
    )
  }

  // Footnotes and endnotes carry real content in study material, so they are
  // appended rather than dropped — clearly separated, so a footnote is never
  // quoted as if it were the body.
  const extras: string[] = []
  for (const [name, label] of [['word/footnotes.xml', 'Footnotes'], ['word/endnotes.xml', 'Endnotes']]) {
    const f = entry(files, name)
    if (!f) continue
    const t = textFromDocxXml(strFromU8(f))
    if (t.trim().length > 40) extras.push(`\n\n## ${label}\n\n${t}`)
  }

  const note = extras.length
    ? 'Read the document text, with footnotes kept at the end.'
    : 'Read the document text.'
  return parsedFrom(text + extras.join(''), 'docx', false, note)
}

// ─── .epub ───────────────────────────────────────────────────────────────────

/** Resolve an OPF-relative href against the OPF's own directory. */
function resolveHref(opfPath: string, href: string): string {
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const joined = (base + decodeURIComponent(href.split('#')[0])).split('/')
  const out: string[] = []
  for (const seg of joined) {
    if (seg === '.' || seg === '') continue
    if (seg === '..') out.pop()
    else out.push(seg)
  }
  return out.join('/')
}

export function extractEpub(bytes: Uint8Array): ParsedDocument {
  const files = unzip(bytes, 'EPUB')

  const container = entry(files, 'META-INF/container.xml')
  if (!container) throw new ExtractError('That EPUB has no container.xml, so it is not a valid EPUB.')

  const opfPath = strFromU8(container).match(/full-path="([^"]+)"/)?.[1]
  if (!opfPath) throw new ExtractError('That EPUB does not say where its contents are listed.')

  const opfBytes = entry(files, opfPath)
  if (!opfBytes) throw new ExtractError(`That EPUB points at ${opfPath}, which is not in the file.`)
  const opf = strFromU8(opfBytes)

  // manifest id → href
  const manifest = new Map<string, string>()
  for (const m of opf.matchAll(/<item\b[^>]*\/?>/g)) {
    const tag = m[0]
    const id = tag.match(/\sid="([^"]+)"/)?.[1]
    const href = tag.match(/\shref="([^"]+)"/)?.[1]
    const type = tag.match(/\smedia-type="([^"]+)"/)?.[1] ?? ''
    if (id && href && /xhtml|html/i.test(type)) manifest.set(id, href)
  }

  // The spine is the reading order, and reading order is the whole point — an
  // EPUB's files are often named c1.xhtml, c10.xhtml, c2.xhtml, so sorting by
  // filename would interleave chapter 10 into the middle of the book.
  const spine: string[] = []
  for (const m of opf.matchAll(/<itemref\b[^>]*\/?>/g)) {
    const idref = m[0].match(/\sidref="([^"]+)"/)?.[1]
    if (idref && manifest.has(idref)) spine.push(manifest.get(idref)!)
  }
  // No usable spine: fall back to every XHTML in the manifest, in its order.
  const hrefs = spine.length ? spine : [...manifest.values()]

  const parts: string[] = []
  let read = 0
  for (const href of hrefs) {
    const f = entry(files, resolveHref(opfPath, href))
    if (!f) continue
    const t = textFromHtml(strFromU8(f))
    // Covers, title pages and nav documents are a line or two; skipping them
    // keeps the index free of "Table of Contents" as a retrievable passage.
    if (t.trim().length < 60) continue
    parts.push(t)
    read++
  }

  if (!parts.length) {
    throw new ExtractError(
      'No readable chapters were found in that EPUB. If it is a fixed-layout or ' +
      'image-based book, there is no text to index.',
      'empty',
    )
  }

  const title = opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/)?.[1]?.trim()
  return parsedFrom(
    parts.join('\n\n'),
    'epub',
    false,
    `Read ${read} section${read === 1 ? '' : 's'} in reading order` +
    (title ? ` from “${title}”.` : '.'),
  )
}

// ─── .pdf ────────────────────────────────────────────────────────────────────

export async function extractPdf(bytes: Uint8Array): Promise<ParsedDocument> {
  let pages: string[]
  let total = 0

  try {
    const pdf = await getDocumentProxy(bytes)
    total = pdf.numPages
    const result = await extractText(pdf, { mergePages: false })
    pages = (result.text as unknown as string[]) ?? []
  } catch (e) {
    const msg = (e as Error).message ?? ''
    if (/password|encrypt/i.test(msg)) {
      throw new ExtractError(
        'That PDF is password-protected. Remove the password and upload it again.',
        'encrypted',
      )
    }
    throw new ExtractError(`That PDF could not be read (${msg}).`, 'corrupt')
  }

  const joined = stripPageFurniture(normaliseText(pages.join('\n\n')), total)
  const chars = joined.replace(/\s/g, '').length

  // A scan has pages and no characters. Detected explicitly, because the
  // alternative is a source that imports "successfully" with four passages of
  // page numbers and then answers nothing — which reads as the search being
  // broken rather than the file being a photograph.
  if (total > 0 && chars < total * 40) {
    throw new ExtractError(
      `That PDF looks like a scan — ${total} page${total === 1 ? '' : 's'} with almost no ` +
      'selectable text. Run OCR on it (Acrobat, or macOS Preview export) and upload the ' +
      'searchable version.',
      'scanned',
    )
  }

  return parsedFrom(
    joined,
    'pdf',
    false,
    `Read ${total} page${total === 1 ? '' : 's'}; page numbers and running heads removed.`,
  )
}

// ─── The one entry point ─────────────────────────────────────────────────────

/**
 * Extract a file's text, choosing the reader by format.
 *
 * `fileName` beats `mimeType` when they disagree — see detectFormat. An
 * unrecognised file is attempted as UTF-8 text rather than refused outright,
 * because plenty of perfectly readable exports arrive with no extension and a
 * generic MIME type; if the bytes turn out to be binary, the guard below
 * catches it and says so.
 */
export interface ExtractOptions {
  /**
   * This came from a link rather than a file.
   *
   * It changes one thing: HTML is read as a WEB PAGE rather than as an HTML
   * document. A page is mostly not the article — navigation, a cookie banner,
   * a footer of legal text — and indexed whole, a site's menu becomes a
   * retrievable passage that comes back for half the questions asked of it.
   * An .html file someone deliberately uploaded gets no such treatment,
   * because they chose that file and its contents are the point.
   */
  fromWeb?: boolean
}

export async function extractDocument(
  bytes: Uint8Array,
  fileName?: string | null,
  mimeType?: string | null,
  options: ExtractOptions = {},
): Promise<ParsedDocument> {
  const format: SourceFormat = detectFormat(fileName, mimeType)

  if (format === 'pdf') return await extractPdf(bytes)
  if (format === 'docx') return extractDocx(bytes)
  if (format === 'epub') return extractEpub(bytes)

  // Everything else is text of some kind.
  let raw: string
  try {
    raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    throw new ExtractError('That file could not be read as text.')
  }

  // Binary misfiled as text: NUL bytes and replacement characters in quantity.
  const sample = raw.slice(0, 4000)
  const suspect = (sample.match(/[\u0000�]/g) ?? []).length
  if (suspect > sample.length * 0.02) {
    throw new ExtractError(
      `${fileName ?? 'That file'} does not appear to be text. Supported files are ` +
      '.txt, .md, .csv, .tsv, .json, .html, .xml, .docx, .epub and .pdf.',
      'binary',
    )
  }

  if (options.fromWeb && (format === 'html' || format === 'xml')) {
    const page = mainContentFromHtml(raw)
    if (!page.text.trim()) {
      throw new ExtractError(
        'That page had no readable text — it may be built entirely by JavaScript, ' +
        'which cannot be read from here.',
        'empty',
      )
    }
    return parsedFrom(page.text, 'html', false, page.note, page.title)
  }

  const parsed = parseTextual(raw, isPlainTextFormat(format) ? format : 'text')
  if (!parsed.text.trim()) {
    throw new ExtractError('There was no readable text in that file.', 'empty')
  }
  return parsed
}
