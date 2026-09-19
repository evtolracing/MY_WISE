// src/hooks/useCalendarFeed.js
//
// Reading the calendar feed.
//
// The shaping, the layer defaults and the routing are pure and live in
// lib/calendarFeed.js. What is left here is the part that genuinely needs
// React: one query, and a filter that runs over what it returned.

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format as fmtDate } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { feedRowToCalItem, DEFAULT_LAYERS } from '@/lib/calendarFeed'

export {
  FEED_KINDS, DEFAULT_LAYERS, readLayers, writeLayers,
  feedRowToCalItem, feedItemRoute,
} from '@/lib/calendarFeed'

const ymd = (d) => fmtDate(d, 'yyyy-MM-dd')

export function useCalendarFeed(rangeStart, rangeEnd, layers = DEFAULT_LAYERS) {
  const { user } = useAuthStore()
  const from = ymd(rangeStart)
  const to = ymd(rangeEnd)

  const query = useQuery({
    queryKey: ['calendar-feed', user?.id, from, to],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .rpc('calendar_feed', { from_date: from, to_date: to })
      if (error) throw error
      return (data ?? []).map(feedRowToCalItem)
    },
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })

  // Filtering happens here rather than in the query, so toggling a layer is
  // instant instead of a round trip — the whole range is already in hand.
  const items = useMemo(
    () => (query.data ?? []).filter((it) => layers[it._calType] !== false),
    [query.data, layers],
  )

  return { ...query, items }
}
