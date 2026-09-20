// src/components/memory/KnowledgeBase.jsx
//
// The Knowledge Base panel, for the Memory page.
//
// What a person imports here is what WISE is allowed to quote. Everything on
// this screen is built around making that relationship visible: you can see
// what is in the library, search it exactly as the assistant does, and read
// the passages it would find.

import { useState } from 'react'
import {
  Box, Typography, Paper, Stack, Button, Chip, TextField, Dialog, DialogTitle,
  DialogContent, DialogActions, IconButton, Tooltip, MenuItem, Select,
  CircularProgress, alpha, LinearProgress, InputAdornment, Tabs, Tab,
} from '@mui/material'
import {
  MenuBookRounded, AddRounded, SearchRounded, DeleteOutlineRounded,
  CheckCircleRounded, ErrorOutlineRounded, HourglassEmptyRounded, InfoOutlined,
  RefreshRounded, DownloadRounded, SyncRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useKnowledgeSources, useKnowledgeActions } from '@/hooks/useJourney'
import {
  useLiveJobsBySource, useKnowledgeFileActions, describeJob, jobProgress,
} from '@/hooks/useKnowledgeUpload'
import { useEntitlement } from '@/hooks/useBilling'
import ConfirmDialog from '@/components/common/ConfirmDialog'
import KnowledgeUpload from './KnowledgeUpload'
import KnowledgeLink, { SourceLink } from './KnowledgeLink'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get good() { return tokens.status.success },
  get warn() { return tokens.status.warning },
}

const KINDS = [
  ['scripture', 'Scripture'],
  ['commentary', 'Commentary'],
  ['prayer', 'Prayers'],
  ['teaching', 'Teaching'],
  ['text', 'Other'],
]

// Texts whose copyright has expired, so a user can import them without
// wondering. Shown as a hint rather than a restriction — what someone may
// upload for their own private use is theirs to judge, and this app cannot
// know what licences they hold.
const PUBLIC_DOMAIN_HINT =
  'KJV, ASV, WEB, Douay-Rheims and Young’s Literal are all public domain. ' +
  'Most modern translations are not — importing one for your own private use ' +
  'is your call to make.'

