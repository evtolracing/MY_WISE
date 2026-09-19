// src/components/memory/KnowledgeUpload.jsx
//
// Dropping files into the knowledge base.
//
// The design problem here is waiting. A whole Bible takes minutes to index, and
// a screen that says nothing for four minutes is indistinguishable from one
// that has crashed — so every stage says what it is doing in words, and the
// words change often enough to prove something is happening.
//
// The second problem is that the wait outlives the tab. Someone drops in a
// Bible, sees it start, and closes the laptop. The job carries on server-side,
// so this panel is written to be joined halfway: it reads progress from the job
// rows rather than from anything it remembers, and looks the same whether the
// import started ten seconds ago in this tab or ten minutes ago in another.

import { useRef, useState } from 'react'
import {
  Box, Typography, Stack, Button, LinearProgress, IconButton, Tooltip,
  Chip, alpha, Collapse,
} from '@mui/material'
import {
  UploadFileRounded, CloseRounded, CheckCircleRounded, ErrorOutlineRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import {
  useKnowledgeUpload, useImportJobs, describeJob, jobProgress, formatBytes,
  ACCEPTED_EXTENSIONS, useKnowledgeFileActions,
} from '@/hooks/useKnowledgeUpload'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get good() { return tokens.status.success },
  get warn() { return tokens.status.warning },
}

const LIVE = ['queued', 'parsing', 'chunking', 'embedding']

const UPLOAD_LABEL = {
  waiting: 'Waiting',
  preparing: 'Checking',
  uploading: 'Uploading',
  done: 'Uploaded',
  failed: 'Failed',
}

export default function KnowledgeUpload({ meta }) {
  const { items, upload, clearFinished } = useKnowledgeUpload()
  const { data: jobs = [] } = useImportJobs()
  const { cancel } = useKnowledgeFileActions()
  const inputRef = useRef(null)
  const [dragging, setDragging] = useState(false)

  // Jobs still running that this tab did not start — an import from another
  // device, or from before a reload. Shown for the same reason the tab's own
  // uploads are: the library row would otherwise just say "indexing" with no
  // sense of how far along it is or how long is left.
  const mine = new Set(items.map((i) => i.jobId).filter(Boolean))
  const elsewhere = jobs.filter((j) => LIVE.includes(j.status) && !mine.has(j.id))

  const pick = (fileList) => {
    if (fileList?.length) upload(fileList, meta)
  }

  const onDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    // Folders come through as directory entries with no file data; taking only
    // real files keeps a dropped folder from queueing an empty item per child.
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.size > 0)
    pick(files)
  }

  const busy = items.some((i) => i.state !== 'done' && i.state !== 'failed')
  const finished = items.filter((i) => i.state === 'done' || i.state === 'failed').length

  return (
    <Box>
      {/* ── The target ──────────────────────────────────────────────────── */}
      <Box
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        sx={{
          px: 3, py: 3.5, textAlign: 'center', cursor: 'pointer', borderRadius: 1.5,
          border: `1px dashed ${dragging ? C.accent : C.border}`,
          background: dragging ? alpha(C.accent, 0.06) : 'transparent',
          transition: 'border-color 120ms, background 120ms',
          '&:hover': { borderColor: alpha(C.accent, 0.5) },
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED_EXTENSIONS}
          hidden
          onChange={(e) => { pick(e.target.files); e.target.value = '' }}
        />
        <UploadFileRounded sx={{ fontSize: 26, color: dragging ? C.accent : C.muted, mb: 1 }} />
        <Typography sx={{ fontSize: '0.9rem', color: C.primary }}>
          Drop files here, or choose them
        </Typography>
        <Typography sx={{ fontSize: '0.79rem', color: C.muted, mt: 0.75, lineHeight: 1.7,
                          maxWidth: 460, mx: 'auto' }}>
          A whole Bible, a textbook, a folder of lesson notes. Text, Markdown, PDF,
          EPUB, Word, CSV and JSON. Large files index in the background — you can
          close this and come back.
        </Typography>
        <Typography sx={{ fontSize: '0.75rem', color: C.muted, mt: 1.25, fontStyle: 'italic' }}>
          {/* Said here rather than discovered later: a CSV or JSON Bible with
              book, chapter and verse columns is the only format that yields
              exact references for every passage. */}
          A CSV or JSON Bible with book, chapter and verse columns gives the most
          accurate citations.
        </Typography>
      </Box>

      {/* ── This tab's uploads ──────────────────────────────────────────── */}
      <Collapse in={items.length > 0}>
        <Stack spacing={1} sx={{ mt: 2 }}>
          {items.map((item) => {
            const job = jobs.find((j) => j.id === item.jobId)
            return (
              <FileRow
                key={item.id}
                name={item.name}
                size={item.size}
                uploadState={item.state}
                uploadError={item.error}
                job={job}
                onCancel={job && LIVE.includes(job.status)
                  ? () => cancel.mutate(job.id)
                  : null}
              />
            )
          })}

          {finished > 0 && !busy && (
            <Button
              size="small" onClick={clearFinished}
              sx={{ alignSelf: 'flex-start', textTransform: 'none', color: C.muted,
                    fontSize: '0.78rem' }}
            >
              Clear finished
            </Button>
          )}
        </Stack>
      </Collapse>

      {/* ── Imports still running from elsewhere ────────────────────────── */}
      {elsewhere.length > 0 && (
        <Stack spacing={1} sx={{ mt: 2 }}>
          <Typography sx={{ fontSize: '0.75rem', color: C.muted, textTransform: 'uppercase',
                            letterSpacing: '0.06em' }}>
            Still indexing
          </Typography>
          {elsewhere.map((job) => (
            <FileRow
              key={job.id}
              name={job.knowledge_sources?.title ?? job.knowledge_sources?.file_name ?? 'A text'}
              size={job.knowledge_sources?.file_size}
              uploadState="done"
              job={job}
              onCancel={() => cancel.mutate(job.id)}
            />
          ))}
        </Stack>
      )}
    </Box>
  )
}

