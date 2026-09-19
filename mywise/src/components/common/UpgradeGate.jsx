// src/components/common/UpgradeGate.jsx
//
// Presentation-only gating. Wrap a Pro feature in <UpgradeGate feature="...">
// and free accounts see the upsell instead. The server refuses the same action
// independently — this is here so people are not surprised by a 402.

import { useState } from 'react'
import {
  Box, Typography, Button, Dialog, DialogContent, Chip, alpha,
  LinearProgress, CircularProgress,
} from '@mui/material'
import { LockRounded, AutoAwesomeRounded, CloseRounded } from '@mui/icons-material'
import { motion } from 'framer-motion'
import { tokens } from '@/theme'
import { useEntitlement, useUsage, useCheckout } from '@/hooks/useBilling'
import { PLANS, PLAN_FEATURES, usageFraction, formatQuota, isUnlimited } from '@/lib/plans'

/** One colour per paid tier, so the badge reads at a glance. */
const PLAN_COLOUR = {
  plus: '#7FB88A',
  pro: '#D4AF52',
  pro_unlimited: '#5EB8E8',
}

// ─── Upgrade dialog ───────────────────────────────────────────────────────────
export function UpgradeDialog({ open, onClose, reason }) {
  const { startCheckout, isStartingCheckout } = useCheckout()

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: '18px',
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          backgroundImage: 'none',
        },
      }}
    >
      <DialogContent sx={{ p: 3.5, position: 'relative' }}>
        <Button
          onClick={onClose}
          sx={{ position: 'absolute', top: 12, right: 12, minWidth: 32, p: 0.5, color: tokens.text.muted }}
          aria-label="Close"
        >
          <CloseRounded sx={{ fontSize: 18 }} />
        </Button>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 1 }}>
          <AutoAwesomeRounded sx={{ fontSize: 20, color: tokens.accent?.primary ?? '#D4AF52' }} />
          <Typography sx={{
            fontFamily: '"Instrument Serif", serif',
            fontSize: '1.6rem',
            color: tokens.text.primary,
            lineHeight: 1.1,
          }}>
            MY WISE Pro
          </Typography>
        </Box>

        <Typography sx={{ fontSize: '0.88rem', color: tokens.text.secondary, mb: 2.5 }}>
          {reason || 'WISE does the work with you — agents, calendar sync and a much larger monthly allowance.'}
        </Typography>

        <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.default}`, overflow: 'hidden', mb: 2.5 }}>
          {PLAN_FEATURES.map((f, i) => (
            <Box
              key={f.label}
              sx={{
                display: 'grid',
                gridTemplateColumns: '1fr auto auto',
                gap: 2,
                alignItems: 'center',
                px: 2, py: 1.1,
                borderTop: i === 0 ? 'none' : `1px solid ${tokens.border.default}`,
              }}
            >
              <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>
                {f.label}
              </Typography>
              <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, minWidth: 74, textAlign: 'right' }}>
                {f.free}
              </Typography>
              <Typography sx={{ fontSize: '0.78rem', color: tokens.text.primary, fontWeight: 600, minWidth: 92, textAlign: 'right' }}>
                {f.pro}
              </Typography>
            </Box>
          ))}
        </Box>

        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Button
            fullWidth
            variant="contained"
            disabled={isStartingCheckout}
            onClick={() => startCheckout({ interval: 'month' })}
            sx={{ fontSize: '0.85rem', py: 1.1, borderRadius: '10px' }}
          >
            {isStartingCheckout
              ? <CircularProgress size={18} sx={{ color: 'inherit' }} />
              : 'Upgrade to Pro'}
          </Button>
          <Button
            variant="outlined"
            disabled={isStartingCheckout}
            onClick={() => startCheckout({ interval: 'year' })}
            sx={{ fontSize: '0.85rem', py: 1.1, borderRadius: '10px', whiteSpace: 'nowrap' }}
          >
            Pay yearly
          </Button>
        </Box>

        <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, mt: 1.5, textAlign: 'center' }}>
          Cancel any time from Settings. Your data stays yours either way.
        </Typography>
      </DialogContent>
    </Dialog>
  )
}

// ─── Gate ─────────────────────────────────────────────────────────────────────
/**
 * @param {string}  feature   entitlements.limits key that must be true, or a
 *                            numeric key that must be greater than zero
 * @param {string}  label     human name used in the upsell copy
 * @param {node}    children  what a Pro account sees
 * @param {node}    fallback  optional custom locked state
 */
export function UpgradeGate({ feature, label, children, fallback }) {
  const { limits, isLoading } = useEntitlement()
  const [dialogOpen, setDialogOpen] = useState(false)

  if (isLoading) return null

  const raw = limits?.[feature]
  const allowed = raw === true || (typeof raw === 'number' && raw > 0) || raw === null

  if (allowed) return children

  return (
    <>
      {fallback ?? (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <Box
            onClick={() => setDialogOpen(true)}
            sx={{
              p: 3, borderRadius: '14px', cursor: 'pointer',
              background: tokens.bg.surface,
              border: `1px dashed ${tokens.border.default}`,
              textAlign: 'center',
              transition: 'border-color 0.2s',
              '&:hover': { borderColor: alpha(tokens.accent?.primary ?? '#D4AF52', 0.5) },
            }}
          >
            <LockRounded sx={{ fontSize: 22, color: tokens.text.muted, mb: 0.75 }} />
            <Typography sx={{ fontSize: '0.9rem', color: tokens.text.primary, fontWeight: 600 }}>
              {label ?? 'This feature'} is on Pro
            </Typography>
            <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, mt: 0.4 }}>
              Click to see what&apos;s included.
            </Typography>
          </Box>
        </motion.div>
      )}
      <UpgradeDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        reason={label ? `${label} is available on MY WISE Pro.` : undefined}
      />
    </>
  )
}

// ─── Usage meter ──────────────────────────────────────────────────────────────
/**
 * Usage against the cap. This is the most persuasive upgrade prompt available —
 * it makes the limit concrete before someone hits it.
 */
export function UsageMeter({ metric, limitKey, label, period }) {
  const { limits } = useEntitlement()
  const { usageOf } = useUsage()

  const used  = usageOf(metric)
  const quota = isUnlimited(limits?.[limitKey]) ? null : Number(limits[limitKey])
  const fraction = usageFraction(used, quota)
  const nearLimit = quota !== null && fraction >= 0.8

  return (
    <Box sx={{ mb: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: 0.6 }}>
        <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>
          {label} <span style={{ color: tokens.text.muted }}>{period}</span>
        </Typography>
        <Typography sx={{
          fontSize: '0.8rem',
          color: nearLimit ? tokens.status.warning ?? '#E8A93C' : tokens.text.primary,
          fontVariantNumeric: 'tabular-nums',
        }}>
          {used.toLocaleString()} / {formatQuota(quota)}
        </Typography>
      </Box>
      <LinearProgress
        variant="determinate"
        value={fraction * 100}
        sx={{
          height: 5, borderRadius: 3,
          bgcolor: tokens.bg.overlay,
          '& .MuiLinearProgress-bar': {
            borderRadius: 3,
            bgcolor: nearLimit ? (tokens.status.warning ?? '#E8A93C') : (tokens.accent?.primary ?? '#D4AF52'),
          },
        }}
      />
    </Box>
  )
}

// ─── Plan badge ───────────────────────────────────────────────────────────────
export function PlanBadge() {
  const { plan, isForeverPass, isPastDue } = useEntitlement()

  if (isPastDue) {
    return <Chip label="Payment failed" size="small"
      sx={{ height: 20, fontSize: '0.65rem', bgcolor: alpha('#E05F5F', 0.12), color: '#E05F5F' }} />
  }
  if (isForeverPass) {
    return <Chip label="Forever pass" size="small"
      sx={{ height: 20, fontSize: '0.65rem', bgcolor: alpha('#9B8EFF', 0.12), color: '#9B8EFF' }} />
  }
  // Driven by PLANS rather than a chain of ifs. The chain had already gone
  // stale: it tested only 'pro', so a Pro Unlimited subscriber's badge said
  // "Free" — and Plus would have joined them.
  if (plan !== 'free' && PLANS[plan]) {
    const colour = PLAN_COLOUR[plan] ?? (tokens.accent?.primary ?? '#D4AF52')
    return <Chip label={PLANS[plan].name} size="small"
      sx={{ height: 20, fontSize: '0.65rem', bgcolor: alpha(colour, 0.12), color: colour }} />
  }
  return <Chip label="Free" size="small"
    sx={{ height: 20, fontSize: '0.65rem', bgcolor: tokens.bg.overlay, color: tokens.text.muted }} />
}

export default UpgradeGate
