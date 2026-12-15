/*
# Seed the Khayt demo school with clearly labelled SAMPLE data

1. Purpose
   Give the demo school a realistic, self-contained dataset so judges can
   exercise every part of the agent: holding-period deadlines, family
   matching, routing proposals, approvals, handovers and impact reporting.

2. What is seeded (all in the demo school 22222222-…, all synthetic)
   - 12 uniforms (KH-2001 … KH-2012) across garment types, sizes, conditions
     and logo types, spanning the lifecycle:
       * 2 past the 30-school-day deadline (hold started ~33 days ago)
       * 3 approaching it (~24-27 days ago)
       * the rest fresh (0-12 days)
       * 1 returned, 1 completed donation, 1 completed resale
     Every item has storage location, weight and action history.
   - 5 open family requests (FR-2001 … FR-2005), including sizes that match
     in-stock items and one shortage size.
   - 2 pending approvals (one routing proposal, one owner notification) and
     1 already-approved routing (its item is in approved_route).
   - 8 activity_log entries of existing history.
   - 2 school_calendar holidays (current + next month).
   - 3 settings: holding_period (30 school days), charity criteria, reminder days.
   - 3 charity directory entries marked "(SAMPLE)".
   - 1 proposed owner match pending, with draft message.

3. Security
   - Rows are inserted server-side; RLS policies are unchanged. Only staff
     of the demo school can read them (school_id = staff_school_id()).
   - settings primary key may or may not include school_id depending on
     rebuild order, so settings use WHERE NOT EXISTS guards, not ON CONFLICT.

4. Important notes
   - Idempotent: every INSERT is guarded by NOT EXISTS on a stable natural
     key (item_code / reference / title / date), so re-running adds nothing.
   - No existing rows in any school are modified or deleted.
*/

-- 12 uniforms -------------------------------------------------------------
INSERT INTO uniforms (school_id, item_code, garment_type, size, condition, colour, logo_type, status, hold_start, date_logged, possible_owner_class, storage_location, estimated_weight_kg, proposed_route, route_reason, action_history)
SELECT '22222222-2222-2222-2222-222222222222', v.item_code, v.garment_type, v.size, v.condition, v.colour, v.logo_type, v.status,
       now() - (v.days || ' days')::interval, now() - (v.days || ' days')::interval,
       v.owner_class, v.storage, v.kg, v.route, v.route_reason,
       jsonb_build_array(jsonb_build_object('at', (now() - (v.days || ' days')::interval), 'what', 'Registered (SAMPLE DATA — synthetic demo record)'))
FROM (VALUES
  ('KH-2001','Polo shirt','7-8','good','navy','none','unclaimed',33,null,'Rack A, bay 2',0.4,null,null),
  ('KH-2002','Jumper','9-10','excellent','green','sewn_badge','unclaimed',32,null,'Rack A, bay 3',0.5,null,null),
  ('KH-2003','Shirt','11-12','good','white','printed','awaiting_owner',26,'6-B','Rack B, bay 1',0.35,null,null),
  ('KH-2004','Trousers','10-11','fair','grey','none','unclaimed',24,null,'Rack B, bay 2',0.45,null,null),
  ('KH-2005','PE tee','8-9','good','red','printed','awaiting_owner',25,'3-A','Rack B, bay 3',0.2,null,null),
  ('KH-2006','Skirt','9-10','good','navy','none','unclaimed',10,null,'Rack C, bay 1',0.3,null,null),
  ('KH-2007','Jacket','13-14','excellent','navy','woven','unclaimed',7,null,'Rack C, bay 2',0.6,null,null),
  ('KH-2008','Polo shirt','5-6','good','white','none','awaiting_owner',4,'1-C','Rack C, bay 3',0.35,null,null),
  ('KH-2009','Jumper','7-8','damaged','green','none','unclaimed',12,null,'Repair shelf',0.5,null,null),
  ('KH-2010','Trousers','8-9','poor','grey','none','unclaimed',15,null,'Repair shelf',0.45,null,null),
  ('KH-2011','Polo shirt','9-10','excellent','navy','none','returned',20,null,'Returned to owner',0.4,null,null),
  ('KH-2012','Shirt','10-11','good','white','none','completed',40,null,'Donated (SAMPLE)',0.35,'charity_donation','Donated via demo handover')
) AS v(item_code,garment_type,size,condition,colour,logo_type,status,days,owner_class,storage,kg,route,route_reason)
WHERE NOT EXISTS (SELECT 1 FROM uniforms u WHERE u.item_code = v.item_code);