export default function KnowledgeBase() {
  const { data: sources = [], isLoading } = useKnowledgeSources()
  const actions = useKnowledgeActions()
  const liveJobs = useLiveJobsBySource()
  const fileActions = useKnowledgeFileActions()
  const { plan } = useEntitlement()

  const [importOpen, setImportOpen] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)

  const runSearch = () => {
    const q = query.trim()
    if (!q) return
    actions.search.mutate({ query: q, limit: 8 }, { onSuccess: setResults })
  }

  return (
    <Box>
      <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 2.5 }}>
        <Box sx={{ flex: 1 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <MenuBookRounded sx={{ color: C.accent, fontSize: 20 }} />
            <Typography sx={{ fontSize: '1rem', color: C.primary }}>Knowledge Base</Typography>
          </Stack>
          <Typography sx={{ fontSize: '0.84rem', color: C.muted, mt: 0.75, lineHeight: 1.7 }}>
            Scripture and other texts you import. WISE searches these and quotes from them
            directly — so a verse comes back in your translation, with its reference,
            rather than from the model’s memory.
          </Typography>
        </Box>
        <Button
          variant="outlined" startIcon={<AddRounded />}
          onClick={() => setImportOpen(true)}
          sx={{ textTransform: 'none', fontSize: '0.84rem', whiteSpace: 'nowrap' }}
        >
          Add a text
        </Button>
      </Stack>

      {/* ── Search ─────────────────────────────────────────────────────── */}
      <TextField
        fullWidth size="small" placeholder="Search your library the way WISE does…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') runSearch() }}
        disabled={sources.length === 0}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchRounded sx={{ fontSize: 18, color: C.muted }} />
            </InputAdornment>
          ),
          endAdornment: actions.search.isPending
            ? <CircularProgress size={16} />
            : null,
        }}
        sx={{ mb: 2 }}
      />

      {results && (
        <Paper sx={{ p: 2, mb: 3, background: 'transparent', border: `1px solid ${C.border}` }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <Typography sx={{ fontSize: '0.8rem', color: C.muted }}>
              {results.passages.length
                ? `${results.passages.length} passage${results.passages.length === 1 ? '' : 's'}`
                : 'Nothing matched'}
            </Typography>
            {results.method && (
              <Tooltip title={
                results.method === 'hybrid'
                  ? 'Found by meaning and by words, merged'
                  : results.method === 'semantic'
                    ? 'Found by meaning'
                    : 'Found by words — semantic search is not configured'
              }>
                <Chip size="small" label={results.method}
                  sx={{ height: 18, fontSize: '0.66rem',
                        background: alpha(C.accent, 0.1), color: C.accent }} />
              </Tooltip>
            )}
            <Box sx={{ flex: 1 }} />
            <Button size="small" onClick={() => { setResults(null); setQuery('') }}
              sx={{ textTransform: 'none', fontSize: '0.76rem', color: C.muted }}>
              Clear
            </Button>
          </Stack>

          {results.passages.length === 0 && (
            <Typography sx={{ fontSize: '0.85rem', color: C.muted, lineHeight: 1.7 }}>
              Nothing in your library matches that. WISE would tell you the same rather
              than filling the gap from memory.
            </Typography>
          )}

          <Stack spacing={2}>
            {results.passages.map((p) => (
              <Box key={p.chunk_id} sx={{ pl: 2, borderLeft: `2px solid ${alpha(C.accent, 0.35)}` }}>
                <Typography sx={{ fontSize: '0.9rem', color: C.secondary, lineHeight: 1.8 }}>
                  {p.content}
                </Typography>
                <Typography sx={{ fontSize: '0.78rem', color: C.accent, mt: 0.75 }}>
                  — {p.reference ?? 'untitled passage'} · {p.source_title}
                </Typography>
              </Box>
            ))}
          </Stack>

          {results.note && (
            <Typography sx={{ fontSize: '0.76rem', color: C.muted, mt: 2, fontStyle: 'italic' }}>
              {results.note}
            </Typography>
          )}
        </Paper>
      )}

      {/* ── The library ────────────────────────────────────────────────── */}
      {isLoading ? (
        <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={22} /></Box>
      ) : sources.length === 0 ? (
        <Paper sx={{ p: 3.5, textAlign: 'center', background: 'transparent',
                     border: `1px dashed ${C.border}` }}>
          <Typography sx={{ fontSize: '0.9rem', color: C.primary, mb: 0.75 }}>
            Nothing imported yet
          </Typography>
          <Typography sx={{ fontSize: '0.84rem', color: C.muted, lineHeight: 1.7,
                            maxWidth: 440, mx: 'auto' }}>
            Upload a translation, link a commentary, paste a psalm — anything you want
            WISE to answer from. Until then it will tell you it has nothing to quote
            rather than guessing.
          </Typography>
        </Paper>
      ) : (
        <Stack spacing={1.25}>
          {sources.map((s) => (
            <SourceRow
              key={s.id}
              source={s}
              job={liveJobs.get(s.id)}
              fileActions={fileActions}
              onDelete={() => setConfirm({ id: s.id, title: s.title })}
            />
          ))}
        </Stack>
      )}

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        actions={actions}
        plan={plan}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm ? `Remove "${confirm.title}"?` : ''}
        body="Every passage from it goes too, and WISE will no longer be able to quote it. Paths already built keep the text of their readings."
        confirmLabel="Remove"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => { actions.remove.mutate(confirm.id); setConfirm(null) }}
      />
    </Box>
  )
}

