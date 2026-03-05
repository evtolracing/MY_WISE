-- ============================================================
-- MY WISE — Stage 7 Migration
-- 007_agents.sql
-- ============================================================

-- ── Expand agents table ───────────────────────────────────────────────────────
ALTER TABLE agents ADD COLUMN IF NOT EXISTS description     TEXT;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS trigger_type    TEXT DEFAULT 'manual';
-- trigger_type: manual | schedule | condition | webhook

ALTER TABLE agents ADD COLUMN IF NOT EXISTS schedule_cron   TEXT;
-- cron: '0 8 * * 1' = every Monday 8am

ALTER TABLE agents ADD COLUMN IF NOT EXISTS condition_rule  JSONB;
-- condition_rule: { type: 'task_count', operator: 'gte', value: 3, field: 'urgent' }

ALTER TABLE agents ADD COLUMN IF NOT EXISTS system_prompt   TEXT;
-- custom system prompt override

ALTER TABLE agents ADD COLUMN IF NOT EXISTS tools_enabled   TEXT[] DEFAULT '{}';
-- which tools this agent can use

ALTER TABLE agents ADD COLUMN IF NOT EXISTS output_channel  TEXT DEFAULT 'notification';
-- notification | email | slack | webhook

ALTER TABLE agents ADD COLUMN IF NOT EXISTS output_config   JSONB DEFAULT '{}';
-- { webhook_id, slack_channel, email_to }

ALTER TABLE agents ADD COLUMN IF NOT EXISTS last_run_at     TIMESTAMPTZ;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS next_run_at     TIMESTAMPTZ;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS run_count       INTEGER DEFAULT 0;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS active          BOOLEAN DEFAULT TRUE;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS avatar_emoji    TEXT DEFAULT '🤖';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS color           TEXT DEFAULT '#D4AF37';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS category        TEXT DEFAULT 'productivity';
-- productivity | health | finance | learning | personal | custom

-- ── Expand agent_runs table ───────────────────────────────────────────────────
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS trigger_type  TEXT;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS trigger_data  JSONB;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS output_text   TEXT;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS actions_taken JSONB DEFAULT '[]';
-- [{ type: 'create_task', result: {...} }, ...]
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS tokens_used   INTEGER;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS error_message TEXT;

-- ── Agent templates for quick-start ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agent_templates (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  description TEXT,
  category    TEXT,
  avatar_emoji TEXT DEFAULT '🤖',
  color       TEXT DEFAULT '#D4AF37',
  trigger_type TEXT,
  schedule_cron TEXT,
  system_prompt TEXT,
  tools_enabled TEXT[],
  output_channel TEXT,
  is_featured BOOLEAN DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed templates
INSERT INTO agent_templates (name, description, category, avatar_emoji, color, trigger_type, schedule_cron, system_prompt, tools_enabled, output_channel, is_featured)
VALUES
(
  'Morning Briefing',
  'Every morning, reviews your tasks and calendar then delivers a personalized daily brief.',
  'productivity', '☀️', '#D4AF37',
  'schedule', '0 7 * * *',
  'You are delivering the user''s morning briefing. Check their tasks for today, upcoming events, and any urgent items. Be concise, energizing, and specific. Start with the most important thing they need to know.',
  ARRAY['get_tasks', 'get_events', 'search_web'],
  'notification', TRUE
),
(
  'Weekly Review',
  'Every Sunday evening, analyzes your week — wins, patterns, and what to improve.',
  'productivity', '📊', '#5BC4E8',
  'schedule', '0 18 * * 0',
  'You are conducting the user''s weekly review. Analyze their completed tasks, habit streaks, goal progress, and journal entries from this week. Identify wins, patterns, and one clear recommendation for next week.',
  ARRAY['get_tasks', 'get_events'],
  'notification', TRUE
),
(
  'Urgent Task Alert',
  'Watches for pile-ups — fires when you have 3+ urgent tasks at once.',
  'productivity', '🚨', '#E57373',
  'condition', NULL,
  'The user has multiple urgent tasks piling up. Acknowledge the situation calmly, list the urgent tasks, and suggest a clear priority order. Offer to help break down any that seem overwhelming.',
  ARRAY['get_tasks', 'create_task'],
  'notification', TRUE
),
(
  'Habit Accountability',
  'Every evening, checks your habit completion and sends an encouraging nudge.',
  'health', '💪', '#4CAF82',
  'schedule', '0 20 * * *',
  'You are the user''s habit accountability partner. Check which habits they''ve logged today and which they haven''t. Be encouraging and specific — mention their current streaks. Never judgmental.',
  ARRAY['get_tasks'],
  'notification', TRUE
),
(
  'Goal Check-in',
  'Every two weeks, reviews your active goals and reports on progress.',
  'productivity', '🎯', '#9B8EFF',
  'schedule', '0 9 * * 1/2',
  'You are doing a bi-weekly goal check-in. Review the user''s active goals and their milestone progress. Celebrate what''s moving. Flag what''s stalled. Suggest one concrete next action for the goal furthest behind.',
  ARRAY['get_tasks', 'get_events'],
  'notification', FALSE
),
(
  'Focus Session Planner',
  'On demand — plans your optimal focus blocks for the day based on your tasks.',
  'productivity', '🧠', '#FF8C42',
  'manual', NULL,
  'You are planning the user''s focus sessions for today. Review their tasks and calendar. Identify 2-3 ideal 90-minute focus blocks around their meetings. Suggest what to work on in each block, prioritizing urgent and high-value tasks.',
  ARRAY['get_tasks', 'get_events', 'create_event'],
  'notification', FALSE
)
ON CONFLICT DO NOTHING;

-- ── Indexes ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS agents_user_active_idx ON agents(user_id, active);
CREATE INDEX IF NOT EXISTS agent_runs_agent_idx   ON agent_runs(agent_id, started_at DESC);
