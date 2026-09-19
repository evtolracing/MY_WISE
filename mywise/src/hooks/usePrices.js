// src/hooks/usePrices.js
//
// What Stripe says the plans cost.
//
// Cached hard on purpose. Prices change about once a year, and this is on the
// path of a page people open while deciding whether to pay — the slowest thing
// on it should not be a lookup of a number that has not moved since March.

import { useQuery } from '@tanstack/react-query'
import { invokeFunction } from '@/lib/functions'

export function useStripePrices() {
  const query = useQuery({
    queryKey: ['stripe-prices'],
    queryFn: () => invokeFunction('stripe-prices', {}),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    // One retry, not the default three. A pricing lookup that is failing will
    // keep failing, and the page has an honest fallback — it shows what every
    // plan includes and says the prices are not loading.
    retry: 1,
  })

  return {
    ...query,
    data: query.data?.plans ?? null,
    unavailable: query.isError ? 'lookup_failed' : (query.data?.unavailable ?? null),
  }
}
