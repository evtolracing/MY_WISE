import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'
import { withSchemaFallback, isMissingSchema } from '@/lib/pendingMigration'

// ─── Query keys ───────────────────────────────────────────────────────────────
export const taskKeys = {
  all:     ['tasks'],
  list:    (filters) => ['tasks', 'list', filters],
  detail:  (id)      => ['tasks', 'detail', id],
  subtasks:(id)      => ['tasks', 'subtasks', id],
}

// Stable empty filters object — prevents new query key on every render
const EMPTY_FILTERS = {}

// ─── Helper: what a task write makes stale ───────────────────────────────────
//
// The task lists, obviously — and the folder counts, which are NOT derived
// from them. `project_progress` is its own query, and the sidebar and the
// folder bar render straight off it, so without this a task created in a
// folder, completed, or moved out of one leaves the number beside that folder
// frozen for the rest of the session. Nothing refetches it: the app turns
// window-focus refetching off globally.
function invalidateTaskWrites(qc) {
  qc.invalidateQueries({ queryKey: taskKeys.all })
  qc.invalidateQueries({ queryKey: ['projects', 'progress'] })
}

// ─── Helper: update a task in ALL cached list queries ────────────────────────
function updateTaskInAllLists(qc, id, updater) {
  qc.getQueriesData({ queryKey: ['tasks', 'list'] }).forEach(([key, data]) => {
    if (!Array.isArray(data)) return
    qc.setQueryData(key, data.map((t) => (t.id === id ? updater(t) : t)))
  })
}

// ─── Helper: snapshot ALL list caches for rollback ──────────────────────────
function snapshotAllLists(qc) {
  const snapshots = []
  qc.getQueriesData({ queryKey: ['tasks', 'list'] }).forEach(([key, data]) => {
    snapshots.push({ key, data })
  })
  return snapshots
}

function rollbackAll(qc, snapshots) {
  snapshots.forEach(({ key, data }) => qc.setQueryData(key, data))
}

// ─── Fetch tasks ──────────────────────────────────────────────────────────────

// A task's folder is NOT embedded here, deliberately. `project_id` arrives
// with `*` and the pages that show a folder already hold the folder list, so
// they resolve the name and colour from that. Embedding would add a join to
// every task query, put a second copy of every folder's name in the cache to
// go stale when one is renamed — and, less obviously, name a table that does
// not exist on a database where the projects migration has not run yet, which
// PostgREST answers by rejecting the whole query. See lib/pendingMigration.js.
const TASK_SELECT = `
  *,
  life_areas(id, name, color, icon),
  subtasks:tasks!parent_task_id(id, title, status)
`

// What a write returns. No subtasks: a freshly written row's children have
// not changed, and asking for them turns every mutation into a join.
const RETURN_SELECT = '*, life_areas(id, name, color, icon)'

async function fetchTasks({ status, priority, lifeAreaId, projectId, sectionId, search, parentId = null } = {}) {
  let query = supabase
    .from('tasks')
    .select(TASK_SELECT)
    .is('parent_task_id', parentId)  // top-level tasks only
    .neq('status', 'cancelled')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })

  if (status)     query = query.eq('status', status)
  if (priority)   query = query.eq('priority', priority)
  if (lifeAreaId) query = query.eq('life_area_id', lifeAreaId)
  if (search)     query = query.ilike('title', `%${search}%`)
  // Only sent when a folder is genuinely chosen. Having a folder id to filter
  // by means the projects table exists, so this cannot be the thing that asks
  // an un-migrated database about a column it has not got.
  if (projectId)  query = query.eq('project_id', projectId)
  // Same reasoning: having a section id to filter by means the sections
  // migration has run, so this cannot be what asks an un-migrated database
  // about a column it has not got.
  if (sectionId)  query = query.eq('section_id', sectionId)

  const { data, error } = await query
  if (error) throw error
  return data ?? []
}

