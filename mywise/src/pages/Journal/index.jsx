import { useState } from 'react'
import {
  Box, Typography, Button, TextField, Chip, alpha,
  IconButton, InputAdornment, CircularProgress, Slider, useMediaQuery,
} from '@mui/material'
import {
  AddRounded, SearchRounded, AutoAwesomeRounded,
  DeleteRounded, EditRounded,
} from '@mui/icons-material'
import TextareaAutosize from 'react-textarea-autosize'
import { format } from 'date-fns'
import { motion } from 'framer-motion'
import { tokens } from '@/theme'
import { useJournal } from '@/hooks/useJournal'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import AnimatedList from '@/components/common/AnimatedList'
import { useStaggerAnimation } from '@/lib/entrance'
import { palette } from '@/lib/palette'
import { useConfirm } from '@/hooks/useConfirm'
import { useOpenOnArrival } from '@/hooks/useOpenOnArrival'

const MOOD_LABELS = { 1:'😔', 2:'😕', 3:'😐', 4:'🙂', 5:'😊', 6:'😄', 7:'🌟', 8:'🔥', 9:'✨', 10:'🚀' }
const MOOD_COLORS = palette(() => ({
  1: '#E57373', 2: '#EF9A9A', 3: '#FFCC80', 4: '#FFF176', 5: '#A5D6A7',
  6: '#69F0AE', 7: '#40C4FF', 8: tokens.gold[400], 9: '#FFD700', 10: '#FF6B35',
}))

const JOURNAL_PROMPTS = [
  "What am I most grateful for today?",
  "What's one thing I could have done better?",
  "What did I learn today?",
  "What am I avoiding, and why?",
  "What would make tomorrow great?",
  "What's something I'm proud of recently?",
]

// ─── Entry card ───────────────────────────────────────────────────────────────
function EntryCard({ entry, onEdit, onDelete }) {
  const mood     = entry.mood
  const preview  = entry.content?.slice(0, 180) + (entry.content?.length > 180 ? '…' : '')
  const moodColor = mood ? MOOD_COLORS[mood] : null

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <Box sx={{
        p: 2.25, borderRadius: '12px', cursor: 'pointer',
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        transition: 'all 0.12s',
        '&:hover': { borderColor: alpha(tokens.gold[400], 0.3), transform: 'translateY(-1px)' },
        position: 'relative',
      }}
        onClick={() => onEdit(entry)}
      >
        {/* Mood stripe */}
        {moodColor && (
          <Box sx={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: 3, borderRadius: '3px 0 0 3px', bgcolor: moodColor }} />
        )}

        <Box sx={{ pl: moodColor ? 1 : 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 1 }}>
            <Box sx={{ flex: 1 }}>
              {entry.title && (
                <Typography sx={{ fontSize: '0.92rem', fontWeight: 600, color: tokens.text.primary, mb: 0.25 }}>
                  {entry.title}
                </Typography>
              )}
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Typography variant="caption">
                  {format(new Date(entry.created_at), 'EEEE, MMM d · h:mm a')}
                </Typography>
                {mood && (
                  <Typography sx={{ fontSize: '0.8rem' }}>{MOOD_LABELS[mood]}</Typography>
                )}
                {entry.word_count && (
                  <Typography variant="caption">{entry.word_count} words</Typography>
                )}
              </Box>
            </Box>
            <Box sx={{ display: 'flex', gap: 0.25 }} onClick={(e) => e.stopPropagation()}>
              <IconButton size="small" onClick={() => onDelete(entry.id)} sx={{ color: tokens.text.muted }}>
                <DeleteRounded sx={{ fontSize: 14 }} />
              </IconButton>
            </Box>
          </Box>

          <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary, lineHeight: 1.6 }}>
            {preview}
          </Typography>

          {entry.tags?.length > 0 && (
            <Box sx={{ display: 'flex', gap: 0.5, mt: 1.25, flexWrap: 'wrap' }}>
              {entry.tags.map((t) => (
                <Chip key={t} label={`#${t}`} size="small" sx={{ height: 18, fontSize: '0.65rem', opacity: 0.6 }} />
              ))}
            </Box>
          )}
        </Box>
      </Box>
    </motion.div>
  )
}

