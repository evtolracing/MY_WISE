-- ============================================================
-- MY WISE — Stage 2 Migration
-- 002_chat_indexes.sql
-- Run this AFTER 001_initial_schema.sql
-- ============================================================

-- Additional indexes for chat performance
CREATE INDEX IF NOT EXISTS conversations_updated_idx
  ON conversations(updated_at DESC);

CREATE INDEX IF NOT EXISTS conversations_user_updated_idx
  ON conversations(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS messages_role_idx
  ON messages(conversation_id, role, created_at);

-- Full text search on conversation titles
CREATE INDEX IF NOT EXISTS conversations_title_search_idx
  ON conversations USING gin(to_tsvector('english', title));

-- Full text search on messages
CREATE INDEX IF NOT EXISTS messages_content_search_idx
  ON messages USING gin(to_tsvector('english', content));

-- Enable realtime on conversations table (if not already)
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE conversations; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Function: auto-update conversation updated_at when message is added
CREATE OR REPLACE FUNCTION update_conversation_on_message()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE conversations
  SET updated_at = NOW()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_message_inserted ON messages;
CREATE TRIGGER on_message_inserted
  AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION update_conversation_on_message();
