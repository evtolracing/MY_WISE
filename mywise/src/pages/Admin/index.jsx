// src/pages/Admin/index.jsx
//
// Accounts, usage and forever passes. Route visibility is decided by
// useIsAdmin(); every action re-checks is_admin() inside the admin edge
// function, because hiding a route in the client is not access control.

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box, Typography, Button, TextField, Chip, alpha, CircularProgress,
  Table, TableBody, TableCell, TableHead, TableRow, Dialog, DialogContent,
  Tabs, Tab, Tooltip, IconButton,
} from '@mui/material'
import {
  AddRounded, BlockRounded, SearchRounded, RefreshRounded,
} from '@mui/icons-material'
import { invokeFunction } from '@/lib/functions'
import { tokens } from '@/theme'
import { toast } from '@/components/common/WiseToaster'
import { useIsAdmin } from '@/hooks/useBilling'
import { formatMicros, dollarsToMicros } from '@/lib/plans'
import PricingTab from './PricingTab'
import ModelsTab from './ModelsTab'
import { useConfirm } from '@/hooks/useConfirm'

async function adminCall(action, args = {}) {
  // invokeFunction reads the JSON body off a non-2xx, which supabase-js
  // otherwise discards behind "Edge Function returned a non-2xx status code".
  return invokeFunction('admin', { action, ...args })
}

const nf = new Intl.NumberFormat()

const PLAN_LABEL = { free: 'Free', plus: 'Plus', pro: 'Pro', pro_unlimited: 'Unlimited', byok: 'Own key' }

function PlanChip({ plan, source }) {
  const color = source === 'admin_grant' ? '#9B8EFF'
    : plan === 'pro_unlimited' ? '#5EB8E8'
    : plan === 'plus' ? '#7FB88A'
    : plan === 'byok' ? '#C98BDB'
    : plan === 'pro' ? (tokens.gold[400])
    : tokens.text.muted

  const base = PLAN_LABEL[plan] ?? 'Free'
  const label = source === 'admin_grant' ? `${base} · comped` : base

  return (
    <Chip label={label} size="small" sx={{
      height: 20, fontSize: '0.65rem',
      bgcolor: alpha(color, 0.12), color, border: 'none',
    }} />
  )
}

