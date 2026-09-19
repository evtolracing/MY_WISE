// src/hooks/useKnowledgeUpload.js
//
// Uploading files into the knowledge base, and watching them get indexed.
//
// An import has two halves with very different characters. The upload is short
// and local — it either works or it fails in front of you. The indexing is long
// and remote: a Bible is thousands of passages and several minutes of
// embedding, run by a worker that hands off to itself between slices.
//
// So the two are tracked differently. The upload lives in component state,
// because it belongs to this tab and dies with it. The indexing lives in the
// database, because it does not: close the laptop mid-import and the job keeps
// running, and this hook picks it back up on the next visit.

import { useCallback, useRef, useState } from 'react'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { invokeFunction } from '@/lib/functions'
import { toast } from '@/components/common/WiseToaster'

export const ACCEPTED_EXTENSIONS =
  '.txt,.text,.md,.markdown,.csv,.tsv,.json,.jsonl,.ndjson,.html,.htm,.xml,.docx,.epub,.pdf'

const LIVE = ['queued', 'parsing', 'chunking', 'embedding']

/** Bytes, the way a person reads them. */
export function formatBytes(n) {
  if (!n && n !== 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1_048_576) return `${(n / 1024).toFixed(0)} KB`
  if (n < 10_485_760) return `${(n / 1_048_576).toFixed(1)} MB`
  return `${Math.round(n / 1_048_576)} MB`
}

/**
 * What to say about a job, in words rather than a state name.
 *
 * Deliberately never a bare percentage during parsing: a long silence with
 * "0%" on screen reads as broken, where "reading the file" reads as working.
 */
export function describeJob(job) {
  if (!job) return ''
  switch (job.status) {
    case 'queued':    return 'Waiting to start'
    case 'parsing':   return job.refetch ? 'Fetching the page' : 'Reading the file'
    case 'chunking':  return job.total_chunks
      ? `Storing ${job.stored_chunks.toLocaleString()} of ${job.total_chunks.toLocaleString()} passages`
      : 'Splitting into passages'
    case 'embedding': return job.total_chunks
      ? `Indexing ${job.embedded_chunks.toLocaleString()} of ${job.total_chunks.toLocaleString()} passages`
      : 'Indexing passages'
    case 'done':      return 'Ready'
    case 'failed':    return job.error ?? 'Failed'
    case 'cancelled': return 'Cancelled'
    default:          return job.status
  }
}

/** 0–100, or null while there is nothing honest to show. */
export function jobProgress(job) {
  if (!job || !job.total_chunks) return null
  if (job.status === 'done') return 100
  // Storing is the fast third, embedding the slow two thirds. Weighting them
  // evenly would make the bar leap to a third and then appear to stall.
  const stored = job.stored_chunks / job.total_chunks
  const embedded = job.embedded_chunks / job.total_chunks
  return Math.min(99, Math.round((stored * 0.3 + embedded * 0.7) * 100))
}

// ─── Watching the jobs ────────────────────────────────────────────────────────

export function useImportJobs() {
  const { user } = useAuthStore()
  const qc = useQueryClient()
  // Jobs we have already nudged, so a stalled one is not poked every 2 seconds.
  const poked = useRef(new Map())

  return useQuery({
    queryKey: ['knowledge-jobs', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('knowledge_import_jobs')
        .select('*, knowledge_sources(title, file_name, file_size)')
        .order('created_at', { ascending: false })
        .limit(25)
      if (error) throw error

      const jobs = data ?? []

      // Self-healing. The worker hands off to a fresh invocation between
      // slices; if a hand-off is ever lost — a cold start, a dropped request —
      // the job sits there claimed by nobody and nothing would ever restart
      // it. So a job whose claim has gone stale gets one nudge from here.
      //
      // Safe to do from the client because claim_import_job takes the row with
      // SKIP LOCKED: two nudges cannot produce two workers, and re-running a
      // slice re-does work that is idempotent by construction.
      const now = Date.now()
      for (const j of jobs) {
        if (!LIVE.includes(j.status)) continue
        const idle = now - new Date(j.claimed_at ?? j.updated_at ?? j.created_at).getTime()
        if (idle < 150_000) continue
        if (now - (poked.current.get(j.id) ?? 0) < 120_000) continue
        poked.current.set(j.id, now)
        invokeFunction('knowledge-ingest', { jobId: j.id }).catch(() => {
          // A failed nudge is not worth a toast — the next tick tries again.
        })
      }

      // The library shows status per source, so it has to refresh alongside.
      if (jobs.some((j) => LIVE.includes(j.status))) {
        qc.invalidateQueries({ queryKey: ['knowledge-sources'] })
      }

      return jobs
    },
    // Poll only while something is running. An idle Memory page should not be
    // making a request every two seconds for ever.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((j) => LIVE.includes(j.status)) ? 2000 : false,
  })
}

export function useLiveJobsBySource() {
  const { data: jobs = [] } = useImportJobs()
  const bySource = new Map()
  for (const j of jobs) {
    // Newest first from the query, so the first one seen for a source wins.
    if (!bySource.has(j.source_id)) bySource.set(j.source_id, j)
  }
  return bySource
}

// ─── Uploading ────────────────────────────────────────────────────────────────

