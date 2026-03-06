// supabase/functions/process-reminders/index.ts
// Processes due reminders — call via pg_cron, webhook, or Supabase cron job
// Delivers pending reminders whose remind_at has passed

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  // Use service role key for cross-user access
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  try {
    const now = new Date().toISOString()

    // Fetch all due pending reminders
    const { data: dueReminders, error: fetchError } = await supabase
      .from('reminders')
      .select('id, user_id, message, channel, metadata')
      .eq('status', 'pending')
      .lte('remind_at', now)
      .order('remind_at')
      .limit(100)

    if (fetchError) throw fetchError

    if (!dueReminders?.length) {
      return new Response(JSON.stringify({
        processed: 0,
        message: 'No due reminders',
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    let delivered = 0
    const errs: string[] = []

    for (const reminder of dueReminders) {
      try {
        // Create notification for the user
        const { error: notifError } = await supabase
          .from('notifications')
          .insert({
            user_id:  reminder.user_id,
            type:     'reminder',
            title:    '⏰ Reminder',
            body:     reminder.message,
            read:     false,
            source:   'wise_ai',
            metadata: {
              reminder_id: reminder.id,
              ...(reminder.metadata ?? {}),
            },
          })

        if (notifError) {
          errs.push(`Notification failed for ${reminder.id}: ${notifError.message}`)
          continue
        }

        // Mark reminder as delivered
        const { error: updateError } = await supabase
          .from('reminders')
          .update({
            status:       'delivered',
            delivered_at: now,
          })
          .eq('id', reminder.id)

        if (updateError) {
          errs.push(`Update failed for ${reminder.id}: ${updateError.message}`)
          continue
        }

        delivered++
      } catch (e: any) {
        errs.push(`${reminder.id}: ${e.message}`)
      }
    }

    return new Response(JSON.stringify({
      processed: delivered,
      total:     dueReminders.length,
      errors:    errs.length > 0 ? errs : undefined,
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err: any) {
    console.error('Process reminders error:', err)
    return new Response(JSON.stringify({ error: err.message }), {
      status:  500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
