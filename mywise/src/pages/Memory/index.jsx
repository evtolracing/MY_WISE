import { useState } from 'react'
import {
  Box, Typography, Button, TextField, alpha, Chip,
  IconButton, Select, MenuItem, FormControl,
  InputLabel, CircularProgress, Tooltip, Grid,
} from '@mui/material'
import {
  AddRounded, DeleteRounded, NorthRounded, SouthRounded,
  AccessTimeRounded, AutoAwesomeRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { formatDistanceToNow, differenceInDays, format } from 'date-fns'
import { tokens } from '@/theme'
import {
  useMemory, CATEGORIES, CATEGORY_META, TERM_META, inferTerm,
} from '@/hooks/useMemory'
import { useStaggerAnimation } from '@/lib/entrance'
import KnowledgeBase from '@/components/memory/KnowledgeBase'
import { useConfirm } from '@/hooks/useConfirm'

function ExpiryBadge({ expiresAt }) {
  if (!expiresAt) return null
  const days = differenceInDays(new Date(expiresAt), new Date())
  const color = days <= 2 ? tokens.status.error : tokens.status.warning
  return (
    <Tooltip title={`Expires ${format(new Date(expiresAt), 'MMM d')}`}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
        <AccessTimeRounded sx={{ fontSize: 10, color }} />
        <Typography sx={{ fontSize: '0.62rem', color, fontWeight: 600 }}>
          {days <= 0 ? 'today' : `${days}d`}
        </Typography>
      </Box>
    </Tooltip>
  )
}

function MemoryCard({ memory, onDelete, onPromote, onDemote }) {
  const catMeta  = CATEGORY_META[memory.category] ?? CATEGORY_META.context
  const termMeta = TERM_META[memory.memory_term ?? 'long']
  const isShort  = memory.memory_term === 'short'

  return (
    <motion.div layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.15 }}>
      <Box sx={{
        px: 2, py: 1.75, borderRadius: '10px',
        background: tokens.bg.surface,
        border: `1px solid ${isShort ? alpha(termMeta.color, 0.2) : tokens.border.subtle}`,
        display: 'flex', alignItems: 'flex-start', gap: 1.5,
        transition: 'border-color 0.12s',
        '&:hover': { borderColor: alpha(catMeta.color, 0.35) },
        '&:hover .mem-actions': { opacity: 1 },
        // Touch has no hover, so without this the promote, demote and forget
        // buttons on every memory are permanently invisible on a phone — the
        // row's only actions, unreachable. The rest of the app already does
        // this (Tasks rows, the Kanban card menu, Scripture); Memory was the
        // one that was missed.
        '@media (hover: none)': { '& .mem-actions': { opacity: 1 } },
      }}>
        <Box sx={{ fontSize: '0.95rem', mt: 0.15, flexShrink: 0 }}>{catMeta.emoji}</Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: '0.875rem', color: tokens.text.primary, lineHeight: 1.55 }}>
            {memory.content}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, mt: 0.6, alignItems: 'center', flexWrap: 'wrap' }}>
            <Chip label={catMeta.label} size="small" sx={{ height: 16, fontSize: '0.6rem', bgcolor: alpha(catMeta.color, 0.1), color: catMeta.color, border: 'none' }} />
            <Box sx={{ display: 'flex', gap: '2px' }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Box key={i} sx={{ width: 5, height: 5, borderRadius: '1px', bgcolor: i < Math.round((memory.importance ?? 5) / 2) ? catMeta.color : alpha(catMeta.color, 0.15) }} />
              ))}
            </Box>
            <Typography variant="caption" sx={{ opacity: 0.4 }}>
              {formatDistanceToNow(new Date(memory.created_at), { addSuffix: true })}
            </Typography>
            {isShort && <ExpiryBadge expiresAt={memory.expires_at} />}
            {isShort && (memory.access_count ?? 0) > 0 && (
              <Typography variant="caption" sx={{ opacity: 0.4 }}>referenced {memory.access_count}×</Typography>
            )}
          </Box>
        </Box>
        <Box className="mem-actions" sx={{ display: 'flex', gap: 0.25, opacity: 0, transition: 'opacity 0.12s', flexShrink: 0 }}>
          {isShort ? (
            <Tooltip title="Promote to long-term">
              <IconButton size="small" onClick={() => onPromote(memory.id)}
                sx={{ color: tokens.gold[400], '&:hover': { bgcolor: alpha(tokens.gold[400], 0.1) } }}>
                <NorthRounded sx={{ fontSize: 13 }} />
              </IconButton>
            </Tooltip>
          ) : (
            <Tooltip title="Move to short-term">
              <IconButton size="small" onClick={() => onDemote(memory.id)}
                sx={{ color: '#5BC4E8', '&:hover': { bgcolor: alpha('#5BC4E8', 0.1) } }}>
                <SouthRounded sx={{ fontSize: 13 }} />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title="Forget">
            <IconButton size="small" onClick={() => onDelete(memory.id)}
              sx={{ color: tokens.text.muted, '&:hover': { color: tokens.status.error } }}>
              <DeleteRounded sx={{ fontSize: 13 }} />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>
    </motion.div>
  )
}