let nextId = 1

/**
 * Upload one or more files.
 *
 * Files go up one at a time on purpose. Three 40MB uploads in parallel on a
 * home connection make all three slow and the progress meaningless, and the
 * indexing that follows is queued server-side anyway.
 */
export function useKnowledgeUpload() {
  const qc = useQueryClient()
  const [items, setItems] = useState([])

  const patch = useCallback((id, next) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...next } : it)))
  }, [])

  const clearFinished = useCallback(() => {
    setItems((list) => list.filter((it) => it.state !== 'done' && it.state !== 'failed'))
  }, [])

  const upload = useCallback(async (files, meta = {}) => {
    const queued = Array.from(files).map((file) => ({
      id: nextId++,
      file,
      name: file.name,
      size: file.size,
      state: 'waiting',
      error: null,
      jobId: null,
      sourceId: null,
    }))
    setItems((list) => [...list, ...queued])

    for (const item of queued) {
      try {
        patch(item.id, { state: 'preparing' })

        // Ask permission first. The plan's size limit is checked here, so a
        // file that is too large is refused before a byte of it is sent —
        // rather than after a four-minute upload.
        const grant = await invokeFunction('knowledge-upload-url', {
          fileName: item.file.name,
          fileSize: item.file.size,
          mimeType: item.file.type || '',
          ...meta,
        })

        patch(item.id, {
          state: 'uploading', jobId: grant.job_id, sourceId: grant.source_id,
        })

        const { error: upErr } = await supabase
          .storage.from('knowledge')
          .uploadToSignedUrl(grant.path, grant.token, item.file, {
            contentType: item.file.type || 'application/octet-stream',
          })
        if (upErr) throw upErr

        // Start the worker. From here it hands off to itself, and the job row
        // is what the UI watches.
        await invokeFunction('knowledge-ingest', { jobId: grant.job_id })

        patch(item.id, { state: 'done' })
        qc.invalidateQueries({ queryKey: ['knowledge-sources'] })
        qc.invalidateQueries({ queryKey: ['knowledge-jobs'] })
      } catch (e) {
        const message = e?.message ?? 'The upload failed.'
        patch(item.id, { state: 'failed', error: message })
        toast.error(`${item.name}: ${message}`)
      }
    }
  }, [patch, qc])

  return { items, upload, clearFinished }
}

// ─── Acting on a source or a job ──────────────────────────────────────────────

/**
 * Adding a page or a shared Drive file by its link.
 *
 * The URL is checked again on the server — a check that only runs in the
 * browser is decoration — but checking here too means an obvious mistake comes
 * back instantly instead of after a round trip.
 */
export function useAddLink() {
  const qc = useQueryClient()
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['knowledge-sources'] })
    qc.invalidateQueries({ queryKey: ['knowledge-jobs'] })
  }

  return useMutation({
    mutationFn: (body) => invokeFunction('knowledge-link', body),
    onSuccess: (res) => {
      invalidate()
      toast.info(`Reading ${res.host} — this will appear in your library shortly.`)
    },
    onError: (e) => toast.error(e.message),
  })
}

export function useKnowledgeFileActions() {
  const qc = useQueryClient()
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['knowledge-sources'] })
    qc.invalidateQueries({ queryKey: ['knowledge-jobs'] })
  }

  /**
   * Fetch a linked page again.
   *
   * Separate from reindex because it is a different act: reindex rebuilds from
   * the copy already held, refresh goes back to the network. Refresh skips the
   * re-embedding entirely when the page's hash has not moved, so checking a
   * weekly page costs one request rather than a bill.
   */
  const refresh = useMutation({
    mutationFn: async (sourceId) => {
      const { data, error } = await supabase
        .rpc('refresh_linked_source', { target_source: sourceId })
      if (error) throw error
      // Nudge the worker; it hands off to itself from there.
      await invokeFunction('knowledge-ingest', { jobId: data })
      return data
    },
    onSuccess: () => {
      invalidate()
      toast.info('Checking that page for changes.')
    },
    onError: (e) => toast.error(e.message),
  })

  const reindex = useMutation({
    mutationFn: (sourceId) => invokeFunction('knowledge-ingest', { sourceId, reindex: true }),
    onSuccess: () => {
      invalidate()
      toast.info('Rebuilding this text from the file you uploaded.')
    },
    onError: (e) => toast.error(e.message),
  })

  const cancel = useMutation({
    mutationFn: async (jobId) => {
      const { error } = await supabase.rpc('cancel_import_job', { target_job: jobId })
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  /**
   * Download the file this source was built from.
   *
   * A signed URL rather than a public one: the bucket is private, and a text
   * someone uploaded is theirs, not the internet's.
   */
  const download = useMutation({
    mutationFn: async (source) => {
      if (!source.storage_path) throw new Error('This text was pasted in, so there is no file.')
      const { data, error } = await supabase
        .storage.from('knowledge').createSignedUrl(source.storage_path, 60)
      if (error) throw error

      const a = document.createElement('a')
      a.href = data.signedUrl
      a.download = source.file_name ?? 'source.txt'
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
    onError: (e) => toast.error(e.message),
  })

  return { reindex, refresh, cancel, download }
}
