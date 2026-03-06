import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '@/components/common/WiseToaster'
import { goalKeys } from '@/hooks/useGoals'
import { taskKeys } from '@/hooks/useTasks'

const SUPPORTED_TYPES = [
  'text/plain',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]

// ─── Load a UMD script via <script> tag and return its global ────────────────
function loadScript(url, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName])
  return new Promise((resolve, reject) => {
    const s   = document.createElement('script')
    s.src     = url
    s.async   = true
    s.onload  = () => resolve(window[globalName])
    s.onerror = () => reject(new Error(`Failed to load ${url}`))
    document.head.appendChild(s)
  })
}

// ─── Extract plaintext from file ─────────────────────────────────────────────
async function extractText(file) {
  // Plain text — fastest path
  if (file.type === 'text/plain') {
    return file.text()
  }

  // PDF — use pdfjs-dist loaded dynamically from CDN to avoid bundle bloat
  if (file.type === 'application/pdf') {
    const pdfjsLib = await import(
      /* @vite-ignore */ 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.3.136/pdf.min.mjs'
    )
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.3.136/pdf.worker.min.mjs'

    const arrayBuffer = await file.arrayBuffer()
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise
    const pages = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const page    = await pdf.getPage(i)
      const content = await page.getTextContent()
      pages.push(content.items.map((item) => item.str).join(' '))
    }
    return pages.join('\n')
  }

  // DOCX — load mammoth as a UMD script (dynamic import() doesn't work for UMD)
  if (
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.type === 'application/msword'
  ) {
    const mammoth     = await loadScript('https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js', 'mammoth')
    const arrayBuffer = await file.arrayBuffer()
    const result      = await mammoth.extractRawText({ arrayBuffer })
    return result.value
  }

  throw new Error('Unsupported file type')
}

// ─── useDocumentImport hook ───────────────────────────────────────────────────
export function useDocumentImport() {
  const { user } = useAuthStore()
  const qc       = useQueryClient()

  const [loading,   setLoading]   = useState(false)
  const [extracted, setExtracted] = useState(null)   // { goals: [], tasks: [] }
  const [docId,     setDocId]     = useState(null)
  const [fileName,  setFileName]  = useState(null)

  // ── Parse a file ────────────────────────────────────────────────────────
  async function importFile(file) {
    if (!SUPPORTED_TYPES.includes(file.type)) {
      toast.error('Supported formats: PDF, DOCX, TXT')
      return
    }
    if (!user) { toast.error('Please sign in first'); return }

    setLoading(true)
    setExtracted(null)

    try {
      // 1. Create document record so we can track progress
      const { data: doc, error: docErr } = await supabase
        .from('documents')
        .insert({ user_id: user.id, name: file.name, size: file.size, mime_type: file.type })
        .select()
        .single()
      if (docErr) throw docErr

      // 2. Extract text client-side
      const text = await extractText(file)
      if (!text?.trim()) throw new Error('Could not extract any text from this file.')

      // 3. Get fresh auth token
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Not authenticated')

      // 4. Call edge function
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/parse-document`,
        {
          method:  'POST',
          headers: {
            'Content-Type':  'application/json',
            Authorization:   `Bearer ${token}`,
          },
          body: JSON.stringify({ document_id: doc.id, text, file_name: file.name }),
        }
      )

      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`AI parsing failed (${res.status}): ${body}`)
      }

      const { extracted: result } = await res.json()
      const goals = result?.goals ?? []
      const tasks = result?.tasks ?? []

      if (goals.length + tasks.length === 0) {
        toast.info('No actionable items found in this document.')
      }

      setExtracted({ goals, tasks })
      setDocId(doc.id)
      setFileName(file.name)
    } catch (err) {
      console.error('[useDocumentImport] importFile error:', err)
      toast.error(`Failed to parse document: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  // ── Save selected items to DB ────────────────────────────────────────────
  async function confirmImport(selectedGoals, selectedTasks, lifeAreaMap) {
    const total = selectedGoals.length + selectedTasks.length
    if (total === 0) { toast.error('Nothing selected'); return }

    const toastId = toast.loading(`Saving ${total} item${total !== 1 ? 's' : ''}…`)
    try {
      if (selectedGoals.length) {
        const rows = selectedGoals.map((g) => ({
          user_id:      user.id,
          title:        g.title,
          description:  g.description || null,
          target_date:  g.target_date  || null,
          life_area_id: lifeAreaMap[g.life_area] ?? null,
          status:       'active',
          progress:     0,
        }))
        const { error } = await supabase.from('goals').insert(rows)
        if (error) throw error
        qc.invalidateQueries({ queryKey: goalKeys.all })
      }

      if (selectedTasks.length) {
        const rows = selectedTasks.map((t) => ({
          user_id:      user.id,
          title:        t.title,
          description:  t.description || null,
          due_date:     t.due_date    || null,
          priority:     t.priority    || 'medium',
          status:       'todo',
          life_area_id: lifeAreaMap[t.life_area] ?? null,
        }))
        const { error } = await supabase.from('tasks').insert(rows)
        if (error) throw error
        qc.invalidateQueries({ queryKey: taskKeys.all })
      }

      toast.success(
        `Imported ${selectedGoals.length} goal${selectedGoals.length !== 1 ? 's' : ''} + ${selectedTasks.length} task${selectedTasks.length !== 1 ? 's' : ''}`,
        { id: toastId }
      )
      reset()
    } catch (err) {
      console.error('[useDocumentImport] confirmImport error:', err)
      toast.error(`Import failed: ${err.message}`, { id: toastId })
    }
  }

  function reset() {
    setExtracted(null)
    setDocId(null)
    setFileName(null)
    setLoading(false)
  }

  return { loading, extracted, docId, fileName, importFile, confirmImport, reset }
}
