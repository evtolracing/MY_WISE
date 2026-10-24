// src/pages/Admin/ProviderForm.jsx
//
// Register a model provider. It is created switched off; the key is a function
// secret set outside the app, and the provider cannot be enabled until it is.

import { useState } from 'react'
import { Box, Button, MenuItem, Select, Stack, TextField, Typography } from '@mui/material'
import { tokens } from '@/theme'
import { toast } from '@/lib/toast'

const ADAPTER_HELP = {
  anthropic: 'Anthropic’s own message format.',
  openai: 'The OpenAI chat-completions format — OpenAI, OpenRouter, Groq, DeepSeek, Together, Mistral and most others.',
  'openai-responses': 'OpenAI’s Responses API, needed for reasoning-family models.',
}

const EMPTY = { id: '', display_name: '', adapter: 'openai', base_url: '', secret_name: '' }

export default function ProviderForm({ adapters, onSubmit }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(null)

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const ready = form.id && form.display_name && form.base_url && form.secret_name

  const submit = async () => {
    setBusy(true)
    try {
      await onSubmit({ action: 'add_provider', ...form })
      setCreated(form.secret_name)
      setForm(EMPTY)
      setOpen(false)
    } catch (e) {
      toast.error(e.message || 'Could not add that provider.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Box sx={{ mt: 2 }}>
      {created && (
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.secondary, mb: 1.5, lineHeight: 1.6 }}>
          Added, switched off. Set its key, then switch it on:{' '}
          <code>supabase secrets set {created}=…</code>
        </Typography>
      )}

      {!open ? (
        <Button
          size="small"
          variant="outlined"
          onClick={() => { setOpen(true); setCreated(null) }}
          sx={{ textTransform: 'none', fontSize: '0.8rem' }}
        >
          Add provider
        </Button>
      ) : (
        <Stack spacing={1.5} sx={{ maxWidth: 520 }}>
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" label="Id" placeholder="groq" value={form.id}
              onChange={set('id')} helperText="Lower-case, no spaces" sx={{ flex: 1 }} />
            <TextField size="small" label="Name" placeholder="Groq" value={form.display_name}
              onChange={set('display_name')} sx={{ flex: 1 }} />
          </Stack>

          <Box>
            <Select size="small" fullWidth value={form.adapter} onChange={set('adapter')}>
              {(adapters?.length ? adapters : Object.keys(ADAPTER_HELP)).map((a) => (
                <MenuItem key={a} value={a} sx={{ fontSize: '0.83rem' }}>{a}</MenuItem>
              ))}
            </Select>
            <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, mt: 0.5 }}>
              {ADAPTER_HELP[form.adapter]}
            </Typography>
          </Box>

          <TextField size="small" label="Base URL" placeholder="https://api.groq.com/openai/v1"
            value={form.base_url} onChange={set('base_url')}
            helperText="https only; a public domain name" />

          <TextField size="small" label="Secret name" placeholder="GROQ_API_KEY"
            value={form.secret_name} onChange={set('secret_name')}
            helperText="The function secret holding its key. Must be unused by any other provider." />

          <Stack direction="row" spacing={1}>
            <Button size="small" variant="contained" disabled={!ready || busy} onClick={submit}
              sx={{ textTransform: 'none', fontSize: '0.8rem' }}>
              {busy ? 'Adding…' : 'Add'}
            </Button>
            <Button size="small" disabled={busy} onClick={() => { setOpen(false); setForm(EMPTY) }}
              sx={{ textTransform: 'none', fontSize: '0.8rem' }}>
              Cancel
            </Button>
          </Stack>
        </Stack>
      )}
    </Box>
  )
}
