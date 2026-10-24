// src/pages/Admin/ModelsTab.jsx
//
// Which models exist, which provider each runs on, what each one costs us, and
// what it bills the customer.
//
// This is phase 1: one model per surface, chosen by hand. There is no router
// yet, and the tab says so — the point of choosing by hand first is to find out
// what a cheaper model actually does to your answers before anything starts
// choosing for you.

import { useState, useEffect, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box, Typography, Paper, Stack, Chip, Switch, Select, MenuItem, Button,
  Table, TableBody, TableCell, TableHead, TableRow, Tooltip, alpha,
  CircularProgress, FormControlLabel, TextField, InputAdornment, Divider,
} from '@mui/material'
import {
  WarningAmberRounded, CheckCircleRounded, InfoOutlined, PlayArrowRounded,
} from '@mui/icons-material'
import { invokeFunction } from '@/lib/functions'
import ProviderForm from './ProviderForm'
import ModelForm from './ModelForm'
import FallbackChain from './FallbackChain'
import { tokens } from '@/theme'
import { toast } from '@/lib/toast'
import { formatMicros } from '@/lib/plans'
import { pct, usd } from '@/lib/margin'
import {
  parsePercent, previewTurn, priceChange, isDirty, parseMultipliers,
  REASON_TEXT, TIERS, toFraction, MAX_MARKUP_PCT,
} from '@/lib/pricingControls'

const TIER_LABEL = {
  frontier: 'Frontier',
  standard: 'Standard',
  fast: 'Fast',
}

// What the view's `status` column means, in the order it matters to someone
// looking at a broken app.
const STATUS = {
  retired: {
    label: 'Retired',
    tone: 'warn',
    help: 'The provider has switched this model off. It cannot be used again.',
  },
  unavailable: {
    label: 'Not answering',
    tone: 'warn',
    help: 'A real call to this model failed with "no such model". It was taken out of service automatically.',
  },
  unverified: {
    label: 'Unverified',
    tone: 'muted',
    help: 'Check its price against the provider’s list before switching it on.',
  },
  provider_off: {
    label: 'Provider off',
    tone: 'muted',
    help: 'Its provider is disabled.',
  },
  live: { label: 'Live', tone: 'good', help: 'In service.' },
  off: { label: 'Off', tone: 'muted', help: 'Not in service.' },
}

const TIER_HELP = {
  frontier: 'Planning, goal-setting, anything the user will act on.',
  standard: 'Ordinary questions and summaries.',
  fast: 'Short factual answers and classification.',
}

// Tokens are read at render time rather than captured at module scope — a
// captured value freezes the palette at import and never follows a theme change.
const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get good() { return tokens.status.success },
  get warn() { return tokens.status.warning },
}

// Functions, not constants: an object literal built at module scope would read
// C.border once, at import, and freeze the table's borders to whichever theme
// happened to be active then — the very thing the getters above avoid.
const cell = () => ({ fontSize: '0.8rem', borderColor: C.border })
const num = () => ({ ...cell(), fontVariantNumeric: 'tabular-nums', textAlign: 'right' })

/**
 * Margin on the view's example turn, as a FRACTION of what we charge — pct()
 * and marginFromMarkup() both work in fractions, and billing_settings stores
 * markup as a percentage. Mixing the two renders 3000%.
 */
function marginFraction(row) {
  const billed = Number(row.example_billed_micros ?? 0)
  const cost = Number(row.example_cost_micros ?? 0)
  if (!billed) return null
  return (billed - cost) / billed
}

function toneColour(tone) {
  if (tone === 'good') return C.good
  if (tone === 'warn') return C.warn
  return C.muted
}

