// src/lib/__tests__/byok.test.js
//
// The bring-your-own-key boundary: what may be stored, where a key may be
// sent, and whether a sealed key can be moved between accounts.

import { describe, it, expect } from 'vitest'
import {
  BYOK_PROVIDERS, aadFor, checkApiKeyFormat, checkBaseUrl,
  describeKeyFailure, decryptKey, encryptKey, isValidModelId, keyHint,
} from '../../../../supabase/functions/_shared/byok.ts'

// 32 bytes of zeroes, base64. Fine for a test; never for a deployment.
const MASTER = btoa('\0'.repeat(32))

describe('the provider catalog', () => {
  it('gives every provider an https endpoint, or asks for one', () => {
    for (const [id, p] of Object.entries(BYOK_PROVIDERS)) {
      expect(p.id, id).toBe(id)
      expect(p.name, id).toBeTruthy()
      if (p.baseUrl !== null) expect(p.baseUrl, id).toMatch(/^https:\/\//)
    }
  })

  it('leaves only the custom provider without an address', () => {
    // The address is ours for every known provider. If a second one came back
    // null, a crafted request could choose where a stored key gets posted.
    const open = Object.values(BYOK_PROVIDERS).filter((p) => p.baseUrl === null)
    expect(open.map((p) => p.id)).toEqual(['custom'])
  })
})

describe('checkApiKeyFormat', () => {
  it('accepts an ordinary key and trims it', () => {
    const r = checkApiKeyFormat('  sk-ant-abc123456789  ')
    expect(r.ok).toBe(true)
    expect(r.key).toBe('sk-ant-abc123456789')
  })

  it('refuses a key with whitespace inside it', () => {
    // Survives a paste, then fails every request with an auth error that
    // looks like the provider's fault.
    expect(checkApiKeyFormat('sk-ant abc123456789').ok).toBe(false)
    expect(checkApiKeyFormat('sk-ant\nabc123456789').ok).toBe(false)
  })

  it('refuses something too short or too long to be a key', () => {
    expect(checkApiKeyFormat('sk-1').ok).toBe(false)
    expect(checkApiKeyFormat('x'.repeat(401)).ok).toBe(false)
  })

  it('refuses a non-string', () => {
    expect(checkApiKeyFormat(undefined).ok).toBe(false)
    expect(checkApiKeyFormat({ key: 'sk-abcdefgh' }).ok).toBe(false)
  })
})

describe('checkBaseUrl', () => {
  it('accepts an https endpoint and strips the trailing slash', () => {
    const r = checkBaseUrl('https://api.example.com/v1/')
    expect(r.ok).toBe(true)
    expect(r.url).toBe('https://api.example.com/v1')
  })

  it('refuses plain http, because the key is sent to it', () => {
    const r = checkBaseUrl('http://api.example.com/v1')
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/https/i)
  })

  it('refuses an address on a private network', () => {
    // The function holds the service role key. An endpoint it will POST a
    // bearer token to must not be reachable inside our own infrastructure.
    for (const u of [
      'https://169.254.169.254/latest/meta-data',
      'https://127.0.0.1/v1',
      'https://10.0.0.5/v1',
      'https://localhost/v1',
      'https://metadata.google.internal/v1',
    ]) {
      expect(checkBaseUrl(u).ok, u).toBe(false)
    }
  })

  it('refuses a non-standard port and a query string', () => {
    expect(checkBaseUrl('https://api.example.com:8443/v1').ok).toBe(false)
    expect(checkBaseUrl('https://api.example.com/v1?key=leak').ok).toBe(false)
  })
})

describe('isValidModelId', () => {
  it('accepts the shapes providers actually use', () => {
    for (const m of [
      'claude-opus-5', 'gpt-5.6-sol', 'anthropic/claude-opus-5',
      'meta-llama/Llama-3.3-70B-Instruct-Turbo', 'gemini-2.5-pro',
    ]) {
      expect(isValidModelId(m), m).toBe(true)
    }
  })

  it('refuses anything that could be a header or a path escape', () => {
    for (const m of ['', ' gpt-4', 'gpt-4\n', '../../etc', 'a'.repeat(129), null]) {
      expect(isValidModelId(m), String(m)).toBe(false)
    }
  })
})

describe('keyHint', () => {
  it('keeps only the last four characters', () => {
    expect(keyHint('sk-ant-api03-verylongsecret1234')).toBe('1234')
  })
})

describe('sealing a key', () => {
  it('round-trips with the same account and provider', async () => {
    const aad = aadFor('acct-1', 'anthropic')
    const sealed = await encryptKey('sk-ant-secret', MASTER, aad)
    expect(sealed).not.toContain('sk-ant-secret')
    expect(await decryptKey(sealed, MASTER, aad)).toBe('sk-ant-secret')
  })

  it('produces a different ciphertext every time', async () => {
    const aad = aadFor('acct-1', 'anthropic')
    const a = await encryptKey('sk-ant-secret', MASTER, aad)
    const b = await encryptKey('sk-ant-secret', MASTER, aad)
    // A fixed IV would make identical keys identical rows, which leaks that
    // two accounts are using the same key.
    expect(a).not.toBe(b)
  })

  it('refuses to decrypt a row moved to another account', async () => {
    // The point of binding the AAD to account and provider: a row copied
    // across accounts must fail loudly, not quietly spend the wrong key.
    const sealed = await encryptKey('sk-ant-secret', MASTER, aadFor('acct-1', 'anthropic'))
    await expect(decryptKey(sealed, MASTER, aadFor('acct-2', 'anthropic')))
      .rejects.toThrow()
  })

  it('refuses to decrypt a row moved to another provider', async () => {
    const sealed = await encryptKey('sk-ant-secret', MASTER, aadFor('acct-1', 'anthropic'))
    await expect(decryptKey(sealed, MASTER, aadFor('acct-1', 'openai')))
      .rejects.toThrow()
  })

  it('refuses a master key of the wrong length', async () => {
    await expect(encryptKey('sk-x', btoa('too short'), aadFor('a', 'b')))
      .rejects.toThrow(/32 bytes/)
  })

  it('refuses an unrecognised ciphertext format', async () => {
    await expect(decryptKey('not-a-sealed-key', MASTER, aadFor('a', 'b')))
      .rejects.toThrow(/unrecognised/)
  })
})

describe('describeKeyFailure', () => {
  it('blames the key only when the provider rejected the key', () => {
    expect(describeKeyFailure(401, 'OpenAI')).toMatch(/rejected this API key/i)
    expect(describeKeyFailure(403, 'OpenAI')).toMatch(/rejected this API key/i)
    // A 429 is about rate, not about the key. Telling someone their key is
    // bad when it is fine sends them off to rotate a working credential.
    expect(describeKeyFailure(429, 'OpenAI')).not.toMatch(/rejected this API key/i)
    expect(describeKeyFailure(500, 'OpenAI')).not.toMatch(/rejected this API key/i)
  })

  it('names the model when the provider does not have it', () => {
    expect(describeKeyFailure(404, 'Groq', 'gpt-9')).toContain('gpt-9')
  })

  it('says whose credit ran out', () => {
    expect(describeKeyFailure(402, 'Anthropic')).toMatch(/out of credit/i)
  })
})