function SectionHeader({ termKey, count }) {
  const meta = TERM_META[termKey]
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '10px', flexShrink: 0, bgcolor: alpha(meta.color, 0.1), border: `1px solid ${alpha(meta.color, 0.2)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.95rem' }}>
        {meta.emoji}
      </Box>
      <Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography sx={{ fontSize: '0.9rem', fontWeight: 700, color: tokens.text.primary }}>{meta.label}</Typography>
          <Chip label={count} size="small" sx={{ height: 18, fontSize: '0.65rem', fontWeight: 700, bgcolor: alpha(meta.color, 0.12), color: meta.color, border: 'none' }} />
        </Box>
        <Typography variant="caption">{meta.desc}</Typography>
      </Box>
    </Box>
  )
}

function AddMemoryForm({ onSave, onCancel }) {
  const [form, setForm] = useState({ content: '', category: 'context', importance: 5, memory_term: 'auto' })
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  const autoTerm = inferTerm(form.category, form.importance)
  const effectiveTerm = form.memory_term === 'auto' ? autoTerm : form.memory_term
  const termMeta = TERM_META[effectiveTerm]

  return (
    <Box sx={{ p: 2.5, mb: 2.5, borderRadius: '12px', border: `1px solid ${alpha(tokens.gold[400], 0.2)}`, bgcolor: tokens.bg.overlay }}>
      <Typography sx={{ fontSize: '0.85rem', fontWeight: 700, color: tokens.text.primary, mb: 2 }}>Add Memory</Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <TextField label="Memory content" size="small" autoFocus fullWidth multiline minRows={2}
          value={form.content} onChange={(e) => set('content', e.target.value)}
          placeholder="I prefer deep work in the morning before checking messages…" />
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Category</InputLabel>
            <Select value={form.category} label="Category" onChange={(e) => set('category', e.target.value)}>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{CATEGORY_META[c].emoji} {CATEGORY_META[c].label}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel>Memory type</InputLabel>
            <Select value={form.memory_term} label="Memory type" onChange={(e) => set('memory_term', e.target.value)}>
              <MenuItem value="auto"><Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><AutoAwesomeRounded sx={{ fontSize: 13, color: tokens.gold[400] }} /><span>Auto-detect</span></Box></MenuItem>
              <MenuItem value="short">⏱️ Short-term (7 days)</MenuItem>
              <MenuItem value="long">🧠 Long-term (forever)</MenuItem>
            </Select>
          </FormControl>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, borderRadius: '8px', bgcolor: alpha(termMeta.color, 0.06), border: `1px solid ${alpha(termMeta.color, 0.2)}` }}>
          <Typography sx={{ fontSize: '0.78rem', color: termMeta.color }}>
            {termMeta.emoji} Will save as <strong>{termMeta.label}</strong>{form.memory_term === 'auto' && ' (auto-detected)'}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant="contained" size="small" disabled={!form.content.trim()} onClick={() => onSave({ ...form, memory_term: effectiveTerm })}>Save Memory</Button>
          <Button variant="outlined" size="small" onClick={onCancel}>Cancel</Button>
        </Box>
      </Box>
    </Box>
  )
}

export default function MemoryPage() {
  const containerRef = useStaggerAnimation()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  const [adding, setAdding] = useState(false)
  const { shortTerm, longTerm, isLoading, addMemory, deleteMemory, promoteMemory, demoteMemory } = useMemory()

  const filterFn = (m) => {
    if (catFilter !== 'all' && m.category !== catFilter) return false
    if (search && !m.content.toLowerCase().includes(search.toLowerCase())) return false
    return true
  }
  const filteredShort = shortTerm.filter(filterFn)
  const filteredLong  = longTerm.filter(filterFn)

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 920, mx: 'auto', pb: 8 }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>
            WISE Memory
          </Typography>
          <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted, mt: 0.5 }}>
            What WISE knows about you. Short-term fades. Long-term stays forever.
          </Typography>
        </Box>
        <Button variant="contained" size="small" startIcon={<AddRounded />} onClick={() => setAdding(true)}>Add Memory</Button>
      </Box>

      {/* Summary cards */}
      <Grid container spacing={1.5} sx={{ mb: 3 }}>
        {['short', 'long'].map((term) => {
          const meta  = TERM_META[term]
          const items = term === 'short' ? shortTerm : longTerm
          return (
            <Grid item xs={6} key={term}>
              <Box sx={{ p: 2, borderRadius: '12px', background: `linear-gradient(135deg, ${alpha(meta.color, 0.07)}, transparent)`, border: `1px solid ${alpha(meta.color, 0.2)}` }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                  <Typography sx={{ fontSize: '1.1rem' }}>{meta.emoji}</Typography>
                  <Typography sx={{ fontSize: '0.8rem', fontWeight: 700, color: meta.color }}>{meta.label}</Typography>
                </Box>
                <Typography sx={{ fontSize: '1.6rem', fontWeight: 800, color: tokens.text.primary, lineHeight: 1 }}>{items.length}</Typography>
                <Typography variant="caption">{meta.desc}</Typography>
              </Box>
            </Grid>
          )
        })}
      </Grid>

      {/* Filters */}
      <Box sx={{ display: 'flex', gap: 1, mb: 2.5, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField placeholder="Search…" size="small" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: 200 }} />
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
          {[{ key: 'all', label: 'All', color: tokens.gold[400] }, ...CATEGORIES.map((c) => ({ key: c, label: `${CATEGORY_META[c].emoji} ${CATEGORY_META[c].label}`, color: CATEGORY_META[c].color }))].map(({ key, label, color }) => {
            const active = catFilter === key
            return (
              <Chip key={key} label={label} size="small" onClick={() => setCatFilter(key)}
                sx={{ cursor: 'pointer', bgcolor: active ? alpha(color, 0.12) : tokens.bg.overlay, color: active ? color : tokens.text.secondary, border: `1px solid ${active ? alpha(color, 0.35) : tokens.border.default}`, fontWeight: active ? 700 : 400 }} />
            )
          })}
        </Box>
      </Box>

      {/* Add form */}
      <AnimatePresence>
        {adding && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <AddMemoryForm onSave={(form) => { addMemory(form); setAdding(false) }} onCancel={() => setAdding(false)} />
          </motion.div>
        )}
      </AnimatePresence>

      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress size={22} sx={{ color: tokens.gold[400] }} /></Box>
      ) : (
        <Grid container spacing={3}>
          {/* Short-term */}
          <Grid item xs={12} md={6}>
            <SectionHeader termKey="short" count={filteredShort.length} />
            {filteredShort.length === 0 ? (
              <Box sx={{ py: 5, textAlign: 'center', borderRadius: '12px', border: `1px dashed ${alpha('#5BC4E8', 0.2)}` }}>
                <Typography sx={{ fontSize: '1.5rem', mb: 0.5 }}>⏱️</Typography>
                <Typography variant="caption" sx={{ color: tokens.text.muted, display: 'block' }}>No short-term memories.</Typography>
                <Typography variant="caption" sx={{ color: tokens.text.muted, opacity: 0.5 }}>Temporary context — mood, current projects, recent events.</Typography>
              </Box>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                <AnimatePresence>
                  {filteredShort.map((m) => (
                    <MemoryCard key={m.id} memory={m} onPromote={promoteMemory} onDemote={demoteMemory}
                      onDelete={(id) => confirm({
                        title: 'Forget this?',
                        body: `WISE will no longer know: "${m.content}"`,
                        confirmLabel: 'Forget',
                        onConfirm: () => deleteMemory(id),
                      })} />
                  ))}
                </AnimatePresence>
              </Box>
            )}
          </Grid>

          {/* Long-term */}
          <Grid item xs={12} md={6}>
            <SectionHeader termKey="long" count={filteredLong.length} />
            {filteredLong.length === 0 ? (
              <Box sx={{ py: 5, textAlign: 'center', borderRadius: '12px', border: `1px dashed ${alpha(tokens.gold[400], 0.2)}` }}>
                <Typography sx={{ fontSize: '1.5rem', mb: 0.5 }}>🧠</Typography>
                <Typography variant="caption" sx={{ color: tokens.text.muted, display: 'block' }}>No long-term memories yet.</Typography>
                <Typography variant="caption" sx={{ color: tokens.text.muted, opacity: 0.5 }}>Identity, values, goals, and relationships live here permanently.</Typography>
              </Box>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                <AnimatePresence>
                  {filteredLong.map((m) => (
                    <MemoryCard key={m.id} memory={m} onPromote={promoteMemory} onDemote={demoteMemory}
                      onDelete={(id) => confirm({
                        title: 'Forget this?',
                        body: `WISE will no longer know: "${m.content}"`,
                        confirmLabel: 'Forget',
                        onConfirm: () => deleteMemory(id),
                      })} />
                  ))}
                </AnimatePresence>
              </Box>
            )}
          </Grid>
        </Grid>
      )}

      {/* ── Knowledge Base ──────────────────────────────────────────────
          Placed above the explainer rather than below it: what WISE is
          allowed to quote is a larger idea than what it remembers about you,
          and burying it under a footer would hide the feature. */}
      <Box sx={{ mt: 5, pt: 4, borderTop: `1px solid ${tokens.border.default}` }}>
        <KnowledgeBase />
      </Box>

      {/* How it works */}
      <Box sx={{ mt: 5, p: 2.5, borderRadius: '12px', bgcolor: tokens.bg.surface, border: `1px solid ${tokens.border.subtle}` }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
          <AutoAwesomeRounded sx={{ fontSize: 13, color: tokens.gold[400] }} />
          <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>How WISE Memory works</Typography>
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
          {/* These four described behaviour no code performed. Auto-extraction
              was a function nothing called; expiry was never scheduled, only
              hidden by a filter; auto-promotion depended on a counter that was
              never incremented; and WISE was never shown a memory at all.
              All four are now true — but the wording says what happens, not
              what would be nice, because a page that overstates itself is how
              this went unnoticed for months. */}
          {[
            ['💬', 'Ask WISE to remember something and it will, mid-conversation.'],
            ['🧠', 'WISE is told your most important memories at the start of every chat.'],
            ['⏱️', 'Short-term memories are deleted 7 days after they lapse.'],
            ['↑',  'A short-term memory WISE refers to 3 times becomes long-term.'],
          ].map(([emoji, text], i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1 }}>
              <Typography sx={{ fontSize: '0.85rem', flexShrink: 0 }}>{emoji}</Typography>
              <Typography variant="caption" sx={{ lineHeight: 1.5 }}>{text}</Typography>
            </Box>
          ))}
        </Box>
      </Box>

      {confirmDialog}
    </Box>
  )
}
