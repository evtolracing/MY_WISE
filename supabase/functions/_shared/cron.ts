// supabase/functions/_shared/cron.ts
//
// When does "0 7 * * 1-5" next come round, for someone in Sydney?
//
// The Agents page has offered schedules since March — "Every morning 7am",
// "Every Sunday 6pm", and a free-text cron box — and nothing has ever run
// them. `agents.next_run_at` exists in the schema and no line of code in the
// product ever wrote to it.
//
// The parsing lives here, in TypeScript, rather than in plpgsql, for one
// reason: it can be tested. Cron arithmetic is the sort of thing that looks
// right and is wrong on the last Sunday in October, and a version of it
// buried in a SECURITY DEFINER function is a version nobody exercises until
// somebody's 7am briefing arrives at 6am for half the year.
//
// ── Timezones ──
//
// "Every morning at 7" means seven o'clock where the person is, through
// clock changes, not seven UTC. So the walk below happens in the user's own
// timezone: each candidate minute is converted to that zone's wall clock
// before its fields are compared.
//
// ── Scope ──
//
// The five standard fields, `m h dom mon dow`, supporting `*`, a number, a
// list `1,3,5`, a range `1-5`, a step `*/15` or `0-30/10`, and day-of-week
// both as 0-6 and with 7 meaning Sunday. Not supported, deliberately: `L`,
// `W`, `#`, `?`, names like `MON`, seconds, and `@daily`-style macros. Every
// preset the UI offers is inside that subset, and an expression outside it
// is refused loudly rather than guessed at — see parseCron.

export interface CronFields {
  minute: Set<number>
  hour: Set<number>
  dayOfMonth: Set<number>
  month: Set<number>
  dayOfWeek: Set<number>
  /** True when the field was `*`, which changes how dom/dow combine. */
  domAny: boolean
  dowAny: boolean
}

const RANGES: Record<string, [number, number]> = {
  minute: [0, 59],
  hour: [0, 23],
  dayOfMonth: [1, 31],
  month: [1, 12],
  dayOfWeek: [0, 6],
}

/**
 * Expand one field into the set of values it matches.
 *
 * Throws on anything it does not understand. A cron expression that cannot be
 * parsed must not quietly become "never" — an agent that silently stops being
 * scheduled is the bug this whole file exists to fix.
 */
function expandField(raw: string, name: keyof typeof RANGES): { values: Set<number>; any: boolean } {
  const [min, max] = RANGES[name]
  const out = new Set<number>()
  const trimmed = raw.trim()
  if (!trimmed) throw new Error(`empty ${name} field`)

  let sawStar = false

  for (const part of trimmed.split(',')) {
    const piece = part.trim()
    if (!piece) throw new Error(`empty value in ${name}`)

    const [spec, stepRaw] = piece.split('/')
    const step = stepRaw === undefined ? 1 : Number(stepRaw)
    if (!Number.isInteger(step) || step < 1) throw new Error(`bad step "${stepRaw}" in ${name}`)

    let lo: number
    let hi: number

    if (spec === '*') {
      sawStar = true
      lo = min
      hi = max
    } else if (spec.includes('-')) {
      const [a, b] = spec.split('-')
      lo = Number(a)
      hi = Number(b)
    } else {
      lo = Number(spec)
      hi = Number(spec)
    }

    if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw new Error(`bad value "${spec}" in ${name}`)

    // Sunday is 0, but plenty of people write 7 and every cron implementation
    // accepts it. Normalising here rather than rejecting saves a support
    // conversation that teaches nobody anything.
    if (name === 'dayOfWeek') {
      if (lo === 7) lo = 0
      if (hi === 7) hi = 0
    }

    if (lo < min || hi > max || lo > hi) throw new Error(`${name} out of range: "${piece}"`)

    for (let v = lo; v <= hi; v += step) out.add(v)
  }

  if (!out.size) throw new Error(`${name} matches nothing`)
  // A step narrows `*`, so `*/15` is not "any minute" even though it began as
  // a star — it must not make dom/dow behave as unrestricted.
  return { values: out, any: sawStar && step1(trimmed) }
}

/** Was the field exactly `*`, with no step and nothing else in the list? */
function step1(field: string): boolean {
  return field.trim() === '*'
}

