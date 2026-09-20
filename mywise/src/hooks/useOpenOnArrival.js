// src/hooks/useOpenOnArrival.js
//
// "New Task" from the ⌘K box, on a page that is not open yet.
//
// The command palette's Quick Actions were dead: `executeCommand` only ever
// handled `item.path`, and the three action entries fell through to a comment
// reading `// Handle actions`. Selecting one closed the box and did nothing.
//
// Making them work means carrying an intention across a navigation, and the
// app already has a pattern for exactly that — the header bar hands a
// conversation to the chat page as `/chat?c=<id>`, which the page consumes
// once and strips. Same shape here: `/tasks?new=1` opens the create form and
// removes the parameter.
//
// Stripping it matters for the same reasons it does there. Left in place, a
// refresh would reopen the form every time, and the address bar would keep
// claiming an intention the person has already acted on or cancelled.

import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * Run `open` once when `?<param>` is present, then remove it from the URL.
 *
 * @param param the query parameter to watch, e.g. 'new'
 * @param open  what to do. Held in a ref, so it does not need memoising and a
 *              re-render cannot fire it a second time.
 */
export function useOpenOnArrival(param, open) {
  const [searchParams, setSearchParams] = useSearchParams()
  const openRef = useRef(open)
  useEffect(() => { openRef.current = open })

  // Guards against the effect running twice for one arrival — React's strict
  // mode double-invokes effects in development, and without this the create
  // drawer would open, close, and open again.
  const consumed = useRef(false)
  const present = searchParams.get(param)

  useEffect(() => {
    // Cleared once the parameter is gone, so arriving with it again later is
    // honoured rather than treated as already dealt with.
    if (!present) { consumed.current = false; return }
    if (consumed.current) return
    consumed.current = true

    openRef.current?.()

    const next = new URLSearchParams(searchParams)
    next.delete(param)
    setSearchParams(next, { replace: true })
  }, [present, param, searchParams, setSearchParams])
}
