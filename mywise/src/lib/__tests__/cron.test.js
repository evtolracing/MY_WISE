// When does a schedule next come round?
//
// The Agents page has offered "Every morning 7am" since March and nothing has
// ever run it — `agents.next_run_at` existed in the schema and no line of
// code in the product ever wrote to it. This is the arithmetic that fixes
// that, and it is the sort of arithmetic that is wrong on the last Sunday in
// October and right every other day of the year, so it gets a test file
// rather than a careful read.

import { describe, it, expect } from 'vitest'
import {
  parseCron, nextRunAfter, isValidCron, safeZone,
} from '../../../../supabase/functions/_shared/cron.ts'

const at = (iso) => new Date(iso)
const iso = (d) => (d === null ? null : d.toISOString())

describe('parsing', () => {
  it('takes the five standard fields', () => {
    const f = parseCron('0 7 * * *')
    expect([...f.minute]).toEqual([0])
    expect([...f.hour]).toEqual([7])
    expect(f.domAny).toBe(true)
    expect(f.dowAny).toBe(true)
  })

  it('takes lists, ranges and steps', () => {
    expect([...parseCron('0,30 * * * *').minute]).toEqual([0, 30])
    expect([...parseCron('0 9-11 * * *').hour]).toEqual([9, 10, 11])
    expect([...parseCron('*/15 * * * *').minute]).toEqual([0, 15, 30, 45])
    expect([...parseCron('0-30/10 * * * *').minute]).toEqual([0, 10, 20, 30])
  })

  it('accepts 7 as Sunday', () => {
    expect([...parseCron('0 0 * * 7').dayOfWeek]).toEqual([0])
  })

  it('knows a stepped star is not "any"', () => {
    // `*/2` in the day-of-month field restricts the day, so it must not make
    // the dom/dow pair behave as unrestricted.
    expect(parseCron('0 0 */2 * *').domAny).toBe(false)
    expect(parseCron('0 0 * * *').domAny).toBe(true)
  })

  it('refuses what it cannot run, rather than guessing', () => {
    // An expression quietly treated as "never" is an agent that silently
    // stops being scheduled — the exact failure this file exists to fix.
    const bad = [
      '0 7 * *',            // four fields
      '0 7 * * * *',        // six
      '60 * * * *',         // minute out of range
      '0 24 * * *',         // hour out of range
      '0 0 32 * *',         // no such day
      '0 0 * 13 *',         // no such month
      '@daily',             // macro
      '0 0 * * MON',        // name
      '0 0 L * *',          // last-day syntax
      '0 0 * * ?',          // quartz wildcard
      '',
      '*/0 * * * *',        // zero step
      '0 5-2 * * *',        // inverted range
    ]
    for (const expr of bad) {
      expect(() => parseCron(expr), JSON.stringify(expr)).toThrow()
      expect(isValidCron(expr), JSON.stringify(expr)).toBe(false)
    }
  })

  it('accepts every preset the Agents form offers', () => {
    // If one of these ever stops parsing, a schedule someone picked from a
    // menu silently never runs.
    const presets = [
      '0 7 * * *',   // Every morning 7am
      '0 8 * * *',   // Every morning 8am
      '0 20 * * *',  // Every evening 8pm
      '0 8 * * 1-5', // Weekdays 8am
      '0 18 * * 0',  // Every Sunday 6pm
      '0 9 * * 1',   // Every Monday 9am
      '0 8 * * *',   // the placeholder in the custom field
    ]
    for (const expr of presets) expect(isValidCron(expr), expr).toBe(true)
  })
})

