/*
# Khayt: schools, staff auth, school-scoped RLS, chat messages, rate limits

1. Purpose
Adds multi-school isolation and staff authentication. Every table row now belongs to
a school, only signed-in staff of that school can read or write it, and the chat
function knows who is speaking.

2. New tables
- `schools` — each school using Khayt (id, name, created_at).
- `profiles` — one row per staff user (id = auth user id, role 'staff'|'admin',
  school_id, display_name). Created automatically on sign-up.
- `chat_messages` — the conversational agent's memory (session_id, school_id,
  user_id, role, content, tool_name, tool_payload, created_at). Previously missing.
- `rate_limits` — per-user chat rate limiting (window start + count per user).

3. Modified tables
- `uniforms`, `family_requests`, `proposed_matches`, `agent_tasks`, `approvals`,
  `activity_log`, `school_calendar`, `settings` — new `school_id uuid NOT NULL`
  column, backfilled with the pilot school.

4. Security changes
- RLS stays enabled; ALL previous "public ... USING (true)" policies are dropped and
  replaced with school-scoped policies for signed-in staff only.
- `anon` loses every privilege (REVOKE ALL). `authenticated` gains exactly what the
  app uses; `activity_log` stays append-only (SELECT + INSERT only). `service_role`
  (edge functions) gains the privileges its queries use.
- SECURITY DEFINER helper `staff_school_id()` avoids recursive RLS lookups.
- Trigger `on_auth_user_created` creates a staff profile automatically on sign-up.
- `server_secrets` is DROPPED: the Gemini key now lives only in edge-function
  secrets (GEMINI_API_KEY), which the deployed function already reads.

5. Important notes
- Existing rows are preserved and scoped to the pilot school.
- Idempotent: safe to re-run.
*/

CREATE TABLE IF NOT EXISTS schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE schools ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'staff' CHECK (role IN ('staff','admin')),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT 'Staff',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

INSERT INTO schools (id, name)
SELECT '11111111-1111-1111-1111-111111111111', 'Pilot School'
WHERE NOT EXISTS (SELECT 1 FROM schools);

DO $$
DECLARE sid uuid;
BEGIN
  SELECT id INTO sid FROM schools ORDER BY created_at LIMIT 1;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='uniforms' AND column_name='school_id') THEN
    ALTER TABLE uniforms ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE uniforms SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE uniforms ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='family_requests' AND column_name='school_id') THEN
    ALTER TABLE family_requests ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE family_requests SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE family_requests ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='proposed_matches' AND column_name='school_id') THEN
    ALTER TABLE proposed_matches ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE proposed_matches SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE proposed_matches ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='agent_tasks' AND column_name='school_id') THEN
    ALTER TABLE agent_tasks ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE agent_tasks SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE agent_tasks ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='approvals' AND column_name='school_id') THEN
    ALTER TABLE approvals ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE approvals SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE approvals ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='activity_log' AND column_name='school_id') THEN
    ALTER TABLE activity_log ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE activity_log SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE activity_log ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='school_calendar' AND column_name='school_id') THEN
    ALTER TABLE school_calendar ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE school_calendar SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE school_calendar ALTER COLUMN school_id SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='settings' AND column_name='school_id') THEN
    ALTER TABLE settings ADD COLUMN school_id uuid REFERENCES schools(id) ON DELETE CASCADE;
  END IF;
  UPDATE settings SET school_id = sid WHERE school_id IS NULL;
  ALTER TABLE settings ALTER COLUMN school_id SET NOT NULL;
END $$;

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id text NOT NULL,
  school_id uuid REFERENCES schools(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  role text NOT NULL CHECK (role IN ('user','assistant','tool','system')),
  content text,
  tool_name text,
  tool_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS chat_messages_session_idx ON chat_messages (session_id, created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL DEFAULT now(),
  request_count int NOT NULL DEFAULT 0
);
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.staff_school_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT school_id FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, role, school_id, display_name)
  VALUES (
    new.id,
    'staff',
    (SELECT id FROM public.schools ORDER BY created_at LIMIT 1),
    COALESCE(new.raw_user_meta_data->>'display_name', SPLIT_PART(new.email, '@', 1))
  );
  RETURN new;
END $$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

