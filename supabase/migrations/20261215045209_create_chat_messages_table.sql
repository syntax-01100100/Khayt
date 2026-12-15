/*
# Create chat_messages table for agent conversation memory

1. Plain-English explanation
   The Khayt conversational agent (the `agent-chat` edge function) stores every
   chat exchange — staff messages, agent replies and tool results — so the model
   can remember earlier turns ("the second one", "those uniforms") and so the
   chat panel can re-show the conversation after the workspace is reopened.
   The function code already reads and writes a table named `chat_messages`,
   but the table itself was never created by a migration. This migration
   creates it.

2. New Tables
   - `chat_messages`
     - `id` (uuid, primary key, auto-generated)
     - `session_id` (text, not null) — groups the rows of one conversation
     - `role` (text, not null) — 'user', 'assistant' or 'tool'
     - `content` (text, nullable) — message text (users and assistant replies)
     - `tool_name` (text, nullable) — which agent tool produced a 'tool' row
     - `tool_payload` (jsonb, nullable) — tool arguments and summary
     - `created_at` (timestamp with time zone, defaults to now)

3. Security
   - Row Level Security is ENABLED on `chat_messages`.
   - No policies are granted to `anon` or `authenticated`: conversation
     history is accessed only through the `agent-chat` edge function, which
     uses the service role server-side. Browsers cannot read other
     conversations directly.
   - `service_role` is granted SELECT and INSERT (the only operations the
     edge function performs). It bypasses RLS but still needs grants.

4. Important notes
   - Idempotent: `CREATE TABLE IF NOT EXISTS`, safe to re-run.
   - An index on `session_id, created_at` supports the function's history query.
*/

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id text NOT NULL,
  role text NOT NULL,
  content text,
  tool_name text,
  tool_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_session_idx
  ON chat_messages (session_id, created_at);

ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON chat_messages TO service_role;
