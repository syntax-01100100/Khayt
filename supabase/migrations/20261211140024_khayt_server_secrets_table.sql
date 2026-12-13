/*
# Server-managed secrets table for the agent function

1. Purpose
   - Stores the Google AI (Gemini) API key used by the `agent-chat` edge function
     so the key lives on the server only, never in frontend code.
2. New Tables
   - `server_secrets`: key/value store. `name` is unique ('gemini_api_key'),
     `value` holds the secret. Only service_role (server code) may read it.
3. Security
   - RLS enabled; no policies for anon/authenticated (table is fully private).
   - SELECT granted to service_role only.
   - The table sits outside the public Data API surface for browser users:
     RLS with zero policies means anon gets zero rows even though the table is
     in the public schema.
4. Notes
   - No destructive changes. Idempotent (IF NOT EXISTS).
*/

CREATE TABLE IF NOT EXISTS server_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE server_secrets ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON server_secrets TO service_role;
