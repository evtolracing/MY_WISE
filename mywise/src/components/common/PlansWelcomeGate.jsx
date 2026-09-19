// src/components/common/PlansWelcomeGate.jsx
//
// Show the plans once, to someone who has just signed up.
//
// Everyone starts on Free, which is the right default and also the reason this
// exists: put on a plan without ever being shown the others, people conclude
// the app is thinner than it is and never look again.
//
// ONCE is the whole design. The fact lives on the profile rather than in
// localStorage, so it does not come back on their phone, after clearing
// cookies, or on a second laptop. A pricing page that keeps returning is a nag
// screen, and a nag screen about money is worse than not having shown it.
//
// It also errs toward NOT interrupting: while the profile is still loading, or
// if it fails to load at all, nothing happens. Wrongly skipping the welcome
// costs one person one look at a page they can reach from Settings. Wrongly
// showing it bounces someone out of the app they were trying to use.

import { useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useProfile } from '@/hooks/useProfile'

export default function PlansWelcomeGate({ children }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { data: profile, isLoading, isError } = useProfile()
  // One redirect per mount. Without this, a profile refetch that briefly
  // returns the old row would send someone back to the plans page from
  // wherever they had got to.
  const sent = useRef(false)

  const needsWelcome =
    !isLoading && !isError && profile && !profile.plans_seen_at

  useEffect(() => {
    if (!needsWelcome || sent.current) return
    // Already there, or on their way out of it.
    if (pathname.startsWith('/plans')) return
    sent.current = true
    navigate('/plans?welcome=1', { replace: true })
  }, [needsWelcome, pathname, navigate])

  return children
}
