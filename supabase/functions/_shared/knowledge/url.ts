// supabase/functions/_shared/knowledge/url.ts
//
// Deciding whether a pasted link is safe to fetch, and where it really points.
//
// WHY THIS IS THE CAREFUL FILE. The worker fetches URLs that a user typed, and
// it runs in a process holding the service-role key. A fetcher like that is a
// server-side request forgery waiting to happen: paste http://169.254.169.254/
// and a careless implementation reads the host's cloud credentials and stores
// them as a searchable "passage". Paste http://localhost:54321/ and it talks to
// the platform's own internal API as itself.
//
// So the rule here is allow-list, not deny-list, wherever a list will do: only
// http and https, only ports 80 and 443, and no address that resolves into
// private space. Everything is pure and tested, because a guard nobody can
// exercise is a guard nobody can trust.

export interface UrlCheck {
  ok: boolean
  url?: string
  /** A sentence to show the person, not a code. */
  reason?: string
}

// Anything that is not a public web address. Checked as text before any fetch,
// and again on every redirect — a permitted host that 302s to 169.254.169.254
// is the classic way past a check that only runs once.
const BLOCKED_HOSTNAMES = new Set([
  'localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback',
  // AWS/GCP/Azure instance metadata. The single most valuable thing an SSRF
  // can reach, and the reason this list exists at all.
  'metadata', 'metadata.google.internal', 'metadata.goog',
  'instance-data',
])

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa']

/** Is this hostname a literal IP address in a range that is not the public internet? */
export function isPrivateAddress(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')

  // IPv6.
  if (h.includes(':')) {
    if (h === '::1' || h === '::') return true
    if (/^f[cd][0-9a-f]{2}:/.test(h)) return true          // unique local fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(h)) return true          // link-local fe80::/10
    // IPv4-mapped (::ffff:169.254.169.254) — the wrapper must not hide the
    // address inside it.
    const mapped = h.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateAddress(mapped[1])
    return false
  }

  const parts = h.split('.')
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false
  const [a, b] = parts.map(Number)
  if (parts.some((p) => Number(p) > 255)) return true      // malformed: refuse

  if (a === 0) return true                                  // 0.0.0.0/8
  if (a === 10) return true                                 // private
  if (a === 127) return true                                // loopback
  if (a === 169 && b === 254) return true                   // link-local, incl. metadata
  if (a === 172 && b >= 16 && b <= 31) return true          // private
  if (a === 192 && b === 168) return true                   // private
  if (a === 100 && b >= 64 && b <= 127) return true         // carrier-grade NAT
  if (a === 192 && b === 0) return true                     // 192.0.0.0/24 special
  if (a >= 224) return true                                 // multicast and reserved

  return false
}

/**
 * Check and normalise a URL a person pasted.
 *
 * Lenient about what it accepts from a human — a bare `example.com/page` is
 * obviously meant as https — and strict about what it lets through.
 */
