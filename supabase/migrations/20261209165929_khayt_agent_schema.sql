/*
# Khayt agent schema

1. Purpose
Creates the persistent data layer for the Khayt uniform-lifecycle agent: the uniform inventory,
family size requests, proposed matches, agent tasks, staff approvals, the agent activity log,
the school calendar (holidays), routing history and agent settings.

2. New tables
- `uniforms` — every uniform item. Holds item code, garment type, size, condition, colour, logo
  type, date logged, holding-period start, current status, possible owner reference (class only),
  storage location, estimated weight, proposed route, and a JSONB action history.
- `family_requests` — a family asking for a garment type + size + quantity, with status.
- `proposed_matches` — matches the agent suggested (owner match or family match), with confidence
  and reason, plus approval status.
- `agent_tasks` — operational tasks the agent or staff create.
- `approvals` — every action awaiting staff approval, with approve/reject + who/when.
- `activity_log` — chronological record of everything the agent actually did.
- `school_calendar` — dates the school is closed (weekends are always excluded from school days).
- `settings` — key/value config (holding period, reminder days, charity acceptance criteria etc).

3. Security
- RLS enabled on every table.
- This build has no sign-in: policies target `anon, authenticated` (single-tenant demo, the
  data is intentionally shared to anyone with the app link; no child personal data is stored).
- Full CRUD grants to anon + authenticated, restricted by RLS policies using `(true)` — acceptable
  because the app is a single-tenant, no-auth pilot with demo data only.
*/

CREATE TABLE IF NOT EXISTS uniforms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code text UNIQUE NOT NULL,
  garment_type text NOT NULL,
  size text NOT NULL,
  condition text NOT NULL DEFAULT 'good',
  colour text NOT NULL DEFAULT 'unknown',
  logo_type text NOT NULL DEFAULT 'none',
  date_logged timestamptz NOT NULL DEFAULT now(),
  hold_start timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'awaiting_owner',
  possible_owner_class text,
  possible_owner_evidence jsonb,
  storage_location text,
  estimated_weight_kg numeric,
  proposed_route text,
  route_reason text,
  action_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS family_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text UNIQUE NOT NULL,
  garment_type text NOT NULL,
  size text NOT NULL,
  quantity int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'open',
  date_submitted timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS proposed_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('owner','family')),
  uniform_id uuid REFERENCES uniforms(id) ON DELETE SET NULL,
  request_id uuid REFERENCES family_requests(id) ON DELETE SET NULL,
  matched_ref text,
  confidence int NOT NULL DEFAULT 0,
  reason text NOT NULL,
  criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  draft_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  detail text,
  source text NOT NULL DEFAULT 'agent',
  status text NOT NULL DEFAULT 'open',
  related_item text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type text NOT NULL,
  title text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  status text NOT NULL DEFAULT 'pending',
  requested_by text NOT NULL DEFAULT 'Khayt agent',
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid,
  category text NOT NULL,
  title text NOT NULL,
  detail text,
  severity text NOT NULL DEFAULT 'info',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS school_calendar (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date date UNIQUE NOT NULL,
  label text NOT NULL DEFAULT 'School holiday'
);

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

-- RLS on all tables
ALTER TABLE uniforms ENABLE ROW LEVEL SECURITY;
ALTER TABLE family_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposed_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_calendar ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;

-- Grants (CRUD; activity_log is append + read only)
GRANT SELECT, INSERT, UPDATE, DELETE ON uniforms TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON family_requests TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON proposed_matches TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON agent_tasks TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON approvals TO anon, authenticated;
GRANT SELECT, INSERT ON activity_log TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON school_calendar TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON settings TO anon, authenticated;

-- Policies: single-tenant no-auth demo, intentionally shared data
DROP POLICY IF EXISTS "public read uniforms" ON uniforms;
CREATE POLICY "public read uniforms" ON uniforms FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write uniforms" ON uniforms;
CREATE POLICY "public write uniforms" ON uniforms FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update uniforms" ON uniforms;
CREATE POLICY "public update uniforms" ON uniforms FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public delete uniforms" ON uniforms;
CREATE POLICY "public delete uniforms" ON uniforms FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read requests" ON family_requests;
CREATE POLICY "public read requests" ON family_requests FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write requests" ON family_requests;
CREATE POLICY "public write requests" ON family_requests FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update requests" ON family_requests;
CREATE POLICY "public update requests" ON family_requests FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public delete requests" ON family_requests;
CREATE POLICY "public delete requests" ON family_requests FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read matches" ON proposed_matches;
CREATE POLICY "public read matches" ON proposed_matches FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write matches" ON proposed_matches;
CREATE POLICY "public write matches" ON proposed_matches FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update matches" ON proposed_matches;
CREATE POLICY "public update matches" ON proposed_matches FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public delete matches" ON proposed_matches;
CREATE POLICY "public delete matches" ON proposed_matches FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read tasks" ON agent_tasks;
CREATE POLICY "public read tasks" ON agent_tasks FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write tasks" ON agent_tasks;
CREATE POLICY "public write tasks" ON agent_tasks FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update tasks" ON agent_tasks;
CREATE POLICY "public update tasks" ON agent_tasks FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public delete tasks" ON agent_tasks;
CREATE POLICY "public delete tasks" ON agent_tasks FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read approvals" ON approvals;
CREATE POLICY "public read approvals" ON approvals FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write approvals" ON approvals;
CREATE POLICY "public write approvals" ON approvals FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update approvals" ON approvals;
CREATE POLICY "public update approvals" ON approvals FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public delete approvals" ON approvals;
CREATE POLICY "public delete approvals" ON approvals FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read activity" ON activity_log;
CREATE POLICY "public read activity" ON activity_log FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public insert activity" ON activity_log;
CREATE POLICY "public insert activity" ON activity_log FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "public read calendar" ON school_calendar;
CREATE POLICY "public read calendar" ON school_calendar FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write calendar" ON school_calendar;
CREATE POLICY "public write calendar" ON school_calendar FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public delete calendar" ON school_calendar;
CREATE POLICY "public delete calendar" ON school_calendar FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read settings" ON settings;
CREATE POLICY "public read settings" ON settings FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public write settings" ON settings;
CREATE POLICY "public write settings" ON settings FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update settings" ON settings;
CREATE POLICY "public update settings" ON settings FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public delete settings" ON settings;
CREATE POLICY "public delete settings" ON settings FOR DELETE TO anon, authenticated USING (true);
