// supabase/functions/_shared/streak.ts
//
// How many days in a row.
//
// The database already computes this: `update_habit_streak()` fires AFTER
// INSERT on habit_logs and walks backwards from CURRENT_DATE. Duplicating it
// here is not something to do lightly, and it is done for one reason.
//
// The trigger anchors its recursive CTE on `logged_date = CURRENT_DATE`. If
// there is no row for today, the walk starts from nothing and it writes
// `current_streak = 0`. That was fine while the only way to log a habit was
// to tap it on the Habits page, which always means today. WISE can now log a
// PAST day — "I forgot to record Tuesday" — and that insert fires the same
// trigger, finds no row for today, and wipes a fifteen-day streak to zero.
//
// So: after a backdated log, the streak is recomputed from the dates and
// written back. Logging today still goes through the trigger, which is
// correct for that case.
//
// `today` is passed in rather than read from the clock, because "today"
// depends on the person's timezone and the edge runtime is UTC. Someone in
// Los Angeles logging at 6pm is logging on a date the server thinks is
// tomorrow. It also makes this testable.

/**
 * The run of consecutive days ending at `today`, or at yesterday.
 *
 * Yesterday counts. A streak is not broken until a day is MISSED, and at
 * nine in the morning you have not missed today — telling someone their
 * 30-day streak is over because they have not been for their run yet is both
 * wrong and the sort of thing that makes people stop using an app.
 *
 * @param dates  logged dates as YYYY-MM-DD, any order, duplicates fine
 * @param today  YYYY-MM-DD in the person's own timezone
 */
export function currentStreak(dates: readonly string[], today: string): number {
  const have = new Set(dates)
  if (!have.size) return 0

  // Start from today if it is there, otherwise yesterday. Anything older and
  // the run has already been broken.
  let cursor = have.has(today) ? today : previousDay(today)
  if (!have.has(cursor)) return 0

  let run = 0
  while (have.has(cursor)) {
    run++
    cursor = previousDay(cursor)
  }
  return run
}

/**
 * The longest run anywhere in the history.
 *
 * Needed because `longest_streak` must not go DOWN when a backdated log
 * causes a recompute — and it can legitimately go UP, since filling in a
 * missed Tuesday can join two short runs into one long one.
 */
export function longestStreak(dates: readonly string[]): number {
  const sorted = [...new Set(dates)].sort()
  let best = 0
  let run = 0
  let previous: string | null = null

  for (const day of sorted) {
    run = previous && nextDay(previous) === day ? run + 1 : 1
    if (run > best) best = run
    previous = day
  }
  return best
}

/** YYYY-MM-DD one day earlier. UTC arithmetic on a date-only string is safe. */
function previousDay(day: string): string {
  return shift(day, -1)
}

function nextDay(day: string): string {
  return shift(day, 1)
}

function shift(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Today, where the person is.
 *
 * en-CA formats as YYYY-MM-DD, which is the one locale trick worth knowing
 * here — everything else needs assembling from parts.
 *
 * An unknown or malformed timezone falls back to UTC rather than throwing:
 * a bad profile field should cost a few hours of accuracy at a boundary, not
 * the tool call.
 */
export function todayIn(timezone?: string | null, now = new Date()): string {
  if (!timezone) return now.toISOString().slice(0, 10)
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

/** Is this a real calendar date, written as YYYY-MM-DD? */
export function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const day = value.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  // Date.parse rolls 2026-02-31 over to 2026-03-03 rather than failing, so
  // the round trip is what actually checks it.
  const parsed = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
}
