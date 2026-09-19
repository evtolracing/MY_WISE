import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { Flip } from 'gsap/Flip'
import { TextPlugin } from 'gsap/TextPlugin'

// Register all GSAP plugins once
gsap.registerPlugin(ScrollTrigger, Flip, TextPlugin)

// Suppress "target not found" warnings for elements that haven't rendered yet
gsap.config({ nullTargetWarn: false })

export { gsap, ScrollTrigger, Flip }

// ─── Hook: animate element on mount ─────────────────────────────────────────
export function useMountAnimation(options = {}) {
  const ref = useRef(null)
  const {
    from = { opacity: 0, y: 20 },
    to   = { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out' },
    delay = 0,
  } = options

  useEffect(() => {
    if (!ref.current) return
    const ctx = gsap.context(() => {
      gsap.fromTo(ref.current, from, { ...to, delay })
    })
    return () => ctx.revert()
    // Runs once on mount by design. `options` is usually a fresh object
    // literal from the caller every render; depending on from/to/delay would
    // replay the animation on every render instead of once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return ref
}

// ─── Hook: stagger children on mount ────────────────────────────────────────
export function useStaggerAnimation(selector = '[data-stagger]', deps = []) {
  const containerRef = useRef(null)

  useEffect(() => {
    if (!containerRef.current) return
    const targets = containerRef.current.querySelectorAll(selector)
    if (!targets.length) return
    const ctx = gsap.context(() => {
      gsap.fromTo(
        targets,
        { opacity: 0, y: 24, scale: 0.97 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.45,
          ease: 'power3.out',
          stagger: 0.07,
          clearProps: 'transform',
        }
      )
    }, containerRef)
    return () => ctx.revert()
    // `deps` is the caller-controlled re-run trigger by design; `selector` is
    // effectively static configuration, not reactive state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return containerRef
}

// ─── Hook: animated counter ─────────────────────────────────────────────────
export function useCountAnimation(target, duration = 1.2, decimals = 0) {
  const ref      = useRef(null)
  const objRef   = useRef({ val: 0 })

  useEffect(() => {
    if (!ref.current || target === undefined) return
    const ctx = gsap.context(() => {
      gsap.to(objRef.current, {
        val: target,
        duration,
        ease: 'power2.out',
        onUpdate() {
          if (ref.current) {
            ref.current.textContent = decimals > 0
              ? objRef.current.val.toFixed(decimals)
              : Math.round(objRef.current.val).toString()
          }
        },
      })
    })
    return () => ctx.revert()
    // Only `target` should retrigger the count; duration/decimals are display
    // configuration, not the thing being animated.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  return ref
}

// ─── Hook: text type-on effect (for WISE responses) ─────────────────────────
export function useTypewriter(text, speed = 0.03) {
  const ref = useRef(null)

  useEffect(() => {
    if (!ref.current || !text) return
    ref.current.textContent = ''
    const ctx = gsap.context(() => {
      gsap.to(ref.current, {
        duration: text.length * speed,
        text: { value: text, delimiter: '' },
        ease: 'none',
      })
    })
    return () => ctx.revert()
    // Only `text` should retrigger the typing effect; `speed` is static
    // configuration for this instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  return ref
}

// ─── Hook: scroll-triggered reveal ──────────────────────────────────────────
export function useScrollReveal(options = {}) {
  const ref = useRef(null)
  const {
    from   = { opacity: 0, y: 40 },
    to     = { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out' },
    start  = 'top 85%',
    once   = true,
  } = options

  useEffect(() => {
    if (!ref.current) return
    const ctx = gsap.context(() => {
      gsap.fromTo(ref.current, from, {
        ...to,
        scrollTrigger: {
          trigger: ref.current,
          start,
          once,
        },
      })
    })
    return () => ctx.revert()
    // Runs once on mount by design, same reasoning as useMountAnimation above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return ref
}

// ─── Utility: FLIP animation for layout changes ──────────────────────────────
// Usage: const state = Flip.getState(elements); doLayoutChange(); Flip.from(state)
export function flipAnimate(elements, changeFunc, options = {}) {
  const state = Flip.getState(elements)
  changeFunc()
  return Flip.from(state, {
    duration: 0.4,
    ease: 'power2.inOut',
    stagger: 0.04,
    ...options,
  })
}