/** Parse "m h dom mon dow". Throws with a readable reason. */
export function parseCron(expression: string): CronFields {
  if (typeof expression !== 'string') throw new Error('cron expression must be a string')
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) {
    throw new Error(`expected 5 fields (minute hour day month weekday), got ${parts.length}`)
  }

  const minute = expandField(parts[0], 'minute')
  const hour = expandField(parts[1], 'hour')
  const dayOfMonth = expandField(parts[2], 'dayOfMonth')
  const month = expandField(parts[3], 'month')
  const dayOfWeek = expandField(parts[4], 'dayOfWeek')

  return {
    minute: minute.values,
    hour: hour.values,
    dayOfMonth: dayOfMonth.values,
    month: month.values,
    dayOfWeek: dayOfWeek.values,
    domAny: dayOfMonth.any,
    dowAny: dayOfWeek.any,
  }
}

/**
 * A formatter for one timezone, built once.
 *
 * This used to be constructed inside the per-minute loop. Intl.DateTimeFormat
 * is expensive to build and `formatToParts` is not cheap either, so an
 * unreachable schedule — `0 0 30 2 *`, the thirtieth of February — walked
 * half a million minutes building half a million formatters before returning
 * null. Hoisting it turns that from seconds into a blink.
 */
function zoneFormatter(timezone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short',
  })
}

/** The wall-clock fields of an instant, in the formatter's timezone. */
function wallClock(at: Date, fmt: Intl.DateTimeFormat) {
  const parts: Record<string, string> = {}
  for (const p of fmt.formatToParts(at)) parts[p.type] = p.value

  const DAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

  return {
    month: Number(parts.month),
    day: Number(parts.day),
    // `24` appears at midnight in some engines' hour12:false output.
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: DAYS[parts.weekday as string] ?? 0,
  }
}

/**
 * Does this instant match?
 *
 * The dom/dow rule is the one piece of cron that surprises people and that a
 * naive implementation gets wrong: when BOTH day-of-month and day-of-week are
 * restricted, a day matching EITHER runs. `0 0 1 * 1` is the first of the
 * month *and* every Monday, not "Mondays that fall on the 1st".
 */
function matches(fields: CronFields, at: Date, fmt: Intl.DateTimeFormat): boolean {
  const w = wallClock(at, fmt)

  if (!fields.minute.has(w.minute)) return false
  if (!fields.hour.has(w.hour)) return false
  if (!fields.month.has(w.month)) return false

  const domOk = fields.dayOfMonth.has(w.day)
  const dowOk = fields.dayOfWeek.has(w.weekday)

  if (fields.domAny && fields.dowAny) return true
  if (fields.domAny) return dowOk
  if (fields.dowAny) return domOk
  return domOk || dowOk
}

/** How far ahead we are willing to look before calling it unreachable. */
const HORIZON_MINUTES = 366 * 24 * 60

/**
 * The first minute at or after `from` (exclusive) that the expression matches.
 *
 * Returns null when nothing matches inside a year — which covers the genuinely
 * impossible, like `0 0 30 2 *`, the thirtieth of February. Null is a result,
 * not an error: the caller records that the agent has no next run rather than
 * retrying a schedule that can never come round.
 *
 * Walking minute by minute is not clever, and it is the right trade here: the
 * common case finds a match within a day (1,440 cheap iterations), this runs
 * once per agent per run rather than in a loop over rows, and a smarter
 * field-skipping search is exactly where subtle off-by-one bugs live.
 */
export function nextRunAfter(
  expression: string,
  from: Date = new Date(),
  timezone = 'UTC',
): Date | null {
  const fields = parseCron(expression)

  // Start at the top of the next minute, so a schedule never matches the
  // instant it was just run at and fire twice.
  const cursor = new Date(from.getTime())
  cursor.setUTCSeconds(0, 0)
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1)

  const fmt = zoneFormatter(safeZone(timezone))

  for (let i = 0; i < HORIZON_MINUTES; i++) {
    if (matches(fields, cursor, fmt)) return new Date(cursor.getTime())
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1)
  }
  return null
}

/**
 * A timezone we can actually format with.
 *
 * A malformed value in a profile should cost an hour of accuracy, not the
 * agent's entire schedule — Intl throws on an unknown zone, and that throw
 * would propagate out of the scheduler and stop every other agent in the
 * batch.
 */
export function safeZone(timezone?: string | null): string {
  if (!timezone) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date())
    return timezone
  } catch {
    return 'UTC'
  }
}

/** True if the expression is one this scheduler can run. */
export function isValidCron(expression: string): boolean {
  try {
    parseCron(expression)
    return true
  } catch {
    return false
  }
}
