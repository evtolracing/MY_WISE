// supabase/functions/google-calendar-sync/index.ts
// Syncs Google Calendar events into the events table

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return new Response('Unauthorized', { status: 401 })

    // Use the service role key to validate the JWT — this is the recommended
    // pattern for Supabase edge functions deployed with --no-verify-jwt.
    // The gateway's built-in verify_jwt can reject tokens that are technically
    // valid but have clock skew or are mid-refresh; doing it in-function with
    // the service role is more reliable.
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    const jwt = authHeader.replace('Bearer ', '')
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(jwt)
    if (authError || !user) {
      console.error('Auth error:', authError?.message)
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Row-level-security client scoped to the authenticated user
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )

    const body = await req.json()
    const { action, calendarId = 'primary', daysBack = 30, daysForward = 90 } = body

    // Get Google OAuth token: prefer body (fresh from client), fall back to integrations table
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
      return new Response(JSON.stringify({
        error: 'No Google token. Please reconnect Google in Integrations.',
        needsReauth: true,
      }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (action === 'list_calendars') {
      // Fetch user's calendar list
      const res = await fetch(
        'https://www.googleapis.com/calendar/v3/users/me/calendarList',
        { headers: { Authorization: `Bearer ${providerToken}` } }
      )
      const data = await res.json()
      return new Response(JSON.stringify({ calendars: data.items ?? [] }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (action === 'sync') {
      const timeMin = new Date(Date.now() - daysBack * 86400000).toISOString()
      const timeMax = new Date(Date.now() + daysForward * 86400000).toISOString()

      // Fetch events from Google
      const res = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?` +
        new URLSearchParams({
          timeMin, timeMax,
          maxResults: '500',
          singleEvents: 'true',
          orderBy: 'startTime',
        }),
        { headers: { Authorization: `Bearer ${providerToken}` } }
      )

      if (!res.ok) {
        const err = await res.text()
        throw new Error(`Google API error: ${err}`)
      }

      const gData = await res.json()
      const gEvents = gData.items ?? []

      // Upsert events into Supabase
      let synced = 0
      let errors = 0

      for (const ge of gEvents) {
        if (ge.status === 'cancelled') {
          // Remove cancelled events
          await supabase.from('events').delete()
            .eq('external_id', ge.id)
            .eq('source', 'google')
          continue
        }

        const startAt = ge.start?.dateTime ?? ge.start?.date
        const endAt   = ge.end?.dateTime   ?? ge.end?.date

        if (!startAt || !endAt) continue

        const eventData = {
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
          attendees:   ge.attendees?.map((a) => ({ email: a.email, name: a.displayName, status: a.responseStatus })) ?? [],
          color:       ge.colorId ? `#${ge.colorId}` : null,
          user_id:     user.id,
        }

        const { error } = await supabase.from('events')
          .upsert(eventData, { onConflict: 'external_id,source', ignoreDuplicates: false })

        if (error) { console.error('Upsert error:', error); errors++ }
        else synced++
      }

      // Update sync record
      await supabase.from('calendar_sync').upsert({
        user_id:        user.id,
        calendar_id:    calendarId,
        last_synced_at: new Date().toISOString(),
        sync_token:     gData.nextSyncToken ?? null,
      }, { onConflict: 'user_id,calendar_id' })

      return new Response(JSON.stringify({ synced, errors, total: gEvents.length }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    return new Response(JSON.stringify({ error: 'Unknown action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (err) {
    console.error(err)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
