// supabase/functions/_shared/knowledge/fetch.ts
//
// Fetching a page a person linked to.
//
// The guard in url.ts checks the address they typed. This file exists because
// that is not enough: a permitted host can answer with a 302 to
// http://169.254.169.254/, and a check that only runs on the first URL lets
// that straight through. So redirects are followed BY HAND, and every hop is
// checked again before it is requested.
//
// The other two limits here are about a fetcher being a resource anyone with
// an account can point anywhere: a hard byte cap read from the stream rather
// than trusted from Content-Length, and a wall-clock timeout.

import { checkUrl, looksLikeGoogleSignIn } from './url.ts'

export class FetchError extends Error {
  constructor(message: string, readonly kind = 'fetch_failed') {
    super(message)
    this.name = 'FetchError'
  }
}

const MAX_BYTES = 25 * 1024 * 1024
const TIMEOUT_MS = 25_000
const MAX_REDIRECTS = 4

// A real, honest user agent. A fetcher that pretends to be Chrome is a fetcher
// whose author knew the site would say no.
const USER_AGENT =
  'MyWiseKnowledgeBase/1.0 (+personal knowledge base; one page per explicit user request)'

const TYPE_EXTENSION: Array<[RegExp, string]> = [
  [/^text\/html/, 'html'],
  [/^application\/xhtml/, 'html'],
  [/^text\/markdown/, 'md'],
  [/^text\/csv/, 'csv'],
  [/^text\/tab-separated/, 'tsv'],
  [/^application\/json/, 'json'],
  [/^application\/pdf/, 'pdf'],
  [/^application\/epub/, 'epub'],
  [/wordprocessingml\.document/, 'docx'],
  [/^application\/xml|^text\/xml/, 'xml'],
  [/^text\//, 'txt'],
]

function extensionFor(contentType: string, url: string): string | null {
  for (const [re, ext] of TYPE_EXTENSION) if (re.test(contentType)) return ext
  // Some servers send octet-stream for everything; fall back to the path.
  const fromPath = url.split('?')[0].split('.').pop()?.toLowerCase() ?? ''
  if (/^(txt|md|csv|tsv|json|html|htm|xml|pdf|epub|docx)$/.test(fromPath)) {
    return fromPath === 'htm' ? 'html' : fromPath
  }
  return null
}

export interface Fetched {
  bytes: Uint8Array
  contentType: string
  finalUrl: string
  extension: string
  /** Hex sha-256 of the bytes, so a refresh can tell whether anything changed. */
  hash: string
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Read a response body, stopping hard at the cap rather than trusting a header. */
async function readCapped(res: Response): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_BYTES) {
    throw new FetchError(
      `That page is ${(declared / 1_048_576).toFixed(0)}MB, which is more than a link can pull in. ` +
      'Download it and upload the file instead.',
      'too_large',
    )
  }

  const reader = res.body?.getReader()
  if (!reader) throw new FetchError('That page returned nothing.')

  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_BYTES) {
      await reader.cancel()
      throw new FetchError(
        'That page is larger than a link can pull in. Download it and upload the file instead.',
        'too_large',
      )
    }
    parts.push(value)
  }

  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/**
 * Fetch one URL, following redirects by hand and re-checking each hop.
 */
export async function fetchDocument(startUrl: string): Promise<Fetched> {
  let current = startUrl

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // Re-checked EVERY hop. This is the whole reason redirects are manual: a
    // site that is fine to fetch can redirect somewhere that is not.
    const check = checkUrl(current)
    if (!check.ok) {
      throw new FetchError(
        hop === 0
          ? (check.reason ?? 'That link cannot be read.')
          : `That link redirected somewhere that cannot be read — ${check.reason}`,
        'blocked',
      )
    }
    current = check.url!

    let res: Response
    try {
      res = await fetch(current, {
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain,application/pdf,*/*;q=0.8',
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (e) {
      const msg = (e as Error).name === 'TimeoutError'
        ? 'That site took too long to answer.'
        : `That site could not be reached (${(e as Error).message}).`
      throw new FetchError(msg, 'unreachable')
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new FetchError('That link redirected to nowhere.')
      current = new URL(location, current).toString()
      continue
    }

    if (res.status === 401 || res.status === 403) {
      throw new FetchError(
        'That page needs a sign-in, so it cannot be read from here. If it is a Google ' +
        'file, set it to “anyone with the link”.',
        'forbidden',
      )
    }
    if (res.status === 404) throw new FetchError('That page does not exist.', 'not_found')
    if (!res.ok) {
      throw new FetchError(`That site answered ${res.status}.`, 'http_error')
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    if (/^(image|video|audio|font)\//.test(contentType)) {
      throw new FetchError(
        `That link is ${contentType.split('/')[0]}, which has no text to index.`,
        'not_text',
      )
    }

    const extension = extensionFor(contentType, current)
    if (!extension) {
      throw new FetchError(
        `That link returned ${contentType || 'an unknown type'}, which cannot be read.`,
        'not_text',
      )
    }

    const bytes = await readCapped(res)
    if (bytes.length === 0) throw new FetchError('That page was empty.', 'empty')

    // A Google file that is not link-shared answers 200 with a sign-in page.
    // Without this the library ends up holding a source called "Sign in -
    // Google Accounts" that answers questions about cookies.
    if (extension === 'html' || extension === 'txt') {
      const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 8000))
      if (looksLikeGoogleSignIn(head, current)) {
        throw new FetchError(
          'That Google file is not shared publicly, so only its sign-in page came back. ' +
          'Open it in Drive, choose Share, and set it to “anyone with the link”.',
          'not_shared',
        )
      }
    }

    return { bytes, contentType, finalUrl: current, extension, hash: await sha256Hex(bytes) }
  }

  throw new FetchError('That link redirected too many times.', 'too_many_redirects')
}
