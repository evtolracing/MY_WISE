// src/pages/Plans/index.jsx
//
// What the four plans are, and what they cost.
//
// The page this replaces did not exist: pressing Upgrade sent people straight
// to Stripe, where the only thing on screen was a number. Nobody buys a number.
// They buy the thing the number is for, and they can only do that if somebody
// tells them what it is.
//
// So the cards lead with what each tier LETS YOU DO, in sentences. The table
// of limits is underneath for the person who has decided to compare and wants
// to check a specific figure — a different, later question, and one a table is
// actually good at.
//
// Every price comes from Stripe at render time. There is no amount typed into
// this file, and there must never be: a page that says $99 while the card is
// charged $129 is a chargeback, and the person is right.

import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box, Typography, Stack, Button, Chip, ToggleButtonGroup, ToggleButton,
  Table, TableBody, TableCell, TableHead, TableRow, CircularProgress,
  Accordion, AccordionSummary, AccordionDetails, alpha, useMediaQuery, useTheme,
} from '@mui/material'
import {
  CheckRounded, ExpandMoreRounded, ArrowForwardRounded, InfoOutlined,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import {
  PLANS, PLAN_ORDER, PLAN_COPY, PLAN_FEATURES, PLAN_RANK,
} from '@/lib/plans'
import { planPricing, bestAnnualSaving } from '@/lib/pricing'
import { useStripePrices } from '@/hooks/usePrices'
import { useEntitlement, useCheckout } from '@/hooks/useBilling'
import { useMarkPlansSeen } from '@/hooks/useProfile'
import Page from '@/components/layout/Page'

const C = {
  get border() { return tokens.border.default },
  get subtle() { return tokens.border.subtle },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get sage() { return tokens.sage[400] },
  get surface() { return tokens.bg.surface },
}

export default function PlansPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const theme = useTheme()
  const isPhone = useMediaQuery(theme.breakpoints.down('md'))

  // Arriving straight from signup. The only difference is the framing and the
  // way out at the bottom — the plans themselves are identical, because a
  // pricing page that says different things in different places is one nobody
  // trusts twice.
  const welcome = params.get('welcome') === '1'

  const [interval, setInterval] = useState('month')
  const { data: prices, isLoading: pricesLoading, unavailable } = useStripePrices()
  const { plan: currentPlan } = useEntitlement()
  const { startCheckout, openPortal, isStartingCheckout } = useCheckout()
  const markSeen = useMarkPlansSeen()

  const saving = bestAnnualSaving(prices)

  const leave = () => {
    markSeen.mutate()
    navigate('/', { replace: true })
  }

  return (
    <Page maxWidth={1160}>
      {/* ── Heading ───────────────────────────────────────────────────── */}
      <Box sx={{ textAlign: 'center', mb: { xs: 3, md: 4 } }}>
        <Typography sx={{
          fontFamily: '"Instrument Serif", serif',
          fontSize: { xs: '1.7rem', md: '2.3rem' },
          color: C.primary, lineHeight: 1.15, mb: 1.25,
        }}>
          {welcome ? 'Welcome to MY WISE' : 'Plans'}
        </Typography>
        <Typography sx={{
          fontSize: { xs: '0.9rem', md: '1rem' }, color: C.secondary,
          maxWidth: 560, mx: 'auto', lineHeight: 1.75,
        }}>
          {welcome
            ? 'You are on the free plan already — nothing to do, and no card needed. ' +
              'Here is what each plan adds, so you know what is there when you want it.'
            : 'Everything below is the same app. What changes is how much of WISE you get, ' +
              'and how much of the work it can take on.'}
        </Typography>
      </Box>

      {/* ── Monthly / annual ──────────────────────────────────────────── */}
      <Stack direction="row" justifyContent="center" alignItems="center"
             spacing={1.5} sx={{ mb: { xs: 2.5, md: 3.5 } }}>
        <ToggleButtonGroup
          size="small" exclusive value={interval}
          onChange={(_, v) => v && setInterval(v)}
          sx={{
            '& .MuiToggleButton-root': {
              textTransform: 'none', px: 2, py: 0.6, fontSize: '0.85rem',
              border: `1px solid ${C.border}`, color: C.muted,
              '&.Mui-selected': {
                background: alpha(C.accent, 0.12), color: C.accent,
              },
            },
          }}
        >
          <ToggleButton value="month">Monthly</ToggleButton>
          <ToggleButton value="year">Yearly</ToggleButton>
        </ToggleButtonGroup>

        {/* The smallest saving across the plans, not the largest — this badge
            sits next to the toggle, so it reads as a promise about whichever
            plan is picked next. */}
        {saving != null && (
          <Chip
            size="small"
            label={`Save ${saving}%+`}
            sx={{
              height: 22, fontSize: '0.72rem', fontWeight: 600,
              background: alpha(C.sage, 0.15), color: C.sage,
            }}
          />
        )}
      </Stack>

      {unavailable && (
        <Stack direction="row" spacing={1} justifyContent="center"
               alignItems="center" sx={{ mb: 2.5 }}>
          <InfoOutlined sx={{ fontSize: 15, color: C.muted }} />
          <Typography sx={{ fontSize: '0.8rem', color: C.muted }}>
            Prices are not loading just now. Everything each plan includes is still below.
          </Typography>
        </Stack>
      )}

      {/* ── The four ──────────────────────────────────────────────────── */}
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' },
        gap: { xs: 1.5, md: 2 },
        alignItems: 'stretch',
      }}>
        {PLAN_ORDER.map((key) => (
          <PlanCard
            key={key}
            planKey={key}
            interval={interval}
            prices={prices}
            loading={pricesLoading}
            currentPlan={currentPlan}
            busy={isStartingCheckout}
            onChoose={() => {
              if (key === 'free') { leave(); return }
              // Someone already paying who picks a different tier is changing a
              // subscription, not starting one — that belongs in the portal,
              // where proration is handled and they can see what it will cost.
              if (currentPlan !== 'free') { openPortal(); return }
              markSeen.mutate()
              startCheckout({ plan: key, interval })
            }}
            welcome={welcome}
          />
        ))}
      </Box>

      {/* ── The one that is not a rung ─────────────────────────────────── */}
      {/* Below the grid, full width, on purpose. BYOK is not more of what the
          four above sell — it is the same app paid for differently — and
          dropping it into the ladder would invite a comparison that does not
          mean anything. */}
      <Box sx={{ mt: { xs: 1.5, md: 2 } }}>
        <PlanCard
          planKey="byok"
          interval={interval}
          prices={prices}
          loading={pricesLoading}
          currentPlan={currentPlan}
          busy={isStartingCheckout}
          onChoose={() => {
            if (currentPlan !== 'free') { openPortal(); return }
            markSeen.mutate()
            startCheckout({ plan: 'byok', interval })
          }}
          welcome={welcome}
        />
      </Box>

      {/* ── Every limit, for anyone who wants to check one ────────────── */}
      <Box sx={{ mt: { xs: 3, md: 5 } }}>
        {isPhone ? (
          // Collapsed on a phone. Eleven rows by four columns is not readable
          // at 390px, and expanding it is a deliberate act by someone who
          // already knows what they are looking for.
          <Accordion
            disableGutters elevation={0}
            sx={{ background: 'transparent', border: `1px solid ${C.subtle}`,
                  borderRadius: 1.5, '&:before': { display: 'none' } }}
          >
            <AccordionSummary expandIcon={<ExpandMoreRounded />}>
              <Typography sx={{ fontSize: '0.9rem', color: C.primary }}>
                Compare every limit
              </Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ px: 0, overflowX: 'auto' }}>
              <ComparisonTable />
            </AccordionDetails>
          </Accordion>
        ) : (
          <>
            <Typography sx={{
              fontFamily: '"Instrument Serif", serif', fontSize: '1.3rem',
              color: C.primary, mb: 2, textAlign: 'center',
            }}>
              Everything, side by side
            </Typography>
            <ComparisonTable />
          </>
        )}
      </Box>

      {/* ── The way out ───────────────────────────────────────────────── */}
      {welcome && (
        <Box sx={{ textAlign: 'center', mt: { xs: 3.5, md: 5 } }}>
          <Button
            onClick={leave}
            endIcon={<ArrowForwardRounded />}
            sx={{ textTransform: 'none', fontSize: '0.95rem', color: C.accent }}
          >
            Start on Free — you are already on it
          </Button>
          <Typography sx={{ fontSize: '0.8rem', color: C.muted, mt: 1 }}>
            You can change plan whenever you like, from Settings.
          </Typography>
        </Box>
      )}

      <Typography sx={{
        fontSize: '0.78rem', color: C.muted, textAlign: 'center',
        mt: 4, lineHeight: 1.7,
      }}>
        Prices in US dollars, billed through Stripe. Cancel at any time — you keep
        the plan until the end of the period you have paid for.
      </Typography>
    </Page>
  )
}

