// src/lib/navigation.js
//
// Where you can go, in one place.
//
// The sidebar and the phone's tab bar are two renderings of the same list.
// Kept as one exported structure because the failure mode of two lists is
// specific and annoying: a page added to the desktop sidebar and forgotten on
// the phone is unreachable for most of the people using the app, and nothing
// errors — it is simply not there.
//
// Pure, so the choice of what goes on the bar can be tested without mounting
// anything.

/** Every destination, grouped the way the desktop sidebar shows them. */
export const NAV_GROUPS = [
  {
    key: 'main',
    label: null,
    items: [
      { key: 'dashboard', label: 'Dashboard', short: 'Home', path: '/' },
      { key: 'chat', label: 'WISE Chat', short: 'Chat', path: '/chat' },
    ],
  },
  {
    key: 'doing',
    label: 'Doing',
    items: [
      { key: 'tasks', label: 'Tasks', short: 'Tasks', path: '/tasks' },
      { key: 'goals', label: 'Goals', short: 'Goals', path: '/goals' },
      { key: 'calendar', label: 'Calendar', short: 'Calendar', path: '/calendar' },
    ],
  },
  {
    key: 'thinking',
    label: 'Thinking',
    items: [
      { key: 'agents', label: 'Agents', short: 'Agents', path: '/agents' },
      { key: 'memory', label: 'Memory', short: 'Memory', path: '/memory' },
      { key: 'analytics', label: 'Analytics', short: 'Stats', path: '/analytics' },
    ],
  },
  {
    key: 'living',
    label: 'Living',
    items: [
      { key: 'journal', label: 'Journal', short: 'Journal', path: '/journal' },
      { key: 'habits', label: 'Habits', short: 'Habits', path: '/habits' },
      { key: 'journey', label: 'Spiritual Journey', short: 'Journey', path: '/journey' },
    ],
  },
  {
    key: 'system',
    label: null,
    items: [
      { key: 'integrations', label: 'Integrations', short: 'Apps', path: '/integrations' },
      { key: 'plans', label: 'Plans & billing', short: 'Plans', path: '/plans' },
      { key: 'handbook', label: 'Handbook', short: 'Help', path: '/handbook' },
      { key: 'settings', label: 'Settings', short: 'Settings', path: '/settings' },
      { key: 'admin', label: 'Admin', short: 'Admin', path: '/admin', adminOnly: true },
    ],
  },
]

/**
 * The four that get a permanent place on a phone.
 *
 * Four, not five, because the fifth slot is More. The choice is about what
 * someone opens without thinking: the assistant, today's plan, the calendar,
 * and the practice this app exists for. Tasks and Goals are deliberately NOT
 * here — they are things you go to when you have decided to work, and they
 * are one tap away under More.
 */
export const PHONE_TABS = ['chat', 'dashboard', 'calendar', 'journey']

export const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items)

export function itemByKey(key) {
  return ALL_ITEMS.find((i) => i.key === key) ?? null
}

/** The tab bar's four, in order, dropping anything that has gone missing. */
export function phoneTabs() {
  return PHONE_TABS.map(itemByKey).filter(Boolean)
}

/**
 * Everything the tab bar does not show, for the More sheet.
 *
 * Derived by subtraction rather than listed separately — which is the point.
 * Add a page to NAV_GROUPS and it appears under More on a phone without
 * anybody remembering to put it there.
 */
export function moreGroups({ isAdmin = false } = {}) {
  const onBar = new Set(PHONE_TABS)
  return NAV_GROUPS
    .map((g) => ({
      ...g,
      items: g.items.filter((i) =>
        !onBar.has(i.key) && (!i.adminOnly || isAdmin)),
    }))
    .filter((g) => g.items.length > 0)
}

/**
 * Which nav entry a URL belongs to.
 *
 * Longest match wins, so /journey/something highlights Journey rather than
 * Dashboard — '/' is a prefix of everything, and a naive startsWith leaves
 * Home lit up on every screen in the app.
 */
export function activeKeyForPath(pathname) {
  let best = null
  for (const item of ALL_ITEMS) {
    if (item.path === '/') {
      if (pathname === '/') best = item
      continue
    }
    if (pathname === item.path || pathname.startsWith(item.path + '/')) {
      if (!best || item.path.length > best.path.length) best = item
    }
  }
  return best?.key ?? null
}

/** True when the current URL is one of the four on the bar. */
export function isTabPath(pathname) {
  return PHONE_TABS.includes(activeKeyForPath(pathname))
}
