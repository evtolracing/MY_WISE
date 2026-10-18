// src/components/integrations/ModelKeysPanel.jsx
//
// Connect your own provider key, and choose which model answers.
//
// Two things this is careful about:
//   - A key is write-only. Once saved, the box clears and only the last four
//     characters come back. There is no "show key" — we genuinely cannot show
//     it, and a UI that implies otherwise is a lie about where it lives.
//   - Chat and agents are chosen separately, because they are different costs.
//     Agents left unset follow chat, which is said on screen rather than
//     left as a surprise at 3am.

import { useEffect, useState } from 'react'
import {
  Box, Typography, Button, TextField, MenuItem, Chip, alpha,
  IconButton, CircularProgress, Tooltip,
} from '@mui/material'
import {
  KeyRounded, DeleteRounded, AddRounded, CheckCircleRounded,
  ErrorOutlineRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useByokKeys } from '@/hooks/useByokKeys'
import { useEntitlement } from '@/hooks/useBilling'
import { useConfirm } from '@/hooks/useConfirm'

function KeyRow({ row, providers, onDelete }) {
  const providerName = providers.find((p) => p.id === row.provider)?.name ?? row.provider
  const rejected = row.status === 'rejected'

  return (
    <Box sx={{
      p: 1.75, borderRadius: '10px',
      background: tokens.bg.surface,
      border: `1px solid ${rejected ? alpha('#E05F5F', 0.35) : tokens.border.default}`,
      display: 'flex', alignItems: 'center', gap: 1.5,
    }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: tokens.text.primary }}>
            {providerName}
          </Typography>
          {row.label && (
            <Chip label={row.label} size="small" sx={{ height: 18, fontSize: '0.62rem' }} />
          )}
          <Chip
            icon={rejected
              ? <ErrorOutlineRounded sx={{ fontSize: '10px !important' }} />
              : <CheckCircleRounded sx={{ fontSize: '10px !important' }} />}
            label={rejected ? 'Rejected' : 'Working'}
            size="small"
            sx={{
              height: 18, fontSize: '0.62rem', border: 'none',
              bgcolor: alpha(rejected ? '#E05F5F' : tokens.status.success, 0.1),
              color: rejected ? '#E05F5F' : tokens.status.success,
            }}
          />
        </Box>
        <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mt: 0.2 }}>
          {/* The last four characters, which is all we keep in readable form. */}
          ····{row.key_hint}
          {rejected && row.last_error ? ` — ${row.last_error}` : ''}
        </Typography>
      </Box>
      <Tooltip title="Remove key">
        <IconButton size="small" onClick={() => onDelete(row)} sx={{ color: tokens.text.muted }}>
          <DeleteRounded sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </Box>
  )
}