function SourceRow({ source, job, fileActions, onDelete }) {
  // 'queued' and 'parsing' are not real statuses — the column's CHECK allows
  // only pending, indexing, ready and failed. Left in the list because they
  // cost nothing, but do not trust them to mean anything.
  const busy = ['indexing', 'pending', 'queued', 'parsing'].includes(source.status)
  const pct = jobProgress(job)

  // Stuck: it says it is working, but no job is actually running.
  //
  // A link that fails before its import job is claimed sits at 'pending' for
  // good. `busy` used to disable EVERY control on the row including Remove, so
  // the source could not be deleted, retried or got rid of in any way — which
  // is exactly what happens when the knowledge-link function is not deployed,
  // or a fetch fails, or a worker dies mid-claim.
  //
  // A live job is the evidence that something is really happening. Without
  // one, the row is only claiming to be busy.
  const stuck = busy && !job

  const icon = source.status === 'ready'
    ? <CheckCircleRounded sx={{ fontSize: 17, color: C.good }} />
    : source.status === 'failed'
      ? <ErrorOutlineRounded sx={{ fontSize: 17, color: C.warn }} />
      : <HourglassEmptyRounded sx={{ fontSize: 17, color: C.muted }} />

  return (
    <Box sx={{ border: `1px solid ${C.border}`, borderRadius: 1, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 1.75 }}>
        <Tooltip title={source.error ?? source.status}>{icon}</Tooltip>

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography sx={{ fontSize: '0.9rem', color: C.primary }}>{source.title}</Typography>
            {source.edition && (
              <Chip size="small" label={source.edition}
                sx={{ height: 17, fontSize: '0.65rem',
                      background: alpha(C.accent, 0.1), color: C.accent }} />
            )}
          </Stack>
          <Typography sx={{ fontSize: '0.76rem', color: C.muted }}>
            {/* While a job is running its progress is the only number worth
                showing — chunk_count is still climbing and would read as a
                total that keeps changing. */}
            {job && busy
              ? describeJob(job)
              : (
                <>
                  {source.chunk_count > 0 && `${source.chunk_count.toLocaleString()} passages`}
                  {source.tradition && ` · ${source.tradition}`}
                  {/* Said plainly, because it changes what the search can do. */}
                  {source.status === 'ready' && (
                    source.embedded ? ' · searchable by meaning' : ' · searchable by words'
                  )}
                </>
              )}
          </Typography>
          {source.source_url && (
            <Box sx={{ mt: 0.25 }}>
              <SourceLink url={source.source_url} />
              {source.fetched_at && (
                <Typography component="span" sx={{ fontSize: '0.72rem', color: C.muted, ml: 1 }}>
                  {/* When it was last read matters for a page that changes —
                      "searchable by meaning" says nothing about whether it is
                      still what the site says today. */}
                  read {new Date(source.fetched_at).toLocaleDateString(undefined,
                    { day: 'numeric', month: 'short' })}
                </Typography>
              )}
            </Box>
          )}
        </Box>

        {source.source_origin === 'link' && (
          <Tooltip title="Fetch this page again and re-index it if it has changed">
            <span>
              {/* `busy && !stuck`: a genuinely running import should not be
                  restarted, but a source stuck at 'pending' with no job was
                  disabling the one button that could unstick it. */}
              <IconButton size="small" disabled={busy && !stuck}
                aria-label={`Re-fetch ${source.title}`}
                onClick={() => fileActions.refresh.mutate(source.id)}>
                <SyncRounded sx={{ fontSize: 17, color: stuck ? C.warn : C.muted }} />
              </IconButton>
            </span>
          </Tooltip>
        )}

        {source.storage_path && (
          <>
            <Tooltip title="Download the file this was built from">
              <span>
                {/* Allowed when stuck. The file is already in storage — if the
                    indexing died, getting the original back out is exactly
                    what you want, and blocking it helps nobody. */}
                <IconButton size="small" disabled={busy && !stuck}
                  aria-label={`Download the file behind ${source.title}`}
                  onClick={() => fileActions.download.mutate(source)}>
                  <DownloadRounded sx={{ fontSize: 17, color: C.muted }} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Rebuild from the original file">
              <span>
                <IconButton size="small" disabled={busy && !stuck}
                  aria-label={`Rebuild ${source.title}`}
                  onClick={() => fileActions.reindex.mutate(source.id)}>
                  <RefreshRounded sx={{ fontSize: 17, color: stuck ? C.warn : C.muted }} />
                </IconButton>
              </span>
            </Tooltip>
          </>
        )}

        {/* Never disabled. Removing something is the one action that must
            work in every state — a source you cannot delete because it is
            forever "indexing" is a permanent row in a list you own. Deleting
            mid-index is safe: the chunks cascade, and advance_import_job
            handles its source disappearing underneath it. */}
        <Tooltip title={busy ? 'Remove (this will stop the import)' : 'Remove'}>
          <IconButton size="small" onClick={onDelete} aria-label={`Remove ${source.title}`}>
            <DeleteOutlineRounded sx={{ fontSize: 18, color: C.muted }} />
          </IconButton>
        </Tooltip>
      </Stack>

      {/* A bar that creeps forever is how this hid. Say what is happening. */}
      {stuck && (
        <Box sx={{ px: 1.75, pb: 1.25 }}>
          <Typography sx={{ fontSize: '0.72rem', color: C.warn }}>
            Stopped before it finished indexing. Try again with ↻, or remove it.
          </Typography>
        </Box>
      )}

      {busy && !stuck && (
        <LinearProgress
          variant={pct === null ? 'indeterminate' : 'determinate'}
          value={pct ?? 0}
          sx={{ height: 2 }}
        />
      )}

      {/* What the parser made of the file, and anything that went partly
          wrong. Both matter: "why does my PDF only have 3 passages" is
          otherwise unanswerable. */}
      {(source.parse_note || source.error) && source.status !== 'failed' && (
        <Typography sx={{ fontSize: '0.75rem', color: C.muted, px: 1.75, pb: 1.5,
                          lineHeight: 1.6 }}>
          {[source.parse_note, source.error].filter(Boolean).join(' ')}
        </Typography>
      )}

      {source.status === 'failed' && source.error && (
        <Typography sx={{ fontSize: '0.75rem', color: C.warn, px: 1.75, pb: 1.5,
                          lineHeight: 1.6 }}>
          {source.error}
        </Typography>
      )}
    </Box>
  )
}