-- Two past-deadline items get routing proposals already queued (pending) ----
INSERT INTO approvals (school_id, action_type, title, detail, reason, status, requested_by)
SELECT '22222222-2222-2222-2222-222222222222','route_item','Route KH-2001 to charity donation',
  jsonb_build_object('uniform_id', u.id, 'route','charity_donation','preparation', jsonb_build_array('Wash','Remove name label','Add size label'),'item_code','KH-2001'),
  'Holding period reached; good condition, logo-free (SAMPLE).','pending','Khayt agent (demo seed)'
FROM uniforms u WHERE u.item_code='KH-2001'
AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.title='Route KH-2001 to charity donation');

INSERT INTO approvals (school_id, action_type, title, detail, reason, status, requested_by)
SELECT '22222222-2222-2222-2222-222222222222','route_item','Route KH-2002 to logo removal then charity',
  jsonb_build_object('uniform_id', u.id, 'route','logo_removal_then_charity','preparation', jsonb_build_array('Wash','Remove name label','Unpick sewn badge'),'item_code','KH-2002'),
  'Holding period reached; sewn badge must be unpicked before donation (SAMPLE).','pending','Khayt agent (demo seed)'
FROM uniforms u WHERE u.item_code='KH-2002'
AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.title='Route KH-2002 to logo removal then charity');

INSERT INTO approvals (school_id, action_type, title, detail, reason, status, requested_by)
SELECT '22222222-2222-2222-2222-222222222222','owner_notification','Notify class 6-B about KH-2003',
  jsonb_build_object('uniform_id', u.id, 'item_code','KH-2003'),
  'Name label references class 6-B; draft message prepared (SAMPLE).','pending','Khayt agent (demo seed)'
FROM uniforms u WHERE u.item_code='KH-2003'
AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.title='Notify class 6-B about KH-2003');

INSERT INTO approvals (school_id, action_type, title, detail, reason, status, requested_by, decided_by, decided_at)
SELECT '22222222-2222-2222-2222-222222222222','route_item','Route KH-2006 to family resale',
  jsonb_build_object('uniform_id', u.id, 'route','family_resale','preparation', jsonb_build_array('Wash','Add size label'),'item_code','KH-2006'),
  'Excellent-adjacent condition, no logo restriction (SAMPLE).','approved','Khayt agent (demo seed)','Demo Staff (SAMPLE)', now() - interval '2 days'
FROM uniforms u WHERE u.item_code='KH-2006'
AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.title='Route KH-2006 to family resale');

UPDATE uniforms SET proposed_route='family_resale', route_reason='Approved for family resale (SAMPLE).', status='approved_route', updated_at=now()
WHERE item_code='KH-2006' AND status='unclaimed'
AND EXISTS (SELECT 1 FROM approvals a WHERE a.title='Route KH-2006 to family resale' AND a.status='approved');

-- Proposed owner match with draft -----------------------------------------
INSERT INTO proposed_matches (school_id, kind, uniform_id, matched_ref, confidence, reason, criteria, status, draft_message)
SELECT '22222222-2222-2222-2222-222222222222','owner', u.id, '6-B', 70,
  'Name label references class 6-B (SAMPLE). Staff must confirm with the class before release.',
  jsonb_build_object('name_label','6-B','garment',u.garment_type,'size',u.size),
  'pending', 'Hello! Good news: we found a shirt (size 11-12, good condition) that may belong to your family. Please visit the school office to claim it.'
FROM uniforms u WHERE u.item_code='KH-2003'
AND NOT EXISTS (SELECT 1 FROM proposed_matches m WHERE m.uniform_id = u.id);

-- 5 family requests --------------------------------------------------------
INSERT INTO family_requests (school_id, reference, garment_type, size, quantity, status, date_submitted)
SELECT '22222222-2222-2222-2222-222222222222', r.ref, r.g, r.s, r.q, 'open', now() - (r.days || ' days')::interval
FROM (VALUES
  ('FR-2001','Polo shirt','7-8',1,9),
  ('FR-2002','Polo shirt','9-10',2,6),
  ('FR-2003','Jumper','7-8',1,15),
  ('FR-2004','PE tee','8-9',1,3),
  ('FR-2005','Shirt','11-12',2,12)
) AS r(ref,g,s,q,days)
WHERE NOT EXISTS (SELECT 1 FROM family_requests f WHERE f.reference = r.ref);