// ─── Grant free credit ────────────────────────────────────────────────────────
function CreditDialog({ open, onClose, account, onDone }) {
  const [amount, setAmount] = useState('10')
  const [note, setNote]     = useState('')

  const grant = useMutation({
    mutationFn: () => adminCall('grant_credits', {
      account_id: account?.account_id,
      micros: dollarsToMicros(amount),
      note: note.trim() || 'Granted by admin',
    }),
    onSuccess: () => {
      toast.success(`Added ${formatMicros(dollarsToMicros(amount))} of credit.`)
      setAmount('10'); setNote('')
      onDone?.()
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })

  const valid = Number(amount) > 0

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth
      PaperProps={{ sx: {
        borderRadius: '16px', background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`, backgroundImage: 'none',
      } }}>
      <DialogContent sx={{ p: 3 }}>
        <Typography sx={{ fontSize: '1.05rem', fontWeight: 600, color: tokens.text.primary, mb: 0.5 }}>
          Add free credit
        </Typography>
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, mb: 2.5 }}>
          {account?.email} — credit never expires and is spent only after their
          monthly allowance.
        </Typography>

        <TextField
          label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)}
          fullWidth size="small" autoFocus sx={{ mb: 1.75 }}
          InputProps={{ startAdornment: <Box sx={{ mr: 0.5, color: tokens.text.muted }}>$</Box> }}
        />
        <TextField
          label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)}
          fullWidth size="small" sx={{ mb: 2.5 }}
          placeholder="Goodwill, outage credit…"
        />

        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Button fullWidth variant="contained" disabled={!valid || grant.isPending}
            onClick={() => grant.mutate()} sx={{ borderRadius: '10px' }}>
            {grant.isPending ? <CircularProgress size={17} sx={{ color: 'inherit' }} /> : 'Add credit'}
          </Button>
          <Button variant="outlined" onClick={onClose} sx={{ borderRadius: '10px' }}>
            Cancel
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  )
}

// ─── Grant dialog ─────────────────────────────────────────────────────────────
function GrantDialog({ open, onClose, onGranted }) {
  const [email, setEmail] = useState('')
  const [note, setNote]   = useState('')
  const [plan, setPlan]   = useState('pro_unlimited')

  const grant = useMutation({
    mutationFn: () => adminCall('grant', {
      email: email.trim(), plan, note: note.trim() || null,
    }),
    onSuccess: (res) => {
      toast.success(res.applied
        ? 'Forever pass granted and applied.'
        : 'Forever pass saved — it applies when they sign up.')
      setEmail(''); setNote('')
      onGranted?.()
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth
      PaperProps={{ sx: {
        borderRadius: '16px', background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`, backgroundImage: 'none',
      } }}>
      <DialogContent sx={{ p: 3 }}>
        <Typography sx={{ fontSize: '1.05rem', fontWeight: 600, color: tokens.text.primary, mb: 0.5 }}>
          Grant a forever pass
        </Typography>
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, mb: 2.5 }}>
          Pro access with no subscription and no expiry. Works before they sign up —
          the pass is claimed when they confirm this address. “Own key” comps the app
          but they still pay their own provider for every message.
        </Typography>

        <TextField
          label="Email" value={email} onChange={(e) => setEmail(e.target.value)}
          fullWidth size="small" sx={{ mb: 1.75 }} autoFocus
          placeholder="someone@example.com"
        />

        {/* Which tier the pass grants. Unlimited is the useful default for a
            comped account — it is the plan that never stops working. */}
        <Box sx={{ display: 'flex', gap: 1, mb: 1.75, flexWrap: 'wrap' }}>
          {[
            { key: 'pro_unlimited', label: 'Pro Unlimited' },
            { key: 'pro',           label: 'Pro' },
            { key: 'plus',          label: 'Plus' },
            { key: 'byok',          label: 'Own key' },
          ].map((o) => (
            <Button
              key={o.key}
              fullWidth
              size="small"
              variant={plan === o.key ? 'contained' : 'outlined'}
              onClick={() => setPlan(o.key)}
              sx={{ fontSize: '0.78rem', borderRadius: '9px' }}
            >
              {o.label}
            </Button>
          ))}
        </Box>

        <TextField
          label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)}
          fullWidth size="small" sx={{ mb: 2.5 }}
          placeholder="Beta tester, design partner…"
        />

        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Button fullWidth variant="contained" disabled={!email.trim() || grant.isPending}
            onClick={() => grant.mutate()} sx={{ borderRadius: '10px' }}>
            {grant.isPending ? <CircularProgress size={17} sx={{ color: 'inherit' }} /> : 'Grant'}
          </Button>
          <Button variant="outlined" onClick={onClose} sx={{ borderRadius: '10px' }}>
            Cancel
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  )
}