// ─── useTasks — main hook ─────────────────────────────────────────────────────
export function useTasks(filters) {
  // Use stable reference for empty filters to avoid re-creating query keys
  const stableFilters = filters ?? EMPTY_FILTERS
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey:  taskKeys.list(stableFilters),
    queryFn:   () => fetchTasks(stableFilters),
    enabled:   !!user,
    staleTime: 30_000,
    // Keep showing previous data while refetching — prevents loading flash
    placeholderData: keepPreviousData,
  })

  // ── Create task ─────────────────────────────────────────────────────────
  const createTask = useMutation({
    mutationFn: async (data) => {
      const row = {
        user_id:            user.id,
        title:              data.title,
        description:        data.description ?? null,
        status:             data.status ?? 'todo',
        priority:           data.priority ?? 'medium',
        due_date:           data.due_date ?? null,
        scheduled_at:       data.scheduled_at ?? null,
        life_area_id:       data.life_area_id ?? null,
        project_id:         data.project_id ?? null,
        section_id:         data.section_id ?? null,
        parent_task_id:     data.parent_task_id ?? null,
        tags:               data.tags ?? [],
        recurrence:         data.recurrence ?? null,
        estimated_minutes:  data.estimated_minutes ?? null,
        ai_generated:       data.ai_generated ?? false,
      }

      // Both attempts write the same task; only the folder is given up, on a
      // database where the projects migration has not run. A PostgREST insert
      // naming an unknown column fails before it writes anything, so the retry
      // cannot leave two tasks behind.
      const { data: task } = await withSchemaFallback({
        preferred: () => supabase.from('tasks').insert(row).select(RETURN_SELECT).single(),
        fallback:  () => {
          const { project_id: _folder, section_id: _section, ...rest } = row
          return supabase.from('tasks').insert(rest).select(RETURN_SELECT).single()
        },
      })

      return task
    },
    onSuccess: () => {
      invalidateTaskWrites(qc)
      toast.success(`Task created`)
    },
    onError: (err) => toast.error(`Failed to create task: ${err.message}`),
  })

  // ── Update task ─────────────────────────────────────────────────────────
  const updateTask = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      const { data, error } = await supabase
        .from('tasks')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('*, life_areas(id, name, color, icon)')
        .single()
      if (error) throw error
      return data
    },
    onMutate: async ({ id, ...updates }) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      updateTaskInAllLists(qc, id, (t) => ({ ...t, ...updates }))
      return { prev }
    },
    onError: (err, _, ctx) => {
      if (ctx?.prev) rollbackAll(qc, ctx.prev)
      toast.error(`Failed to update task`)
    },
    onSuccess: () => invalidateTaskWrites(qc),
  })

  // ── Toggle done ─────────────────────────────────────────────────────────
  const toggleTask = useMutation({
    mutationFn: async ({ id, currentStatus }) => {
      const newStatus = currentStatus === 'done' ? 'todo' : 'done'
      const { data, error } = await supabase
        .from('tasks')
        .update({
          status:       newStatus,
          completed_at: newStatus === 'done' ? new Date().toISOString() : null,
        })
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onMutate: async ({ id, currentStatus }) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      const newStatus = currentStatus === 'done' ? 'todo' : 'done'
      updateTaskInAllLists(qc, id, (t) => ({ ...t, status: newStatus }))
      return { prev }
    },
    onError: (_, __, ctx) => { if (ctx?.prev) rollbackAll(qc, ctx.prev) },
    onSuccess: (task) => {
      invalidateTaskWrites(qc)
      if (task.status === 'done') toast.success('Task complete ✓')
    },
  })

  // ── Delete task ─────────────────────────────────────────────────────────
  const deleteTask = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('tasks').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      qc.getQueriesData({ queryKey: ['tasks', 'list'] }).forEach(([key, data]) => {
        if (!Array.isArray(data)) return
        qc.setQueryData(key, data.filter((t) => t.id !== id))
      })
      return { prev }
    },
    onError: (_, __, ctx) => { if (ctx?.prev) rollbackAll(qc, ctx.prev) },
    onSuccess: () => {
      invalidateTaskWrites(qc)
      toast.success('Task deleted')
    },
  })


  // ── Bulk update ─────────────────────────────────────────────────────────
  // One round trip for the whole selection. Firing N single-row mutations
  // would mean N optimistic updates, N rollbacks on failure, and N toasts.
  const bulkUpdate = useMutation({
    mutationFn: async ({ ids, updates }) => {
      if (!ids?.length) return []
      const { data, error } = await supabase
        .from('tasks')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .in('id', ids)
        .select('*, life_areas(id, name, color, icon)')
      if (error) throw error
      return data ?? []
    },
    onMutate: async ({ ids, updates }) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      for (const id of ids ?? []) {
        updateTaskInAllLists(qc, id, (t) => ({ ...t, ...updates }))
      }
      return { prev }
    },
    onError: (err, vars, ctx) => {
      if (ctx?.prev) rollbackAll(qc, ctx.prev)
      // Moving a selection into a folder is the one bulk update that can name
      // a column the database has not got yet. "Could not update 5 tasks" is
      // true and tells nobody anything.
      toast.error(
        isMissingSchema(err) && 'project_id' in (vars?.updates ?? {})
          ? 'Folders need one more database migration (20260920030000_projects.sql) before they work.'
          : `Could not update ${vars?.ids?.length ?? 0} tasks`,
      )
    },
    onSuccess: (rows, vars) => {
      invalidateTaskWrites(qc)
      const n = rows?.length ?? vars?.ids?.length ?? 0
      if (n > 0) toast.success(vars?.successMessage ?? `Updated ${n} task${n === 1 ? '' : 's'}`)
    },
  })

  // ── Bulk delete ─────────────────────────────────────────────────────────
  const bulkDelete = useMutation({
    mutationFn: async (ids) => {
      if (!ids?.length) return 0
      const { error } = await supabase.from('tasks').delete().in('id', ids)
      if (error) throw error
      return ids.length
    },
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      const doomed = new Set(ids ?? [])
      qc.getQueriesData({ queryKey: ['tasks', 'list'] }).forEach(([key, data]) => {
        if (!Array.isArray(data)) return
        qc.setQueryData(key, data.filter((t) => !doomed.has(t.id)))
      })
      return { prev }
    },
    onError: (_, ids, ctx) => {
      if (ctx?.prev) rollbackAll(qc, ctx.prev)
      toast.error(`Could not delete ${ids?.length ?? 0} tasks`)
    },
    onSuccess: (n) => {
      invalidateTaskWrites(qc)
      if (n > 0) toast.success(`Deleted ${n} task${n === 1 ? '' : 's'}`)
    },
  })

  // ── Move task (kanban status change) ────────────────────────────────────
  const moveTask = useMutation({
    mutationFn: async ({ id, status }) => {
      const updates = {
        status,
        completed_at: status === 'done' ? new Date().toISOString() : null,
      }
      // Clear delay fields when moving out of delayed
      if (status !== 'delayed') {
        updates.delay_reason = null
        updates.delayed_at = null
      }
      const { error } = await supabase
        .from('tasks')
        .update(updates)
        .eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      updateTaskInAllLists(qc, id, (t) => ({
        ...t,
        status,
        completed_at: status === 'done' ? new Date().toISOString() : null,
        ...(status !== 'delayed' ? { delay_reason: null, delayed_at: null } : {}),
      }))
      return { prev }
    },
    onError: (_, __, ctx) => { if (ctx?.prev) rollbackAll(qc, ctx.prev) },
    onSuccess: () => invalidateTaskWrites(qc),
  })

  // ── Delay task (with reason) ────────────────────────────────────────────
  const delayTask = useMutation({
    mutationFn: async ({ id, reason }) => {
      const { error } = await supabase
        .from('tasks')
        .update({
          status: 'delayed',
          delay_reason: reason || null,
          delayed_at: new Date().toISOString(),
        })
        .eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ id, reason }) => {
      await qc.cancelQueries({ queryKey: taskKeys.all })
      const prev = snapshotAllLists(qc)
      updateTaskInAllLists(qc, id, (t) => ({ ...t, status: 'delayed', delay_reason: reason }))
      return { prev }
    },
    onError: (_, __, ctx) => { if (ctx?.prev) rollbackAll(qc, ctx.prev) },
    onSuccess: () => {
      invalidateTaskWrites(qc)
      toast.success('Task delayed')
    },
  })

  // ── AI breakdown: ask WISE to break a task into subtasks ─────────────────
  const breakdownTask = useMutation({
    mutationFn: async ({ taskId, taskTitle, count = 4 }) => {
      const { data: { session } } = await supabase.auth.getSession()

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization:  `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            messages: [{
              role:    'user',
              content: `Break this task into ${count} concrete, actionable subtasks. Return ONLY a JSON array of strings, no other text: "${taskTitle}"`,
            }],
            context: {},
          }),
        }
      )

      // Collect full SSE stream
      const reader  = res.body.getReader()
      const decoder = new TextDecoder()
      let   full    = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue
          try {
            const ev = JSON.parse(line.slice(6))
            if (ev.type === 'text') full += ev.delta
          } catch {
            // A partial/malformed SSE line costs that one chunk, not the stream.
          }
        }
      }

      // Parse subtask titles
      const clean = full.replace(/```json|```/g, '').trim()
      const titles = JSON.parse(clean)

      // Create subtasks
      const subtasks = await Promise.all(
        titles.map((title, i) =>
          supabase.from('tasks').insert({
            title,
            parent_task_id: taskId,
            status:         'todo',
            priority:       'medium',
            sort_order:     i,
            ai_generated:   true,
          }).select().single()
        )
      )

      return subtasks.map((r) => r.data).filter(Boolean)
    },
    onSuccess: (subtasks) => {
      invalidateTaskWrites(qc)
      toast.wise(`Created ${subtasks.length} subtasks with WISE`)
    },
    onError: (err) => toast.error(`AI breakdown failed: ${err.message}`),
  })

  return {
    tasks:       query.data ?? [],
    isLoading:   query.isLoading,
    isFetching:  query.isFetching,
    isError:     query.isError,
    error:       query.error,
    createTask:  createTask.mutate,
    updateTask:  updateTask.mutate,
    toggleTask:  toggleTask.mutate,
    deleteTask:  deleteTask.mutate,
    bulkUpdate:  bulkUpdate.mutate,
    bulkDelete:  bulkDelete.mutate,
    isBulkBusy:  bulkUpdate.isPending || bulkDelete.isPending,
    moveTask:    moveTask.mutate,
    delayTask:   delayTask.mutate,
    breakdownTask: breakdownTask.mutateAsync,
    isBreakingDown: breakdownTask.isPending,
  }
}

// ─── useTask — single task with subtasks ─────────────────────────────────────
export function useTask(id) {
  return useQuery({
    queryKey: taskKeys.detail(id),
    queryFn:  async () => {
      const { data, error } = await supabase
        .from('tasks')
        .select(`
          *,
          life_areas(id, name, color, icon),
          subtasks:tasks!parent_task_id(
            id, title, status, priority, due_date, sort_order,
            created_at
          ),
          task_notes(id, content, created_at)
        `)
        .eq('id', id)
        .single()
      if (error) throw error
      return data
    },
    enabled: !!id,
  })
}
