// src/lib/entrance.js
//
// Things fading up into place. Formerly src/lib/gsap.js.
//
// WHAT HAPPENED HERE. That file imported gsap plus ScrollTrigger, Flip and
// TextPlugin, registered all three, and exported six hooks. An audit of the
// call sites found that every single use in the app — all fourteen of them,
// across ten pages — was the same shape:
//
//     gsap.fromTo(el, { opacity: 0, y: 24 }, { opacity: 1, y: 0, ... })
//
// An element starts slightly low and transparent and arrives. Nothing was
// scroll-triggered, nothing was FLIPped, nothing typed. useMountAnimation,
// useCountAnimation, useTypewriter, useScrollReveal and flipAnimate had no
// callers at all.
//
// The cost of that was 150kB — 58kB over the wire — in its own chunk, loaded
// by the dashboard, which is the route people land on. A CSS keyframe does the
// same job with no JavaScript at all, honours prefers-reduced-motion for free,
// and runs on the compositor rather than in a rAF loop, which is the
// difference between smooth and not on a mid-range phone.
//
// The keyframe lives in theme/index.js under MuiCssBaseline, because that is
// where this app keeps its global CSS.
//
// WHAT TO USE. useEntrance for one element, useStaggerAnimation for a
// container whose children should arrive in sequence. If something genuinely
// needs a timeline, scroll triggers or FLIP later, reach for a library then
// and import it in that one component — not here.

import { useEffect, useRef } from 'react'

/** The longest a stagger will wait before the last item starts. */
export const MAX_STAGGER_MS = 700

/** The gap between consecutive items. */
export const STAGGER_STEP_MS = 70

/**
 * When the nth item starts.
 *
 * Exported so the cap can be tested without a DOM. The cap is the whole point:
 * a list of sixty tasks stepping 70ms apart would take four seconds to finish
 * arriving, and the items at the bottom — the ones somebody scrolled down to
 * reach — would be the ones still missing.
 */
export function staggerDelay(index) {
  return Math.min(index * STAGGER_STEP_MS, MAX_STAGGER_MS)
}

/**
 * Apply the entrance animation to one element.
 *
 * Written as a direct style assignment rather than a class, because the
 * distance and delay vary per call site and a class per variant is worse.
 */
function applyEntrance(el, { x = 0, y = 24, scale = 1, delay = 0, duration = 450 } = {}) {
  if (!el) return
  el.setAttribute('data-wise-entrance', '')
  el.style.setProperty('--wise-rise-x', `${x}px`)
  el.style.setProperty('--wise-rise-y', `${y}px`)
  el.style.setProperty('--wise-rise-scale', String(scale))
  // Clearing first, then reading a layout property, then setting. Without the
  // forced reflow in the middle the browser coalesces the two assignments and
  // a re-run (a filter change, say) does not restart the animation.
  el.style.animation = 'none'
  void el.offsetWidth
  // `both` matters: it holds the from-state before the delay elapses, so a
  // staggered item is not briefly visible at full opacity before it animates.
  el.style.animation = `wise-rise-in ${duration}ms cubic-bezier(0.16, 1, 0.3, 1) ${delay}ms both`
}

/** Undo it, so a re-render or unmount does not leave inline styles behind. */
function clearEntrance(el) {
  if (!el) return
  el.style.animation = ''
  el.style.removeProperty('--wise-rise-x')
  el.style.removeProperty('--wise-rise-y')
  el.style.removeProperty('--wise-rise-scale')
  el.removeAttribute('data-wise-entrance')
}

/**
 * One element, arriving on mount.
 *
 * Replaces the gsap.fromTo(ref.current, …) pattern. Returns a ref to attach.
 */
export function useEntrance({ x = 0, y = 20, scale = 1, delay = 0, duration = 500 } = {}) {
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current
    applyEntrance(el, { x, y, scale, delay, duration })
    return () => clearEntrance(el)
    // Runs once on mount by design. These are display configuration, usually
    // passed as a fresh object literal; depending on them would replay the
    // animation on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return ref
}

/**
 * A container whose matching children arrive one after another.
 *
 * Same signature as the GSAP version it replaces, so call sites did not have
 * to change: attach the returned ref to the container and mark the children
 * with `data-stagger`.
 *
 * `deps` is the caller's re-run trigger — pass the thing that changes the list
 * (a filter, a tab) and the sequence plays again for the new children.
 */
export function useStaggerAnimation(selector = '[data-stagger]', deps = []) {
  const containerRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const targets = Array.from(container.querySelectorAll(selector))
    if (!targets.length) return

    targets.forEach((el, i) => {
      applyEntrance(el, {
        y: 24,
        scale: 0.97,
        delay: staggerDelay(i),
        duration: 450,
      })
    })

    return () => targets.forEach(clearEntrance)
    // `deps` is the caller-controlled re-run trigger by design; `selector` is
    // effectively static configuration, not reactive state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return containerRef
}
