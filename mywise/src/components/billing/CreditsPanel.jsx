// src/components/billing/CreditsPanel.jsx
//
// What a metered (Pro Unlimited) account sees: credit left, burn rate, top-up
// packs, and the spending limit.
//
// Everything here is display. The database decides whether a call is allowed.

import { useState } from 'react'
import {
  Box, Typography, Button, LinearProgress, alpha, CircularProgress,
  Dialog, DialogContent, TextField, Divider, Chip, Tooltip,
} from '@mui/material'
import {
  BoltRounded, AddRounded, ShieldRounded, InfoOutlined,
} from '@mui/icons-material'
import { tokens } from '@/theme'

// Getters, not consts: module scope runs once at import, so a plain const
// would freeze these on whichever palette was active then and never follow a
// switch to daylight.
const C = {
  get accent() { return tokens.gold[400] },
  get good()   { return tokens.status.success },
  get warn()   { return tokens.status.warning },
  get danger() { return tokens.status.error },
  get cell()   { return { fontSize: '0.8rem', color: tokens.text.secondary, borderColor: tokens.border.default, fontVariantNumeric: 'tabular-nums' } },
  get head()   { return { fontSize: '0.72rem', color: tokens.text.muted, borderColor: tokens.border.default } },
}
import { useEntitlement, useCredits } from '@/hooks/useBilling'
import {
  formatMicros, creditFraction, daysOfCreditLeft,
  dollarsToMicros, microsToDollars,
} from '@/lib/plans'


