// src/pages/Admin/ModelForm.jsx
//
// Add a model to the registry. It is created switched off and marked verified
// only if the admin says they checked the price — the activation guard in the
// database exists because an unchecked cost makes every margin figure fiction.

import { useState } from 'react'
import {
  Box, Button, Checkbox, FormControlLabel, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material'
import { tokens } from '@/theme'
import { toast } from '@/lib/toast'

const EMPTY = {
  model: '', display_name: '', provider_id: '', quality_tier: 'standard',
  input: '', output: '', supports_tools: true, verified: false,
}

// Prices are typed in dollars per million tokens and stored as micros.
const toMicros = (v) => Math.round(Number(v) * 1_000_000)
const validPrice = (v) => v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0

export default function ModelForm({ providers, onSubmit }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const ready = form.model.trim() && form.provider_id && validPrice(form.input) && validPrice(form.output)

  const submit = async () => {
    setBusy(true)
    try {
      await onSubmit({
        action: 'set_model_price',
        model: form.model.trim(),
        display_name: form.display_name.trim() || undefined,
        provider_id: form.provider_id,
        quality_tier: form.quality_tier,
        supports_tools: form.supports_tools,
        input_micros_per_mtok: toMicros(form.input),
        output_micros_per_mtok: toMicros(form.output),
        price_verified: form.verified,
        active: false,
      })
      toast.success(`${form.model.trim()} added. Test it, then switch it on.`)
      setForm(EMPTY)
      setOpen(false)
    } catch (e) {
      toast.error(e.message || 'Could not add that model.')
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <Button size="small" variant="outlined" onClick={() => setOpen(true)}
        sx={{ textTransform: 'none', fontSize: '0.8rem', mt: 2 }}>
        Add model
      </Button>
    )
  }

  return (
    <Stack spacing={1.5} sx={{ maxWidth: 520, mt: 2 }}>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" label="Model id" placeholder="llama-3.3-70b-versatile"
          value={form.model} onChange={set('model')} sx={{ flex: 1.4 }}
          helperText="Exactly as the provider’s API names it" />
        <TextField size="small" label="Name (optional)" value={form.display_name}
          onChange={set('display_name')} sx={{ flex: 1 }} />
      </Stack>

      <Stack direction="row" spacing={1.5}>
        <Select size="small" displayEmpty value={form.provider_id} onChange={set('provider_id')} sx={{ flex: 1 }}>
          <MenuItem value="" disabled sx={{ fontSize: '0.83rem' }}>Provider</MenuItem>
          {providers.map((p) => (
            <MenuItem key={p.id} value={p.id} sx={{ fontSize: '0.83rem' }}>{p.display_name}</MenuItem>
          ))}
        </Select>
        <Select size="small" value={form.quality_tier} onChange={set('quality_tier')} sx={{ flex: 1 }}>
          {['frontier', 'standard', 'fast'].map((t) => (
            <MenuItem key={t} value={t} sx={{ fontSize: '0.83rem' }}>{t}</MenuItem>
          ))}
        </Select>
      </Stack>

      <Stack direction="row" spacing={1.5}>
        <TextField size="small" label="Input $ / M tokens" value={form.input}
          onChange={set('input')} error={form.input !== '' && !validPrice(form.input)} sx={{ flex: 1 }} />
        <TextField size="small" label="Output $ / M tokens" value={form.output}
          onChange={set('output')} error={form.output !== '' && !validPrice(form.output)} sx={{ flex: 1 }} />
      </Stack>

      <Box>
        <FormControlLabel
          control={<Checkbox size="small" checked={form.supports_tools}
            onChange={(e) => setForm((f) => ({ ...f, supports_tools: e.target.checked }))} />}
          label={<Typography sx={{ fontSize: '0.82rem' }}>Supports tool calling</Typography>}
        />
        <FormControlLabel
          control={<Checkbox size="small" checked={form.verified}
            onChange={(e) => setForm((f) => ({ ...f, verified: e.target.checked }))} />}
          label={
            <Typography sx={{ fontSize: '0.82rem' }}>
              I checked these prices against the provider’s list
            </Typography>
          }
        />
        <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted }}>
          Without that, the model is saved but cannot be switched on.
        </Typography>
      </Box>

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
  )
}
