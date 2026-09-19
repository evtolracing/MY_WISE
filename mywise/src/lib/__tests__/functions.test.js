import { describe, it, expect, vi } from 'vitest'

// These helpers are pure; stub the client so importing the module under test
// does not spin up a real Supabase connection.
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }))
import {
  EdgeFunctionError, readErrorPayload, messageForPayload,
} from '../functions'

/** A stand-in for the Response that supabase-js hangs off error.context. */
function fakeContext(status, body, { asText = false } = {}) {
  const payload = asText ? body : JSON.stringify(body)
  return {
    status,
    clone() { return this },
    async json() {
      if (asText) throw new SyntaxError('not json')
      return JSON.parse(payload)
    },
    async text() { return payload },
  }
}

describe('readErrorPayload', () => {
  it('recovers the JSON body supabase-js discards', async () => {
    // This is the whole point: the generic "non-2xx" message hides this.
    const err = { message: 'Edge Function returned a non-2xx status code',
                  context: fakeContext(500, { error: 'price_not_configured', expected_env: 'STRIPE_PRICE_ID_UNLIMITED_MONTHLY' }) }
    const payload = await readErrorPayload(err)
    expect(payload.error).toBe('price_not_configured')
    expect(payload.expected_env).toBe('STRIPE_PRICE_ID_UNLIMITED_MONTHLY')
  })

  it('falls back to text when the body is not JSON', async () => {
    const err = { context: fakeContext(502, 'Bad Gateway', { asText: true }) }
    const payload = await readErrorPayload(err)
    expect(payload.error).toBe('unparseable')
    expect(payload.message).toContain('Bad Gateway')
  })

  it('returns null when there is no readable context', async () => {
    expect(await readErrorPayload({ message: 'network down' })).toBeNull()
    expect(await readErrorPayload(null)).toBeNull()
    expect(await readErrorPayload({ context: {} })).toBeNull()
  })

  it('clones the response so the body can still be read elsewhere', async () => {
    const ctx = fakeContext(500, { error: 'boom' })
    const spy = vi.spyOn(ctx, 'clone')
    await readErrorPayload({ context: ctx })
    expect(spy).toHaveBeenCalled()
  })
})

describe('messageForPayload', () => {
  it('names the missing env var for an unconfigured price', () => {
    const msg = messageForPayload({
      error: 'price_not_configured',
      expected_env: 'STRIPE_PRICE_ID_UNLIMITED_MONTHLY',
    })
    expect(msg).toContain('STRIPE_PRICE_ID_UNLIMITED_MONTHLY')
    expect(msg).not.toMatch(/non-2xx/)
  })

  it('still says something useful when the env var is unknown', () => {
    expect(messageForPayload({ error: 'price_not_configured' }))
      .toContain("isn't set up for payment")
  })

  it('passes through the human message on a billing block', () => {
    expect(messageForPayload({ error: 'out_of_credits', message: "You're out of credit." }))
      .toBe("You're out of credit.")
  })

  it('uses the payload message for an unmapped code', () => {
    expect(messageForPayload({ error: 'weird_thing', message: 'Something specific' }))
      .toBe('Something specific')
  })

  it('falls back to the code when there is no message', () => {
    expect(messageForPayload({ error: 'weird_thing' })).toBe('weird_thing')
  })

  it('uses the supplied fallback when there is no payload at all', () => {
    expect(messageForPayload(null, 'checkout failed')).toBe('checkout failed')
  })
})

describe('EdgeFunctionError', () => {
  it('carries the code, status and payload', () => {
    const e = new EdgeFunctionError('nope', {
      status: 402, payload: { error: 'out_of_credits', balance_micros: 0 }, fn: 'chat',
    })
    expect(e.code).toBe('out_of_credits')
    expect(e.status).toBe(402)
    expect(e.payload.balance_micros).toBe(0)
    expect(e.fn).toBe('chat')
  })

  it('flags every billing block so the UI can open the right prompt', () => {
    for (const code of ['quota_exceeded', 'out_of_credits', 'spend_cap_reached', 'plan_required']) {
      expect(new EdgeFunctionError('x', { status: 402, payload: { error: code } }).isBillingBlock)
        .toBe(true)
    }
  })

  it('flags a 402 even with an unrecognised code', () => {
    expect(new EdgeFunctionError('x', { status: 402, payload: { error: 'new_thing' } }).isBillingBlock)
      .toBe(true)
  })

  it('does not flag an ordinary failure', () => {
    expect(new EdgeFunctionError('x', { status: 500, payload: { error: 'checkout_failed' } }).isBillingBlock)
      .toBe(false)
  })

  it('is a real Error, so existing catch blocks keep working', () => {
    const e = new EdgeFunctionError('boom')
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toBe('boom')
  })
})