// ─── Spend cap dialog ─────────────────────────────────────────────────────────
function SpendCapDialog({ open, onClose, currentMicros, onSave, saving }) {
  const [value, setValue] = useState(
    currentMicros ? String(microsToDollars(currentMicros)) : '',
  )

  const parsed = Number(value)
  const valid = Number.isFinite(parsed) && parsed >= 0
  const lower = valid && currentMicros != null && dollarsToMicros(parsed) < currentMicros

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth
      PaperProps={{ sx: {
        borderRadius: '16px', background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`, backgroundImage: 'none',
      } }}>
      <DialogContent sx={{ p: 3 }}>
        <Typography sx={{ fontSize: '1.05rem', fontWeight: 600, color: tokens.text.primary, mb: 0.5 }}>
          Spending limit
        </Typography>
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, mb: 2.5, lineHeight: 1.6 }}>
          WISE stops rather than spending more than this in a month. It&apos;s here so
          a runaway agent can&apos;t produce a bill you didn&apos;t expect.
        </Typography>

        <TextField
          label="Monthly limit"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          fullWidth size="small" autoFocus
          InputProps={{ startAdornment: <Box sx={{ mr: 0.5, color: tokens.text.muted }}>$</Box> }}
          sx={{ mb: lower ? 1 : 2.5 }}
        />

        {lower && (
          <Typography sx={{ fontSize: '0.75rem', color: C.warn, mb: 2, lineHeight: 1.5 }}>
            You can raise your own limit here. Lowering it needs support — drop us a note.
          </Typography>
        )}

        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Button fullWidth variant="contained" disabled={!valid || lower || saving}
            onClick={() => onSave(dollarsToMicros(parsed))} sx={{ borderRadius: '10px' }}>
            {saving ? <CircularProgress size={17} sx={{ color: 'inherit' }} /> : 'Save'}
          </Button>
          <Button variant="outlined" onClick={onClose} sx={{ borderRadius: '10px' }}>
            Cancel
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  )
}

// ─── Panel ────────────────────────────────────────────────────────────────────
export default function CreditsPanel() {
  const { isMetered, isUnlimited, canBuyCredits } = useEntitlement()
  const {
    balance, packs, isLoading,
    buyCredits, isBuying, setSpendCap, isSettingCap,
  } = useCredits()
  const [capOpen, setCapOpen] = useState(false)

  if (isLoading) {
    return <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={20} /></Box>
  }
  if (!balance) return null

  const allowanceLeft = Number(balance.allowance_left_micros ?? 0)
  const purchased     = Number(balance.purchased_micros ?? 0)
  const totalLeft     = Number(balance.total_left_micros ?? 0)
  const allowance     = Number(balance.allowance_micros ?? 0)
  const fraction      = creditFraction(balance)
  const days          = daysOfCreditLeft(balance)

  const empty   = totalLeft <= 0
  const lowish  = !empty && allowance > 0 && fraction >= 0.8 && purchased <= 0
  const barColor = empty ? C.danger : lowish ? C.warn : C.accent

  return (
    <Box>
      {/* ── Balance ── */}
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 0.75 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <BoltRounded sx={{ fontSize: 17, color: C.accent }} />
          <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>
            AI credit
          </Typography>
          <Tooltip title="Credit is spent on the actual tokens each request uses. Bigger conversations and agent runs cost more.">
            <InfoOutlined sx={{ fontSize: 13, color: tokens.text.muted }} />
          </Tooltip>
        </Box>
        <Typography sx={{
          fontSize: '0.95rem', fontWeight: 600,
          color: empty ? C.danger : tokens.text.primary,
          fontVariantNumeric: 'tabular-nums',
        }}>
          {formatMicros(totalLeft)}
        </Typography>
      </Box>

      {allowance > 0 && (
        <LinearProgress
          variant="determinate"
          value={fraction * 100}
          sx={{
            height: 6, borderRadius: 3, mb: 1,
            bgcolor: tokens.bg.overlay,
            '& .MuiLinearProgress-bar': { borderRadius: 3, bgcolor: barColor },
          }}
        />
      )}

      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2.5 }}>
        {allowance > 0 && (
          <Typography sx={{ fontSize: '0.76rem', color: tokens.text.muted }}>
            {formatMicros(allowanceLeft)} of this month&apos;s {formatMicros(allowance)}
          </Typography>
        )}
        {purchased > 0 && (
          <Typography sx={{ fontSize: '0.76rem', color: tokens.text.muted }}>
            + {formatMicros(purchased)} topped up
          </Typography>
        )}
        {days !== null && !empty && (
          <Typography sx={{ fontSize: '0.76rem', color: days <= 5 ? C.warn : tokens.text.muted }}>
            ≈ {days} day{days === 1 ? '' : 's'} at your current rate
          </Typography>
        )}
      </Box>

      {empty && (
        <Box sx={{
          p: 1.75, mb: 2.5, borderRadius: '10px',
          bgcolor: alpha(C.danger, 0.08), border: `1px solid ${alpha(C.danger, 0.25)}`,
        }}>
          <Typography sx={{ fontSize: '0.84rem', color: tokens.text.primary, fontWeight: 600 }}>
            {isMetered ? 'Out of credit' : "This month's credit is used up"}
          </Typography>
          <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, mt: 0.2 }}>
            {isMetered
              ? 'Top up below and WISE picks up where it left off.'
              : 'It resets at the start of next month, or move to Pro Unlimited to top up now.'}
          </Typography>
        </Box>
      )}

      {/* ── Top-up ── */}
      {/* Buying a top-up is its own permission. Plus counts messages rather
          than credits, so it is not metered, but it may still buy a pack when
          a busy month runs it out — gating this on isMetered would have hidden
          the thing Plus users are most likely to want. */}
      {canBuyCredits && packs.length > 0 && (
        <>
          <Typography sx={{
            fontSize: '0.78rem', color: tokens.text.muted, mb: 1.25,
            textTransform: 'uppercase', letterSpacing: '0.06em',
          }}>
            Add credit
          </Typography>

          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2.5 }}>
            {packs.map((p) => (
              <Button
                key={p.id}
                variant="outlined"
                disabled={isBuying}
                onClick={() => buyCredits(p.id)}
                startIcon={<AddRounded sx={{ fontSize: 15 }} />}
                sx={{
                  fontSize: '0.8rem', borderRadius: '10px',
                  borderColor: tokens.border.default, color: tokens.text.primary,
                  '&:hover': { borderColor: alpha(C.accent, 0.5) },
                }}
              >
                {formatMicros(p.credit_micros)}
              </Button>
            ))}
          </Box>

          <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, mb: 2.5, lineHeight: 1.6 }}>
            Credit never expires and is used only after this month&apos;s included
            allowance runs out.
          </Typography>
        </>
      )}

      {/* ── Spend cap ── */}
      {isMetered && (
        <>
          <Divider sx={{ my: 2, borderColor: tokens.border.default }} />
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ShieldRounded sx={{ fontSize: 16, color: tokens.text.muted }} />
              <Box>
                <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>
                  Spending limit
                </Typography>
                <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted }}>
                  {balance.spend_cap_micros == null
                    ? 'No limit set'
                    : `${formatMicros(balance.spend_cap_micros)} per month`}
                </Typography>
              </Box>
            </Box>
            <Button size="small" variant="outlined" onClick={() => setCapOpen(true)}
              sx={{ fontSize: '0.78rem', borderRadius: '9px' }}>
              Change
            </Button>
          </Box>
        </>
      )}

      {isUnlimited && (
        <Chip
          label="Pro Unlimited"
          size="small"
          sx={{
            mt: 2, height: 20, fontSize: '0.65rem',
            bgcolor: alpha(C.accent, 0.12), color: C.accent, border: 'none',
          }}
        />
      )}

      <SpendCapDialog
        open={capOpen}
        onClose={() => setCapOpen(false)}
        currentMicros={balance.spend_cap_micros}
        saving={isSettingCap}
        onSave={(micros) => { setSpendCap(micros); setCapOpen(false) }}
      />
    </Box>
  )
}