// ─── Entry editor ─────────────────────────────────────────────────────────────
function EntryEditor({ entry, onSave, onCancel, onGeneratePrompt }) {
  // 600px matches the theme's own phone breakpoint for the 16px input rule.
  const isPhone = useMediaQuery('(max-width:600px)')
  const [form, setForm] = useState({
    title:   entry?.title   ?? '',
    content: entry?.content ?? '',
    mood:    entry?.mood    ?? 5,
    tags:    entry?.tags    ?? [],
    tagInput: '',
  })
  const [loadingPrompt, setLoadingPrompt] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const handlePrompt = async () => {
    setLoadingPrompt(true)
    try {
      const prompt = await onGeneratePrompt()
      if (prompt) set('content', (form.content ? form.content + '\n\n' : '') + prompt + '\n\n')
    } finally {
      setLoadingPrompt(false)
    }
  }

  const addTag = () => {
    const t = form.tagInput.trim().toLowerCase()
    if (t && !form.tags.includes(t)) set('tags', [...form.tags, t])
    set('tagInput', '')
  }

  const wordCount = form.content.trim().split(/\s+/).filter(Boolean).length

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {/* Title */}
      <TextField
        placeholder="Title (optional)"
        value={form.title}
        onChange={(e) => set('title', e.target.value)}
        fullWidth
        InputProps={{ disableUnderline: true, style: { fontSize: '1.1rem', fontWeight: 600 } }}
        variant="standard"
      />

      {/* AI prompt button */}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        <Button
          size="small" variant="outlined"
          onClick={handlePrompt}
          disabled={loadingPrompt}
          startIcon={loadingPrompt
            ? <CircularProgress size={12} color="inherit" />
            : <AutoAwesomeRounded sx={{ fontSize: 14 }} />
          }
          sx={{ fontSize: '0.75rem' }}
        >
          {loadingPrompt ? 'Generating…' : 'WISE prompt'}
        </Button>
        <Typography variant="caption">{wordCount} words</Typography>
      </Box>

      {/* Content */}
      <Box sx={{
        borderRadius: '10px', background: tokens.bg.overlay,
        border: `1px solid ${tokens.border.subtle}`,
        p: 1.5, minHeight: 200,
        '&:focus-within': { borderColor: alpha(tokens.gold[400], 0.35) },
        transition: 'border-color 0.15s',
      }}>
        <TextareaAutosize
          value={form.content}
          onChange={(e) => set('content', e.target.value)}
          placeholder="What's on your mind today?"
          minRows={8}
          style={{
            width: '100%', background: 'transparent', border: 'none', outline: 'none',
            resize: 'none', fontFamily: '"Geist", sans-serif',
            // 16px on phones, and not a pixel less.
            //
            // iOS Safari zooms the page in when a field under 16px is focused,
            // and does not zoom back out. The theme has this rule, but only for
            // MuiInputBase — this is a raw textarea, so it never saw it, and
            // tapping into the journal left the whole app magnified with the
            // caret somewhere off-screen. That is what "it doesn't format" was.
            fontSize: isPhone ? '16px' : '0.9rem',
            lineHeight: 1.75, color: tokens.text.primary,
          }}
          // Not on a phone. The sheet is still animating in when this mounts,
          // and focusing mid-animation opens the keyboard against a moving,
          // transformed element — iOS then cannot scroll the caret into view
          // and you get a keyboard over a field you cannot see. On a desktop
          // there is no keyboard to fight, so it stays.
          autoFocus={!entry && !isPhone}
        />
      </Box>

      {/* Mood */}
      <Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
          <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Mood
          </Typography>
          <Typography sx={{ fontSize: '1.1rem' }}>{MOOD_LABELS[form.mood] ?? '😐'}</Typography>
        </Box>
        <Slider
          value={form.mood}
          onChange={(_, v) => set('mood', v)}
          min={1} max={10} step={1} marks
          sx={{
            color: MOOD_COLORS[form.mood] ?? tokens.gold[400],
            '& .MuiSlider-thumb': { width: 16, height: 16 },
          }}
        />
      </Box>

      {/* Tags */}
      <Box>
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: 0.75 }}>
          {form.tags.map((t) => (
            <Chip key={t} label={`#${t}`} size="small" onDelete={() => set('tags', form.tags.filter((x) => x !== t))} />
          ))}
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <TextField size="small" placeholder="Add tag…" value={form.tagInput}
            onChange={(e) => set('tagInput', e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag() } }}
            sx={{ flex: 1 }}
          />
          <Button size="small" variant="outlined" onClick={addTag} disabled={!form.tagInput.trim()}>Add</Button>
        </Box>
      </Box>

      <Box sx={{ display: 'flex', gap: 1.5, pt: 1 }}>
        <Button variant="contained" onClick={() => onSave(form)} disabled={!form.content.trim()} sx={{ flex: 1 }}>
          {entry ? 'Save Changes' : 'Save Entry'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function JournalPage() {
  const containerRef    = useStaggerAnimation()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [search, setSearch]   = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing]   = useState(null)

  const { entries, isLoading, createEntry, updateEntry, deleteEntry, generatePrompt } = useJournal(search)

  const openCreate = () => { setEditing(null); setDrawerOpen(true) }

  // "New …" from the ⌘K box arrives as ?new=1; consumed once, then stripped.
  useOpenOnArrival('new', openCreate)
  const openEdit   = (e)  => { setEditing(e);   setDrawerOpen(true) }

  const handleSave = (data) => {
    if (editing) updateEntry({ id: editing.id, ...data })
    else createEntry(data)
    setDrawerOpen(false)
    setEditing(null)
  }

  const totalWords = entries.reduce((s, e) => s + (e.word_count ?? 0), 0)

  return (
    <Box ref={containerRef} sx={{ display: 'flex', height: '100%', overflow: 'hidden' }}>

      {/* Sidebar — entry list */}
      <Box sx={{
        width: { xs: '100%', md: 320 }, flexShrink: 0,
        display: 'flex', flexDirection: 'column',
        borderRight: `1px solid ${tokens.border.subtle}`,
        background: tokens.bg.surface,
        overflow: 'hidden',
      }}>
        {/* Header */}
        <Box sx={{ px: 2.5, pt: 2.5, pb: 1.5, borderBottom: `1px solid ${tokens.border.subtle}`, flexShrink: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '1.6rem', color: tokens.text.primary }}>
              Journal
            </Typography>
            <Button variant="contained" size="small" startIcon={<AddRounded />} onClick={openCreate}>
              Write
            </Button>
          </Box>
          <Typography variant="caption">{entries.length} entries · {totalWords.toLocaleString()} words</Typography>
          <TextField
            placeholder="Search entries…"
            size="small" fullWidth sx={{ mt: 1.5 }}
            value={search} onChange={(e) => setSearch(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded sx={{ fontSize: 15, color: tokens.text.muted }} /></InputAdornment> }}
          />
        </Box>

        {/* Entry list */}
        <Box sx={{ flex: 1, overflow: 'auto', p: 1.5 }}>
          {isLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={20} sx={{ color: tokens.gold[400] }} />
            </Box>
          ) : entries.length === 0 ? (
            <Box sx={{ py: 6, textAlign: 'center' }}>
              <Typography sx={{ fontSize: '2rem', mb: 1 }}>✍️</Typography>
              <Typography variant="caption" sx={{ display: 'block', color: tokens.text.muted }}>
                {search ? 'No entries match.' : 'Your first entry is waiting.'}
              </Typography>
            </Box>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <AnimatedList>
                {entries.map((entry) => (
                  <EntryCard
                    key={entry.id}
                    entry={entry}
                    onEdit={openEdit}
                    onDelete={(id) => confirm({
                      title: entry.title ? `Delete "${entry.title}"?` : 'Delete this entry?',
                      body: 'This is something you wrote. There is no undo and no copy kept.',
                      onConfirm: () => deleteEntry(id),
                    })}
                  />
                ))}
              </AnimatedList>
            </Box>
          )}
        </Box>
      </Box>

      {/* Right panel — today's prompt or stats on desktop */}
      <Box sx={{ flex: 1, display: { xs: 'none', md: 'flex' }, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', p: 4, textAlign: 'center' }}>
        <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '1.8rem', color: tokens.text.primary, mb: 1.5 }}>
          {format(new Date(), 'EEEE')}
        </Typography>
        <Typography sx={{ fontSize: '0.9rem', color: tokens.text.muted, mb: 3, maxWidth: 380, lineHeight: 1.6 }}>
          &quot;{JOURNAL_PROMPTS[new Date().getDay() % JOURNAL_PROMPTS.length]}&quot;
        </Typography>
        <Button variant="outlined" size="large" startIcon={<EditRounded />} onClick={openCreate}>
          Write today&apos;s entry
        </Button>
      </Box>

      {/* Editor drawer */}
      <WiseDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setEditing(null) }}
        title={editing ? format(new Date(editing.created_at), 'MMMM d, yyyy') : "New Entry"}
        side={typeof window !== 'undefined' && window.innerWidth > 768 ? 'right' : 'bottom'}
      >
        <EntryEditor
          entry={editing}
          onSave={handleSave}
          onCancel={() => { setDrawerOpen(false); setEditing(null) }}
          onGeneratePrompt={generatePrompt}
        />
      </WiseDrawer>


      {confirmDialog}
    </Box>
  )
}