function ImportDialog({ open, onClose, actions, plan: _plan }) {
  const [form, setForm] = useState({
    title: '', text: '', tradition: '', kind: 'scripture', edition: '', license_note: '',
  })
  const [estimate, setEstimate] = useState(null)
  const [tab, setTab] = useState('upload')

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }))
    // Any edit invalidates a preview taken from the old text.
    if (k === 'text' || k === 'title') setEstimate(null)
  }

  const canSubmit = form.title.trim() && form.text.trim()

  const preview = () => {
    if (!canSubmit) return
    actions.estimate.mutate(
      { title: form.title, text: form.text, kind: form.kind },
      { onSuccess: setEstimate },
    )
  }

  const submit = () => {
    actions.importSource.mutate(form, {
      onSuccess: () => {
        setForm({ title: '', text: '', tradition: '', kind: 'scripture', edition: '', license_note: '' })
        setEstimate(null)
        onClose()
      },
    })
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: '1.05rem', pb: 0 }}>Add a text</DialogTitle>

      {/* Upload first, because it is what most texts arrive as and the only
          route that handles a whole Bible comfortably. Pasting stays for the
          psalm someone has on the clipboard. */}
      <Tabs
        value={tab} onChange={(_, v) => setTab(v)}
        sx={{ px: 3, minHeight: 40, '& .MuiTab-root': { textTransform: 'none', minHeight: 40 } }}
      >
        <Tab label="Upload files" value="upload" />
        <Tab label="Add a link" value="link" />
        <Tab label="Paste text" value="paste" />
      </Tabs>

      <DialogContent>
        {tab === 'link' ? (
          <Stack spacing={2.25} sx={{ pt: 1 }}>
            <Stack direction="row" spacing={2}>
              <Select size="small" value={form.kind} onChange={set('kind')} sx={{ minWidth: 150 }}>
                {KINDS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </Select>
              <TextField
                label="Tradition (optional)" size="small" fullWidth
                value={form.tradition} onChange={set('tradition')} placeholder="Christian"
              />
            </Stack>
            <KnowledgeLink
              meta={{
                kind: form.kind,
                tradition: form.tradition || undefined,
                license_note: form.license_note || undefined,
              }}
            />
          </Stack>
        ) : tab === 'upload' ? (
          <Stack spacing={2.25} sx={{ pt: 1 }}>
            <Stack direction="row" spacing={2}>
              <Select size="small" value={form.kind} onChange={set('kind')} sx={{ minWidth: 150 }}>
                {KINDS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </Select>
              <TextField
                label="Edition or translation (optional)" size="small" fullWidth
                value={form.edition} onChange={set('edition')} placeholder="KJV"
              />
              <TextField
                label="Tradition (optional)" size="small" fullWidth
                value={form.tradition} onChange={set('tradition')} placeholder="Christian"
              />
            </Stack>

            {/* These apply to every file in the drop, and each file's title
                comes from its own name — so a folder of lesson notes does not
                need naming one by one. */}
            <KnowledgeUpload
              meta={{
                kind: form.kind,
                edition: form.edition || undefined,
                tradition: form.tradition || undefined,
                license_note: form.license_note || undefined,
              }}
            />

            <Stack direction="row" spacing={1} alignItems="flex-start">
              <InfoOutlined sx={{ fontSize: 15, color: C.muted, mt: 0.25 }} />
              <Typography sx={{ fontSize: '0.78rem', color: C.muted, lineHeight: 1.65 }}>
                {PUBLIC_DOMAIN_HINT}
              </Typography>
            </Stack>
          </Stack>
        ) : (
        <Stack spacing={2.25} sx={{ pt: 1 }}>
          <Stack direction="row" spacing={2}>
            <TextField
              label="Title" size="small" fullWidth autoFocus
              value={form.title} onChange={set('title')}
              placeholder="The Holy Bible"
            />
            <Select size="small" value={form.kind} onChange={set('kind')} sx={{ minWidth: 150 }}>
              {KINDS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </Select>
          </Stack>

          <Stack direction="row" spacing={2}>
            <TextField
              label="Edition or translation" size="small" fullWidth
              value={form.edition} onChange={set('edition')} placeholder="KJV"
            />
            <TextField
              label="Tradition" size="small" fullWidth
              value={form.tradition} onChange={set('tradition')} placeholder="Christian"
            />
          </Stack>

          <TextField
            label="The text" fullWidth multiline minRows={8} maxRows={16}
            value={form.text} onChange={set('text')}
            placeholder={'Paste it here.\n\nVerse-numbered lines like "John 3:16 For God so loved…" are detected automatically and each passage keeps its own reference. Plain prose is split by paragraph.'}
          />

          <Stack direction="row" spacing={1} alignItems="flex-start">
            <InfoOutlined sx={{ fontSize: 15, color: C.muted, mt: 0.25 }} />
            <Typography sx={{ fontSize: '0.78rem', color: C.muted, lineHeight: 1.65 }}>
              {PUBLIC_DOMAIN_HINT}
            </Typography>
          </Stack>

          <TextField
            label="Licence note (optional)" size="small" fullWidth
            value={form.license_note} onChange={set('license_note')}
            placeholder="Public domain"
          />

          {estimate && (
            <Paper sx={{ p: 2, background: alpha(C.accent, 0.05),
                         border: `1px solid ${alpha(C.accent, 0.25)}` }}>
              <Typography sx={{ fontSize: '0.85rem', color: C.primary, mb: 1 }}>
                {estimate.estimate.chunks.toLocaleString()} passages,{' '}
                {estimate.estimate.tokens.toLocaleString()} tokens
                {estimate.detected === 'verses' && ' — verse references detected'}
              </Typography>
              {estimate.sample?.length > 0 && (
                <Stack spacing={0.75} sx={{ mt: 1.5 }}>
                  <Typography sx={{ fontSize: '0.72rem', color: C.muted,
                                    textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    How it will be split
                  </Typography>
                  {estimate.sample.map((s, i) => (
                    <Typography key={i} sx={{ fontSize: '0.78rem', color: C.secondary }}>
                      <strong style={{ color: C.accent }}>{s.reference ?? '—'}</strong>{' '}
                      {s.content}…
                    </Typography>
                  ))}
                </Stack>
              )}
            </Paper>
          )}
        </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>
          {/* An upload keeps running after this closes, so the button must not
              say Cancel — it would read as "stop the import". */}
          {tab === 'paste' ? 'Cancel' : 'Done'}
        </Button>
        {tab === 'paste' && (
          <>
            <Button
              onClick={preview}
              disabled={!canSubmit || actions.estimate.isPending}
              sx={{ textTransform: 'none' }}
            >
              {actions.estimate.isPending ? 'Checking…' : 'Preview the split'}
            </Button>
            <Button
              variant="contained"
              onClick={submit}
              disabled={!canSubmit || actions.importSource.isPending}
              sx={{ textTransform: 'none' }}
            >
              {actions.importSource.isPending ? 'Importing…' : 'Import'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}
