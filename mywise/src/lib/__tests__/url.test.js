import { describe, it, expect } from 'vitest'

import {
  checkUrl, isPrivateAddress, driveLink, looksLikeGoogleSignIn, hostLabel,
  storageNameFor,
} from '../../../../supabase/functions/_shared/knowledge/url.ts'

// ─── The guard ────────────────────────────────────────────────────────────────
//
// These are the important tests in this file. The worker fetches URLs a user
// typed, in a process holding the service-role key, so every case below is a
// way that fetcher could have been turned into a server-side request forgery.

describe('isPrivateAddress', () => {
  it('knows the private IPv4 ranges', () => {
    for (const ip of ['10.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1',
                      '127.0.0.1', '0.0.0.0', '100.64.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true)
    }
  })

  it('knows the cloud metadata address', () => {
    // The single most valuable thing an SSRF can reach: instance credentials.
    expect(isPrivateAddress('169.254.169.254')).toBe(true)
  })

  it('lets real public addresses through', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '192.167.1.1']) {
      expect(isPrivateAddress(ip), ip).toBe(false)
    }
  })

  it('handles IPv6, including the mapped form', () => {
    expect(isPrivateAddress('::1')).toBe(true)
    expect(isPrivateAddress('fd00::1')).toBe(true)
    expect(isPrivateAddress('fe80::1')).toBe(true)
    // The wrapper must not hide the address inside it.
    expect(isPrivateAddress('::ffff:169.254.169.254')).toBe(true)
    expect(isPrivateAddress('::ffff:8.8.8.8')).toBe(false)
    expect(isPrivateAddress('2606:4700::1111')).toBe(false)
  })

  it('refuses a malformed dotted quad rather than passing it on', () => {
    expect(isPrivateAddress('999.1.1.1')).toBe(true)
  })
})

describe('checkUrl', () => {
  it('accepts an ordinary web address', () => {
    const r = checkUrl('https://www.ccel.org/ccel/calvin/institutes.html')
    expect(r.ok).toBe(true)
    expect(r.url).toBe('https://www.ccel.org/ccel/calvin/institutes.html')
  })

  it('assumes https when someone pastes a bare host', () => {
    expect(checkUrl('biblegateway.com/passage').url).toBe('https://biblegateway.com/passage')
  })

  it('refuses anything that is not http or https', () => {
    for (const bad of ['file:///etc/passwd', 'ftp://example.com/x',
                       'data:text/html,<h1>hi', 'javascript:alert(1)']) {
      expect(checkUrl(bad).ok, bad).toBe(false)
    }
  })

  it('refuses localhost and the metadata endpoints', () => {
    for (const bad of ['http://localhost:54321/rest/v1/entitlements',
                       'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/',
                       'http://metadata.google.internal/computeMetadata/v1/',
                       'http://kubernetes.default.svc.cluster.local/']) {
      const r = checkUrl(bad)
      expect(r.ok, bad).toBe(false)
      expect(r.reason, bad).toBeTruthy()
    }
  })

  it('refuses private network addresses', () => {
    for (const bad of ['http://10.1.2.3/admin', 'https://192.168.0.1/',
                       'http://172.20.0.5:80/']) {
      expect(checkUrl(bad).ok, bad).toBe(false)
    }
  })

  it('refuses .local and .internal names', () => {
    expect(checkUrl('http://printer.local/').ok).toBe(false)
    expect(checkUrl('http://db.internal/dump').ok).toBe(false)
  })

  it('refuses credentials embedded in the link', () => {
    // Either a mistake or an attempt to authenticate as someone; in both cases
    // it must not be stored on a source row.
    expect(checkUrl('https://user:secret@example.com/doc').ok).toBe(false)
  })

  it('refuses non-standard ports', () => {
    expect(checkUrl('http://example.com:8080/').ok).toBe(false)
    expect(checkUrl('http://example.com:22/').ok).toBe(false)
    expect(checkUrl('https://example.com:443/ok').ok).toBe(true)
  })

  it('refuses a bare machine name with no dot', () => {
    expect(checkUrl('http://intranet/handbook').ok).toBe(false)
  })

  it('drops the fragment, which never reaches the server anyway', () => {
    expect(checkUrl('https://example.com/a#section-3').url).toBe('https://example.com/a')
  })

  it('says something useful when given nothing', () => {
    expect(checkUrl('').reason).toMatch(/Paste a link/)
    expect(checkUrl('   ').ok).toBe(false)
  })
})

