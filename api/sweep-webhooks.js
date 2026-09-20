// Vercel cron target. Forwards to the webhook-dispatcher edge function, which
// drains the webhook_deliveries queue. Never expose AGENT_SCHEDULER_SECRET as
// a VITE_ variable — that prefix is compiled into the browser bundle.
module.exports = async function handler(req, res) {
  const secret = process.env.AGENT_SCHEDULER_SECRET
  const projectUrl = process.env.SUPABASE_URL

  if (!secret || !projectUrl) {
    res.status(500).json({ error: 'AGENT_SCHEDULER_SECRET or SUPABASE_URL not configured' })
    return
  }

  try {
    const r = await fetch(`${projectUrl}/functions/v1/webhook-dispatcher`, {
      method: 'POST',
      headers: { 'x-scheduler-secret': secret },
    })
    const body = await r.text()
    res.status(r.status).send(body)
  } catch (err) {
    res.status(502).json({ error: 'webhook-dispatcher unreachable', detail: String(err) })
  }
}
