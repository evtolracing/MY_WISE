// src/lib/capability.js
//
// Whether this device can afford the decorative parts.
//
// The particle background is three.js, which is 811kB of JavaScript and a
// continuous WebGL render loop. On a laptop that is a pleasant texture behind
// the UI. On a mid-range Android it is a fifth of the total download, a chunk
// of the main thread, and a measurable amount of battery — spent on something
// nobody came for.
//
// So it is asked for rather than assumed. Every check below fails CLOSED: if
// the browser does not tell us, we skip the effect. Something decorative is
// the right thing to lose when the answer is unknown.

/** Has the person asked for less movement, at the OS level? */
export function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return true
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return true
  }
}

/** Is the browser telling us the connection is metered or slow? */
export function onConstrainedConnection() {
  if (typeof navigator === 'undefined') return false
  const c = navigator.connection
  if (!c) return false
  if (c.saveData) return true
  return ['slow-2g', '2g', '3g'].includes(c.effectiveType)
}

/**
 * A rough sense of how much machine there is.
 *
 * `deviceMemory` is Chrome-only and coarse (0.25–8). Absent, we do not guess —
 * an iPhone reports nothing and is perfectly capable.
 */
export function looksLowPowered() {
  if (typeof navigator === 'undefined') return true
  const mem = navigator.deviceMemory
  if (typeof mem === 'number' && mem > 0 && mem <= 4) return true
  const cores = navigator.hardwareConcurrency
  if (typeof cores === 'number' && cores > 0 && cores <= 4) return true
  return false
}

/** A phone or small tablet, by viewport rather than user agent. */
export function isSmallScreen(width) {
  const w = typeof width === 'number'
    ? width
    : (typeof window !== 'undefined' ? window.innerWidth : 0)
  return w > 0 && w < 900
}

/**
 * Should the ambient 3D background load at all?
 *
 * The answer is no far more often than the original code assumed, and that is
 * the point: the effect is worth having where it is free and worth skipping
 * everywhere else. Nothing about the app changes without it — a CSS gradient
 * sits underneath either way.
 */
export function shouldRenderAmbient3D(opts = {}) {
  const {
    reducedMotion = prefersReducedMotion(),
    smallScreen = isSmallScreen(),
    constrained = onConstrainedConnection(),
    lowPowered = looksLowPowered(),
  } = opts

  if (reducedMotion) return false
  if (smallScreen) return false
  if (constrained) return false
  if (lowPowered) return false
  return true
}
