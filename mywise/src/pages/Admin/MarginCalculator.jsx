// src/pages/Admin/MarginCalculator.jsx
//
// What a markup actually earns, after Stripe. Nothing here writes anything —
// it reads the live markup and allowance from the Pricing tab and models the
// consequences, so a rate can be argued with before it is committed.
//
// The arithmetic lives in @/lib/margin and is unit-tested. This file is only
// inputs and presentation.

import { useState, useMemo } from 'react'
import {
  Box, Typography, TextField, InputAdornment, Slider, alpha,
  Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Chip,
} from '@mui/material'
import { InfoOutlined, WarningAmberRounded } from '@mui/icons-material'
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
import {
  MICROS,
  marginFromMarkup,
  packEconomics, subscriptionEconomics, breakevenPriceMicros,
  retainedMarkup, markupToRetain, minViableRevenueMicros,
  pct, usd,
} from '@/lib/margin'


const $ = (d) => Math.round(Number(d || 0) * MICROS)


/** Green above 30%, amber 15–30%, red below. Loss-making is always red. */
function marginColor(m) {
  if (!Number.isFinite(m) || m < 0.15) return C.danger
  if (m < 0.30) return C.warn
  return C.good
}

function Stat({ label, value, color, hint }) {
  return (
    <Box sx={{
      flex: '1 1 140px', p: 1.75, borderRadius: '12px',
      background: tokens.bg.surface, border: `1px solid ${tokens.border.default}`,
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.4 }}>
        <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          {label}
        </Typography>
        {hint && (
          <Tooltip title={hint}>
            <InfoOutlined sx={{ fontSize: 12, color: tokens.text.muted }} />
          </Tooltip>
        )}
      </Box>
      <Typography sx={{
        fontSize: '1.35rem', fontWeight: 600, lineHeight: 1.1,
        color: color ?? tokens.text.primary, fontVariantNumeric: 'tabular-nums',
      }}>
        {value}
      </Typography>
    </Box>
  )
}