// ─── One plan ─────────────────────────────────────────────────────────────────

function PlanCard({
  planKey, interval, prices, loading, currentPlan, busy, onChoose, welcome,
}) {
  const meta = PLANS[planKey]
  const copy = PLAN_COPY[planKey]
  const isFree = planKey === 'free'
  const isCurrent = currentPlan === planKey
  const pricing = isFree ? null : planPricing(prices, planKey, interval)

  const isDowngrade = PLAN_RANK[planKey] < PLAN_RANK[currentPlan]
  const featured = Boolean(meta.highlight) && !isCurrent

  return (
    <Box sx={{
      display: 'flex', flexDirection: 'column',
      p: { xs: 2, md: 2.5 },
      borderRadius: 2,
      border: `1px solid ${isCurrent ? alpha(C.sage, 0.5)
                          : featured ? alpha(C.accent, 0.45) : C.border}`,
      background: isCurrent ? alpha(C.sage, 0.04)
                : featured ? alpha(C.accent, 0.035) : 'transparent',
      position: 'relative',
    }}>
      {/* One badge, never two. "Most popular" over the plan someone is already
          on is an advert for what they have already bought. */}
      {(isCurrent || featured) && (
        <Chip
          size="small"
          label={isCurrent ? 'Your plan' : meta.highlight}
          sx={{
            position: 'absolute', top: -10, left: 16, height: 20,
            fontSize: '0.68rem', fontWeight: 600,
            background: isCurrent ? C.sage : C.accent,
            color: '#0B0E13',
          }}
        />
      )}

      <Typography sx={{
        fontFamily: '"Instrument Serif", serif', fontSize: '1.25rem',
        color: C.primary, mt: 0.5,
      }}>
        {meta.name}
      </Typography>
      <Typography sx={{ fontSize: '0.8rem', color: C.muted, mb: 1.5, lineHeight: 1.5 }}>
        {meta.tagline}
      </Typography>

      {/* ── Price ─────────────────────────────────────────────────────── */}
      <Box sx={{ minHeight: 62, mb: 1.5 }}>
        {isFree ? (
          <Stack direction="row" alignItems="baseline" spacing={0.75}>
            <Typography sx={{ fontSize: '1.9rem', color: C.primary, lineHeight: 1 }}>
              Free
            </Typography>
            <Typography sx={{ fontSize: '0.82rem', color: C.muted }}>forever</Typography>
          </Stack>
        ) : loading ? (
          <CircularProgress size={18} sx={{ color: C.muted, mt: 1 }} />
        ) : pricing?.available ? (
          <>
            <Stack direction="row" alignItems="baseline" spacing={0.5}>
              {pricing.headlineApproximate && (
                <Typography sx={{ fontSize: '0.9rem', color: C.muted }}>~</Typography>
              )}
              <Typography sx={{ fontSize: '1.9rem', color: C.primary, lineHeight: 1 }}>
                {pricing.headline}
              </Typography>
              <Typography sx={{ fontSize: '0.82rem', color: C.muted }}>
                {pricing.unit}
              </Typography>
            </Stack>
            {/* What is actually charged, said plainly. Hiding it behind a
                per-month figure is how a pricing page becomes a complaint. */}
            {pricing.billedAs && (
              <Typography sx={{ fontSize: '0.75rem', color: C.muted, mt: 0.4 }}>
                {pricing.billedAs}
              </Typography>
            )}
          </>
        ) : (
          <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 1 }}>
            Pricing unavailable
          </Typography>
        )}
      </Box>

      {/* ── What it is for ────────────────────────────────────────────── */}
      <Typography sx={{ fontSize: '0.85rem', color: C.secondary, lineHeight: 1.7, mb: 1.75 }}>
        {copy.summary}
      </Typography>

      <Stack spacing={0.85} sx={{ mb: 2, flex: 1 }}>
        {copy.points.map((point, i) => (
          <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
            <CheckRounded sx={{ fontSize: 15, color: C.sage, mt: 0.25, flexShrink: 0 }} />
            <Typography sx={{ fontSize: '0.83rem', color: C.secondary, lineHeight: 1.55 }}>
              {point}
            </Typography>
          </Stack>
        ))}

        {/* What it does NOT do. A pricing page that only lists what you get is
            one people stop believing, and the sentence costs nothing. */}
        {copy.catch && (
          <Typography sx={{
            fontSize: '0.78rem', color: C.muted, lineHeight: 1.6,
            pt: 0.75, fontStyle: 'italic',
          }}>
            {copy.catch}
          </Typography>
        )}
      </Stack>

      {/* ── The button ────────────────────────────────────────────────── */}
      <Button
        fullWidth
        variant={featured ? 'contained' : 'outlined'}
        disabled={isCurrent || busy || (!isFree && !loading && !pricing?.available)}
        onClick={onChoose}
        sx={{ textTransform: 'none', borderRadius: '10px', py: 1 }}
      >
        {isCurrent
          ? 'Your plan'
          : isFree
            ? (welcome ? 'Start here' : 'Included')
            : isDowngrade
              ? 'Change plan'
              : currentPlan === 'free'
                ? `Choose ${meta.name}`
                : `Move to ${meta.name}`}
      </Button>
    </Box>
  )
}

