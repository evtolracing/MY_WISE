import { describe, it, expect } from 'vitest'
import { parseMilestoneList } from '@/lib/milestoneParse'

// Every input below is a real shape a model returns when asked to "return ONLY
// a JSON array of strings". The old code did `JSON.parse(text.replace(/```json
// |```/g, '').trim())` with no try/catch, and the caller DELETED the goal's
// existing milestones before inserting — so any of these threw after the
// delete and left the goal with none at all.

describe('parseMilestoneList', () => {
  it('reads the shape that was asked for', () => {
    expect(parseMilestoneList('["Book the venue","Send invitations"]'))
      .toEqual(['Book the venue', 'Send invitations'])
  })

  it('reads it out of a code fence', () => {
    expect(parseMilestoneList('```json\n["Book the venue","Send invitations"]\n```'))
      .toEqual(['Book the venue', 'Send invitations'])
  })

  it('reads it out of the middle of a sentence', () => {
    // The single most common failure: the model is helpful first.
    expect(parseMilestoneList('Sure! Here are five milestones:\n\n["Draft", "Review", "Ship"]\n\nLet me know!'))
      .toEqual(['Draft', 'Review', 'Ship'])
  })

  it('reads an object wrapper', () => {
    expect(parseMilestoneList('{"milestones":["Draft","Review"]}')).toEqual(['Draft', 'Review'])
    expect(parseMilestoneList('{"items":["Draft"]}')).toEqual(['Draft'])
  })

  it('reads an array of objects', () => {
    expect(parseMilestoneList('[{"title":"Draft"},{"title":"Review"}]'))
      .toEqual(['Draft', 'Review'])
  })

  it('falls back to a numbered list when there is no JSON at all', () => {
    const reply = `Here are the milestones:

1. Secure the venue
2. Confirm the caterer
3) Send the invitations`
    expect(parseMilestoneList(reply))
      .toEqual(['Secure the venue', 'Confirm the caterer', 'Send the invitations'])
  })

  it('falls back to a bulleted list', () => {
    expect(parseMilestoneList('- Draft the outline\n* Review it\n• Ship it'))
      .toEqual(['Draft the outline', 'Review it', 'Ship it'])
  })

  it('does not treat the preamble as a milestone', () => {
    expect(parseMilestoneList('- Here are the steps\n- Book the venue'))
      .toEqual(['Book the venue'])
  })

  it('strips stray quotes and trailing commas from a broken array', () => {
    expect(parseMilestoneList('- "Book the venue",\n- "Send invitations"'))
      .toEqual(['Book the venue', 'Send invitations'])
  })

  it('de-duplicates', () => {
    expect(parseMilestoneList('["Book the venue","book the venue.","Book The Venue!"]'))
      .toEqual(['Book the venue'])
  })

  it('collapses whitespace', () => {
    expect(parseMilestoneList('["Book   the\\n venue"]')).toEqual(['Book the venue'])
  })

  it('truncates a milestone that is a paragraph', () => {
    const long = 'x'.repeat(400)
    const [only] = parseMilestoneList(JSON.stringify([long]))
    expect(only.length).toBeLessThanOrEqual(200)
    expect(only.endsWith('…')).toBe(true)
  })

  it('honours the cap', () => {
    const many = JSON.stringify(Array.from({ length: 30 }, (_, i) => `Step ${i}`))
    expect(parseMilestoneList(many)).toHaveLength(12)
    expect(parseMilestoneList(many, 3)).toHaveLength(3)
  })

  // The contract that matters: it never throws, and an empty result means
  // failure. The caller checks for empty and refuses to delete anything.
  it('returns an empty array rather than throwing, whatever it is given', () => {
    for (const bad of [
      '', '   ', null, undefined, 42, {}, [],
      'I cannot help with that.',
      'Sorry — could you tell me more about the goal first?',
      '{"milestones": "not an array"}',
      '[',
      '[{"title":}]',
    ]) {
      expect(() => parseMilestoneList(bad)).not.toThrow()
      expect(parseMilestoneList(bad)).toEqual([])
    }
  })

  it('drops empty strings inside an otherwise good array', () => {
    expect(parseMilestoneList('["Draft","","   ",null,"Ship"]')).toEqual(['Draft', 'Ship'])
  })
})
