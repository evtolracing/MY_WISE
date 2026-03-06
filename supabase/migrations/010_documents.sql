-- ── Documents ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS documents (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  size        INTEGER,
  mime_type   TEXT,
  raw_text    TEXT,
  extracted   JSONB DEFAULT '{"goals":[],"tasks":[]}'::jsonb,
  status      TEXT DEFAULT 'pending' CHECK (status IN ('pending','processing','done','error')),
  error       TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users manage own documents" ON documents
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS documents_user_idx ON documents(user_id);
CREATE INDEX IF NOT EXISTS documents_created_idx ON documents(created_at DESC);