export default function ModelsTab() {
  const qc = useQueryClient()
  const [saving, setSaving] = useState(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'models'],
    queryFn: () => invokeFunction('admin', { action: 'list_models' }),
  })

  const mutate = useMutation({
    mutationFn: (body) => invokeFunction('admin', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'models'] }),
    onError: (e) => toast.error(e.message || 'That did not save.'),
    onSettled: () => setSaving(null),
  })

  const run = (key, body) => { setSaving(key); mutate.mutate(body) }

  // For the add forms, which need to know whether it worked.
  const submitAdmin = async (body) => {
    await invokeFunction('admin', body)
    await qc.invalidateQueries({ queryKey: ['admin', 'models'] })
  }

  // Test results, by model. Kept in state rather than in the query cache:
  // they are an observation of a moment, not part of the model's record.
  const [tested, setTested] = useState({})

  const testModel = async (model) => {
    setSaving(`t:${model}`)
    setTested((t) => ({ ...t, [model]: { pending: true } }))
    try {
      const res = await invokeFunction('admin', { action: 'test_model', model })
      setTested((t) => ({ ...t, [model]: res }))
      if (res.ok) {
        toast.success(`${model} answered in ${res.ms}ms`)
      } else if (res.quarantined) {
        toast.error(`${model} no longer exists — taken out of service`)
      } else {
        toast.error(`${model}: ${res.message || res.reason}`)
      }
      // A test can change active/unavailable state, so re-read the registry.
      qc.invalidateQueries({ queryKey: ['admin', 'models'] })
    } catch (e) {
      setTested((t) => ({ ...t, [model]: { ok: false, message: e.message } }))
      toast.error(e.message)
    } finally {
      setSaving(null)
    }
  }

  if (isLoading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={24} /></Box>
  }
  if (error) {
    return <Typography sx={{ color: C.warn, fontSize: '0.85rem' }}>{error.message}</Typography>
  }

  const models = data?.models ?? []
  const providers = data?.providers ?? []
  const settings = data?.settings ?? {}
  const fallbacks = data?.fallbacks ?? { chat: [], agent: [] }

  // Only a model that can actually serve a surface belongs in the picker.
  const selectable = models.filter(
    (m) => m.status === 'live' && m.supports_tools !== false,
  )

  return (
    <Stack spacing={3}>

      {/* ── Providers ──────────────────────────────────────────────────── */}
      <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
        <Typography sx={{ fontSize: '0.95rem', color: C.primary, mb: 0.5 }}>Providers</Typography>
        <Typography sx={{ fontSize: '0.8rem', color: C.muted, mb: 2, lineHeight: 1.6 }}>
          A provider needs its API key set as a Supabase function secret before it
          can be switched on. The key is never stored in the database — only the
          name of the secret to read. Add any provider that speaks one of the
          supported formats.
        </Typography>

        <Stack spacing={1.25}>
          {providers.map((p) => (
            <Stack
              key={p.id}
              direction="row"
              alignItems="center"
              spacing={1.5}
              sx={{
                p: 1.25,
                border: `1px solid ${C.border}`,
                borderRadius: 1,
                background: p.enabled ? alpha(C.accent, 0.04) : 'transparent',
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: '0.85rem', color: C.primary }}>
                  {p.display_name}
                </Typography>
                <Typography sx={{ fontSize: '0.74rem', color: C.muted }}>
                  {p.adapter} · {p.secret_name}{p.custom ? ' · custom' : ''}
                </Typography>
              </Box>

              {p.custom && (
                <Button
                  size="small"
                  disabled={saving === `d:${p.id}`}
                  onClick={() => run(`d:${p.id}`, { action: 'delete_provider', id: p.id })}
                  sx={{ fontSize: '0.74rem', textTransform: 'none', color: C.muted, minWidth: 0 }}
                >
                  Remove
                </Button>
              )}

              {p.key_present ? (
                <Tooltip title="The function secret is set">
                  <CheckCircleRounded sx={{ fontSize: 17, color: C.good }} />
                </Tooltip>
              ) : (
                <Tooltip title={`${p.secret_name} is not set — this provider cannot be enabled yet`}>
                  <WarningAmberRounded sx={{ fontSize: 17, color: C.warn }} />
                </Tooltip>
              )}

              <Switch
                size="small"
                checked={Boolean(p.enabled)}
                disabled={saving === `p:${p.id}` || (!p.enabled && !p.key_present)}
                onChange={(e) => run(`p:${p.id}`, {
                  action: 'set_provider', id: p.id, enabled: e.target.checked,
                })}
              />
            </Stack>
          ))}
        </Stack>

        <ProviderForm adapters={data?.adapters} onSubmit={submitAdmin} />
      </Paper>

      {/* ── Which model runs what ──────────────────────────────────────── */}
      <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
        <Typography sx={{ fontSize: '0.95rem', color: C.primary, mb: 0.5 }}>
          Model per surface
        </Typography>
        <Typography sx={{ fontSize: '0.8rem', color: C.muted, mb: 2, lineHeight: 1.6 }}>
          Chosen by hand, one each. Leave a surface on its plan default and it
          behaves exactly as it does today. Both surfaces need tool calling, so
          models without it are not offered. If the chosen model cannot answer —
          a rejected key, an empty balance, an outage — the surface tries the
          fallbacks below it in order, then the plan’s Claude model.
        </Typography>

        <Stack spacing={2.5}>
          {[
            ['chat', 'Chat', settings.chat_model],
            ['agent', 'Agents', settings.agent_model],
          ].map(([surface, label, current]) => (
            <Box key={surface}>
              <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>
                <Typography sx={{ fontSize: '0.85rem', color: C.secondary, width: 70 }}>
                  {label}
                </Typography>
                <Select
                  size="small"
                  value={current ?? ''}
                  displayEmpty
                  disabled={saving === `s:${surface}`}
                  onChange={(e) => run(`s:${surface}`, {
                    action: 'set_surface_model',
                    surface,
                    model: e.target.value || null,
                  })}
                  sx={{ minWidth: 280, fontSize: '0.83rem' }}
                >
                  <MenuItem value="" sx={{ fontSize: '0.83rem' }}>
                    Plan default (Claude)
                  </MenuItem>
                  {selectable.map((m) => (
                    <MenuItem key={m.model} value={m.model} sx={{ fontSize: '0.83rem' }}>
                      {m.display_name || m.model}
                    </MenuItem>
                  ))}
                </Select>
              </Stack>

              <FallbackChain
                chain={fallbacks[surface] ?? []}
                primary={current}
                options={selectable}
                busy={saving === `f:${surface}`}
                onChange={(next) => run(`f:${surface}`, {
                  action: 'set_surface_fallbacks', surface, models: next,
                })}
              />
            </Box>
          ))}
        </Stack>
      </Paper>

      {/* ── Billing mode ───────────────────────────────────────────────── */}
      <PricingCard
        settings={settings}
        models={models}
        saving={saving}
        onRun={run}
      />

      {/* ── The registry ───────────────────────────────────────────────── */}
      <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
          <Typography sx={{ fontSize: '0.95rem', color: C.primary }}>Models</Typography>
          <Tooltip title="Cost is what the provider charges us. Bills is what the customer pays. Both are per million tokens, input / output.">
            <InfoOutlined sx={{ fontSize: 15, color: C.muted }} />
          </Tooltip>
        </Stack>

        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Model', 'Provider', 'Tier', 'Costs us', 'Bills', 'Margin', 'Status', ''].map((h) => (
                  <TableCell
                    key={h}
                    sx={{ fontSize: '0.72rem', color: C.muted, borderColor: C.border,
                          textAlign: ['Costs us', 'Bills', 'Margin'].includes(h) ? 'right' : 'left' }}
                  >
                    {h}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {models.map((m) => {
                const mp = marginFraction(m)
                const st = STATUS[m.status] ?? STATUS.off
                const t = tested[m.model]
                // Retired is permanent: the provider has switched it off, and
                // no amount of toggling brings it back.
                const dead = m.status === 'retired'
                return (
                  <TableRow key={m.model} hover>
                    <TableCell sx={{ ...cell(), color: C.primary }}>
                      {m.display_name || m.model}
                      <Typography sx={{ fontSize: '0.71rem', color: C.muted }}>
                        {m.model}
                      </Typography>
                    </TableCell>

                    <TableCell sx={{ ...cell(), color: C.secondary }}>
                      {m.provider_name || '—'}
                      {m.provider_id && !m.provider_enabled && (
                        <Typography sx={{ fontSize: '0.71rem', color: C.warn }}>off</Typography>
                      )}
                    </TableCell>

                    <TableCell sx={{ ...cell(), color: C.secondary }}>
                      <Tooltip title={TIER_HELP[m.quality_tier] ?? ''}>
                        <Chip
                          size="small"
                          label={TIER_LABEL[m.quality_tier] ?? m.quality_tier}
                          sx={{ height: 20, fontSize: '0.7rem',
                                background: alpha(C.accent, 0.1), color: C.accent }}
                        />
                      </Tooltip>
                    </TableCell>

                    <TableCell sx={{ ...num(), color: C.secondary }}>
                      {formatMicros(m.input_micros_per_mtok)} / {formatMicros(m.output_micros_per_mtok)}
                      {m.long_context_threshold && (
                        // A model whose price changes partway through deserves
                        // to say so where models are chosen, not only in a
                        // migration comment.
                        <Tooltip
                          title={
                            `Above ${Number(m.long_context_threshold).toLocaleString()} input tokens the ` +
                            `whole request reprices to ${formatMicros(m.long_input_micros_per_mtok)} / ` +
                            `${formatMicros(m.long_output_micros_per_mtok)} — not just the excess.`
                          }
                        >
                          <Typography sx={{ fontSize: '0.68rem', color: C.warn }}>
                            {formatMicros(m.long_input_micros_per_mtok)} /{' '}
                            {formatMicros(m.long_output_micros_per_mtok)} over{' '}
                            {Math.round(Number(m.long_context_threshold) / 1000)}K
                          </Typography>
                        </Tooltip>
                      )}
                    </TableCell>

                    <TableCell sx={{ ...num(), color: C.primary }}>
                      {formatMicros(m.bill_input_micros_per_mtok)} / {formatMicros(m.bill_output_micros_per_mtok)}
                      <Typography sx={{ fontSize: '0.68rem', color: C.muted }}>
                        {m.bill_rate_source}
                      </Typography>
                    </TableCell>

                    <TableCell sx={{ ...num(), color: mp != null && mp > 0 ? C.good : C.warn }}>
                      {mp == null ? '—' : pct(mp)}
                    </TableCell>

                    <TableCell sx={{ ...cell() }}>
                      <Stack direction="row" alignItems="center" spacing={0.75}>
                        <Tooltip title={st.help + (m.last_error ? ` — ${m.last_error}` : '')}>
                          <Chip
                            size="small"
                            label={st.label}
                            sx={{
                              height: 20, fontSize: '0.7rem',
                              background: alpha(toneColour(st.tone), 0.12),
                              color: toneColour(st.tone),
                            }}
                          />
                        </Tooltip>
                        <Tooltip
                          title={
                            dead
                              ? 'This model is gone for good and cannot be switched back on'
                              : !m.price_verified
                                ? 'Check its price against the provider’s list first'
                                : !m.provider_enabled
                                  ? 'Its provider is switched off'
                                  : m.active ? 'In service' : 'Not in service'
                          }
                        >
                          <span>
                            <Switch
                              size="small"
                              checked={Boolean(m.active)}
                              disabled={
                                saving === `m:${m.model}` ||
                                (!m.active && (dead || !m.price_verified || !m.provider_enabled))
                              }
                              onChange={(e) => run(`m:${m.model}`, {
                                action: 'set_model_price',
                                model: m.model,
                                active: e.target.checked,
                              })}
                            />
                          </span>
                        </Tooltip>
                      </Stack>
                    </TableCell>

                    <TableCell sx={{ ...cell() }}>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <Button
                          size="small"
                          variant="text"
                          startIcon={<PlayArrowRounded sx={{ fontSize: 15 }} />}
                          disabled={saving === `t:${m.model}` || dead}
                          onClick={() => testModel(m.model)}
                          sx={{ fontSize: '0.75rem', textTransform: 'none', color: C.secondary,
                                minWidth: 0, whiteSpace: 'nowrap' }}
                        >
                          {t?.pending ? 'Testing…' : 'Test'}
                        </Button>
                        {t && !t.pending && (
                          <Tooltip title={t.ok ? `“${t.reply}”` : (t.message || t.reason || '')}>
                            <Typography sx={{ fontSize: '0.72rem',
                                              color: t.ok ? C.good : C.warn }}>
                              {t.ok ? `ok · ${t.ms}ms` : 'failed'}
                            </Typography>
                          </Tooltip>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Box>

        <ModelForm providers={providers} onSubmit={submitAdmin} />

        <Typography sx={{ fontSize: '0.78rem', color: C.muted, mt: 2, lineHeight: 1.6 }}>
          Margin is calculated on a representative turn of 15,000 input and 1,000
          output tokens. A model cannot be switched on until its cost has been
          checked against the provider’s own price list — an unverified cost makes
          every number in this column a guess.
        </Typography>
        <Typography sx={{ fontSize: '0.78rem', color: C.muted, mt: 1.25, lineHeight: 1.6 }}>
          Some models charge a higher rate once a request passes a context
          threshold, and the higher rate applies to the <em>whole</em> request
          rather than to the excess. Those are shown in amber above. Billing
          follows the real cost either side of the line, so your margin does not
          move.
        </Typography>
        <Typography sx={{ fontSize: '0.78rem', color: C.muted, mt: 1.25, lineHeight: 1.6 }}>
          <strong>Test</strong> makes a real call. It is the only thing that proves
          a model works — a row in this table does not. If a model turns out to be
          gone, it is taken out of service straight away and chat moves to the next
          working one rather than showing anyone an error.
        </Typography>
      </Paper>
    </Stack>
  )
}


/**
 * The pricing card: the mode, and the percentage that drives it.
 *
 * The markup lives here rather than only in the Pricing tab because this is
 * where you are looking when you decide to change it — you have just seen what
 * each model costs, which is the moment the number means something.
 *
 * It does NOT save as you type. A markup is a price for every customer, and a
 * debounce that fires between the '3' and the '0' of '30' is a real way to
 * bill everybody at 3%. You type, you see exactly what it does, then you press
 * save.
 */
function PricingCard({ settings, models, saving, onRun }) {
  const savedMarkup = Number(settings.markup_pct ?? 30)
  const normalized = settings.billing_mode === 'normalized'

  const [draft, setDraft] = useState(String(savedMarkup))
  const [mult, setMult] = useState({ frontier: '1', standard: '0.45', fast: '0.2' })

  // Follow the server when it changes under us — another admin, another tab,
  // or our own save coming back.
  useEffect(() => { setDraft(String(savedMarkup)) }, [savedMarkup])
  useEffect(() => {
    const t = settings.tier_multipliers
    if (t) {
      setMult({
        frontier: String(t.frontier ?? 1),
        standard: String(t.standard ?? 0.45),
        fast: String(t.fast ?? 0.2),
      })
    }
  }, [settings.tier_multipliers])

  const parsed = parsePercent(draft)
  const dirty = isDirty(draft, savedMarkup)

  // The preview uses the model chat is actually running, so the numbers are
  // this install's numbers rather than a worked example from a manual.
  const previewModel = useMemo(() => {
    const live = models.filter((m) => m.status === 'live')
    return live.find((m) => m.model === settings.chat_model)
      ?? live.find((m) => m.quality_tier === 'frontier')
      ?? live[0]
      ?? null
  }, [models, settings.chat_model])

  const turnCost = Number(previewModel?.example_cost_micros ?? 100000)
  const preview = previewTurn(turnCost, draft)
  const change = dirty ? priceChange(savedMarkup, draft) : null

  const multParsed = parseMultipliers(mult)
  const multDirty = multParsed.valid && JSON.stringify(multParsed.values) !==
    JSON.stringify({
      frontier: Number(settings.tier_multipliers?.frontier ?? 1),
      standard: Number(settings.tier_multipliers?.standard ?? 0.45),
      fast: Number(settings.tier_multipliers?.fast ?? 0.2),
    })

  const save = () => {
    if (!dirty) return
    onRun('markup', { action: 'set_billing_settings', markup_pct: parsed.value })
  }

  return (
    <Paper sx={{ p: 2.5, background: 'transparent', border: `1px solid ${C.border}` }}>
      <Typography sx={{ fontSize: '0.95rem', color: C.primary, mb: 0.5 }}>
        How credits are priced
      </Typography>

      <FormControlLabel
        sx={{ mt: 1 }}
        control={
          <Switch
            size="small"
            checked={normalized}
            disabled={saving === 'mode'}
            onChange={(e) => onRun('mode', {
              action: 'set_billing_mode',
              mode: e.target.checked ? 'normalized' : 'cost_plus',
            })}
          />
        }
        label={
          <Typography sx={{ fontSize: '0.85rem', color: C.primary }}>
            {normalized ? 'Normalised credits' : 'Cost plus a markup'}
          </Typography>
        }
      />

      <Divider sx={{ my: 2, borderColor: C.border }} />

      {/* ── The percentage ──────────────────────────────────────────── */}
      <Stack direction="row" spacing={1.5} alignItems="flex-start" flexWrap="wrap">
        <TextField
          size="small"
          label="Markup over cost"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') setDraft(String(savedMarkup))
            // Arrow keys nudge, which is how you actually hunt for a price.
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const base = parsed.valid ? parsed.value : savedMarkup
              const step = e.shiftKey ? 5 : 1
              const next = Math.max(0, Math.min(MAX_MARKUP_PCT,
                base + (e.key === 'ArrowUp' ? step : -step)))
              setDraft(String(Math.round(next * 100) / 100))
            }
          }}
          onBlur={save}
          error={!parsed.valid && !parsed.empty}
          helperText={
            !parsed.valid
              ? REASON_TEXT[parsed.reason]
              : dirty ? 'Press enter to apply' : 'Applies to every account without an override'
          }
          InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
          sx={{ width: 210, '& input': { fontVariantNumeric: 'tabular-nums' } }}
        />

        {/* Somewhere to start, rather than a blank box. */}
        <Stack direction="row" spacing={0.75} sx={{ pt: 1 }}>
          {[20, 30, 40, 50].map((v) => (
            <Chip
              key={v}
              size="small"
              label={`${v}%`}
              onClick={() => setDraft(String(v))}
              variant={parsed.valid && parsed.value === v ? 'filled' : 'outlined'}
              sx={{
                height: 24, fontSize: '0.72rem', cursor: 'pointer',
                borderColor: C.border,
                color: parsed.valid && parsed.value === v ? C.accent : C.secondary,
                background: parsed.valid && parsed.value === v
                  ? alpha(C.accent, 0.12) : 'transparent',
              }}
            />
          ))}
        </Stack>

        <Button
          size="small"
          variant="outlined"
          disabled={!dirty || saving === 'markup'}
          onClick={save}
          sx={{
            mt: 0.6, textTransform: 'none', fontSize: '0.8rem',
            borderColor: dirty ? C.accent : C.border,
            color: dirty ? C.accent : C.muted,
          }}
        >
          {saving === 'markup' ? 'Saving…' : dirty ? 'Apply' : 'Saved'}
        </Button>
      </Stack>

      {/* ── What that number actually does ──────────────────────────── */}
      {preview && (
        <Box
          sx={{
            mt: 2, p: 1.5, borderRadius: 1,
            border: `1px solid ${dirty ? alpha(C.accent, 0.4) : C.border}`,
            background: dirty ? alpha(C.accent, 0.05) : 'transparent',
          }}
        >
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
            <Stat label="Margin" value={pct(preview.margin)} tone={C.accent}
              help="Markup is against cost; margin is against revenue. A 30% markup is a 23.1% margin." />
            <Stat
              label="A typical turn"
              value={`${usd(preview.cost)} → ${usd(preview.billed)}`}
              help={
                previewModel
                  ? `15,000 in / 1,000 out on ${previewModel.display_name || previewModel.model}`
                  : 'A representative turn'
              }
            />
            <Stat label="You keep" value={usd(preview.profit)} help="Per turn, before Stripe fees." />
            {change !== null && Math.abs(change) > 0.0001 && (
              <Stat
                label={change > 0 ? 'Prices rise by' : 'Prices fall by'}
                value={pct(Math.abs(change))}
                tone={change > 0 ? C.good : C.warn}
                help={
                  'What every metered customer sees on their next turn. ' +
                  `Note this is not the same as the change in the markup itself: ` +
                  `${savedMarkup}% to ${parsed.value}% moves the bill by ${pct(Math.abs(change))}.`
                }
              />
            )}
          </Stack>
        </Box>
      )}

      {/* ── Tier multipliers, only when they do anything ────────────── */}
      {normalized && (
        <Box sx={{ mt: 2.5 }}>
          <Typography sx={{ fontSize: '0.82rem', color: C.primary, mb: 0.5 }}>
            Rate by grade of work
          </Typography>
          <Typography sx={{ fontSize: '0.78rem', color: C.muted, mb: 1.5, lineHeight: 1.6 }}>
            A share of the frontier rate, which is {settings.reference_model} at{' '}
            {pct(toFraction(savedMarkup))}. These are what make the price independent
            of which vendor answered.
          </Typography>

          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            {TIERS.map((tier) => (
              <TextField
                key={tier}
                size="small"
                label={TIER_LABEL[tier]}
                value={mult[tier]}
                onChange={(e) => setMult((m) => ({ ...m, [tier]: e.target.value }))}
                error={Boolean(multParsed.errors[tier])}
                helperText={multParsed.errors[tier] || `×${mult[tier] || '—'}`}
                sx={{ width: 150, '& input': { fontVariantNumeric: 'tabular-nums' } }}
              />
            ))}
            <Button
              size="small"
              variant="outlined"
              disabled={!multParsed.valid || !multDirty || saving === 'mult'}
              onClick={() => onRun('mult', {
                action: 'set_billing_mode',
                mode: 'normalized',
                tier_multipliers: multParsed.values,
              })}
              sx={{
                mt: 0.6, textTransform: 'none', fontSize: '0.8rem',
                borderColor: multDirty ? C.accent : C.border,
                color: multDirty ? C.accent : C.muted,
              }}
            >
              {saving === 'mult' ? 'Saving…' : multDirty ? 'Apply' : 'Saved'}
            </Button>
          </Stack>

          {multParsed.outOfOrder && (
            <Typography sx={{ fontSize: '0.78rem', color: C.warn, mt: 1 }}>
              A cheaper grade of work is priced above a more expensive one. That is
              allowed, but it is usually a typo.
            </Typography>
          )}
        </Box>
      )}

      <Typography sx={{ fontSize: '0.8rem', color: C.muted, mt: 2, lineHeight: 1.65 }}>
        {normalized ? (
          <>
            A turn is priced by the <strong>grade of work</strong>, not by which
            vendor answered it. Moving a surface to a cheaper model then widens
            your margin instead of cutting your price.
          </>
        ) : (
          <>
            Every turn bills at our cost plus the markup. Worth knowing before you
            switch a surface to a cheaper model: under this mode a model that costs
            a fifth as much also <em>bills</em> a fifth as much, so the saving goes
            to the customer and your margin per turn stays flat.
          </>
        )}{' '}
        Accounts with their own rate set in <strong>Pricing</strong> keep it and
        are unaffected by this.
      </Typography>
    </Paper>
  )
}

function Stat({ label, value, help, tone }) {
  return (
    <Tooltip title={help ?? ''}>
      <Box sx={{ minWidth: 110 }}>
        <Typography sx={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          {label}
        </Typography>
        <Typography sx={{ fontSize: '0.98rem', color: tone ?? C.primary, fontVariantNumeric: 'tabular-nums' }}>
          {value}
        </Typography>
      </Box>
    </Tooltip>
  )
}
