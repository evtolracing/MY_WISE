// src/lib/palette.js
//
// Colour maps that follow the theme.
//
// THE PROBLEM. `buildTheme(mode)` does not return a palette — it REWRITES the
// shared `tokens` object in place, and theme/index.js calls `buildTheme('dark')`
// at the bottom of the module so something sensible exists at import time.
//
// That means any colour read at module scope is read while the palette is
// still dark, and what gets stored is the resulting STRING:
//
//     const PRIORITY_COLORS = { high: tokens.status.error, … }   // ← frozen
//
// `tokens.status.error` is evaluated once, during module evaluation, and the
// hex it produced is baked into the object. Switching to the light theme
// rewrites `tokens`, but this map still holds the dark hex. Fifteen of these
// existed across the app, which is why light mode had dark-palette priority
// dots, status chips and life-area colours — a set of values chosen to sit on
// near-black, painted onto white at around 2:1 contrast.
//
// Remounting the tree does not help. The capture already happened.
//
// THE FIX. Wrap the object in a Proxy that re-runs the builder on every read,
// so the values are looked up when they are used rather than when the module
// loaded. The point of doing it this way rather than converting each map to a
// function is that nothing at the call sites has to change:
//
//     const PRIORITY_COLORS = palette(() => ({ high: tokens.status.error, … }))
//
//     PRIORITY_COLORS.high            // works
//     PRIORITY_COLORS[task.priority]  // works
//     Object.entries(PRIORITY_COLORS) // works
//     { ...PRIORITY_COLORS }          // works — snapshots at spread time
//
// A function would have meant finding and changing every read, and a missed
// one returns `undefined` rather than throwing: a silent wrong colour, which
// is the bug this is meant to remove.
//
// COST. One object allocation per property read. These maps have a handful of
// keys and are read during render of small components; if one ever ends up in
// a hot loop over thousands of rows, snapshot it once with a spread at the top
// of the render instead.

/**
 * A live view over a colour map.
 *
 * @param build A function returning the map. Called fresh on every read, so it
 *              must read from `tokens` rather than close over values.
 */
export function palette(build) {
  return new Proxy(
    {},
    {
      get(_t, key) {
        // Proxies are stringified and inspected in more places than you would
        // expect — React devtools, console.log, vitest diffing. Answering
        // these from the built object keeps that all working.
        return build()[key]
      },
      has(_t, key) {
        return key in build()
      },
      ownKeys() {
        return Reflect.ownKeys(build())
      },
      getOwnPropertyDescriptor(_t, key) {
        const built = build()
        if (!(key in built)) return undefined
        // `configurable: true` is required: the proxy's target is a different,
        // empty object, and the invariant checks reject a non-configurable
        // descriptor for a property the target does not have.
        return { value: built[key], enumerable: true, configurable: true, writable: false }
      },
      set() {
        // These are derived from the theme. A write would be silently lost on
        // the next read, so refuse it loudly in development instead.
        if (import.meta.env?.DEV) {
          throw new TypeError('palette() maps are read-only — change the theme token instead')
        }
        return false
      },
    },
  )
}