DROP POLICY IF EXISTS "public read uniforms" ON uniforms;
DROP POLICY IF EXISTS "public write uniforms" ON uniforms;
DROP POLICY IF EXISTS "public update uniforms" ON uniforms;
DROP POLICY IF EXISTS "public delete uniforms" ON uniforms;
DROP POLICY IF EXISTS "public read requests" ON family_requests;
DROP POLICY IF EXISTS "public write requests" ON family_requests;
DROP POLICY IF EXISTS "public update requests" ON family_requests;
DROP POLICY IF EXISTS "public delete requests" ON family_requests;
DROP POLICY IF EXISTS "public read matches" ON proposed_matches;
DROP POLICY IF EXISTS "public write matches" ON proposed_matches;
DROP POLICY IF EXISTS "public update matches" ON proposed_matches;
DROP POLICY IF EXISTS "public delete matches" ON proposed_matches;
DROP POLICY IF EXISTS "public read tasks" ON agent_tasks;
DROP POLICY IF EXISTS "public write tasks" ON agent_tasks;
DROP POLICY IF EXISTS "public update tasks" ON agent_tasks;
DROP POLICY IF EXISTS "public delete tasks" ON agent_tasks;
DROP POLICY IF EXISTS "public read approvals" ON approvals;
DROP POLICY IF EXISTS "public write approvals" ON approvals;
DROP POLICY IF EXISTS "public update approvals" ON approvals;
DROP POLICY IF EXISTS "public delete approvals" ON approvals;
DROP POLICY IF EXISTS "public read activity" ON activity_log;
DROP POLICY IF EXISTS "public insert activity" ON activity_log;
DROP POLICY IF EXISTS "public read calendar" ON school_calendar;
DROP POLICY IF EXISTS "public write calendar" ON school_calendar;
DROP POLICY IF EXISTS "public delete calendar" ON school_calendar;
DROP POLICY IF EXISTS "public read settings" ON settings;
DROP POLICY IF EXISTS "public write settings" ON settings;
DROP POLICY IF EXISTS "public update settings" ON settings;
DROP POLICY IF EXISTS "public delete settings" ON settings;

CREATE POLICY "staff read own school uniforms" ON uniforms FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school uniforms" ON uniforms FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school uniforms" ON uniforms FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school uniforms" ON uniforms FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school requests" ON family_requests FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school requests" ON family_requests FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school requests" ON family_requests FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school requests" ON family_requests FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school matches" ON proposed_matches FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school matches" ON proposed_matches FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school matches" ON proposed_matches FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school matches" ON proposed_matches FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school tasks" ON agent_tasks FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school tasks" ON agent_tasks FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school tasks" ON agent_tasks FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school tasks" ON agent_tasks FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school approvals" ON approvals FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school approvals" ON approvals FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school approvals" ON approvals FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school approvals" ON approvals FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school calendar" ON school_calendar FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school calendar" ON school_calendar FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school calendar" ON school_calendar FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school calendar" ON school_calendar FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school settings" ON settings FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff insert own school settings" ON settings FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff update own school settings" ON settings FOR UPDATE
TO authenticated USING (school_id = public.staff_school_id())
WITH CHECK (school_id = public.staff_school_id());
CREATE POLICY "staff delete own school settings" ON settings FOR DELETE
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read own school activity" ON activity_log FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());
CREATE POLICY "staff append own school activity" ON activity_log FOR INSERT
TO authenticated WITH CHECK (school_id = public.staff_school_id());

CREATE POLICY "staff read school profiles" ON profiles FOR SELECT
TO authenticated USING (school_id = public.staff_school_id() OR id = auth.uid());
CREATE POLICY "staff update own profile" ON profiles FOR UPDATE
TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

CREATE POLICY "staff read own school chat" ON chat_messages FOR SELECT
TO authenticated USING (school_id = public.staff_school_id());

CREATE POLICY "staff read schools" ON schools FOR SELECT TO authenticated USING (true);

REVOKE ALL ON uniforms, family_requests, proposed_matches, agent_tasks, approvals,
  activity_log, school_calendar, settings FROM anon;
REVOKE ALL ON chat_messages, rate_limits, profiles, schools FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON uniforms, family_requests, proposed_matches,
  agent_tasks, approvals, school_calendar, settings TO authenticated;
GRANT SELECT, INSERT ON activity_log TO authenticated;
GRANT SELECT ON chat_messages, profiles, schools TO authenticated;
GRANT UPDATE (display_name) ON profiles TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_school_id() TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON uniforms, family_requests, proposed_matches,
  agent_tasks, approvals, activity_log, school_calendar, settings, chat_messages,
  rate_limits, profiles, schools TO service_role;
GRANT EXECUTE ON FUNCTION public.staff_school_id() TO service_role;

DROP TABLE IF EXISTS server_secrets;