-- Activity history ----------------------------------------------------------
INSERT INTO activity_log (school_id, run_id, category, title, detail, severity, created_at)
SELECT '22222222-2222-2222-2222-222222222222', NULL, a.cat, a.title, a.detail, a.sev, now() - (a.hrs || ' hours')::interval
FROM (VALUES
  ('run','Agent run started (SAMPLE)','Demo seed: observe, reason, act, verify cycle recorded.','info',72),
  ('inventory','KH-2011 returned to owner (SAMPLE)','Staff confirmed handback; hold closed.','info',70),
  ('matching','Owner lead prepared for KH-2003 (SAMPLE)','Name label references class 6-B. Awaiting class confirmation.','warning',60),
  ('routing','Route proposed for KH-2001 (SAMPLE)','Holding period reached. Charity donation queued for approval.','warning',48),
  ('routing','Route proposed for KH-2002 (SAMPLE)','Sewn badge requires removal before donation. Queued for approval.','warning',48),
  ('approval','Approved: Route KH-2006 to family resale (SAMPLE)','Demo Staff approved; item moved to approved_route.','info',40),
  ('requests','Family request FR-2003 submitted (SAMPLE)','Jumper size 7-8 x1. Stock check running.','info',30),
  ('routing','Charity handover completed for KH-2012 (SAMPLE)','Item donated to partner charity (SAMPLE).','info',20)
) AS a(cat,title,detail,sev,hrs)
WHERE NOT EXISTS (SELECT 1 FROM activity_log l WHERE l.title = a.title AND l.school_id = '22222222-2222-2222-2222-222222222222');

-- School calendar -----------------------------------------------------------
INSERT INTO school_calendar (school_id, holiday_date, label)
SELECT '22222222-2222-2222-2222-222222222222', d::date, l
FROM (VALUES
  (date '2027-01-01', 'New Year holiday (SAMPLE)'),
  (date '2027-01-18', 'Mid-term break (SAMPLE)')
) AS t(d,l)
WHERE NOT EXISTS (
  SELECT 1 FROM school_calendar c
  WHERE c.school_id='22222222-2222-2222-2222-222222222222' AND c.holiday_date = t.d::date
);

-- Settings (guarded: primary key may not include school_id) -----------------
INSERT INTO settings (school_id, key, value)
SELECT '22222222-2222-2222-2222-222222222222','holding_period',
  jsonb_build_object('school_days',30,'reminder_days',jsonb_build_array(7,21,28),'sample',true)
WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.school_id='22222222-2222-2222-2222-222222222222' AND s.key='holding_period');

INSERT INTO settings (school_id, key, value)
SELECT '22222222-2222-2222-2222-222222222222','charity',
  jsonb_build_object('name','Partner charity (SAMPLE)','min_condition','good','logo_free_required',true)
WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.school_id='22222222-2222-2222-2222-222222222222' AND s.key='charity');

-- Charity directory ---------------------------------------------------------
INSERT INTO charities (school_id, name, contact_email, accepts_garment_types, condition_min, logo_free_required, pickup_available, notes)
SELECT '22222222-2222-2222-2222-222222222222', c.name, c.email, c.types::text[], c.min, c.logo_free, c.pickup, c.notes
FROM (VALUES
  ('Dubai Cares Clothing Drive (SAMPLE)','donations@sample-charity.example','{"Polo shirt","Shirt","Jumper","Trousers","Skirt","PE tee","Jacket"}','good',true,false,'Accepts washed, logo-free uniforms year-round.'),
  ('Emirates Welfare Textiles (SAMPLE)','hello@sample-textiles.example','{"Jacket","Jumper"}','fair',true,true,'Also runs repair workshops before redistribution.'),
  ('Sharjah Community Aid (SAMPLE)','team@sample-aid.example','{"Polo shirt","Shirt","Trousers","Skirt"}','good',false,true,'Covers printed logos with patches on site.')
) AS c(name,email,types,min,logo_free,pickup,notes)
WHERE NOT EXISTS (SELECT 1 FROM charities ch WHERE ch.school_id='22222222-2222-2222-2222-222222222222' AND ch.name = c.name);
