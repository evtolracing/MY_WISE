// supabase/functions/google-calendar-sync/index.ts
// Full 2-way sync between MY WISE and Google Calendar
//
// Actions:
//   sync           – pull Google → WISE  +  push WISE → Google (into "MY WISE" calendar)
//   list_calendars – list user's Google calendars
//
// The function automatically creates a "MY WISE" secondary calendar in
// Google the first time sync runs, and stores its calendarId in
// calendar_sync so subsequent syncs reuse it.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const GCAL_BASE = 'https://www.googleapis.com/calendar/v3'
const WISE_CALENDAR_NAME = 'MY WISE'  // name that appears in Google Calendar

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Google API fetch with automatic error handling */
async function gFetch(url: string, token: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Google API ${res.status}: ${text}`)
  }
  return res.json()
}

/** Find or create the "MY WISE" secondary calendar in the user's Google account */
async function ensureWiseCalendar(token: string, supabaseAdmin: any, userId: string): Promise<string> {
  // 1. Check if we already know the calendar ID from a previous sync
  const { data: existing } = await supabaseAdmin
    .from('calendar_sync')
    .select('calendar_id')
    .eq('user_id', userId)
    .eq('calendar_name', WISE_CALENDAR_NAME)
    .maybeSingle()

  if (existing?.calendar_id) {
    // Verify it still exists in Google
    try {
      await gFetch(`${GCAL_BASE}/calendars/${encodeURIComponent(existing.calendar_id)}`, token)
      return existing.calendar_id
    } catch {
      // Calendar was deleted in Google — fall through to re-create
    }
  }

  // 2. Check if user already has a calendar with this name
  const listData = await gFetch(`${GCAL_BASE}/users/me/calendarList`, token)
  const found = (listData.items ?? []).find(
    (c: any) => c.summary === WISE_CALENDAR_NAME || c.summaryOverride === WISE_CALENDAR_NAME,
  )
  if (found) {
    await saveWiseCalendarId(supabaseAdmin, userId, found.id)
    return found.id
  }

  // 3. Create a new secondary calendar
  const newCal = await gFetch(`${GCAL_BASE}/calendars`, token, {
    method: 'POST',
    body: JSON.stringify({
      summary: WISE_CALENDAR_NAME,
      description: 'Events, tasks & goals synced from MY WISE AI assistant',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
    }),
  })

  // Set a distinct colour so it's visually separate
  try {
    await gFetch(`${GCAL_BASE}/users/me/calendarList/${encodeURIComponent(newCal.id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ backgroundColor: '#D4A843', foregroundColor: '#000000', selected: true }),
    })
  } catch { /* colour patch is non-critical */ }

  await saveWiseCalendarId(supabaseAdmin, userId, newCal.id)
  console.log(`[sync] Created "MY WISE" calendar: ${newCal.id}`)
  return newCal.id
}

async function saveWiseCalendarId(supabaseAdmin: any, userId: string, calId: string) {
  await supabaseAdmin.from('calendar_sync').upsert({
    user_id:       userId,
    calendar_id:   calId,
    calendar_name: WISE_CALENDAR_NAME,
    is_primary:    false,
    enabled:       true,
    last_synced_at: new Date().toISOString(),
  }, { onConflict: 'user_id,calendar_id' })
}

// ── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return new Response('Unauthorized', { status: 401 })

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    const jwt = authHeader.replace('Bearer ', '')
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(jwt)
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // RLS-scoped client for user-owned reads/writes
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    )

    const body = await req.json()
    const { action, calendarId = 'primary', daysBack = 30, daysForward = 90 } = body

    // ── Resolve Google OAuth token ────────────────────────────────────────
    let providerToken = body.provider_token ?? null
    if (!providerToken) {
      const { data: integration } = await supabaseAdmin
        .from('integrations')
        .select('credentials')
        .eq('user_id', user.id)
        .eq('provider', 'google')
        .maybeSingle()
      providerToken = integration?.credentials?.access_token ?? null
    }
    if (!providerToken) {
      return new Response(JSON.stringify({ error: 'No Google token. Please reconnect Google.', needsReauth: true }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── List calendars ────────────────────────────────────────────────────
    if (action === 'list_calendars') {
      const data = await gFetch(`${GCAL_BASE}/users/me/calendarList`, providerToken)
      return new Response(JSON.stringify({ calendars: data.items ?? [] }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── Full 2-way sync ──────────────────────────────────────────────────
    if (action === 'sync') {
      const timeMin = new Date(Date.now() - daysBack * 86400000).toISOString()
      const timeMax = new Date(Date.now() + daysForward * 86400000).toISOString()
      const stats = { pulled: 0, pushed: 0, errors: 0 }

      // ─────────────── 1. PULL: Google primary → WISE ─────────────────────
      const gData = await gFetch(
        `${GCAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events?` +
        new URLSearchParams({ timeMin, timeMax, maxResults: '500', singleEvents: 'true', orderBy: 'startTime' }),
        providerToken,
      )

      for (const ge of (gData.items ?? [])) {
        if (ge.status === 'cancelled') {
          await supabase.from('events').delete().eq('external_id', ge.id).eq('source', 'google')
          continue
        }
        const startAt = ge.start?.dateTime ?? ge.start?.date
        const endAt   = ge.end?.dateTime   ?? ge.end?.date
        if (!startAt || !endAt) continue

        const { error } = await supabase.from('events').upsert({
          title:       ge.summary ?? '(No title)',
          description: ge.description ?? null,
          start_at:    startAt,
          end_at:      endAt,
          all_day:     !ge.start?.dateTime,
          location:    ge.location ?? null,
          meeting_url: ge.hangoutLink ?? ge.conferenceData?.entryPoints?.[0]?.uri ?? null,
          source:      'google',
          external_id: ge.id,
          calendar_id: calendarId,
          attendees:   ge.attendees?.map((a: any) => ({ email: a.email, name: a.displayName, status: a.responseStatus })) ?? [],
          color:       ge.colorId ? `#${ge.colorId}` : null,
          user_id:     user.id,
        }, { onConflict: 'external_id,source', ignoreDuplicates: false })

        if (error) { console.error('Pull upsert error:', error); stats.errors++ }
        else stats.pulled++
      }

      // ─────────────── 2. PUSH: WISE → Google "MY WISE" calendar ─────────
      const wiseCalId = await ensureWiseCalendar(providerToken, supabaseAdmin, user.id)

      // 2a. Fetch WISE events (non-Google source) for the window
      const { data: wiseEvents } = await supabase
        .from('events')
        .select('*')
        .eq('user_id', user.id)
        .neq('source', 'google')               // don't re-push Google events
        .gte('start_at', timeMin)
        .lte('start_at', timeMax)

      // 2b. Fetch tasks with a due_date or scheduled_at
      const startDate = timeMin.slice(0, 10)
      const endDate   = timeMax.slice(0, 10)
      const [tasksByDue, tasksBySched] = await Promise.all([
        supabase.from('tasks')
          .select('id, title, status, priority, due_date, scheduled_at, description')
          .eq('user_id', user.id).neq('status', 'cancelled')
          .gte('due_date', startDate).lte('due_date', endDate),
        supabase.from('tasks')
          .select('id, title, status, priority, due_date, scheduled_at, description')
          .eq('user_id', user.id).neq('status', 'cancelled')
          .not('scheduled_at', 'is', null)
          .gte('scheduled_at', timeMin).lte('scheduled_at', timeMax),
      ])
      const taskMap = new Map<string, any>()
      for (const t of [...(tasksByDue.data ?? []), ...(tasksBySched.data ?? [])]) {
        if (!taskMap.has(t.id)) taskMap.set(t.id, t)
      }

      // 2c. Fetch goals with target_date in range
      const { data: goals } = await supabase
        .from('goals')
        .select('id, title, status, target_date, progress, description')
        .eq('user_id', user.id)
        .in('status', ['active', 'paused'])
        .gte('target_date', startDate)
        .lte('target_date', endDate)

      // 2d. Get existing pushed events so we know which to update vs insert
      let existingGoogleEvents: any[] = []
      try {
        const existingData = await gFetch(
          `${GCAL_BASE}/calendars/${encodeURIComponent(wiseCalId)}/events?` +
          new URLSearchParams({ timeMin, timeMax, maxResults: '2500', singleEvents: 'true' }),
          providerToken,
        )
        existingGoogleEvents = existingData.items ?? []
      } catch { /* first sync — calendar is empty */ }

      const existingByExtId = new Map<string, any>()
      for (const ge of existingGoogleEvents) {
        if (ge.extendedProperties?.private?.wise_id) {
          existingByExtId.set(ge.extendedProperties.private.wise_id, ge)
        }
      }

      // Helper: push one item to Google Calendar
      async function pushToGoogle(wiseId: string, summary: string, description: string | null, startAt: string, endAt: string, allDay: boolean, location?: string | null) {
        const gEvent: any = {
          summary,
          description: description ?? undefined,
          location:    location ?? undefined,
          start: allDay ? { date: startAt.slice(0, 10) } : { dateTime: startAt },
          end:   allDay ? { date: endAt.slice(0, 10) }   : { dateTime: endAt },
          extendedProperties: { private: { wise_id: wiseId, synced_at: new Date().toISOString() } },
        }

        try {
          const existing = existingByExtId.get(wiseId)
          if (existing) {
            // Update existing event
            await gFetch(
              `${GCAL_BASE}/calendars/${encodeURIComponent(wiseCalId)}/events/${encodeURIComponent(existing.id)}`,
              providerToken,
              { method: 'PATCH', body: JSON.stringify(gEvent) },
            )
          } else {
            // Insert new event
            await gFetch(
              `${GCAL_BASE}/calendars/${encodeURIComponent(wiseCalId)}/events`,
              providerToken,
              { method: 'POST', body: JSON.stringify(gEvent) },
            )
          }
          stats.pushed++
        } catch (err) {
          console.error(`Push error for ${wiseId}:`, err)
          stats.errors++
        }
      }

      // Push WISE events
      for (const ev of (wiseEvents ?? [])) {
        await pushToGoogle(
          `event-${ev.id}`,
          ev.title,
          ev.description,
          ev.start_at,
          ev.end_at,
          ev.all_day ?? false,
          ev.location,
        )
      }

      // Push tasks
      for (const [, task] of taskMap) {
        const hasTime = !!task.scheduled_at
        const startAt = hasTime ? task.scheduled_at : `${task.due_date}T00:00:00`
        const endAt   = hasTime
          ? new Date(new Date(task.scheduled_at).getTime() + 30 * 60_000).toISOString()
          : `${task.due_date}T23:59:59`
        const statusEmoji = task.status === 'done' ? '✅' : task.status === 'delayed' ? '⏸️' : '☑️'

        await pushToGoogle(
          `task-${task.id}`,
          `${statusEmoji} ${task.title}`,
          task.description ?? `Priority: ${task.priority ?? 'none'} | Status: ${task.status}`,
          startAt,
          endAt,
          !hasTime,
        )
      }

      // Push goals
      for (const goal of (goals ?? [])) {
        await pushToGoogle(
          `goal-${goal.id}`,
          `🎯 ${goal.title}`,
          goal.description ?? `Progress: ${goal.progress ?? 0}% | Status: ${goal.status}`,
          `${goal.target_date}T00:00:00`,
          `${goal.target_date}T23:59:59`,
          true,
        )
      }

      // ─────────────── 3. Update sync timestamps ─────────────────────────
      const now = new Date().toISOString()
      await supabase.from('calendar_sync').upsert({
        user_id: user.id, calendar_id: calendarId,
        last_synced_at: now, sync_token: gData.nextSyncToken ?? null,
      }, { onConflict: 'user_id,calendar_id' })

      await supabaseAdmin.from('integrations').update({
        last_sync_at: now, last_synced: now,
      }).eq('user_id', user.id).eq('provider', 'google')

      return new Response(JSON.stringify({
        pulled: stats.pulled,
        pushed: stats.pushed,
        errors: stats.errors,
        wiseCalendarId: wiseCalId,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    return new Response(JSON.stringify({ error: 'Unknown action' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (err) {
    console.error(err)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
