// src/pages/Admin/PricingTab.jsx
//
// The margin controls. Everything here is your cost basis and your markup —
// it reaches the database only through the admin edge function, which
// re-checks is_admin() server-side on every call.

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box, Typography, TextField, Button, Table, TableBody, TableCell,
  TableHead, TableRow, CircularProgress, InputAdornment, Divider, alpha, Tooltip,
} from '@mui/material'
import { SaveRounded, InfoOutlined } from '@mui/icons-material'
import { invokeFunction } from '@/lib/functions'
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
import { toast } from '@/components/common/WiseToaster'
import { microsToDollars, dollarsToMicros, formatMicros } from '@/lib/plans'
import MarginCalculator from './MarginCalculator'


async function adminCall(action, args = {}) {
  return invokeFunction('admin', { action, ...args })
}

// micros-per-MTok <-> dollars-per-MTok
const toDollarsPerMtok = (micros) => (Number(micros ?? 0) / 1_000_000).toFixed(2)
const toMicrosPerMtok  = (dollars) => Math.round(Number(dollars) * 1_000_000)


// ─── Model price row ──────────────────────────────────────────────────────────
function ModelPriceRow({ price, onSave, saving }) {
  const [input, setInput]   = useState(toDollarsPerMtok(price.input_micros_per_mtok))
  const [output, setOutput] = useState(toDollarsPerMtok(price.output_micros_per_mtok))

  const dirty =
    toMicrosPerMtok(input)  !== Number(price.input_micros_per_mtok) ||
    toMicrosPerMtok(output) !== Number(price.output_micros_per_mtok)

  return (
    <TableRow hover>
      <TableCell sx={{ ...C.cell, color: tokens.text.primary }}>
        {price.display_name || price.model}
        <Typography sx={{ fontSize: '0.7rem', color: tokens.text.muted }}>
          {price.model}
        </Typography>
      </TableCell>
      <TableCell sx={C.cell}>
        <TextField
          value={input} onChange={(e) => setInput(e.target.value)}
          size="small" sx={{ width: 110 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
        />
      </TableCell>
      <TableCell sx={C.cell}>
        <TextField
          value={output} onChange={(e) => setOutput(e.target.value)}
          size="small" sx={{ width: 110 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
        />
      </TableCell>
      <TableCell sx={C.cell}>
        <Button
          size="small" variant={dirty ? 'contained' : 'outlined'}
          disabled={!dirty || saving}
          onClick={() => onSave({
            model: price.model,
            input_micros_per_mtok:  toMicrosPerMtok(input),
            output_micros_per_mtok: toMicrosPerMtok(output),
          })}
          sx={{ fontSize: '0.75rem', borderRadius: '8px' }}
        >
          Save
        </Button>
      </TableCell>
    </TableRow>
  )
}

// ─── Tab ──────────────────────────────────────────────────────────────────────
export default function PricingTab() {
  const qc = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['admin_billing_settings'],
    queryFn: () => adminCall('get_billing_settings'),
    staleTime: 60_000,
  })

  const settings = data?.settings
  const prices   = data?.model_prices ?? []

  const [markup, setMarkup]       = useState('')
  const [cap, setCap]             = useState('')
  const [proAllow, setProAllow]   = useState('')
  const [unlAllow, setUnlAllow]   = useState('')

  useEffect(() => {
    if (!settings) return
    setMarkup(String(settings.markup_pct ?? ''))
    setCap(String(microsToDollars(settings.default_spend_cap_micros)))
    setProAllow(String(microsToDollars(settings.pro_allowance_micros)))
    setUnlAllow(String(microsToDollars(settings.unlimited_allowance_micros)))
  }, [settings])

  const saveSettings = useMutation({
    mutationFn: (patch) => adminCall('set_billing_settings', patch),
    onSuccess: () => {
      toast.success('Billing settings saved.')
      qc.invalidateQueries({ queryKey: ['admin_billing_settings'] })
    },
    onError: (err) => toast.error(err.message),
  })

  const savePrice = useMutation({
    mutationFn: (row) => adminCall('set_model_price', row),
    onSuccess: () => {
      toast.success('Model price updated.')
      qc.invalidateQueries({ queryKey: ['admin_billing_settings'] })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isLoading) {
    return <Box sx={{ py: 5, textAlign: 'center' }}><CircularProgress size={22} /></Box>
  }

  const markupNum = Number(markup)
  const markupValid = Number.isFinite(markupNum) && markupNum >= 0

  // Worked example so the markup is not an abstract number: a typical WISE turn.
  const opus = prices.find((p) => p.model?.includes('opus')) ?? prices[0]
  const exampleCost = opus
    ? Math.round(15000 * Number(opus.input_micros_per_mtok) / 1e6)
      + Math.round(1000 * Number(opus.output_micros_per_mtok) / 1e6)
    : 0
  const exampleBilled = markupValid ? Math.ceil(exampleCost * (1 + markupNum / 100)) : 0

  return (
    <Box>
      {/* ── Markup ── */}
      <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 1.5 }}>
        Billing rate
      </Typography>

      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'flex-start', mb: 2 }}>
        <TextField
          label="Markup over cost" value={markup} onChange={(e) => setMarkup(e.target.value)}
          size="small" sx={{ width: 190 }}
          error={!!markup && !markupValid}
          InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
          helperText="Applies to every account without its own rate"
        />
        <TextField
          label="Default spending limit" value={cap} onChange={(e) => setCap(e.target.value)}
          size="small" sx={{ width: 190 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
          helperText="Per month, per account. Users can raise theirs."
        />
        <Button
          variant="contained" startIcon={<SaveRounded sx={{ fontSize: 16 }} />}
          disabled={!markupValid || saveSettings.isPending}
          onClick={() => saveSettings.mutate({
            markup_pct: markupNum,
            default_spend_cap_micros: dollarsToMicros(cap),
          })}
          sx={{ borderRadius: '10px', mt: 0.4 }}
        >
          Save
        </Button>
      </Box>

      {opus && markupValid && (
        <Box sx={{
          p: 1.75, mb: 3, borderRadius: '10px',
          bgcolor: alpha(C.accent, 0.06), border: `1px solid ${alpha(C.accent, 0.2)}`,
        }}>
          <Typography sx={{ fontSize: '0.78rem', color: tokens.text.secondary, lineHeight: 1.7 }}>
            A typical WISE turn (15k in, 1k out on {opus.display_name || opus.model}) costs
            you <strong>{formatMicros(exampleCost, { precise: true })}</strong> and bills
            at <strong>{formatMicros(exampleBilled, { precise: true })}</strong> — margin of{' '}
            <strong>{formatMicros(exampleBilled - exampleCost, { precise: true })}</strong>.
          </Typography>
        </Box>
      )}

      {/* ── Included credit ── */}
      <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 1.5 }}>
        Included credit each month
      </Typography>

      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'flex-start', mb: 1 }}>
        <TextField
          label="Pro" value={proAllow} onChange={(e) => setProAllow(e.target.value)}
          size="small" sx={{ width: 160 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
        />
        <TextField
          label="Pro Unlimited" value={unlAllow} onChange={(e) => setUnlAllow(e.target.value)}
          size="small" sx={{ width: 160 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
          helperText={
            Number(unlAllow) >= Number(proAllow) * 2
              ? 'At least 2× Pro ✓'
              : 'Below 2× Pro — the pitch says double'
          }
        />
        <Button
          variant="contained" startIcon={<SaveRounded sx={{ fontSize: 16 }} />}
          disabled={saveSettings.isPending}
          onClick={() => saveSettings.mutate({
            pro_allowance_micros: dollarsToMicros(proAllow),
            unlimited_allowance_micros: dollarsToMicros(unlAllow),
          })}
          sx={{ borderRadius: '10px', mt: 0.4 }}
        >
          Save
        </Button>
      </Box>

      <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mb: 3, lineHeight: 1.6 }}>
        This is billed value, not cost. At a {markupValid ? markupNum : 30}% markup,{' '}
        {formatMicros(dollarsToMicros(unlAllow || 0))} of credit is about{' '}
        {formatMicros(Math.round(dollarsToMicros(unlAllow || 0) / (1 + (markupValid ? markupNum : 30) / 100)))} of
        Anthropic spend.
      </Typography>

      <Divider sx={{ my: 3, borderColor: tokens.border.default }} />

      {/* ── Model cost ── */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.5 }}>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          What Anthropic charges us
        </Typography>
        <Tooltip title="Per million tokens. Update these when Anthropic changes a price — no deploy needed. An unpriced model is charged at the most expensive row, never free.">
          <InfoOutlined sx={{ fontSize: 13, color: tokens.text.muted }} />
        </Tooltip>
      </Box>

      <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.default}`, overflow: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={C.head}>Model</TableCell>
              <TableCell sx={C.head}>Input / MTok</TableCell>
              <TableCell sx={C.head}>Output / MTok</TableCell>
              <TableCell sx={C.head} />
            </TableRow>
          </TableHead>
          <TableBody>
            {prices.map((p) => (
              <ModelPriceRow
                key={p.model} price={p}
                saving={savePrice.isPending}
                onSave={(row) => savePrice.mutate(row)}
              />
            ))}
            {prices.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} sx={{ ...C.cell, textAlign: 'center', py: 4 }}>
                  No model prices set — every call will bill at the conservative fallback.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Box>

      <Divider sx={{ my: 3, borderColor: tokens.border.default }} />

      {/* ── What it earns ── */}
      <MarginCalculator
        markupPct={markupValid ? markupNum : Number(settings?.markup_pct ?? 30)}
        allowanceDollars={Number(unlAllow) || microsToDollars(settings?.unlimited_allowance_micros)}
        packs={data?.credit_packs ?? []}
      />
    </Box>
  )
}
