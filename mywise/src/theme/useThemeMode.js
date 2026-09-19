// src/theme/useThemeMode.js
//
// Theme preference: 'system' | 'light' | 'dark'.
//
// 'system' is the default, and it FOLLOWS the OS — if you change appearance at
// midday, the app changes with it, no reload. An explicit choice pins it.

import { useState, useEffect, useCallback } from 'react'

const STORAGE_KEY = 'mywise:theme'
export const THEME_MODES = ['system', 'light', 'dark']

/** What the OS is currently asking for. Defaults to dark when it has no view. */
export function systemMode() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark'
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function readStoredMode() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return THEME_MODES.includes(raw) ? raw : 'system'
  } catch {
    // Private browsing, blocked storage. Not worth failing over.
    return 'system'
  }
}

export function storeMode(mode) {
  try { localStorage.setItem(STORAGE_KEY, mode) } catch { /* ignore */ }
}

/**
 * The mode the header button switches to: always the opposite of what is
 * ON SCREEN right now, never 'system'.
 *
 * Deliberately skips 'system' in the cycle. A header toggle has one job —
 * press it, the lights change; press it again, they change back. Routing
 * through 'system' means a second press can leave the screen looking the same
 * as the first, which reads as a broken button. 'system' stays available as an
 * explicit choice in Settings.
 */
export function nextMode(resolved) {
  return resolved === 'light' ? 'dark' : 'light'
}

/** Turn a preference into the palette actually to be rendered. */
export function resolveMode(preference, system = systemMode()) {
  return preference === 'system' ? system : preference
}

/**
 * Applied to <html> before React mounts (see index.html) and again on every
 * change, so the page background is right during the first paint instead of
 * flashing the wrong colour.
 */
export function paintDocument(resolved) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('data-theme', resolved)
  root.style.colorScheme = resolved
}

export function useThemeMode() {
  const [preference, setPreference] = useState(readStoredMode)
  const [system, setSystem] = useState(systemMode)

  // Follow the OS while the preference is 'system'. The listener stays live
  // regardless, so switching back to 'system' is instantly correct.
  useEffect(() => {
    if (!window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (e) => setSystem(e.matches ? 'light' : 'dark')
    // Safari < 14 only has the deprecated form.
    if (mq.addEventListener) mq.addEventListener('change', onChange)
    else mq.addListener(onChange)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange)
      else mq.removeListener(onChange)
    }
  }, [])

  const resolved = resolveMode(preference, system)

  useEffect(() => { paintDocument(resolved) }, [resolved])

  const setMode = useCallback((mode) => {
    const next = THEME_MODES.includes(mode) ? mode : 'system'
    setPreference(next)
    storeMode(next)
  }, [])

  /**
   * Straight two-way flip for the header button. Pins an explicit mode, so
   * from 'system' the first press takes you to the opposite of whatever the
   * system was showing.
   */
  const toggle = useCallback(() => {
    setMode(nextMode(resolved))
  }, [resolved, setMode])

  return {
    preference,          // what the user chose
    resolved,            // what is actually rendered
    system,              // what the OS wants
    isLight: resolved === 'light',
    setMode,
    toggle,
    /** What a press of the header button will switch to. */
    next: nextMode(resolved),
  }
}
