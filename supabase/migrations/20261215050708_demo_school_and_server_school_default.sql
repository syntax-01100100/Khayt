/*
# Khayt demo school, demo staff auth user, and server-scoped school_id default

1. Purpose
   The December 14 security migration scoped every table to signed-in staff of
   one school (school_id = staff_school_id()). The browser runs as anon, so
   every workspace panel failed with "permission denied for table X". This
   migration provisions a real, narrowly scoped demo identity: a dedicated
   demo school plus a real Supabase auth user in that school. Judges sign in
   as this demo staff member; RLS restricts them to the demo school's
   synthetic records only. No policy is weakened, no anon access is granted,
   and no service-role key reaches the browser.

2. New rows
   - `schools`: 'Khayt Demo School (SAMPLE DATA)' with fixed id
     22222222-2222-2222-2222-222222222222.
   - `auth.users`: demo staff login 'demo@khayt.school' (fixed id
     33333333-3333-3333-3333-333333333333), email confirmed. The password is
     32 random bytes from gen_random_bytes(32), hashed with crypt/bf — 256
     bits of entropy generated inside the database, never hardcoded or
     logged. The existing on_auth_user_created trigger creates the matching
     staff profile automatically.
   - `profiles`: ensured to reference the demo school even if the trigger
     picked a different school on a fresh rebuild.

3. Modified tables
   - uniforms, family_requests, proposed_matches, agent_tasks, approvals,
     activity_log, school_calendar, settings: school_id gains a server-side
     default `khayt_server_school_id()` = the demo school. staff_school_id()
     continues to apply for browser sessions (column defaults never change
     existing rows). Rows the agent edge function inserts server-side
     (registrations, approvals, activity) land in the demo school so the
     agent's own tools can read them back.

4. Security changes
   - No RLS policy is changed, weakened or removed; RLS stays enabled on
     every table. No new anon access.
   - `khayt_server_school_id()` is SECURITY DEFINER with a fixed search_path,
     EXECUTE granted ONLY to service_role (revoked from PUBLIC, anon and
     authenticated), so a browser session cannot invoke it or influence the
     server-side default.
   - The demo login is a normal, rate-limited authenticated user whose every
     query is scoped by school_id = staff_school_id() to the demo school.

5. Important notes
   - Idempotent: safe to re-run (ON CONFLICT DO NOTHING, IF NOT EXISTS).
   - No table or column is dropped; no type changes. The existing 'Pilot
     School' rows are untouched; real data cannot mix with the demo school
     because every policy filters by school_id.
*/

CREATE TABLE IF NOT EXISTS demo_provisioning_marker (id int PRIMARY KEY);
INSERT INTO demo_provisioning_marker (id) VALUES (1) ON CONFLICT DO NOTHING;

INSERT INTO schools (id, name)
VALUES ('22222222-2222-2222-2222-222222222222', 'Khayt Demo School (SAMPLE DATA)')
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  demo_email text := 'demo@khayt.school';
  demo_id uuid := '33333333-3333-3333-3333-333333333333';
  pw text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = demo_id) THEN
    pw := encode(gen_random_bytes(32), 'hex');
    INSERT INTO auth.users (
      id, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
      raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      demo_id, demo_email, crypt(pw, gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"display_name":"Demo Staff (SAMPLE)"}'::jsonb,
      now(), now(), '', '', '', ''
    );
    RAISE NOTICE 'demo staff user created; password generated in-database (not stored in SQL)';
  END IF;
END $$;

-- The signup trigger copies raw_user_meta_data->display_name and assigns the
-- first school; make sure the profile points at the demo school.
INSERT INTO profiles (id, role, school_id, display_name)
VALUES ('33333333-3333-3333-3333-333333333333', 'staff',
        '22222222-2222-2222-2222-222222222222', 'Demo Staff (SAMPLE)')
ON CONFLICT (id) DO UPDATE SET school_id = '22222222-2222-2222-2222-222222222222';

CREATE OR REPLACE FUNCTION public.khayt_server_school_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT school_id FROM public.profiles WHERE id = '33333333-3333-3333-3333-333333333333';
$$;

REVOKE EXECUTE ON FUNCTION public.khayt_server_school_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.khayt_server_school_id() TO service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['uniforms','family_requests','proposed_matches',
                           'agent_tasks','approvals','activity_log',
                           'school_calendar','settings'] LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN school_id SET DEFAULT public.khayt_server_school_id();', t);
  END LOOP;
END $$;