describe('finding the next run', () => {
  it('finds the next daily slot', () => {
    expect(iso(nextRunAfter('0 7 * * *', at('2026-09-20T05:30:00Z'), 'UTC')))
      .toBe('2026-09-20T07:00:00.000Z')
  })

  it('rolls over to tomorrow once today is past', () => {
    expect(iso(nextRunAfter('0 7 * * *', at('2026-09-20T09:00:00Z'), 'UTC')))
      .toBe('2026-09-21T07:00:00.000Z')
  })

  it('never returns the instant it was given', () => {
    // Otherwise an agent that just ran at exactly 07:00 is immediately due
    // again at 07:00 and runs in a loop.
    const exact = at('2026-09-20T07:00:00Z')
    expect(iso(nextRunAfter('0 7 * * *', exact, 'UTC'))).toBe('2026-09-21T07:00:00.000Z')
  })

  it('handles a weekday range', () => {
    // Saturday 19 Sep 2026 → the next weekday is Monday the 21st.
    expect(iso(nextRunAfter('0 9 * * 1-5', at('2026-09-19T12:00:00Z'), 'UTC')))
      .toBe('2026-09-21T09:00:00.000Z')
  })

  it('handles a weekly slot', () => {
    // Sunday 6pm. 20 Sep 2026 is a Sunday.
    expect(iso(nextRunAfter('0 18 * * 0', at('2026-09-20T09:00:00Z'), 'UTC')))
      .toBe('2026-09-20T18:00:00.000Z')
  })

  it('handles every fifteen minutes', () => {
    expect(iso(nextRunAfter('*/15 * * * *', at('2026-09-20T07:02:00Z'), 'UTC')))
      .toBe('2026-09-20T07:15:00.000Z')
  })

  it('crosses a month and a year', () => {
    expect(iso(nextRunAfter('0 0 1 * *', at('2026-12-15T00:00:00Z'), 'UTC')))
      .toBe('2027-01-01T00:00:00.000Z')
  })

  it('returns null for a date that never happens', () => {
    // 30 February. Null is a result — the caller records "no next run"
    // instead of retrying a schedule that can never come round.
    expect(nextRunAfter('0 0 30 2 *', at('2026-01-01T00:00:00Z'), 'UTC')).toBeNull()
  })

  it('runs on either day when both day fields are restricted', () => {
    // The cron rule everyone gets wrong: with BOTH dom and dow set, a day
    // matching EITHER runs. `0 0 1 * 1` is the 1st of the month AND every
    // Monday — not "Mondays that fall on the 1st".
    // Tue 22 Sep 2026 → next Monday is the 28th, but the 1st of October is
    // later, so Monday wins.
    expect(iso(nextRunAfter('0 0 1 * 1', at('2026-09-22T00:00:00Z'), 'UTC')))
      .toBe('2026-09-28T00:00:00.000Z')
    // From the 29th, the 1st comes first.
    expect(iso(nextRunAfter('0 0 1 * 1', at('2026-09-29T00:00:00Z'), 'UTC')))
      .toBe('2026-10-01T00:00:00.000Z')
  })
})

describe('the preset list and the label list agree', () => {
  // These are two hand-written lists in two files — the chips on the agent
  // form and the sentences shown on the card. A preset with no label shows
  // the raw cron expression to someone who picked it from a menu.
  it('every preset has a sentence', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

    const form = readFileSync(join(SRC, 'components/agents/AgentForm.jsx'), 'utf8')
    const labels = readFileSync(join(SRC, 'lib/cronLabel.js'), 'utf8')

    const presets = [...form.matchAll(/cron:\s*'([^']+)'/g)]
      .map((m) => m[1])
      .filter((c) => c !== 'custom')

    expect(presets.length).toBeGreaterThan(3)
    for (const cron of presets) {
      expect(isValidCron(cron), `${cron} must be a schedule the scheduler can run`).toBe(true)
      expect(labels, `${cron} has no sentence in lib/cronLabel.js`).toContain(cron)
    }
  })
})

describe('where the person is', () => {
  it('means 7am local, not 7am UTC', () => {
    // New York in September is UTC-4, so 07:00 local is 11:00 UTC.
    expect(iso(nextRunAfter('0 7 * * *', at('2026-09-20T05:00:00Z'), 'America/New_York')))
      .toBe('2026-09-20T11:00:00.000Z')
  })

  it('works east of Greenwich too', () => {
    // Sydney in September is UTC+10, so 07:00 local is 21:00 UTC the day before.
    expect(iso(nextRunAfter('0 7 * * *', at('2026-09-20T00:00:00Z'), 'Australia/Sydney')))
      .toBe('2026-09-20T21:00:00.000Z')
  })

  it('stays at 7am local through a clock change', () => {
    // US clocks go back on 1 November 2026. A schedule that is 11:00 UTC in
    // October must become 12:00 UTC in November to still be 7am in New York.
    const before = nextRunAfter('0 7 * * *', at('2026-10-28T12:00:00Z'), 'America/New_York')
    const after  = nextRunAfter('0 7 * * *', at('2026-11-04T12:00:00Z'), 'America/New_York')
    expect(before.getUTCHours()).toBe(11)
    expect(after.getUTCHours()).toBe(12)
  })

  it('falls back to UTC rather than throwing on a bad zone', () => {
    // A malformed profile field should cost an hour of accuracy, not stop
    // every other agent in the batch.
    expect(safeZone('Not/AZone')).toBe('UTC')
    expect(safeZone(null)).toBe('UTC')
    expect(safeZone('Europe/London')).toBe('Europe/London')
    expect(iso(nextRunAfter('0 7 * * *', at('2026-09-20T05:00:00Z'), 'Not/AZone')))
      .toBe('2026-09-20T07:00:00.000Z')
  })

  it('lands on a real minute whatever the zone', () => {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Kolkata', 'Australia/Sydney', 'Pacific/Chatham']) {
      const next = nextRunAfter('30 6 * * *', at('2026-09-20T00:00:00Z'), zone)
      expect(next, zone).toBeInstanceOf(Date)
      expect(next.getUTCSeconds()).toBe(0)
    }
  })
})
