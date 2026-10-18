// src/hooks/useBilling.js
//
// The client's read of "what can this account do", plus the two buttons that
// take someone to Stripe. Nothing here enforces anything — it decides what to
// render. The database and the edge functions enforce.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { isUnlimited } from '@/lib/plans'
import { invokeFunction } from '@/lib/functions'

export const billingKeys = {
  entitlement: ['entitlement'],
  usage:       ['usage'],
  subscription: ['subscription'],
  isAdmin:     ['is_admin'],
  credits:     ['credits'],
  creditPacks: ['credit_packs'],
  creditHistory: ['credit_history'],
}

const FREE_FALLBACK = {
  plan: 'free',
  source: 'free',
  status: 'active',
  limits: {
    chat_messages_per_month: 25,
    agents_max: 0,
    agent_runs_per_day: 0,
    document_imports_per_month: 3,
    google_calendar_sync: false,
    webhooks: false,
    analytics_history_days: 30,
    model_tier: 'economy',
  },
  expires_at: null,
}

// ─── useEntitlement ───────────────────────────────────────────────────────────
export function useEntitlement() {
  const { user } = useAuthStore()

  const query = useQuery({
    queryKey: billingKeys.entitlement,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('my_entitlement')
        .select('*')
        .maybeSingle()
      if (error) throw error
      return data ?? FREE_FALLBACK
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  // Assume free until proven otherwise. Rendering Pro UI to a free account and
  // then having the server refuse is a worse experience than the reverse.
  const entitlement = query.data ?? FREE_FALLBACK
  const limits = entitlement.limits ?? FREE_FALLBACK.limits

  const plan = entitlement.plan ?? 'free'

  return {
    entitlement,
    limits,
    plan,
    // isPro means "has a paid tier" — Plus and Pro Unlimited are both paid.
    // Code that needs an actual distinction should test `plan` directly, or
    // better, test the limit it cares about.
    isPro: plan !== 'free',
    isPlus: plan === 'plus',
    isUnlimited: plan === 'pro_unlimited',

    // Metered means credits ARE the limit. Plus is not metered — it counts
    // messages — but it may still top up, so these two are not the same
    // question and the UI must not use one for the other.
    isMetered: limits.metered === true,
    // Runs on the customer's own provider key. Not a rung on the ladder, so
    // never infer it from `plan !== 'free'` or from isPro.
    isByok: limits.byok === true,
    canBuyCredits: limits.may_purchase_credits === true,
    isForeverPass: entitlement.source === 'admin_grant',
    isPastDue: entitlement.status === 'past_due',
    isLoading: query.isLoading,

    /** Numeric limit, or null for unlimited. */
    limitOf: (key) => (isUnlimited(limits[key]) ? null : Number(limits[key])),
    /** Boolean feature flag. */
    can: (key) => limits[key] === true,
  }
}

// ─── useUsage ─────────────────────────────────────────────────────────────────
export function useUsage() {
  const { user } = useAuthStore()

  const query = useQuery({
    queryKey: billingKeys.usage,
    queryFn: async () => {
      const { data, error } = await supabase.from('my_usage').select('*')
      if (error) throw error
      return Object.fromEntries((data ?? []).map((r) => [r.metric, Number(r.value)]))
    },
    enabled: !!user,
    staleTime: 30_000,
  })

  return {
    usage: query.data ?? {},
    usageOf: (metric) => Number(query.data?.[metric] ?? 0),
    isLoading: query.isLoading,
    refetch: query.refetch,
  }
}

// ─── useSubscription ──────────────────────────────────────────────────────────
export function useSubscription() {
  const { user } = useAuthStore()

  const query = useQuery({
    queryKey: billingKeys.subscription,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('subscriptions')
        .select('*')
        .maybeSingle()
      if (error) throw error
      return data
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  return { subscription: query.data ?? null, isLoading: query.isLoading }
}

// ─── useCheckout ──────────────────────────────────────────────────────────────
export function useCheckout() {
  const qc = useQueryClient()

  const startCheckout = useMutation({
    mutationFn: async ({ plan = 'pro', interval = 'month' } = {}) => {
      const data = await invokeFunction('stripe-checkout', {
        plan, interval, returnUrl: window.location.origin,
      })
      if (!data?.url) throw new Error('No checkout URL returned')
      return data.url
    },
    onSuccess: (url) => { window.location.href = url },
    onError: (err) => {
      console.error('[billing] checkout failed:', err)
      toast.error(`Could not start checkout: ${err.message}`)
    },
  })

  const openPortal = useMutation({
    mutationFn: async () => {
      const data = await invokeFunction('stripe-portal', {
        returnUrl: window.location.origin,
      })
      if (!data?.url) throw new Error('No portal URL returned')
      return data.url
    },
    onSuccess: (url) => { window.location.href = url },
    onError: (err) => {
      console.error('[billing] portal failed:', err)
      toast.error(`Could not open billing: ${err.message}`)
    },
  })

  /**
   * Call after returning from Checkout. The webhook may land a moment after the
   * redirect, so this refetches rather than assuming the entitlement is current.
   */
  const refreshAfterCheckout = async () => {
    await new Promise((r) => setTimeout(r, 1500))
    await Promise.all([
      qc.invalidateQueries({ queryKey: billingKeys.entitlement }),
      qc.invalidateQueries({ queryKey: billingKeys.subscription }),
    ])
  }

  return {
    startCheckout: startCheckout.mutate,
    openPortal: openPortal.mutate,
    isStartingCheckout: startCheckout.isPending,
    isOpeningPortal: openPortal.isPending,
    refreshAfterCheckout,
  }
}

// ─── useCredits ───────────────────────────────────────────────────────────────
// Balance, top-up packs, purchase, and the spend cap.
export function useCredits() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const balance = useQuery({
    queryKey: billingKeys.credits,
    queryFn: async () => {
      const { data, error } = await supabase.from('my_credits').select('*').maybeSingle()
      if (error) throw error
      return data
    },
    enabled: !!user,
    // Credit burns as you use the product, so this goes stale fast.
    staleTime: 15_000,
  })

  const packs = useQuery({
    queryKey: billingKeys.creditPacks,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('my_credit_packs').select('*').order('sort_order')
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 10 * 60_000,
  })

  const history = useQuery({
    queryKey: billingKeys.creditHistory,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('my_credit_history').select('*').limit(50)
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  const buyCredits = useMutation({
    mutationFn: async (packId) => {
      const data = await invokeFunction('stripe-credits', {
        packId, returnUrl: window.location.origin,
      })
      if (!data?.url) throw new Error('No checkout URL returned')
      return data.url
    },
    onSuccess: (url) => { window.location.href = url },
    onError: (err) => {
      console.error('[credits] purchase failed:', err)
      toast.error(`Could not start checkout: ${err.message}`)
    },
  })

  const setSpendCap = useMutation({
    mutationFn: async (micros) => {
      const { data, error } = await supabase.rpc('set_spend_cap', {
        new_cap_micros: micros,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      toast.success('Spending limit updated.')
      qc.invalidateQueries({ queryKey: billingKeys.credits })
      qc.invalidateQueries({ queryKey: billingKeys.entitlement })
    },
    onError: (err) => {
      // The SQL refuses a lower cap with this hint; anything else is unexpected.
      if (/cap_lower_requires_admin/.test(`${err.message} ${err.hint ?? ''}`)) {
        toast.error('Lowering your limit needs support — you can raise it yourself.')
      } else {
        toast.error(`Could not update the limit: ${err.message}`)
      }
    },
  })

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: billingKeys.credits }),
      qc.invalidateQueries({ queryKey: billingKeys.creditHistory }),
    ])
  }

  return {
    balance: balance.data ?? null,
    packs: packs.data ?? [],
    history: history.data ?? [],
    isLoading: balance.isLoading,
    buyCredits: buyCredits.mutate,
    isBuying: buyCredits.isPending,
    setSpendCap: setSpendCap.mutate,
    isSettingCap: setSpendCap.isPending,
    refresh,
  }
}

// ─── useIsAdmin ───────────────────────────────────────────────────────────────
// Only decides whether to render the admin link. The admin edge function
// re-checks server-side on every action.
export function useIsAdmin() {
  const { user } = useAuthStore()

  const query = useQuery({
    queryKey: billingKeys.isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_users')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle()
      if (error) throw error
      return !!data
    },
    enabled: !!user,
    staleTime: 5 * 60_000,
  })

  return { isAdmin: query.data === true, isLoading: query.isLoading }
}
