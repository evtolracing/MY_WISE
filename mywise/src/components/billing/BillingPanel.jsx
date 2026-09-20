// src/components/billing/BillingPanel.jsx
//
// Drops into the Settings page. Shows the current plan, this period's usage
// against the cap, and the two buttons that go to Stripe.

import { useNavigate } from 'react-router-dom'
import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Box, Typography, Button, Divider, alpha, CircularProgress,
} from '@mui/material'
import {
  AutoAwesomeRounded, OpenInNewRounded, WarningAmberRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { toast } from '@/components/common/WiseToaster'
import { useEntitlement, useSubscription, useCheckout, useCredits } from '@/hooks/useBilling'
import { UsageMeter, PlanBadge } from '@/components/common/UpgradeGate'
import CreditsPanel from '@/components/billing/CreditsPanel'
import { USAGE_METERS, PLANS } from '@/lib/plans'

function formatDate(value) {
  if (!value) return null
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric', month: 'long', day: 'numeric',
  })
}

export default function BillingPanel() {
  const navigate = useNavigate()
  const { plan, isPro, isMetered, isForeverPass, isPastDue, isLoading } = useEntitlement()
  const { subscription } = useSubscription()
  const { refresh: refreshCredits } = useCredits()
  const {
    startCheckout, openPortal,
    isStartingCheckout, isOpeningPortal,
    refreshAfterCheckout,
  } = useCheckout()

  const [params, setParams] = useSearchParams()

  // Coming back from Checkout: the webhook may land a moment after the
  // redirect, so refetch rather than trusting what is in the cache.
  useEffect(() => {
    const status = params.get('billing')
    if (!status) return

    if (status === 'success') {
      toast.success('Welcome to Pro.')
      refreshAfterCheckout()
    } else if (status === 'cancelled') {
      toast.info('Checkout cancelled — nothing was charged.')
    }

    params.delete('billing')
    params.delete('session_id')
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Returning from a credit top-up. Same reasoning: the webhook may land just
  // after the redirect, so refetch rather than trusting the cache.
  useEffect(() => {
    const status = params.get('credits')
    if (!status) return

    if (status === 'success') {
      toast.success('Credit added.')
      setTimeout(() => refreshCredits(), 1500)
    } else if (status === 'cancelled') {
      toast.info('Cancelled — nothing was charged.')
    }

    params.delete('credits')
    params.delete('session_id')
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (isLoading) {
    return <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={22} /></Box>
  }

  return (
    <Box>
      {/* ── Plan ── */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 0.5 }}>
        <Typography sx={{ fontSize: '1rem', fontWeight: 600, color: tokens.text.primary }}>
          {isPro ? `MY WISE ${PLANS[plan]?.name ?? 'Pro'}` : 'Free plan'}
        </Typography>
        <PlanBadge />
      </Box>

      <Typography sx={{ fontSize: '0.82rem', color: tokens.text.muted, mb: 2.5 }}>
        {isForeverPass
          ? 'You have a forever pass. No subscription, no expiry.'
          : isPro && subscription?.cancel_at_period_end
            ? `Pro until ${formatDate(subscription.current_period_end)}, then back to free.`
            : isPro
              ? `Renews ${formatDate(subscription?.current_period_end) ?? 'monthly'}.`
              : 'Manual life management is free forever. The AI is what Pro unlocks.'}
      </Typography>

      {isPastDue && (
        <Box sx={{
          display: 'flex', gap: 1.25, alignItems: 'flex-start',
          p: 1.75, mb: 2.5, borderRadius: '10px',
          bgcolor: alpha('#E05F5F', 0.08),
          border: `1px solid ${alpha('#E05F5F', 0.25)}`,
        }}>
          <WarningAmberRounded sx={{ fontSize: 18, color: '#E05F5F', mt: 0.1 }} />
          <Box>
            <Typography sx={{ fontSize: '0.84rem', color: tokens.text.primary, fontWeight: 600 }}>
              Your last payment failed
            </Typography>
            <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, mt: 0.2 }}>
              You keep Pro for a few more days. Update your card to avoid losing it.
            </Typography>
          </Box>
        </Box>
      )}

      {/* ── Usage ──
          A metered plan is bounded by credit, so counting messages there would
          be meaningless. Show one or the other, never both. */}
      {isMetered ? (
        <CreditsPanel />
      ) : (
        <>
          <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 1.5 }}>
            Usage
          </Typography>

          {USAGE_METERS.map((m) => (
            <UsageMeter key={m.metric} {...m} />
          ))}

          <CreditsPanel />
        </>
      )}

      <Divider sx={{ my: 2.5, borderColor: tokens.border.default }} />

      {/* ── Actions ── */}
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
        {/* Free: lead with Plus. It is the cheapest thing that solves the
            problem a Free user actually has, and pitching the $199 plan to
            someone on the free tier reads as not listening. */}
        {!isPro && (
          <>
            <Button
              variant="contained"
              startIcon={isStartingCheckout ? null : <AutoAwesomeRounded sx={{ fontSize: 16 }} />}
              disabled={isStartingCheckout}
              onClick={() => startCheckout({ plan: 'plus', interval: 'month' })}
              sx={{ fontSize: '0.83rem', borderRadius: '10px' }}
            >
              {isStartingCheckout
                ? <CircularProgress size={16} sx={{ color: 'inherit' }} />
                : 'Get Plus'}
            </Button>
            <Button
              variant="outlined"
              /* This said "Compare Pro" and went straight to Stripe's
                 checkout for Pro monthly. A button offering a comparison
                 should not be the one that takes your card details. */
              onClick={() => navigate('/plans')}
              sx={{ fontSize: '0.83rem', borderRadius: '10px' }}
            >
              See all plans
            </Button>
          </>
        )}

        {/* Plus: the next step is Pro, not the top of the range. */}
        {plan === 'plus' && (
          <Button
            variant="contained"
            startIcon={<AutoAwesomeRounded sx={{ fontSize: 16 }} />}
            disabled={isStartingCheckout}
            onClick={() => startCheckout({ plan: 'pro', interval: 'month' })}
            sx={{ fontSize: '0.83rem', borderRadius: '10px' }}
          >
            {isStartingCheckout
              ? <CircularProgress size={16} sx={{ color: 'inherit' }} />
              : 'Move to Pro — more messages, more agents, webhooks'}
          </Button>
        )}

        {/* Pro, but not Unlimited: the upsell that matters most. */}
        {plan === 'pro' && (
          <Button
            variant="contained"
            startIcon={<AutoAwesomeRounded sx={{ fontSize: 16 }} />}
            disabled={isStartingCheckout}
            onClick={() => startCheckout({ plan: 'pro_unlimited', interval: 'month' })}
            sx={{ fontSize: '0.83rem', borderRadius: '10px' }}
          >
            {isStartingCheckout
              ? <CircularProgress size={16} sx={{ color: 'inherit' }} />
              : 'Move to Pro Unlimited — 2× the credit'}
          </Button>
        )}

        {subscription?.stripe_customer_id && (
          <Button
            variant="outlined"
            endIcon={<OpenInNewRounded sx={{ fontSize: 15 }} />}
            disabled={isOpeningPortal}
            onClick={() => openPortal()}
            sx={{ fontSize: '0.83rem', borderRadius: '10px' }}
          >
            {isOpeningPortal ? <CircularProgress size={16} /> : 'Manage billing'}
          </Button>
        )}
      </Box>

      {isForeverPass && (
        <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mt: 2 }}>
          Your pass covers the plan, not unlimited AI — the usage limits above still apply.
        </Typography>
      )}
    </Box>
  )
}
