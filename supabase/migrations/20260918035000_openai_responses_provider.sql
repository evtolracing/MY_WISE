-- ============================================================
-- MY WISE — Responses API support for reasoning-family models
-- 20260918040000_openai_responses_provider.sql
--
-- gpt-6-astra (and o1/o3/o4-style reasoning models generally) reject function
-- tools on /v1/chat/completions outright — OpenAI's own error says to use
-- /v1/responses instead. That's a different wire format, so it needs its own
-- adapter (_shared/providers/openai-responses.ts) and its own provider row:
-- same key, same base URL, different adapter value.
-- ============================================================

ALTER TABLE providers DROP CONSTRAINT IF EXISTS providers_adapter_check;
ALTER TABLE providers ADD CONSTRAINT providers_adapter_check
  CHECK (adapter IN ('anthropic', 'openai', 'openai-responses'));

INSERT INTO providers (id, display_name, adapter, base_url, secret_name, enabled, notes) VALUES
  ('openai-responses', 'OpenAI (Responses API)', 'openai-responses', 'https://api.openai.com/v1',
   'OPENAI_API_KEY', FALSE,
   'Same key as openai. Required for reasoning-family models (o1/o3/o4, gpt-6) — they refuse function tools on /v1/chat/completions.')
ON CONFLICT (id) DO NOTHING;
