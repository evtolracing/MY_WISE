// src/hooks/useSuggestions.js
//
// The inbox: things WISE noticed, waiting to be looked at.
//
// The deliberate choice here is that nothing arrives uninvited. A suggestion
// is a row in a table with a badge on it — not a toast, not a modal, not a
// banner over the page someone is working on. They open it when they want it.
//
// The scan that produces them is not automatic either. It costs a model call,
// and a background job quietly spending someone's credits while they sleep is
// not a feature. It runs when the inbox is opened and the last one was a while
// ago, and the button is always there.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { isMissingSchema } from '@/lib/pendingMigration'

// Once per page load. This hook runs on every screen, so a line per refetch
// would bury the console.
let warnedAboutTable = false

export const suggestionKeys = {
  all: ['wise_suggestions'],
  pending: () => ['wise_suggestions', 'pending'],
}

/** How stale a scan has to be before opening the inbox runs another. */
const RESCAN_AFTER_MS = 6 * 60 * 60 * 1000
const LAST_SCAN_KEY = 'mywise:lastSuggestionScan'

function lastScanAt() {
  try {
    const raw = localStorage.getItem(LAST_SCAN_KEY)
    return raw ? Number(raw) || 0 : 0
  } catch {
    // Private windows and blocked site data both throw here. A scan that
    // cannot remember when it last ran should behave as if it never has —
    // the server-side dedupe is what actually prevents repeats.
    return 0
  }
}

function markScanned() {
  try { localStorage.setItem(LAST_SCAN_KEY, String(Date.now())) } catch { /* not important */ }
}

export function useSuggestions() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: suggestionKeys.pending(),
    queryFn: async () => {
      const nowIso = new Date().toISOString()
      const { data, error } = await supabase
        .from('wise_suggestions')
        .select('*')
        .eq('status', 'pending')
        // Expired advice is not shown. It is left in the table rather than
        // deleted, because the history is what stops the same thing being
        // raised again next week.
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('created_at', { ascending: false })
        .limit(50)

      if (error) {
        // This hook is mounted in the header and the tab bar, so it runs on
        // EVERY page. Before the task-proposals migration the table does not
        // exist, and treating that as a failure would put a retrying 404 on
        // every screen in the app for a feature that is simply not installed
        // yet. An empty inbox is the honest answer.
        if (isMissingSchema(error)) {
          if (!warnedAboutTable) {
            warnedAboutTable = true
            console.warn(
              '[useSuggestions] wise_suggestions is missing — run the ' +
              '20260919020000_task_proposals migration to enable suggestions.',
            )
          }
          return []
        }
        throw error
      }
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  const dismiss = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('wise_suggestions')
        .update({ status: 'dismissed', resolved_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw error
      return id
    },
    onMutate: async (id) => {
      // Optimistic, because dismissing should feel like the card going away
      // rather than like a request. Rolled back below if the write fails.
      await qc.cancelQueries({ queryKey: suggestionKeys.pending() })
      const prev = qc.getQueryData(suggestionKeys.pending())
      qc.setQueryData(suggestionKeys.pending(), (old) => (old ?? []).filter((s) => s.id !== id))
      return { prev }
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(suggestionKeys.pending(), ctx.prev)
      toast.error(`Could not dismiss that: ${err.message}`)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: suggestionKeys.all }),
  })

  const scan = useMutation({
    mutationFn: async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Not signed in')

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/wise-actions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ mode: 'suggest' }),
        },
      )
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.error ?? `Scan failed (${res.status})`)
      return payload
    },
    onSuccess: (payload) => {
      markScanned()
      qc.invalidateQueries({ queryKey: suggestionKeys.all })
      const n = payload?.suggestions?.length ?? 0
      if (n === 0) toast.info('Nothing new — everything has tasks against it.')
    },
    onError: (err) => toast.error(`Could not look for suggestions: ${err.message}`),
  })

  /** Run a scan only if one has not run recently. Safe to call on open. */
  const scanIfStale = () => {
    if (scan.isPending) return
    if (Date.now() - lastScanAt() < RESCAN_AFTER_MS) return
    scan.mutate()
  }

  return {
    suggestions: query.data ?? [],
    count: query.data?.length ?? 0,
    isLoading: query.isLoading,
    scanning: scan.isPending,
    scan: scan.mutate,
    scanIfStale,
    dismiss: dismiss.mutate,
  }
}