// ─── Every limit ──────────────────────────────────────────────────────────────

function ComparisonTable() {
  return (
    <Table size="small" sx={{
      '& td, & th': { borderColor: C.subtle },
      minWidth: 560,
    }}>
      <TableHead>
        <TableRow>
          <TableCell sx={{ color: C.muted, fontSize: '0.75rem' }} />
          {PLAN_ORDER.map((key) => (
            <TableCell key={key} align="center" sx={{
              color: C.primary, fontSize: '0.8rem', fontWeight: 600, whiteSpace: 'nowrap',
            }}>
              {PLANS[key].name}
            </TableCell>
          ))}
        </TableRow>
      </TableHead>
      <TableBody>
        {PLAN_FEATURES.map((row) => (
          <TableRow key={row.label}>
            <TableCell sx={{ color: C.secondary, fontSize: '0.82rem' }}>
              {row.label}
            </TableCell>
            {PLAN_ORDER.map((key) => {
              const value = row[key]
              const absent = value === '—'
              return (
                <TableCell key={key} align="center" sx={{
                  fontSize: '0.82rem',
                  // An absent feature is greyed rather than blank: a blank cell
                  // reads as "we forgot to fill this in".
                  color: absent ? C.muted : C.primary,
                }}>
                  {value === 'Yes'
                    ? <CheckRounded sx={{ fontSize: 16, color: C.sage }} />
                    : value}
                </TableCell>
              )
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
