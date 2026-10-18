import { useState } from 'react'
import {
  Box, Typography, Button, Switch, alpha, Chip,
  TextField, IconButton,
  Tooltip,
} from '@mui/material'
import {
  LinkRounded, LinkOffRounded, AddRounded,
  DeleteRounded, WebhookRounded, CheckCircleRounded,
  ContentCopyRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { tokens } from '@/theme'
import { useIntegrations, useWebhooks } from '@/hooks/useProfile'
import { auth } from '@/lib/supabase'
import { toast } from '@/lib/toast'
import { SpringCard } from '@/components/common/SpringAnimations'
import ModelKeysPanel from '@/components/integrations/ModelKeysPanel'
import { useStaggerAnimation } from '@/lib/entrance'
import { useConfirm } from '@/hooks/useConfirm'

// ─── Available integration catalog ──────────────────────────────────────────────
const INTEGRATION_CATALOG = [
  {
    key:      'google',
    name:     'Google',
    services: ['Calendar', 'Gmail'],
    desc:     'Sync events and emails. Required for calendar integration.',
    icon:     '🔵',
    color:    '#4285F4',
    scopes:   ['calendar', 'gmail'],
    docsUrl:  'https://docs.mywise.app/integrations/google',
  },
  {
    key:      'slack',
    name:     'Slack',
    services: ['Notifications', 'Commands'],
    desc:     'Receive briefings and send commands from Slack.',
    icon:     '💬',
    color:    '#4A154B',
    comingSoon: false,
  },
  {
    key:      'discord',
    name:     'Discord',
    services: ['Notifications', 'Bot commands'],
    desc:     'Get WISE updates in your Discord server.',
    icon:     '🎮',
    color:    '#5865F2',
    comingSoon: true,
  },
  {
    key:      'notion',
    name:     'Notion',
    services: ['Sync tasks', 'Import pages'],
    desc:     'Two-way task sync with Notion databases.',
    icon:     '⬛',
    color:    '#fff',
    comingSoon: true,
  },
  {
    key:      'todoist',
    name:     'Todoist',
    services: ['Import tasks'],
    desc:     'Import your existing Todoist tasks into WISE.',
    icon:     '✅',
    color:    '#DB4035',
    comingSoon: true,
  },
]

const WEBHOOK_EVENTS = [
  { value: 'task.created',    label: 'Task created'    },
  { value: 'task.completed',  label: 'Task completed'  },
  { value: 'goal.updated',    label: 'Goal updated'    },
  { value: 'habit.logged',    label: 'Habit logged'    },
  { value: 'journal.created', label: 'Journal entry'   },
]

// ─── Integration card ─────────────────────────────────────────────────────────────────
function IntegrationCard({ catalog, connected, onConnect, onDisconnect, onToggleSync }) {
  const isConnected = !!connected
  const color = catalog.color

  return (
    <SpringCard>
      <Box sx={{
        p: 2.5, borderRadius: '14px',
        background: tokens.bg.surface,
        border: `1px solid ${isConnected ? alpha(color, 0.3) : tokens.border.default}`,
        transition: 'border-color 0.2s',
        position: 'relative', overflow: 'hidden',
      }}>
        {isConnected && (
          <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: `linear-gradient(90deg, ${color}, ${alpha(color, 0.3)})` }} />
        )}

        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
          <Box sx={{
            width: 44, height: 44, borderRadius: '12px', flexShrink: 0,
            bgcolor: alpha(color, 0.1),
            border: `1px solid ${alpha(color, 0.2)}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '1.3rem',
          }}>
            {catalog.icon}
          </Box>

          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography sx={{ fontSize: '0.95rem', fontWeight: 600, color: tokens.text.primary }}>
                {catalog.name}
              </Typography>
              {isConnected && (
                <Chip icon={<CheckCircleRounded sx={{ fontSize: '10px !important' }} />}
                  label="Connected" size="small"
                  sx={{ height: 18, fontSize: '0.62rem', bgcolor: alpha(tokens.status.success, 0.1), color: tokens.status.success, border: 'none' }} />
              )}
              {catalog.comingSoon && (
                <Chip label="Coming soon" size="small" sx={{ height: 18, fontSize: '0.62rem', bgcolor: tokens.bg.overlay, border: `1px solid ${tokens.border.default}` }} />
              )}
            </Box>

            <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, mt: 0.3, lineHeight: 1.5 }}>
              {catalog.desc}
            </Typography>

            <Box sx={{ display: 'flex', gap: 0.5, mt: 1, flexWrap: 'wrap' }}>
              {catalog.services.map((s) => (
                <Chip key={s} label={s} size="small" sx={{ height: 18, fontSize: '0.65rem', bgcolor: tokens.bg.overlay, border: 'none' }} />
              ))}
            </Box>
          </Box>

          {/* Action */}
          <Box sx={{ flexShrink: 0 }}>
            {catalog.comingSoon ? (
              <Button size="small" variant="outlined" disabled sx={{ fontSize: '0.75rem' }}>
                Soon
              </Button>
            ) : isConnected ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'flex-end' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted }}>Sync</Typography>
                  <Switch
                    size="small"
                    checked={connected.sync_enabled ?? true}
                    onChange={(e) => onToggleSync(connected.id, e.target.checked)}
                    sx={{ '& .MuiSwitch-thumb': { bgcolor: connected.sync_enabled ? tokens.gold[400] : undefined } }}
                  />
                </Box>
                <Button size="small" variant="outlined" color="error"
                  startIcon={<LinkOffRounded sx={{ fontSize: 13 }} />}
                  onClick={() => onDisconnect(connected.id)}
                  sx={{ fontSize: '0.72rem' }}
                >
                  Disconnect
                </Button>
              </Box>
            ) : (
              <Button size="small" variant="outlined"
                startIcon={<LinkRounded sx={{ fontSize: 13 }} />}
                onClick={() => onConnect(catalog)}
                sx={{ fontSize: '0.75rem' }}
              >
                Connect
              </Button>
            )}
          </Box>
        </Box>

        {/* Last synced */}
        {isConnected && connected.last_synced && (
          <Typography variant="caption" sx={{ display: 'block', mt: 1.5, opacity: 0.6 }}>
            Last synced {new Date(connected.last_synced).toLocaleString()}
          </Typography>
        )}
      </Box>
    </SpringCard>
  )
}

// ─── Webhook form ───────────────────────────────────────────────────────────────────
function WebhookForm({ onSave, onCancel }) {
  const [form, setForm] = useState({ name: '', url: '', events: [] })
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  const toggleEvent = (ev) => set('events', form.events.includes(ev) ? form.events.filter((e) => e !== ev) : [...form.events, ev])

  return (
    <Box sx={{
      p: 2.5, borderRadius: '12px',
      border: `1px solid ${tokens.border.default}`,
      background: tokens.bg.overlay, mt: 2,
    }}>
      <Typography sx={{ fontSize: '0.88rem', fontWeight: 600, color: tokens.text.primary, mb: 2 }}>
        New Webhook
      </Typography>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <TextField label="Name" value={form.name} onChange={(e) => set('name', e.target.value)} fullWidth size="small" placeholder="My Zapier Hook" />
        <TextField
          label="URL"
          value={form.url}
          onChange={(e) => set('url', e.target.value)}
          fullWidth size="small"
          placeholder="https://hooks.zapier.com/…"
          /* Deliveries only go to public https URLs — see the dispatcher.
             Saying so here beats a delivery that quietly never arrives. */
          error={Boolean(form.url) && !/^https:\/\//i.test(form.url.trim())}
          helperText={
            Boolean(form.url) && !/^https:\/\//i.test(form.url.trim())
              ? 'Must start with https:// — deliveries are not sent over plain http.'
              : 'Each delivery is signed, so your endpoint can check it came from here.'
          }
        />

        <Box>
          <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.text.muted, mb: 1, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Trigger on
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {WEBHOOK_EVENTS.map((ev) => (
              <Chip key={ev.value} label={ev.label} size="small"
                onClick={() => toggleEvent(ev.value)}
                sx={{
                  cursor: 'pointer',
                  bgcolor: form.events.includes(ev.value) ? alpha(tokens.gold[400], 0.15) : tokens.bg.raised,
                  border: `1px solid ${form.events.includes(ev.value) ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`,
                  color: form.events.includes(ev.value) ? tokens.gold[400] : tokens.text.secondary,
                  fontWeight: form.events.includes(ev.value) ? 600 : 400,
                }}
              />
            ))}
          </Box>
        </Box>

        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant="contained" size="small" onClick={() => onSave(form)}
            disabled={!form.name || !form.url || !form.events.length}>
            Create Webhook
          </Button>
          <Button variant="outlined" size="small" onClick={onCancel}>Cancel</Button>
        </Box>
      </Box>
    </Box>
  )
}

// ─── Main Integrations page ──────────────────────────────────────────────────────
export default function IntegrationsPage() {
  const containerRef = useStaggerAnimation()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [addingWebhook, setAddingWebhook] = useState(false)

  const { integrations, disconnectIntegration, toggleSync } = useIntegrations()
  const { webhooks, createWebhook, deleteWebhook, toggleWebhook } = useWebhooks()

  const getConnected = (key) => integrations.find((i) => i.provider === key)

  const handleConnect = async (catalog) => {
    try {
      if (catalog.key === 'google') {
        const { error } = await auth.signInWithGoogle()
        if (error) {
          console.error('[integrations] Google connect error:', error)
          toast.error(`Google connect failed: ${error.message}`)
        }
      } else if (catalog.key === 'slack') {
        if (!import.meta.env.VITE_SLACK_CLIENT_ID) {
          toast.error('Slack integration not configured. Set VITE_SLACK_CLIENT_ID.')
          return
        }
        const slackUrl = `https://slack.com/oauth/v2/authorize?client_id=${import.meta.env.VITE_SLACK_CLIENT_ID}&scope=incoming-webhook,chat:write&redirect_uri=${window.location.origin}/auth/slack`
        window.location.href = slackUrl
      } else {
        toast.info(`${catalog.name} integration coming soon`)
      }
    } catch (err) {
      console.error('[integrations] connect error:', err)
      toast.error(`Failed to connect ${catalog.name}: ${err.message}`)
    }
  }

  const copyWebhookSecret = (wh) => {
    // This used to fall back to the webhook's id when there was no secret —
    // and there never was one, because nothing filled the column in. So it
    // put a UUID on the clipboard while the toast said "Copied", and anyone
    // pasting it into Zapier as a signing secret had something that could
    // not verify anything. Every webhook is born with a real secret now;
    // an older row without one says so rather than handing over its id.
    if (!wh.secret) {
      toast.error('This webhook has no signing secret yet. Delete it and add it again.')
      return
    }
    navigator.clipboard.writeText(wh.secret)
    toast.success('Signing secret copied')
  }

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 860, mx: 'auto', pb: 8 }}>
      <Box sx={{ mb: 3.5 }}>
        <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>
          Integrations
        </Typography>
        <Typography sx={{ fontSize: '0.88rem', color: tokens.text.muted, mt: 0.5 }}>
          Connect your tools so WISE has the full picture.
        </Typography>
      </Box>

      {/* Your own model keys. First, because it is the one that changes what
          WISE can do rather than what it can see. */}
      <ModelKeysPanel />

      {/* Integration cards */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mb: 5 }}>
        {INTEGRATION_CATALOG.map((catalog) => (
          <IntegrationCard
            key={catalog.key}
            catalog={catalog}
            connected={getConnected(catalog.key)}
            onConnect={handleConnect}
            onDisconnect={disconnectIntegration}
            onToggleSync={(id, enabled) => toggleSync({ id, enabled })}
          />
        ))}
      </Box>

      {/* Webhooks */}
      <Box>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Box sx={{
              width: 30, height: 30, borderRadius: '8px',
              bgcolor: alpha(tokens.gold[400], 0.1),
              border: `1px solid ${alpha(tokens.gold[400], 0.2)}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <WebhookRounded sx={{ fontSize: 16, color: tokens.gold[400] }} />
            </Box>
            <Typography sx={{ fontSize: '0.95rem', fontWeight: 700, color: tokens.text.primary }}>
              Webhooks
            </Typography>
          </Box>
          <Button variant="outlined" size="small" startIcon={<AddRounded sx={{ fontSize: 14 }} />}
            onClick={() => setAddingWebhook(true)}>
            New Webhook
          </Button>
        </Box>

        <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted, mb: 2 }}>
          Send real-time events to Zapier, Make, or any custom endpoint when things happen in WISE.
        </Typography>

        <AnimatePresence>
          {addingWebhook && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <WebhookForm
                onSave={(data) => { createWebhook(data); setAddingWebhook(false) }}
                onCancel={() => setAddingWebhook(false)}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {webhooks.length === 0 && !addingWebhook ? (
          <Box sx={{ py: 5, textAlign: 'center', border: `1px dashed ${tokens.border.subtle}`, borderRadius: '12px' }}>
            <WebhookRounded sx={{ fontSize: 32, color: tokens.text.muted, opacity: 0.3, mb: 1 }} />
            <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted }}>
              No webhooks yet. Connect to Zapier or your own endpoint.
            </Typography>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: addingWebhook ? 2 : 0 }}>
            {webhooks.map((wh) => (
              <Box key={wh.id} sx={{
                p: 2, borderRadius: '10px',
                background: tokens.bg.surface,
                border: `1px solid ${wh.active ? tokens.border.default : tokens.border.subtle}`,
                display: 'flex', alignItems: 'center', gap: 2, opacity: wh.active ? 1 : 0.5,
              }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: tokens.text.primary }}>{wh.name}</Typography>
                    {wh.fire_count > 0 && (
                      <Chip label={`${wh.fire_count} fires`} size="small" sx={{ height: 18, fontSize: '0.62rem' }} />
                    )}
                  </Box>
                  <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {wh.url}
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 0.5, mt: 0.5, flexWrap: 'wrap' }}>
                    {wh.events?.map((ev) => (
                      <Chip key={ev} label={ev} size="small" sx={{ height: 16, fontSize: '0.6rem', bgcolor: alpha(tokens.gold[400], 0.08), color: tokens.gold[400], border: 'none' }} />
                    ))}
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', gap: 0.5, flexShrink: 0 }}>
                  <Tooltip title="Copy secret">
                    <IconButton size="small" onClick={() => copyWebhookSecret(wh)} sx={{ color: tokens.text.muted }}>
                      <ContentCopyRounded sx={{ fontSize: 14 }} />
                    </IconButton>
                  </Tooltip>
                  <Switch size="small" checked={wh.active}
                    onChange={(e) => toggleWebhook({ id: wh.id, active: e.target.checked })}
                    sx={{ '& .MuiSwitch-thumb': { bgcolor: wh.active ? tokens.gold[400] : undefined } }}
                  />
                  <IconButton size="small" sx={{ color: tokens.text.muted }}
                    onClick={() => confirm({
                      title: `Delete the webhook "${wh.name}"?`,
                      body: 'Nothing will be sent to that URL again until you add it back.',
                      onConfirm: () => deleteWebhook(wh.id),
                    })}>
                    <DeleteRounded sx={{ fontSize: 14 }} />
                  </IconButton>
                </Box>
              </Box>
            ))}
          </Box>
        )}
      </Box>

      {confirmDialog}
    </Box>
  )
}