// ─── Google share links ───────────────────────────────────────────────────────

describe('driveLink', () => {
  it('exports a Google Doc as plain text', () => {
    // Fetching the /edit address returns an application, not a document.
    const r = driveLink('https://docs.google.com/document/d/1AbC_dEf-123/edit?usp=sharing')
    expect(r.kind).toBe('document')
    expect(r.fileId).toBe('1AbC_dEf-123')
    expect(r.exportUrl).toBe('https://docs.google.com/document/d/1AbC_dEf-123/export?format=txt')
    expect(r.extension).toBe('txt')
  })

  it('exports a Sheet as CSV, so verse columns survive', () => {
    const r = driveLink('https://docs.google.com/spreadsheets/d/XYZ789/edit#gid=0')
    expect(r.exportUrl).toContain('format=csv')
    expect(r.extension).toBe('csv')
  })

  it('exports Slides as text', () => {
    expect(driveLink('https://docs.google.com/presentation/d/PPP111/edit').exportUrl)
      .toBe('https://docs.google.com/presentation/d/PPP111/export/txt')
  })

  it('turns a Drive file link into a download', () => {
    const r = driveLink('https://drive.google.com/file/d/FILE42/view?usp=drive_link')
    expect(r.exportUrl).toBe('https://drive.google.com/uc?export=download&id=FILE42')
  })

  it('explains why a folder cannot be linked', () => {
    const r = driveLink('https://drive.google.com/drive/folders/FOLDER9')
    expect(r.kind).toBe('folder')
    expect(r.exportUrl).toBeUndefined()
    expect(r.reason).toMatch(/individual files/)
  })

  it('returns nothing for a link that is not Google', () => {
    expect(driveLink('https://example.com/document/d/abc')).toBeNull()
  })
})

describe('looksLikeGoogleSignIn', () => {
  it('spots a sign-in page', () => {
    // Otherwise the library ends up holding a source called "Sign in - Google
    // Accounts" that answers questions about cookies.
    expect(looksLikeGoogleSignIn('<html><title>Sign in - Google Accounts</title>', 'https://x'))
      .toBe(true)
    expect(looksLikeGoogleSignIn('<html>anything</html>',
      'https://accounts.google.com/ServiceLogin?x=1')).toBe(true)
  })

  it('leaves a real document alone', () => {
    expect(looksLikeGoogleSignIn('In the beginning God created the heaven and the earth.',
      'https://docs.google.com/document/d/x/export?format=txt')).toBe(false)
  })
})

// ─── Labels ───────────────────────────────────────────────────────────────────

describe('hostLabel', () => {
  it('reads as a site name', () => {
    expect(hostLabel('https://www.biblegateway.com/passage/?search=John+3')).toBe('biblegateway.com')
    expect(hostLabel('https://docs.google.com/document/d/x/edit')).toBe('docs.google.com')
  })

  it('does not throw on rubbish', () => {
    expect(hostLabel('not a url')).toBe('not a url')
  })
})

describe('storageNameFor', () => {
  it('names the stored copy after the page', () => {
    expect(storageNameFor('https://example.com/commentary/john.html', 'html'))
      .toBe('john.html')
  })

  it('falls back to the host when the path is empty', () => {
    expect(storageNameFor('https://example.com/', 'html')).toBe('example_com.html')
  })

  it('strips anything awkward out of a filename', () => {
    expect(storageNameFor('https://example.com/a b/c?d=e', 'txt')).toBe('c.txt')
  })
})