export function checkUrl(input: string): UrlCheck {
  const raw = (input ?? '').trim()
  if (!raw) return { ok: false, reason: 'Paste a link first.' }
  if (raw.length > 2000) return { ok: false, reason: 'That link is implausibly long.' }

  // A scheme-less paste is a person's shorthand, not an attempt at file://.
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`

  let u: URL
  try {
    u = new URL(withScheme)
  } catch {
    return { ok: false, reason: 'That does not look like a web address.' }
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return {
      ok: false,
      reason: `Only web links can be added — ${u.protocol.replace(':', '')} links cannot be read.`,
    }
  }

  // Credentials in a URL are either a mistake or an attempt to authenticate as
  // someone; either way they must not be stored on a source row.
  if (u.username || u.password) {
    return { ok: false, reason: 'Remove the username and password from that link.' }
  }

  const host = u.hostname.toLowerCase()
  if (!host) return { ok: false, reason: 'That link has no site in it.' }

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, reason: 'That address is on this server rather than on the web.' }
  }
  if (isPrivateAddress(host)) {
    return { ok: false, reason: 'That address is on a private network, so it cannot be read from here.' }
  }
  // A hostname with no dot is a machine on a local network, not a website.
  if (!host.includes('.') && !host.includes(':')) {
    return { ok: false, reason: 'That looks like a machine name rather than a website.' }
  }

  if (u.port && u.port !== '80' && u.port !== '443') {
    return { ok: false, reason: 'Only the standard web ports can be read.' }
  }

  // The fragment is a position in the page, never sent to the server, and only
  // clutters the stored address.
  u.hash = ''

  return { ok: true, url: u.toString() }
}

// ─── Google Drive share links ────────────────────────────────────────────────

export type DriveKind = 'document' | 'spreadsheet' | 'presentation' | 'file' | 'folder'

export interface DriveLink {
  kind: DriveKind
  fileId: string
  /** Where to fetch the contents from, absent for a folder. */
  exportUrl?: string
  /** The extension the export arrives as, so the parser picks the right reader. */
  extension?: string
  reason?: string
}

const DRIVE_PATTERNS: Array<[RegExp, DriveKind]> = [
  [/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/, 'document'],
  [/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/, 'spreadsheet'],
  [/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/, 'presentation'],
  [/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/, 'file'],
  [/drive\.google\.com\/drive\/folders\/([a-zA-Z0-9_-]+)/, 'folder'],
]

/**
 * Turn a Google share link into something fetchable.
 *
 * A Docs URL serves an app, not a document: fetching the /edit address gets
 * JavaScript. Google publishes an export endpoint for each type, and that is
 * what gets fetched — plain text for documents and slides, CSV for a sheet,
 * because CSV keeps the columns and a verse-per-row sheet then indexes with
 * exact references.
 *
 * This only works for files shared as "anyone with the link". A private file
 * returns Google's sign-in page, which the worker detects and reports plainly
 * rather than indexing a login screen as scripture.
 */
export function driveLink(url: string): DriveLink | null {
  for (const [re, kind] of DRIVE_PATTERNS) {
    const m = url.match(re)
    if (!m) continue
    const fileId = m[1]

    switch (kind) {
      case 'document':
        return {
          kind, fileId, extension: 'txt',
          exportUrl: `https://docs.google.com/document/d/${fileId}/export?format=txt`,
        }
      case 'spreadsheet':
        return {
          kind, fileId, extension: 'csv',
          exportUrl: `https://docs.google.com/spreadsheets/d/${fileId}/export?format=csv`,
        }
      case 'presentation':
        return {
          kind, fileId, extension: 'txt',
          exportUrl: `https://docs.google.com/presentation/d/${fileId}/export/txt`,
        }
      case 'file':
        return {
          kind, fileId,
          exportUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
        }
      case 'folder':
        return {
          kind, fileId,
          reason: 'That is a Drive folder. Link the individual files inside it — ' +
                  'a folder needs Drive access rather than a share link.',
        }
    }
  }
  return null
}

/**
 * Did Google hand back a sign-in page instead of the document?
 *
 * Worth detecting explicitly: the response is a perfectly valid 200 of HTML,
 * so without this the library ends up holding a source called "Sign in -
 * Google Accounts" that answers questions about cookies.
 */
export function looksLikeGoogleSignIn(text: string, finalUrl: string): boolean {
  if (/accounts\.google\.com/i.test(finalUrl)) return true
  const head = text.slice(0, 4000)
  return /<title>\s*(Sign in|Meld je aan|Anmelden)[^<]*Google/i.test(head) ||
         /ServiceLogin/.test(head)
}

/** A short, human label for where a source came from. */
export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url.slice(0, 40)
  }
}

/**
 * A filename for the fetched copy kept in storage.
 *
 * Kept so a linked source can be rebuilt and refreshed exactly like an
 * uploaded one — the same pipeline, not a parallel one with its own bugs.
 */
export function storageNameFor(url: string, extension: string): string {
  let stem = 'page'
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    // Only a path segment gets its extension stripped. Doing it to a hostname
    // turns example.com into "example", which then reads as a first name.
    // The hostname's own dots become underscores instead, so the result is one
    // name plus one extension rather than example.com.html.
    stem = last ? last.replace(/\.[^.]+$/, '') : u.hostname.replace(/\./g, '_')
  } catch { /* the default is fine */ }

  const safe = stem.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60) || 'page'
  return `${safe}.${extension}`
}