function AddKeyForm({ providers, onSave, saving, onCancel }) {
  const [provider, setProvider] = useState('anthropic')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [label, setLabel] = useState('')

  const needsUrl = providers.find((p) => p.id === provider)?.baseUrl === null
  const valid = apiKey.trim().length >= 8 && (!needsUrl || /^https:\/\//i.test(baseUrl.trim()))

  const submit = async () => {
    await onSave({
      provider,
      api_key: apiKey.trim(),
      base_url: needsUrl ? baseUrl.trim() : undefined,
      label: label.trim() || undefined,
    })
    // Cleared whatever happened. A failed save leaves a rejected key sitting
    // in a text box, which is the thing most likely to end up in a screenshot.
    setApiKey('')
  }

  return (
    <Box sx={{
      p: 2.5, borderRadius: '12px', mt: 2,
      border: `1px solid ${tokens.border.default}`, background: tokens.bg.overlay,
    }}>
      <Typography sx={{ fontSize: '0.88rem', fontWeight: 600, color: tokens.text.primary, mb: 2 }}>
        Add an API key
      </Typography>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <TextField
          select size="small" label="Provider" value={provider}
          onChange={(e) => setProvider(e.target.value)} fullWidth
        >
          {providers.map((p) => (
            <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>
          ))}
        </TextField>

        {needsUrl && (
          <TextField
            size="small" label="Endpoint" value={baseUrl} fullWidth
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://your-host/v1"
            error={Boolean(baseUrl) && !/^https:\/\//i.test(baseUrl.trim())}
            helperText="Must be https — your key is sent to this address."
          />
        )}

        <TextField
          size="small" label="API key" value={apiKey} fullWidth
          type="password"
          autoComplete="off"
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="sk-…"
          helperText="Encrypted before it is stored. It cannot be shown again afterwards."
        />

        <TextField
          size="small" label="Label (optional)" value={label} fullWidth
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Work account"
        />

        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant="contained" size="small" disabled={!valid || saving} onClick={submit}>
            {saving ? <CircularProgress size={16} sx={{ color: 'inherit' }} /> : 'Save and verify'}
          </Button>
          <Button variant="outlined" size="small" onClick={onCancel}>Cancel</Button>
        </Box>
      </Box>
    </Box>
  )
}

function SurfaceChoice({ surface, title, caption, keys, selection, onSelect, listModels }) {
  const keyField = surface === 'agent' ? 'agent_key_id' : 'chat_key_id'
  const modelField = surface === 'agent' ? 'agent_model' : 'chat_model'

  const [keyId, setKeyId] = useState(selection?.[keyField] ?? '')
  const [model, setModel] = useState(selection?.[modelField] ?? '')
  const [models, setModels] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setKeyId(selection?.[keyField] ?? '')
    setModel(selection?.[modelField] ?? '')
  }, [selection, keyField, modelField])

  // The model list belongs to the key, so it is fetched when one is chosen
  // rather than up front — listing models is a live call to the provider.
  useEffect(() => {
    let cancelled = false
    if (!keyId) { setModels([]); return undefined }
    setLoading(true)
    listModels(keyId)
      .then((res) => { if (!cancelled) setModels(res?.models ?? []) })
      .catch(() => { if (!cancelled) setModels([]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [keyId, listModels])

  const commit = (nextKeyId, nextModel) => {
    if (!nextKeyId || !nextModel) return
    onSelect({ surface, keyId: nextKeyId, model: nextModel })
  }

  return (
    <Box sx={{ mt: 2 }}>
      <Typography sx={{ fontSize: '0.82rem', fontWeight: 600, color: tokens.text.primary }}>
        {title}
      </Typography>
      <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mb: 1 }}>
        {caption}
      </Typography>

      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
        <TextField
          select size="small" label="Key" value={keyId} sx={{ minWidth: 180 }}
          onChange={(e) => { setKeyId(e.target.value); setModel('') }}
        >
          {surface === 'agent' && <MenuItem value="">Follow chat</MenuItem>}
          {keys.map((k) => (
            <MenuItem key={k.id} value={k.id}>
              {k.label || k.provider} ····{k.key_hint}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select={models.length > 0}
          size="small" label="Model" value={model} sx={{ minWidth: 260 }}
          disabled={!keyId || loading}
          onChange={(e) => { setModel(e.target.value); commit(keyId, e.target.value) }}
          onBlur={() => commit(keyId, model)}
          // A provider that will not list its models is not a reason to refuse
          // the whole feature — the person can type the id they already know.
          helperText={
            loading ? 'Asking your provider what it offers…'
              : keyId && models.length === 0 ? 'Could not list models — type the model id.'
                : ' '
          }
        >
          {models.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
        </TextField>
      </Box>
    </Box>
  )
}

export default function ModelKeysPanel() {
  const { plan, limits } = useEntitlement()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [adding, setAdding] = useState(false)
  const {
    keys, selection, providers, isLoading,
    saveKey, isSaving, listModels, select, deleteKey,
  } = useByokKeys()

  const isByok = limits?.byok === true || plan === 'byok'

  const remove = (row) => confirm({
    title: 'Remove this key?',
    body: 'WISE will stop answering until another key is chosen. The key is deleted from here — revoke it with your provider as well if you no longer want it used.',
    confirmLabel: 'Remove',
    onConfirm: () => deleteKey(row.id),
  })

  return (
    <Box sx={{ mb: 5 }}>
      {confirmDialog}

      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Box sx={{
            width: 30, height: 30, borderRadius: '8px',
            bgcolor: alpha(tokens.gold[400], 0.1),
            border: `1px solid ${alpha(tokens.gold[400], 0.2)}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <KeyRounded sx={{ fontSize: 16, color: tokens.gold[400] }} />
          </Box>
          <Typography sx={{ fontSize: '0.95rem', fontWeight: 700, color: tokens.text.primary }}>
            Your AI models
          </Typography>
        </Box>
        <Button
          variant="outlined" size="small"
          startIcon={<AddRounded sx={{ fontSize: 14 }} />}
          onClick={() => setAdding(true)}
        >
          Add key
        </Button>
      </Box>

      <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted, mb: 2 }}>
        Connect an API key from Anthropic, OpenAI, OpenRouter, Gemini or any
        OpenAI-compatible provider, and WISE will run on it. You pay your
        provider directly for what you use.
      </Typography>

      {!isByok && keys.length === 0 && (
        <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted, mb: 2 }}>
          {/* Said plainly rather than hiding the section: people want to see
              what the plan is before they buy it. */}
          Keys are used on the Bring your own key plan. You can add one now, but
          WISE will keep running on the included models until you switch.
        </Typography>
      )}

      {isLoading ? (
        <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={20} /></Box>
      ) : (
        <>
          {keys.length > 0 && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {keys.map((k) => (
                <KeyRow key={k.id} row={k} providers={providers} onDelete={remove} />
              ))}
            </Box>
          )}

          {adding && (
            <AddKeyForm
              providers={providers}
              saving={isSaving}
              onCancel={() => setAdding(false)}
              onSave={async (input) => {
                await saveKey(input)
                setAdding(false)
              }}
            />
          )}

          {keys.length > 0 && (
            <>
              <SurfaceChoice
                surface="chat"
                title="WISE chat"
                caption="Which key and model answer when you talk to WISE. How good WISE is at this point depends on the model you pick — a cheap one will miss things a frontier one catches, and that is your choice to make rather than ours."
                keys={keys} selection={selection}
                onSelect={select} listModels={listModels}
              />
              <SurfaceChoice
                surface="agent"
                title="Agents"
                caption="Agents run unattended, so a cheaper model often makes sense. Leave the key blank to follow chat."
                keys={keys} selection={selection}
                onSelect={select} listModels={listModels}
              />
            </>
          )}
        </>
      )}
    </Box>
  )
}
