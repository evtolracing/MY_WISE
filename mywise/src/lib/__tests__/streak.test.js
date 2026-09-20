// Days in a row, and which day it is where you are.
//
// The database computes streaks in a trigger that walks back from
// CURRENT_DATE. That was fine while the only way to log a habit was to tap it
// on the Habits page, which always means today. WISE can now log a PAST day —
// "I forgot to record Tuesday" — and that insert fires the same trigger,
// finds no row for today, and writes current_streak = 0. A fifteen-day streak
// gone because someone filled in a gap.
//
// So the arithmetic lives here too, for backdated logs only, and it is tested
// because a streak is the one number in a habits feature anybody looks at.

import { describe, it, expect } from 'vitest'
import {
  currentStreak, longestStreak, todayIn, isRealDate,
} from '../../../../supabase/functions/_shared/streak.ts'

describe('currentStreak', () => {
  it('counts consecutive days up to today', () => {
    expect(currentStreak(['2026-09-18', '2026-09-19', '2026-09-20'], '2026-09-20')).toBe(3)
  })

  it('counts a streak that ends yesterday', () => {
    // A streak is broken by a day MISSED, and at nine in the morning you have
    // not missed today. Telling someone their 30-day run is over because they
    // have not been for their run yet is both wrong and the sort of thing
    // that makes people stop opening an app.
    expect(currentStreak(['2026-09-18', '2026-09-19'], '2026-09-20')).toBe(2)
  })

  it('is zero once a day has actually been missed', () => {
    expect(currentStreak(['2026-09-16', '2026-09-17'], '2026-09-20')).toBe(0)
  })

  it('stops at the gap rather than counting everything', () => {
    const dates = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-19', '2026-09-20']
    expect(currentStreak(dates, '2026-09-20')).toBe(2)
  })

  it('handles the empty case and the single day', () => {
    expect(currentStreak([], '2026-09-20')).toBe(0)
    expect(currentStreak(['2026-09-20'], '2026-09-20')).toBe(1)
  })

  it('does not care about order or duplicates', () => {
    const jumbled = ['2026-09-20', '2026-09-18', '2026-09-20', '2026-09-19']
    expect(currentStreak(jumbled, '2026-09-20')).toBe(3)
  })

  it('crosses a month boundary', () => {
    expect(currentStreak(['2026-08-30', '2026-08-31', '2026-09-01'], '2026-09-01')).toBe(3)
  })

  it('crosses a leap day', () => {
    // 2028 is a leap year. If the date arithmetic is wrong this returns 1.
    expect(currentStreak(['2028-02-28', '2028-02-29', '2028-03-01'], '2028-03-01')).toBe(3)
  })

  it('ignores a future log rather than counting through it', () => {
    // log_habit refuses these, but a row from anywhere else must not inflate
    // the number.
    expect(currentStreak(['2026-09-19', '2026-09-20', '2026-09-25'], '2026-09-20')).toBe(2)
  })
})

describe('longestStreak', () => {
  it('finds the best run anywhere in the history', () => {
    const dates = [
      '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04',
      '2026-03-01', '2026-03-02',
    ]
    expect(longestStreak(dates)).toBe(4)
  })

  it('never goes down when a gap is filled in', () => {
    // The reason this function exists: a backdated log can JOIN two runs, so
    // recomputing must be able to raise the record, not only restate it.
    const before = ['2026-09-01', '2026-09-02', '2026-09-04', '2026-09-05']
    expect(longestStreak(before)).toBe(2)
    expect(longestStreak([...before, '2026-09-03'])).toBe(5)
  })

  it('handles empty and single', () => {
    expect(longestStreak([])).toBe(0)
    expect(longestStreak(['2026-09-20'])).toBe(1)
  })

  it('is unmoved by duplicates', () => {
    expect(longestStreak(['2026-09-01', '2026-09-01', '2026-09-02'])).toBe(2)
  })
})

describe('todayIn', () => {
  // The bug this prevents: the edge runtime is UTC, the Habits page formats
  // dates locally. Someone in Los Angeles logging at 6pm writes tomorrow's
  // date, the page still shows the habit undone today, they tap it, and a
  // second row appears for the local date.
  const evening = new Date('2026-09-21T01:00:00Z') // 6pm on the 20th in LA

  it('gives the local date, not the UTC one', () => {
    expect(todayIn('America/Los_Angeles', evening)).toBe('2026-09-20')
    expect(todayIn('UTC', evening)).toBe('2026-09-21')
  })

  it('works the other way across the line', () => {
    const morning = new Date('2026-09-20T22:00:00Z') // 8am on the 21st in Sydney
    expect(todayIn('Australia/Sydney', morning)).toBe('2026-09-21')
  })

  it('falls back to UTC rather than throwing', () => {
    // A bad profile field should cost a few hours of accuracy at a boundary,
    // not the tool call.
    expect(todayIn('Not/AZone', evening)).toBe('2026-09-21')
    expect(todayIn(null, evening)).toBe('2026-09-21')
    expect(todayIn(undefined, evening)).toBe('2026-09-21')
  })

  it('always returns YYYY-MM-DD', () => {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Kolkata', 'Pacific/Kiritimati']) {
      expect(todayIn(tz, evening)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })
})

describe('isRealDate', () => {
  it('accepts a real date', () => {
    expect(isRealDate('2026-09-20')).toBe(true)
    expect(isRealDate('2028-02-29')).toBe(true)
  })

  it('rejects a date that does not exist', () => {
    // Date.parse rolls 2026-02-31 over to 2026-03-03 rather than failing, so
    // a shape check alone would let it through and log the habit on the
    // wrong day.
    expect(isRealDate('2026-02-31')).toBe(false)
    expect(isRealDate('2027-02-29')).toBe(false)
    expect(isRealDate('2026-13-01')).toBe(false)
  })

  it('rejects anything that is not the format', () => {
    for (const bad of ['yesterday', '20/09/2026', '2026-9-2', '', null, undefined, 20260920, {}]) {
      expect(isRealDate(bad), JSON.stringify(bad)).toBe(false)
    }
  })

  it('accepts a full timestamp by its date part', () => {
    expect(isRealDate('2026-09-20T14:00:00Z')).toBe(true)
  })
})
