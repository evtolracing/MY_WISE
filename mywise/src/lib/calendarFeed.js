// src/lib/calendarFeed.js
//
// The rest of what a day asks of you, on the calendar.
//
// Events, tasks and goals were already there. Habits, the day's step on a
// path, missions, reminders, passages due for review, a reading plan and the
// daily rhythm were not — they each lived on their own page, which meant the
// calendar answered "what is scheduled" rather than "what does today ask of
// me". Those are different questions, and the second is why people open a
// calendar in the morning.
//
// All of it comes from ONE function call. The alternative — a query per source
// — would be seven more round trips on every month change, and navigating a
// calendar is the one thing people do repeatedly and impatiently.
//
// Nothing here is stored as an event. Every occurrence is derived at read time
// from the habit or step or card that already exists, so there is one copy of
// the truth and nothing to keep in step.
//
// The pure half lives here so it can be tested without a query client or a
// database — the same split as lib/plans.js and lib/pricingControls.js.


/** The kinds the feed returns, in the order they should read on a day. */
export const FEED_KINDS = {
  rhythm:    { label: 'Rhythm',        icon: '🕯', order: 1 },
  path_step: { label: 'Path',          icon: '🕊', order: 2 },
  reading:   { label: 'Reading plan',  icon: '📖', order: 3 },
  review:    { label: 'Review',        icon: '🔁', order: 4 },
  prayer:    { label: 'Prayer list',   icon: '🙏', order: 5 },
  habit:     { label: 'Habits',        icon: '⚡', order: 6 },
  mission:   { label: 'Missions',      icon: '✦', order: 7 },
  reminder:  { label: 'Reminders',     icon: '🔔', order: 8 },
}

/** Which layers are on. Events, tasks and goals are handled by useEvents. */
export const DEFAULT_LAYERS = Object.fromEntries(
  Object.keys(FEED_KINDS).map((k) => [k, true]),
)

const STORAGE_KEY = 'mywise:calendar-layers'

export function readLayers() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    // Merged rather than replaced, so a layer added in a later version is on
    // by default instead of silently missing for everyone who has ever
    // touched this setting.
    return saved ? { ...DEFAULT_LAYERS, ...saved } : { ...DEFAULT_LAYERS }
  } catch {
    return { ...DEFAULT_LAYERS }
  }
}

export function writeLayers(layers) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layers)) } catch { /* ignore */ }
}

/**
 * Turn a feed row into the shape the calendar grid already renders.
 *
 * Deliberately matching the existing item shape rather than teaching the grid
 * a new one: `_calType`, `start_at`, `end_at`, `all_day`, `color`, `_icon`.
 * The grid special-cases tasks and goals and treats everything else
 * generically, which is exactly what these need.
 */
export function feedRowToCalItem(row) {
  const date = row.occurrence_date
  const hasTime = Boolean(row.at_time)
  const start = hasTime ? `${date}T${row.at_time}` : `${date}T00:00:00`
  const end = hasTime
    ? `${date}T${row.at_time}`
    : `${date}T23:59:59`

  return {
    // Aggregated rows (reviews, the prayer list) have no single source id, so
    // the kind and date are what make them unique.
    id: `${row.kind}-${row.source_id ?? 'all'}-${date}`,
    _sourceId: row.source_id,
    _calType: row.kind,
    _feed: true,
    _icon: row.icon,
    _done: row.done,
    _flexible: row.flexible,
    _count: row.count,
    _subtitle: row.subtitle,
    title: row.title,
    start_at: start,
    end_at: end,
    all_day: !hasTime,
    color: row.colour,
    source: `wise-${row.kind}`,
  }
}

/**
 * Where clicking an item should take someone.
 *
 * A calendar entry that cannot be acted on is a notification, and a
 * notification you cannot dismiss is an irritation.
 */
export function feedItemRoute(item) {
  switch (item._calType) {
    case 'habit':     return '/habits'
    case 'path_step': return '/journey'
    case 'mission':   return '/journey'
    case 'reading':   return '/journey'
    case 'review':    return '/journey'
    case 'prayer':    return '/journey'
    case 'rhythm':    return '/journey'
    case 'reminder':  return null
    default:          return null
  }
}