export default function MarginCalculator({ markupPct = 30, allowanceDollars = 24, packs = [] }) {
  const [price, setPrice]       = useState('29')
  const [stripePct, setStripePct] = useState('2.9')
  const [stripeFixed, setStripeFixed] = useState('0.30')
  const [util, setUtil]         = useState(100)

  const markup = Number(markupPct) / 100
  const stripe = {
    pct: Number(stripePct) / 100,
    fixedMicros: $(stripeFixed),
  }
  const allowanceMicros = $(allowanceDollars)
  const priceMicros     = $(price)

  const model = useMemo(() => {
    const gross = marginFromMarkup(markup)
    const sub = subscriptionEconomics({
      priceMicros, allowanceMicros, utilization: util / 100, markup, stripe,
    })
    const breakeven = breakevenPriceMicros({ allowanceMicros, markup, stripe })

    // The packs actually on sale, or a sensible ladder if none are configured.
    const packRows = (packs.length
      ? packs.map((p) => Number(p.credit_micros))
      : [$(10), $(25), $(50), $(100)]
    ).map((m) => ({
      micros: m,
      ...packEconomics(m, markup, stripe),
      retained: retainedMarkup(m, markup, stripe),
      toRetain: markupToRetain(markup, m, stripe),
    }))

    const utilCurve = [0, 25, 50, 75, 100].map((u) => ({
      u,
      ...subscriptionEconomics({
        priceMicros, allowanceMicros, utilization: u / 100, markup, stripe,
      }),
    }))

    const minViable = minViableRevenueMicros(markup, stripe)

    return { gross, sub, breakeven, packRows, utilCurve, minViable }
    // `stripe` is a fresh object literal every render; its primitive fields
    // (pct, fixedMicros) are already tracked below, so depending on the
    // object itself would recompute this on every render for no reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markup, priceMicros, allowanceMicros, util, stripe.pct, stripe.fixedMicros, packs])

  const underwater = priceMicros > 0 && priceMicros < model.breakeven

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          What that rate earns
        </Typography>
        <Tooltip title="Markup is measured against cost; margin against revenue. A 30% markup is a 23.1% margin — they are not the same number.">
          <InfoOutlined sx={{ fontSize: 13, color: tokens.text.muted }} />
        </Tooltip>
      </Box>
      <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 2, lineHeight: 1.6 }}>
        Using your live markup of <strong>{markupPct}%</strong> and{' '}
        <strong>{usd(allowanceMicros)}</strong> of included credit. Changing anything
        here models it — nothing is saved.
      </Typography>

      {/* ── Headline ── */}
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: 2.5 }}>
        <Stat
          label="Gross margin"
          value={pct(model.gross)}
          color={marginColor(model.gross)}
          hint="Before Stripe. This is what a markup really buys you."
        />
        <Stat
          label="Sub. net margin"
          value={pct(model.sub.netMargin)}
          color={marginColor(model.sub.netMargin)}
          hint="At the price and utilisation set below, after Stripe."
        />
        <Stat
          label="Breakeven price"
          value={usd(model.breakeven)}
          color={underwater ? C.danger : tokens.text.primary}
          hint="Monthly price at which a subscriber who uses the whole allowance earns nothing."
        />
        <Stat
          label={`Kept on a ${usd(model.packRows[0]?.micros ?? 0)} pack`}
          value={pct(model.packRows[0]?.retained ?? 0)}
          color={marginColor(model.packRows[0]?.retained ?? 0)}
          hint={`You bill cost + ${markupPct}% exactly. Stripe then takes its cut off the revenue, so this is what actually lands — measured against cost, like your rate.`}
        />
      </Box>

      {underwater && (
        <Box sx={{
          display: 'flex', gap: 1.25, alignItems: 'flex-start',
          p: 1.75, mb: 2.5, borderRadius: '10px',
          bgcolor: alpha(C.danger, 0.08), border: `1px solid ${alpha(C.danger, 0.25)}`,
        }}>
          <WarningAmberRounded sx={{ fontSize: 18, color: C.danger, mt: 0.1 }} />
          <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary, lineHeight: 1.6 }}>
            <strong style={{ color: tokens.text.primary }}>Below breakeven.</strong>{' '}
            At {usd(priceMicros)} a subscriber who uses their whole allowance costs
            you {usd(-model.sub.netMicros)} a month. Heavy users are exactly who an
            unlimited plan attracts, so this is not a rare case.
          </Typography>
        </Box>
      )}

      {/* ── Inputs ── */}
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 1 }}>
        <TextField
          label="Monthly price" value={price} onChange={(e) => setPrice(e.target.value)}
          size="small" sx={{ width: 150 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
        />
        <TextField
          label="Stripe rate" value={stripePct} onChange={(e) => setStripePct(e.target.value)}
          size="small" sx={{ width: 135 }}
          InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
          helperText="4.4 for international"
        />
        <TextField
          label="Stripe fixed" value={stripeFixed} onChange={(e) => setStripeFixed(e.target.value)}
          size="small" sx={{ width: 135 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
        />
      </Box>

      <Box sx={{ maxWidth: 420, mb: 3 }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.secondary, mb: -0.5 }}>
          Allowance used: {util}%
        </Typography>
        <Slider
          value={util} onChange={(_, v) => setUtil(v)}
          min={0} max={100} step={5}
          sx={{ color: C.accent, '& .MuiSlider-thumb': { width: 14, height: 14 } }}
        />
      </Box>

      {/* ── Subscription across utilisation ── */}
      <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1.25, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Subscription at {usd(priceMicros)}/month
      </Typography>

      <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.default}`, overflow: 'auto', mb: 3 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={C.head}>Allowance used</TableCell>
              <TableCell sx={C.head} align="right">AI cost</TableCell>
              <TableCell sx={C.head} align="right">Stripe</TableCell>
              <TableCell sx={C.head} align="right">Net</TableCell>
              <TableCell sx={C.head} align="right">Margin</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {model.utilCurve.map((r) => (
              <TableRow key={r.u} hover selected={r.u === util}>
                <TableCell sx={{ ...C.cell, color: tokens.text.primary }}>
                  {r.u}%
                  {r.u === 100 && (
                    <Chip label="heavy user" size="small" sx={{
                      ml: 1, height: 17, fontSize: '0.6rem', border: 'none',
                      bgcolor: tokens.bg.overlay, color: tokens.text.muted,
                    }} />
                  )}
                </TableCell>
                <TableCell sx={C.cell} align="right">{usd(r.costMicros)}</TableCell>
                <TableCell sx={C.cell} align="right">{usd(r.stripeMicros)}</TableCell>
                <TableCell sx={{ ...C.cell, color: r.netMicros < 0 ? C.danger : tokens.text.primary }} align="right">
                  {usd(r.netMicros)}
                </TableCell>
                <TableCell sx={{ ...C.cell, color: marginColor(r.netMargin), fontWeight: 600 }} align="right">
                  {pct(r.netMargin)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>

      {/* ── Credit packs ── */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.25 }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Credit packs
        </Typography>
        <Tooltip title="The engine bills cost + your markup exactly. 'Kept' is what survives Stripe — the fee comes off revenue and 30c of it is fixed, so smaller packs keep less of your rate.">
          <InfoOutlined sx={{ fontSize: 13, color: tokens.text.muted }} />
        </Tooltip>
      </Box>

      <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.default}`, overflow: 'auto', mb: 1.5 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={C.head}>Pack</TableCell>
              <TableCell sx={C.head} align="right">AI cost</TableCell>
              <TableCell sx={C.head} align="right">Stripe</TableCell>
              <TableCell sx={C.head} align="right">Net</TableCell>
              <TableCell sx={C.head} align="right">Kept vs {markupPct}%</TableCell>
              <TableCell sx={C.head} align="right">Set to keep {markupPct}%</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {model.packRows.map((r) => (
              <TableRow key={r.micros} hover>
                <TableCell sx={{ ...C.cell, color: tokens.text.primary }}>{usd(r.micros)}</TableCell>
                <TableCell sx={C.cell} align="right">{usd(r.costMicros)}</TableCell>
                <TableCell sx={C.cell} align="right">{usd(r.stripeMicros)}</TableCell>
                <TableCell sx={{ ...C.cell, color: r.netMicros < 0 ? C.danger : tokens.text.primary }} align="right">
                  {usd(r.netMicros)}
                </TableCell>
                <TableCell
                  sx={{ ...C.cell, fontWeight: 600, color: r.retained < 0 ? C.danger : marginColor(r.retained) }}
                  align="right"
                >
                  {pct(r.retained)}
                </TableCell>
                <TableCell sx={{ ...C.cell, color: C.accent }} align="right">
                  {Number.isFinite(r.toRetain) ? pct(r.toRetain) : '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>

      <Typography sx={{ fontSize: '0.74rem', color: tokens.text.muted, lineHeight: 1.7 }}>
        The engine bills <strong>cost + {markupPct}%</strong> on every call, exactly —
        that part never varies. <strong>Kept</strong> is what&apos;s left after Stripe,
        still expressed against cost so it compares directly with your rate. The last
        column is the markup to set if you want to retain a true {markupPct}% on a pack
        that size. A pack under{' '}
        <strong>{Number.isFinite(model.minViable) ? usd(model.minViable) : '—'}</strong>{' '}
        loses money outright at this rate.
      </Typography>
    </Box>
  )
}