function FileRow({ name, size, uploadState, uploadError, job, onCancel }) {
  const failed = uploadState === 'failed' || job?.status === 'failed'
  const done = job?.status === 'done'
  const pct = jobProgress(job)

  // What to say, in order of what the person most needs to know: an error, then
  // where the indexing has got to, then the upload itself.
  const detail = failed
    ? (uploadError ?? job?.error ?? 'Something went wrong.')
    : job
      ? describeJob(job)
      : UPLOAD_LABEL[uploadState] ?? uploadState

  const icon = failed
    ? <ErrorOutlineRounded sx={{ fontSize: 17, color: C.warn }} />
    : done
      ? <CheckCircleRounded sx={{ fontSize: 17, color: C.good }} />
      : null

  return (
    <Box sx={{ border: `1px solid ${C.border}`, borderRadius: 1, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 1.75, py: 1.25 }}>
        {icon}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="baseline">
            <Typography sx={{
              fontSize: '0.86rem', color: C.primary,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {name}
            </Typography>
            {size > 0 && (
              <Typography sx={{ fontSize: '0.72rem', color: C.muted, whiteSpace: 'nowrap' }}>
                {formatBytes(size)}
              </Typography>
            )}
          </Stack>
          <Typography sx={{
            fontSize: '0.76rem', lineHeight: 1.55,
            color: failed ? C.warn : C.muted,
          }}>
            {detail}
          </Typography>
        </Box>

        {pct !== null && !done && !failed && (
          <Chip size="small" label={`${pct}%`}
            sx={{ height: 19, fontSize: '0.7rem',
                  background: alpha(C.accent, 0.12), color: C.accent }} />
        )}

        {onCancel && (
          <Tooltip title="Stop this import">
            <IconButton size="small" onClick={onCancel}>
              <CloseRounded sx={{ fontSize: 16, color: C.muted }} />
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      {/* Indeterminate until there is a real number — a bar sitting at 0% for
          a minute while a PDF is parsed reads as stuck. */}
      {!done && !failed && (
        <LinearProgress
          variant={pct === null ? 'indeterminate' : 'determinate'}
          value={pct ?? 0}
          sx={{
            height: 2, backgroundColor: alpha(C.accent, 0.1),
            '& .MuiLinearProgress-bar': { backgroundColor: C.accent },
          }}
        />
      )}
    </Box>
  )
}