// ─── Accounts tab ─────────────────────────────────────────────────────────────
function AccountsTab() {
  const [search, setSearch] = useState('')
  const [creditFor, setCreditFor] = useState(null)

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['admin_accounts', search],
    queryFn: () => adminCall('list_accounts', { search: search || undefined }),
    staleTime: 30_000,
  })

  const accounts = data?.accounts ?? []

  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1.5, mb: 2, alignItems: 'center' }}>
        <TextField
          size="small" placeholder="Search by email…"
          value={search} onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <SearchRounded sx={{ fontSize: 17, mr: 0.75, color: tokens.text.muted }} /> }}
          sx={{ width: 280 }}
        />
        <Tooltip title="Refresh">
          <IconButton onClick={() => refetch()} size="small">
            <RefreshRounded sx={{ fontSize: 18, color: tokens.text.muted }} />
          </IconButton>
        </Tooltip>
        {isFetching && <CircularProgress size={15} />}
        <Box sx={{ flex: 1 }} />
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted }}>
          {accounts.length} account{accounts.length === 1 ? '' : 's'}
        </Typography>
      </Box>

      {isLoading ? (
        <Box sx={{ py: 5, textAlign: 'center' }}><CircularProgress size={22} /></Box>
      ) : (
        <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.default}`, overflow: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Email', 'Plan', 'Messages', 'Tokens in', 'Tokens out', 'Agent runs', 'Joined', ''].map((h) => (
                  <TableCell key={h} sx={{ fontSize: '0.72rem', color: tokens.text.muted, borderColor: tokens.border.default }}>
                    {h}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {accounts.map((a) => (
                <TableRow key={a.account_id} hover>
                  <TableCell sx={{ fontSize: '0.8rem', color: tokens.text.primary, borderColor: tokens.border.default }}>
                    {a.email}
                  </TableCell>
                  <TableCell sx={{ borderColor: tokens.border.default }}>
                    <PlanChip plan={a.plan} source={a.source} />
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.8rem', color: tokens.text.secondary, borderColor: tokens.border.default, fontVariantNumeric: 'tabular-nums' }}>
                    {nf.format(a.chat_messages ?? 0)}
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.8rem', color: tokens.text.secondary, borderColor: tokens.border.default, fontVariantNumeric: 'tabular-nums' }}>
                    {nf.format(a.chat_input_tokens ?? 0)}
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.8rem', color: tokens.text.secondary, borderColor: tokens.border.default, fontVariantNumeric: 'tabular-nums' }}>
                    {nf.format(a.chat_output_tokens ?? 0)}
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.8rem', color: tokens.text.secondary, borderColor: tokens.border.default, fontVariantNumeric: 'tabular-nums' }}>
                    {nf.format(a.agent_runs ?? 0)}
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', color: tokens.text.muted, borderColor: tokens.border.default }}>
                    {new Date(a.created_at).toLocaleDateString()}
                  </TableCell>
                  <TableCell sx={{ borderColor: tokens.border.default }}>
                    <Tooltip title="Add free credit">
                      <Button size="small" variant="outlined"
                        onClick={() => setCreditFor(a)}
                        sx={{ fontSize: '0.72rem', borderRadius: '8px', minWidth: 0, px: 1.25 }}>
                        + Credit
                      </Button>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {accounts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} sx={{ textAlign: 'center', py: 4, color: tokens.text.muted, fontSize: '0.83rem', borderColor: tokens.border.default }}>
                    No accounts match.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Box>
      )}

      <CreditDialog
        open={!!creditFor}
        account={creditFor}
        onClose={() => setCreditFor(null)}
        onDone={() => refetch()}
      />
    </Box>
  )
}

// ─── Grants tab ───────────────────────────────────────────────────────────────
function GrantsTab() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const { confirm, dialog: confirmDialog } = useConfirm()

  const { data, isLoading } = useQuery({
    queryKey: ['admin_grants'],
    queryFn: () => adminCall('list_grants'),
    staleTime: 30_000,
  })

  const revoke = useMutation({
    mutationFn: (id) => adminCall('revoke', { grant_id: id }),
    onSuccess: () => {
      toast.success('Pass revoked.')
      qc.invalidateQueries({ queryKey: ['admin_grants'] })
      qc.invalidateQueries({ queryKey: ['admin_accounts'] })
    },
    onError: (err) => toast.error(err.message),
  })

  const grants = data?.grants ?? []

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted }}>
          {grants.filter((g) => !g.revoked_at).length} live
        </Typography>
        <Button size="small" variant="contained" startIcon={<AddRounded sx={{ fontSize: 16 }} />}
          onClick={() => setDialogOpen(true)} sx={{ borderRadius: '9px', fontSize: '0.8rem' }}>
          Grant pass
        </Button>
      </Box>

      {isLoading ? (
        <Box sx={{ py: 5, textAlign: 'center' }}><CircularProgress size={22} /></Box>
      ) : (
        <Box sx={{ borderRadius: '12px', border: `1px solid ${tokens.border.default}`, overflow: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Email', 'Status', 'Note', 'Granted', ''].map((h) => (
                  <TableCell key={h} sx={{ fontSize: '0.72rem', color: tokens.text.muted, borderColor: tokens.border.default }}>
                    {h}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {grants.map((g) => (
                <TableRow key={g.id} hover>
                  <TableCell sx={{ fontSize: '0.8rem', color: tokens.text.primary, borderColor: tokens.border.default }}>
                    {g.email}
                  </TableCell>
                  <TableCell sx={{ borderColor: tokens.border.default }}>
                    <Chip
                      size="small"
                      label={g.revoked_at ? 'Revoked' : g.claimed_at ? 'Active' : 'Pending signup'}
                      sx={{
                        height: 20, fontSize: '0.65rem', border: 'none',
                        bgcolor: g.revoked_at ? tokens.bg.overlay : alpha(g.claimed_at ? '#3EBA7C' : '#E8A93C', 0.12),
                        color: g.revoked_at ? tokens.text.muted : (g.claimed_at ? '#3EBA7C' : '#E8A93C'),
                      }}
                    />
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', color: tokens.text.secondary, borderColor: tokens.border.default }}>
                    {g.note ?? '—'}
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', color: tokens.text.muted, borderColor: tokens.border.default }}>
                    {new Date(g.created_at).toLocaleDateString()}
                  </TableCell>
                  <TableCell sx={{ borderColor: tokens.border.default }}>
                    {!g.revoked_at && (
                      <Tooltip title="Revoke">
                        <IconButton size="small" disabled={revoke.isPending}
                          onClick={() => confirm({
                            title: `Revoke ${g.plan} for ${g.email ?? 'this account'}?`,
                            body: 'They drop back to whatever they are actually paying for, immediately.',
                            confirmLabel: 'Revoke',
                            onConfirm: () => revoke.mutate(g.id),
                          })}>
                          <BlockRounded sx={{ fontSize: 16, color: tokens.text.muted }} />
                        </IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {grants.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} sx={{ textAlign: 'center', py: 4, color: tokens.text.muted, fontSize: '0.83rem', borderColor: tokens.border.default }}>
                    No passes granted yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Box>
      )}

      <GrantDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onGranted={() => {
          qc.invalidateQueries({ queryKey: ['admin_grants'] })
          qc.invalidateQueries({ queryKey: ['admin_accounts'] })
        }}
      />

      {confirmDialog}
    </Box>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function AdminPage() {
  const { isAdmin, isLoading } = useIsAdmin()
  const [tab, setTab] = useState(0)

  if (isLoading) {
    return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress size={24} /></Box>
  }

  if (!isAdmin) {
    return (
      <Box sx={{ p: 3, maxWidth: 560, mx: 'auto', textAlign: 'center', pt: 10 }}>
        <Typography sx={{ fontSize: '1.1rem', color: tokens.text.primary, mb: 0.5 }}>
          Not available
        </Typography>
        <Typography sx={{ fontSize: '0.85rem', color: tokens.text.muted }}>
          This page is for account administrators.
        </Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ p: 3, maxWidth: 1100, mx: 'auto', pb: 8 }}>
      <Typography sx={{
        fontFamily: '"Instrument Serif", serif', fontSize: '2rem',
        color: tokens.text.primary, lineHeight: 1.1,
      }}>
        Admin
      </Typography>
      <Typography sx={{ fontSize: '0.88rem', color: tokens.text.muted, mt: 0.5, mb: 3 }}>
        Accounts, usage this period, and forever passes.
      </Typography>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 3, minHeight: 36 }}>
        <Tab label="Accounts" sx={{ fontSize: '0.83rem', minHeight: 36, textTransform: 'none' }} />
        <Tab label="Forever passes" sx={{ fontSize: '0.83rem', minHeight: 36, textTransform: 'none' }} />
        <Tab label="Pricing" sx={{ fontSize: '0.83rem', minHeight: 36, textTransform: 'none' }} />
        <Tab label="Models" sx={{ fontSize: '0.83rem', minHeight: 36, textTransform: 'none' }} />
      </Tabs>

      {tab === 0 && <AccountsTab />}
      {tab === 1 && <GrantsTab />}
      {tab === 2 && <PricingTab />}
      {tab === 3 && <ModelsTab />}
    </Box>
  )
}
