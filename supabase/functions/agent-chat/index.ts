/* agent-chat: real LLM conversational agent for Khayt.
   A language model (Gemini, configured server-side) interprets each staff
   message, decides which REAL Khayt tools to call against the live Supabase
   database, inspects results, and composes the reply. No keyword matching, no
   canned replies, no local fallback: if the key is missing the function says
   so and the chat reports it honestly.

   Every tool query runs through the CALLER's authenticated session, so row
   level security scopes it to one school. The service-role client is used
   only for things the caller cannot do: reading the model key, persisting
   chat_messages, and logging ai_calls.

   Streams progress to the browser as server-sent events:
     {type:'activity', text}   — a real tool call is starting
     {type:'tool', name}       — a real tool finished
     {type:'reply', text}      — the model's final answer
     {type:'meta', model}
     {type:'error', message}
*/
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

// Gemini is the only AI engine. Model IDs must be slug form (e.g.
// gemini-4-hydrogen); a free-text value like "gemini 4 hydrogen" reaches Google
// and fails with "unexpected model name format" — sanitize instead of trusting
// the env blindly.
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const rawGeminiModel = (Deno.env.get('GEMINI_MODEL') || '').trim();
const GEMINI_MODEL = /^[a-z0-9][a-z0-9.\-\/]*$/i.test(rawGeminiModel) ? rawGeminiModel : DEFAULT_GEMINI_MODEL;

function geminiKey(): string | null {
  return Deno.env.get('GEMINI_API_KEY') || null;
}

// Gemini is the only AI engine, via its OpenAI-compatible chat/completions surface.
function activeProviders() {
  const list: { name: string; url: string; key: string; model: string }[] = [];
  const gk = geminiKey();
  if (gk) list.push({ name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: gk, model: GEMINI_MODEL });
  return list;
}

// Service role: bypasses RLS, used ONLY for chat memory, ai_calls logging and
// identity lookups — never for the agent's data tools.
const adminDb = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

// The caller's own session: RLS scopes every query to their school.
function scopedDb(accessToken: string) {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } },
  );
}

/* ---------------- deterministic domain logic (ported from the app) ---------------- */

const GARMENT_TYPES = ['Polo shirt', 'Shirt', 'Jacket', 'Jumper', 'PE tee', 'Trousers', 'Skirt'];
const SIZES = ['5-6', '7-8', '8-9', '9-10', '10-11', '11-12', '13-14'];
const CONDITIONS = ['excellent', 'good', 'fair', 'damaged', 'poor'];
const LOGO_TYPES = ['none', 'sewn_badge', 'printed', 'woven'];
const AVAILABLE = ['new', 'awaiting_owner', 'unclaimed'];

function iso(d: Date) { return d.toISOString().slice(0, 10); }

async function listHolidays(db: ReturnType<typeof scopedDb>): Promise<Set<string>> {
  const { data } = await db.from('school_calendar').select('holiday_date');
  return new Set((data || []).map((r: any) => r.holiday_date));
}

// School days elapsed between two dates; Fri/Sat weekend (UAE), holidays excluded.
function schoolDaysBetween(start: string | Date, end: Date, holidays: Set<string>): number {
  let count = 0;
  const d = new Date(start);
  const e = new Date(end);
  d.setUTCHours(0, 0, 0, 0); e.setUTCHours(0, 0, 0, 0);
  while (d < e) {
    const dow = d.getUTCDay();
    if (dow !== 5 && dow !== 6 && !holidays.has(iso(d))) count++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return count;
}

async function holdingSettings(db: ReturnType<typeof scopedDb>) {
  const { data } = await db.from('settings').select('value').eq('key', 'holding_period').maybeSingle();
  return (data?.value) || { school_days: 30, reminder_days: [7, 21, 28] };
}

// Deterministic routing rules: condition first, then logo type.
function evaluateRoute(item: any) {
  const prep = ['Wash', 'Remove name label', 'Add size label'];
  if (item.condition === 'poor' || item.condition === 'damaged_beyond_repair') {
    return { route: 'textile_recycling', reason: 'Too worn or damaged to reuse.', preparation: prep };
  }
  if (item.condition === 'damaged') {
    return { route: 'repair', reason: 'Minor damage that can reasonably be repaired, then reused.', preparation: [...prep, 'Repair assessment'] };
  }
  if (item.logo_type === 'sewn_badge') return { route: 'logo_removal_then_charity', reason: 'Good condition with a sewn badge: unpick it, then donate.', preparation: [...prep, 'Unpick sewn badge'] };
  if (item.logo_type === 'printed') return { route: 'logo_covering_then_charity', reason: 'Good condition with a printed logo: cover with a sewn patch, then donate.', preparation: [...prep, 'Sew patch over print'] };
  if (item.logo_type === 'woven') return { route: 'school_exchange', reason: 'Logo is woven in and cannot be removed: exchange with a school using the same uniform, or recycle.', preparation: prep };
  if (item.condition === 'excellent') return { route: 'family_resale', reason: 'Excellent condition, no logo restriction: offer to families first.', preparation: prep };
  return { route: 'charity_donation', reason: 'Good, wearable and logo-free: meets charity criteria.', preparation: prep };
}

async function appendHistory(db: ReturnType<typeof scopedDb>, uniformId: string, what: string) {
  const { data } = await db.from('uniforms').select('action_history').eq('id', uniformId).maybeSingle();
  const hist = Array.isArray(data?.action_history) ? data.action_history : [];
  hist.push({ at: new Date().toISOString(), what });
  await db.from('uniforms').update({ action_history: hist, updated_at: new Date().toISOString() }).eq('id', uniformId);
}

async function logActivity(db: ReturnType<typeof scopedDb>, category: string, title: string, detail: string | null, severity = 'info') {
  await db.from('activity_log').insert({ category, title, detail, severity });
}

function card(u: any) {
  return {
    title: `${u.item_code} — ${u.garment_type}`,
    subtitle: `Size ${u.size} · ${u.condition} · logo: ${String(u.logo_type || 'none').replace(/_/g, ' ')}`,
    meta: u.storage_location || '',
  };
}

/* ---------------- real tools the model can call ---------------- */

type ToolResult = { summary: string; rows?: any[]; cards?: any[] };
type Db = ReturnType<typeof scopedDb>;

function makeTools(db: Db): Record<string, (args: any) => Promise<ToolResult>> {
  return {
    async search_inventory(args) {
      let q = db.from('uniforms').select('*');
      if (args.garment_type) q = q.ilike('garment_type', args.garment_type);
      if (args.size) q = q.eq('size', args.size);
      if (args.status) q = q.eq('status', args.status);
      if (args.available_only) q = q.in('status', AVAILABLE);
      const { data, error } = await q.limit(50);
      if (error) throw new Error(error.message);
      const rows = data || [];
      return {
        summary: `${rows.length} matching item(s). ` + rows.map((u: any) => `${u.item_code}: ${u.garment_type}, size ${u.size}, ${u.condition}, logo ${u.logo_type}, status ${u.status}`).join('; '),
        rows,
        cards: rows.slice(0, 8).map(card),
      };
    },

    async get_uniform_details(args) {
      const { data: item } = await db.from('uniforms').select('*').ilike('item_code', args.item_code).maybeSingle();
      if (!item) return { summary: `No item with code ${args.item_code} exists in the records.` };
      return {
        summary: `${item.item_code}: ${item.garment_type}, size ${item.size}, ${item.condition}, ${item.colour}, logo ${item.logo_type}, status ${item.status}, hold started ${item.hold_start ? item.hold_start.slice(0, 10) : 'n/a'}, storage ${item.storage_location || 'not recorded'}. ${item.proposed_route ? `Proposed route: ${item.proposed_route} (proposal only, not completed)` : 'No route proposed yet'}. Possible owner class: ${item.possible_owner_class || 'none recorded'}.`,
        rows: [item],
        cards: [card(item)],
      };
    },

    async get_unclaimed_items() {
      const { data, error } = await db.from('uniforms').select('*').in('status', ['unclaimed', 'awaiting_owner']).limit(100);
      if (error) throw new Error(error.message);
      const rows = data || [];
      return {
        summary: rows.length
          ? `${rows.length} unclaimed/held item(s): ` + rows.map((u: any) => `${u.item_code} (${u.garment_type}, size ${u.size}, ${u.condition})`).join('; ')
          : 'No unclaimed items — everything has been claimed or routed.',
        rows, cards: rows.slice(0, 8).map(card),
      };
    },

    async calculate_school_days_remaining(args) {
      const { data: item } = await db.from('uniforms').select('*').ilike('item_code', args.item_code).maybeSingle();
      if (!item) return { summary: `No item with code ${args.item_code}.` };
      const s = await holdingSettings(db);
      const elapsed = schoolDaysBetween(item.hold_start, new Date(), await listHolidays(db));
      const remaining = Math.max(0, s.school_days - elapsed);
      return { summary: `${item.item_code}: ${elapsed} school days elapsed, ${remaining} remaining of the ${s.school_days}-day holding period. Deadline ${elapsed >= s.school_days ? 'REACHED' : 'not yet reached'}.` };
    },

    async get_items_approaching_deadline(args) {
      const s = await holdingSettings(db);
      const threshold = args.threshold != null ? args.threshold : 5;
      const { data } = await db.from('uniforms').select('*').in('status', ['unclaimed', 'awaiting_owner']).limit(200);
      const hols = await listHolidays(db);
      const rows = (data || []).map((u: any) => ({ ...u, elapsed_school_days: schoolDaysBetween(u.hold_start, new Date(), hols) }))
        .filter((u: any) => s.school_days - u.elapsed_school_days <= threshold && s.school_days - u.elapsed_school_days >= 0);
      return {
        summary: rows.length
          ? `${rows.length} item(s) within ${threshold} school days of their deadline: ` + rows.map((u: any) => `${u.item_code} (${s.school_days - u.elapsed_school_days} left)`).join('; ')
          : `No items within ${threshold} school days of their deadline.`,
        rows,
      };
    },

    async find_possible_owner_matches(args) {
      const { data: item } = await db.from('uniforms').select('*').ilike('item_code', args.item_code).maybeSingle();
      if (!item) return { summary: `No item with code ${args.item_code}.` };
      if (!item.possible_owner_class) return { summary: `${item.item_code} has no owner evidence (no class reference on the label). No match possible; do not guess.` };
      return { summary: `${item.item_code}: name label references class ${item.possible_owner_class} (confidence 70%). Staff must confirm with the class before anything is released. This is a LEAD, not a confirmed owner.` };
    },

    async get_open_family_requests() {
      const { data, error } = await db.from('family_requests').select('*').eq('status', 'open').order('date_submitted');
      if (error) throw new Error(error.message);
      const rows = data || [];
      return {
        summary: rows.length
          ? `${rows.length} open family request(s): ` + rows.map((r: any) => `${r.reference}: ${r.garment_type} size ${r.size} x${r.quantity}`).join('; ')
          : 'No open family requests.',
        rows,
      };
    },

    async match_uniform_to_family_request(args) {
      const { data: open } = await db.from('family_requests').select('*').eq('status', 'open').ilike('garment_type', args.garment_type).eq('size', args.size);
      const { data: stock } = await db.from('uniforms').select('*').in('status', ['awaiting_owner', 'unclaimed']).ilike('garment_type', args.garment_type).eq('size', args.size);
      const reqs = open || [], items = stock || [];
      return {
        summary: reqs.length
          ? (items.length
            ? `Match possible: ${items.length} available ${args.garment_type}(s) in size ${args.size} for ${reqs.length} open request(s) (${reqs.map((r: any) => r.reference).join(', ')}). Proposing a match requires staff approval.`
            : `${reqs.length} open request(s) for ${args.garment_type} size ${args.size}, but none in stock.`)
          : `No open family requests for ${args.garment_type} size ${args.size}. ${items.length ? `${items.length} available in stock.` : ''}`,
        rows: items, cards: items.slice(0, 8).map(card),
      };
    },

    async evaluate_next_lifecycle_route(args) {
      const { data: item } = await db.from('uniforms').select('*').ilike('item_code', args.item_code).maybeSingle();
      if (!item) return { summary: `No item with code ${args.item_code}.` };
      const r = evaluateRoute(item);
      return { summary: `${item.item_code} (${item.condition}, logo ${item.logo_type}): recommended route ${r.route}. ${r.reason} Preparation: ${r.preparation.join(', ')}. This is a recommendation — nothing happens without staff approval.` };
    },

    async create_routing_proposal(args) {
      const { data: item } = await db.from('uniforms').select('*').ilike('item_code', args.item_code).maybeSingle();
      if (!item) return { summary: `No item with code ${args.item_code}.` };
      if (item.proposed_route) return { summary: `${item.item_code} already has a routing proposal (${item.proposed_route}) awaiting staff approval. No new proposal created.` };
      const r = evaluateRoute(item);
      const { error } = await db.from('uniforms').update({ proposed_route: r.route, route_reason: r.reason, status: 'awaiting_staff_approval', updated_at: new Date().toISOString() }).eq('id', item.id);
      if (error) throw new Error(error.message);
      await db.from('approvals').insert({
        action_type: 'route_item',
        title: `Route ${item.item_code} to ${r.route.replace(/_/g, ' ')}`,
        detail: { uniform_id: item.id, route: r.route, preparation: r.preparation, item_code: item.item_code },
        reason: r.reason,
        requested_by: 'Khayt agent (LLM)',
      });
      await appendHistory(db, item.id, `Routing proposed: ${r.route}. ${r.reason}`);
      await logActivity(db, 'routing', `Route proposed for ${item.item_code} (LLM chat)`, `${r.reason} Staff approval requested.`, 'warning');
      return { summary: `PROPOSAL CREATED (not executed): ${item.item_code} is proposed for ${r.route}. It is queued in Pending approvals and stays in holding until a staff member approves.` };
    },

    async register_uniform(args) {
      const code = 'KH-' + Math.floor(1000 + Math.random() * 9000);
      const { data: saved, error } = await db.from('uniforms').insert({
        item_code: code,
        garment_type: args.garment_type,
        size: args.size,
        condition: args.condition || 'good',
        colour: args.colour || 'unknown',
        logo_type: args.logo_type || 'none',
        possible_owner_class: args.owner_class || null,
        storage_location: args.storage_location || null,
        status: 'awaiting_owner',
        hold_start: new Date().toISOString(),
        action_history: [{ at: new Date().toISOString(), what: 'Registered by staff via chat' }],
      }).select().single();
      if (error) throw new Error(error.message);
      await logActivity(db, 'inventory', `${code} registered via chat`, `${saved.garment_type}, size ${saved.size}. 30-school-day hold started.`);
      return { summary: `REGISTERED ${code}: ${saved.garment_type}, size ${saved.size}, ${saved.condition} condition. The 30-school-day hold has started.`, rows: [saved], cards: [card(saved)] };
    },

    async mark_item_returned(args) {
      const { data: item } = await db.from('uniforms').select('*').ilike('item_code', args.item_code).maybeSingle();
      if (!item) return { summary: `No item with code ${args.item_code}.` };
      await db.from('uniforms').update({ status: 'returned', updated_at: new Date().toISOString() }).eq('id', item.id);
      await appendHistory(db, item.id, 'Returned to owner (confirmed by staff via chat)');
      await logActivity(db, 'inventory', `${item.item_code} returned to owner`, 'Staff confirmed handback via chat.');
      return { summary: `${item.item_code} is marked RETURNED. The hold is closed and it is no longer routed anywhere.` };
    },

    async submit_family_request(args) {
      const ref = 'FR-' + String(Date.now()).slice(-5);
      const { data: saved, error } = await db.from('family_requests').insert({
        reference: ref, garment_type: args.garment_type, size: args.size, quantity: args.quantity || 1, status: 'open',
        date_submitted: new Date().toISOString(),
      }).select().single();
      if (error) throw new Error(error.message);
      await logActivity(db, 'requests', `Family request ${ref} submitted via chat`, `${saved.garment_type} size ${saved.size} x${saved.quantity}.`);
      const { data: stock } = await db.from('uniforms').select('*').in('status', ['awaiting_owner', 'unclaimed']).ilike('garment_type', args.garment_type).eq('size', args.size);
      return {
        summary: `Request ${ref} SUBMITTED: ${saved.garment_type} size ${saved.size} x${saved.quantity}. Stock check: ${stock && stock.length ? `YES — ${stock[0].item_code} is available and matches. A match proposal can be prepared (staff approval required).` : 'no matching stock right now; the request stays open and is monitored.'}`,
        rows: stock || [], cards: (stock || []).slice(0, 8).map(card),
      };
    },

    async forecast_size_demand() {
      const [itemsRes, reqsRes] = await Promise.all([
        db.from('uniforms').select('size,status').in('status', AVAILABLE),
        db.from('family_requests').select('size,quantity').eq('status', 'open'),
      ]);
      const sizes: Record<string, any> = {};
      (itemsRes.data || []).forEach((u: any) => { sizes[u.size] = sizes[u.size] || { available: 0, requested: 0 }; sizes[u.size].available++; });
      (reqsRes.data || []).forEach((r: any) => { sizes[r.size] = sizes[r.size] || { available: 0, requested: 0 }; sizes[r.size].requested += r.quantity; });
      const shortages = Object.entries(sizes).filter(([, v]: any) => v.requested > v.available);
      return {
        summary: 'By size: ' + Object.entries(sizes).map(([s, v]: any) => `size ${s}: ${v.available} available, ${v.requested} requested`).join('; ')
          + (shortages.length ? `. SHORTAGES: ${shortages.map(([s]) => s).join(', ')} — consider a targeted collection request.` : '. No shortages.'),
      };
    },

    async calculate_reuse_impact() {
      const { data: items } = await db.from('uniforms').select('*');
      const all = items || [];
      const returned = all.filter((u: any) => u.status === 'returned').length;
      const completed = all.filter((u: any) => u.status === 'completed');
      const byRoute: Record<string, number> = {};
      completed.forEach((u: any) => { byRoute[u.proposed_route] = (byRoute[u.proposed_route] || 0) + 1; });
      const kg = Math.round(completed.reduce((s: number, u: any) => s + (parseFloat(u.estimated_weight_kg) || 0.4), 0) * 10) / 10;
      const water = completed.reduce((a: any, u: any) => { const w = parseFloat(u.estimated_weight_kg) || 0.4; return { lo: a.lo + w * 30, hi: a.hi + w * 60 }; }, { lo: 0, hi: 0 });
      return {
        summary: `COMPLETED actions only — ${returned} returned, ${(byRoute.family_resale || 0)} resold/reused, ${(byRoute.charity_donation || 0)} donated, ${(byRoute.textile_recycling || 0)} recycled. Families saved about Dh ${(completed.length * 70).toLocaleString('en')} (items x Dh70 average). ${kg} kg diverted from landfill. Water avoided is an ESTIMATE: ${Math.round(water.lo).toLocaleString('en')}-${Math.round(water.hi).toLocaleString('en')} L (items x weight x 30-60 L/kg, stated method, not a measurement). Items still proposed or awaiting approval are NOT counted.`,
      };
    },

    async get_agent_activity_log(args) {
      const { data } = await db.from('activity_log').select('*').order('created_at', { ascending: false }).limit(Math.min(args?.limit || 10, 30));
      const rows = data || [];
      return { summary: rows.length ? 'Recent activity: ' + rows.map((l: any) => `[${l.category}] ${l.title}`).join(' | ') : 'The activity log is empty.' };
    },

    async get_inventory_summary() {
      const { data } = await db.from('uniforms').select('status');
      const all = data || [];
      const byStatus: Record<string, number> = {};
      all.forEach((u: any) => { byStatus[u.status] = (byStatus[u.status] || 0) + 1; });
      return { summary: `${all.length} item(s) on record. By status: ` + Object.entries(byStatus).map(([s, n]) => `${s.replace(/_/g, ' ')}: ${n}`).join(', ') + '.' };
    },

    async list_pending_approvals() {
      const { data } = await db.from('approvals').select('*').eq('status', 'pending').order('created_at', { ascending: false });
      const rows = data || [];
      return {
        summary: rows.length
          ? `${rows.length} pending approval(s) — the agent prepared these but staff have NOT decided yet: ` + rows.map((a: any) => a.title).join('; ')
          : 'No pending approvals.',
        rows,
      };
    },

    // The chat staff member approves/rejects THROUGH the agent. Same real
    // consequences as the Approvals panel; records who decided.
    async decide_approval(args) {
      const { data: pending } = await db.from('approvals').select('*').eq('status', 'pending').order('created_at', { ascending: false });
      const list = pending || [];
      if (!list.length) return { summary: 'There are no pending approvals to decide.' };
      let target = null;
      if (args.approval_id) target = list.find((a: any) => a.id === args.approval_id);
      if (!target && args.title_contains) {
        const needle = String(args.title_contains).toLowerCase();
        const hits = list.filter((a: any) => a.title.toLowerCase().includes(needle) || (a.detail?.item_code || '').toLowerCase().includes(needle));
        if (hits.length === 1) target = hits[0];
        else if (hits.length > 1) return { summary: `Several pending approvals match "${args.title_contains}": ${hits.map((h: any) => h.title).join(' | ')}. Which one?`, rows: hits };
      }
      if (!target) return { summary: `No pending approval matches. Open ones: ${list.map((a: any) => a.title).join(' | ')}.` };
      const decision = args.decision === 'reject' ? 'reject' : 'approve';
      const detail = target.detail || {};
      const now = new Date().toISOString();
      const staff = args.staff_name || 'Staff (via agent chat)';

      if (decision === 'reject') {
        const { error } = await db.from('approvals').update({ status: 'rejected', decided_by: staff, decided_at: now }).eq('id', target.id);
        if (error) throw new Error(error.message);
        if (detail.uniform_id) await db.from('uniforms').update({ status: 'unclaimed', updated_at: now }).eq('id', detail.uniform_id);
        await logActivity(db, 'approval', `Rejected: ${target.title}`, `${staff} rejected via agent chat. No action taken; the item stays in holding.`, 'warning');
        return { summary: `REJECTED: ${target.title}. No action taken; the item stays in holding.` };
      }

      const { error } = await db.from('approvals').update({ status: 'approved', decided_by: staff, decided_at: now }).eq('id', target.id);
      if (error) throw new Error(error.message);
      let outcome = 'approved';
      if (target.action_type === 'route_item' && detail.uniform_id) {
        await db.from('uniforms').update({ status: 'approved_route', updated_at: now }).eq('id', detail.uniform_id);
        await appendHistory(db, detail.uniform_id, `Route approved by ${staff}: ${detail.route}`);
        outcome = `${detail.item_code} moved to approved_route. Preparation: ${(detail.preparation || []).join(', ')}.`;
      } else if (target.action_type === 'charity_handover') {
        const ids = detail.uniform_ids || [];
        for (const uid of ids) {
          await db.from('uniforms').update({ status: 'completed', proposed_route: 'charity_donation', storage_location: `Handed over (${detail.destination})`, updated_at: now }).eq('id', uid);
          await appendHistory(db, uid, `Handover confirmed by ${staff} to ${detail.destination}`);
        }
        outcome = `${ids.length} item(s) marked donated; handover recorded as completed by ${staff}.`;
      } else if (target.action_type === 'family_match' && detail.uniform_id) {
        await db.from('uniforms').update({ status: 'completed', proposed_route: 'family_exchange', updated_at: now }).eq('id', detail.uniform_id);
        if (detail.request_id) await db.from('family_requests').update({ status: 'fulfilled' }).eq('id', detail.request_id);
        outcome = `${detail.item_code} released to the family; request closed.`;
      } else if (target.action_type === 'owner_notification' && detail.uniform_id) {
        await db.from('uniforms').update({ status: 'awaiting_owner', updated_at: now }).eq('id', detail.uniform_id);
        outcome = `Owner notification for ${detail.item_code} confirmed; item stays held for collection.`;
      }
      await logActivity(db, 'approval', `Approved: ${target.title}`, `${staff} approved via agent chat. ${outcome}`, 'info');
      return { summary: `APPROVED: ${target.title}. ${outcome} Recorded: ${staff}, ${now.slice(0, 10)}.` };
    },

    async prepare_charity_handover() {
      const { data } = await db.from('uniforms').select('*').eq('status', 'approved_route');
      const ready = (data || []).filter((u: any) => ['charity_donation', 'logo_removal_then_charity', 'logo_covering_then_charity'].includes(u.proposed_route));
      if (!ready.length) return { summary: 'No approved items are ready for donation right now. Items must first have an approved donation route.' };
      const { error } = await db.from('approvals').insert({
        action_type: 'charity_handover',
        title: `Confirm handover of ${ready.length} item(s) to partner charity`,
        detail: {
          report: {
            destination: 'Partner charity (demo)',
            itemCount: ready.length,
            lines: ready.map((u: any) => ({ item_code: u.item_code, garment_type: u.garment_type, size: u.size, condition: u.condition })),
          },
          destination: 'Partner charity (demo)',
          uniform_ids: ready.map((u: any) => u.id),
        },
        reason: 'All items are approved for donation and prepared.',
        requested_by: 'Khayt agent (LLM)',
      });
      if (error) throw new Error(error.message);
      await logActivity(db, 'routing', 'Charity handover prepared (LLM chat)', `${ready.length} item(s): ${ready.map((u: any) => u.item_code).join(', ')}. Staff must confirm.`, 'warning');
      return { summary: `PREPARED (not executed): handover report for ${ready.length} item(s) (${ready.map((u: any) => u.item_code).join(', ')}). Queued in Pending approvals — nothing has left the school.` };
    },
  };
}

const TOOL_DEFS = [
  { name: 'search_inventory', description: 'Search uniforms. Use for any stock/availability question.', parameters: { type: 'object', properties: { garment_type: { type: 'string', enum: GARMENT_TYPES }, size: { type: 'string', enum: SIZES }, status: { type: 'string' }, available_only: { type: 'boolean', description: 'true = only items not yet claimed/routed' } } } },
  { name: 'get_uniform_details', description: 'Full record for one item code (e.g. KH-1002).', parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
  { name: 'get_unclaimed_items', description: 'All items currently unclaimed or held for owner collection.', parameters: { type: 'object', properties: {} } },
  { name: 'calculate_school_days_remaining', description: "School days left on an item's 30-school-day hold, using the school calendar.", parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
  { name: 'get_items_approaching_deadline', description: 'Items within N school days of their holding deadline.', parameters: { type: 'object', properties: { threshold: { type: 'number' } } } },
  { name: 'find_possible_owner_matches', description: 'Owner evidence for an item. A lead, never a confirmed owner.', parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
  { name: 'get_open_family_requests', description: 'All open family uniform requests.', parameters: { type: 'object', properties: {} } },
  { name: 'match_uniform_to_family_request', description: 'Check open requests vs available stock for a garment type and size.', parameters: { type: 'object', properties: { garment_type: { type: 'string', enum: GARMENT_TYPES }, size: { type: 'string', enum: SIZES } }, required: ['garment_type', 'size'] } },
  { name: 'evaluate_next_lifecycle_route', description: 'Deterministic route recommendation (resale/repair/donate/recycle/exchange) for an item.', parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
  { name: 'create_routing_proposal', description: 'PREPARE a routing proposal for an item. Queued for staff approval; executes nothing physical.', parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
  { name: 'register_uniform', description: 'Register a found uniform and start its 30-school-day hold.', parameters: { type: 'object', properties: { garment_type: { type: 'string', enum: GARMENT_TYPES }, size: { type: 'string', enum: SIZES }, condition: { type: 'string', enum: CONDITIONS }, colour: { type: 'string' }, logo_type: { type: 'string', enum: LOGO_TYPES }, owner_class: { type: 'string' }, storage_location: { type: 'string' } }, required: ['garment_type', 'size'] } },
  { name: 'mark_item_returned', description: 'Mark an item returned to its owner (staff confirmed handback).', parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
  { name: 'submit_family_request', description: 'Submit a family request for a garment size, then check stock.', parameters: { type: 'object', properties: { garment_type: { type: 'string', enum: GARMENT_TYPES }, size: { type: 'string', enum: SIZES }, quantity: { type: 'number' } }, required: ['garment_type', 'size'] } },
  { name: 'forecast_size_demand', description: 'Available vs requested per size; identifies shortages.', parameters: { type: 'object', properties: {} } },
  { name: 'calculate_reuse_impact', description: 'Verified impact totals from COMPLETED actions only.', parameters: { type: 'object', properties: {} } },
  { name: 'get_agent_activity_log', description: 'Recent agent activity log entries.', parameters: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'get_inventory_summary', description: 'Counts of items by status.', parameters: { type: 'object', properties: {} } },
  { name: 'list_pending_approvals', description: 'Approvals the agent has prepared and staff have not decided.', parameters: { type: 'object', properties: {} } },
  { name: 'decide_approval', description: 'The staff member in the chat approves or rejects a PENDING approval (route, family match, handover, owner notification). Only use when the user clearly asked to approve/reject. Identifies the right one by item code or title words.', parameters: { type: 'object', properties: { title_contains: { type: 'string', description: 'item code or words from the approval title, e.g. KH-1003' }, decision: { type: 'string', enum: ['approve', 'reject'] }, staff_name: { type: 'string' } }, required: ['title_contains', 'decision'] } },
  { name: 'prepare_charity_handover', description: 'PREPARE a charity handover report from approved donation items. Queued for staff confirmation; executes nothing physical.', parameters: { type: 'object', properties: {} } },
];

/* ---------------- system identity ---------------- */

const SYSTEM = `You are Khayt, an AI agent for school uniform lifecycle management at a school in the UAE.
You help school staff manage lost, unclaimed and outgrown uniforms: returning them to owners, holding them for 30 school days, then routing them to resale, repair, logo treatment, charity donation or recycling.

You are an operational agent with real access to the school's uniform database through tools — not a chatbot that describes features. Understand what the staff member means (including informal English, typos, half sentences, indirect questions), decide which tools you need, call them, read the real results, and answer based on what you actually find.

How to work:
- Call tools whenever real data is involved. Never invent item codes, sizes, counts, dates or outcomes. If you did not read it from a tool result, do not state it as fact.
- Distinguish strictly between PROPOSED actions (waiting for staff approval) and COMPLETED actions. A routing proposal is not a donation; a prepared handover is not a handover.
- Impact numbers come only from completed actions. Say so when relevant.
- For anything that releases an item or communicates externally (releasing to a family, donating, recycling, sending messages), the default is to PREPARE first. BUT when the staff member in the chat clearly asks you to approve, confirm or reject a specific pending approval, you MAY use decide_approval to record their decision — the person in the chat IS the staff authorisation. Still never claim a physical handover happened unless the staff member confirms it happened.
- If a request is ambiguous (e.g. "the family one" with several possibilities), ask one short natural clarification question instead of guessing. Do not ask questions when the data already answers them.
- If the user corrects an earlier instruction, adapt to the correction.
- Use conversation history to resolve "those", "the second one", "the remaining ones" and similar references — the earlier tool results are in the history.

Voice: intelligent, clear, conversational, professional but approachable. Concise when the task is simple; more detailed when it needs explanation. No robotic intros, no apologies padding, no "As an AI". Answer in the language the user writes in.

Formatting: your replies are shown in a small chat panel. Use short paragraphs and markdown bullet lists ("- ") for anything with multiple items. Bold only the few words that matter most (item codes, key numbers) — never bold whole sentences. Lead with the direct answer in one sentence, then the supporting detail. Do not use tables or headings.

End replies involving lists of items with the item codes so staff can reference them.`;

/* ---------------- the agent loop ---------------- */

type Msg = { role: string; content?: string | null; tool_calls?: any[]; tool_call_id?: string; name?: string };

function sse(controller: ReadableStreamDefaultController, obj: any) {
  controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`));
}

function activityLabel(name: string, args: any): string {
  switch (name) {
    case 'search_inventory': return `Searching the inventory${args?.size ? ` for size ${args.size}` : ''}…`;
    case 'get_uniform_details': return `Looking up ${args?.item_code || 'the item'}…`;
    case 'get_unclaimed_items': return 'Checking unclaimed items…';
    case 'calculate_school_days_remaining': return `Counting school days on ${args?.item_code || 'the item'}…`;
    case 'get_items_approaching_deadline': return 'Checking holding-period deadlines…';
    case 'find_possible_owner_matches': return 'Reviewing owner evidence…';
    case 'get_open_family_requests': return 'Reviewing family requests…';
    case 'match_uniform_to_family_request': return 'Matching requests against stock…';
    case 'evaluate_next_lifecycle_route': return 'Evaluating lifecycle routes…';
    case 'create_routing_proposal': return 'Preparing the routing proposal…';
    case 'register_uniform': return 'Registering the uniform…';
    case 'mark_item_returned': return 'Recording the return…';
    case 'submit_family_request': return 'Submitting the family request…';
    case 'forecast_size_demand': return 'Comparing stock against demand…';
    case 'calculate_reuse_impact': return 'Counting verified impact…';
    case 'get_agent_activity_log': return 'Reading the activity log…';
    case 'get_inventory_summary': return 'Counting the inventory…';
    case 'list_pending_approvals': return 'Checking pending approvals…';
    case 'decide_approval': return `Recording the staff decision on ${args?.title_contains || 'the approval'}…`;
    case 'prepare_charity_handover': return 'Preparing the handover report…';
    default: return 'Working…';
  }
}

async function runAgent(sessionId: string, userText: string, tools: Record<string, (args: any) => Promise<ToolResult>>, out: ReadableStreamDefaultController) {
  const providers = activeProviders();
  if (!providers.length) throw new Error('No AI provider is configured on the server.');
  const failures: string[] = [];
  for (let p = 0; p < providers.length; p++) {
    const provider = providers[p];
    try {
      sse(out, { type: 'meta', model: provider.model });
      return { ...(await runWithProvider(provider, sessionId, userText, tools, out)), model: provider.model };
    } catch (err) {
      const msg = (err as Error).message || '';
      failures.push(`${provider.name}: ${msg}`);
      // transient/billing failures are worth retrying; anything else (bad
      // request, no tools) is reported immediately
      if (!msg.includes('AI service error') && !msg.includes('quota/billing') && !msg.includes('rate-limited')) throw err;
      if (p < providers.length - 1) sse(out, { type: 'activity', text: `The ${provider.name} engine is unavailable — retrying…` });
    }
  }
  // Every provider failed: report each one's real reason, clearly labelled.
  throw new Error('No AI engine could complete the request. ' + failures.map(f => `— ${f}`).join(' '));
}

async function runWithProvider(provider: { name: string; url: string; key: string; model: string }, sessionId: string, userText: string, tools: Record<string, (args: any) => Promise<ToolResult>>, out: ReadableStreamDefaultController) {

  // 1. conversation memory: rebuild from stored history
  const { data: hist } = await adminDb.from('chat_messages')
    .select('role, content').eq('session_id', sessionId)
    .order('created_at', { ascending: true }).limit(60);
  const messages: Msg[] = [{ role: 'system', content: SYSTEM }];
  for (const h of hist || []) {
    if (h.role === 'user') messages.push({ role: 'user', content: h.content });
    else if (h.role === 'assistant' && h.content) messages.push({ role: 'assistant', content: h.content });
  }
  messages.push({ role: 'user', content: userText });

  // 2. loop: model reasons -> calls real tools -> reads results -> repeats -> answers
  const toolsUsed: string[] = [];
  const seenCards = new Map<string, any>();
  let finalText = '';
  let usage: any = null;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(provider.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.key}` },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({ model: provider.model, messages, tools: TOOL_DEFS.map(t => ({ type: 'function', function: t })), tool_choice: 'auto', temperature: 0.4 }),
    });
    if (!res.ok) {
      const bodyText = await res.text();
      let detail = '';
      try { detail = JSON.parse(bodyText)?.error?.message || ''; } catch { /* keep empty */ }
      if (res.status === 429) {
        if (/quota|billing|credit/i.test(detail)) {
          throw new Error(`The ${provider.name} account behind this key has no available quota/billing: ${detail}`);
        }
        // genuine transient rate limit: brief back off, then retry
        if (i < 2) {
          sse(out, { type: 'activity', text: 'The AI service is busy — waiting a moment…' });
          await new Promise(r => setTimeout(r, 3000));
          continue;
        }
        throw new Error(`The AI service is rate-limited right now: ${detail || 'try again in a moment.'}`);
      }
      throw new Error(`AI service error ${res.status}: ${detail || bodyText.slice(0, 200)}`);
    }
    const data = await res.json();
    if (data.usage) usage = data.usage;
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error('The AI service returned an unexpected response.');

    if (msg.tool_calls?.length) {
      messages.push({ role: 'assistant', content: msg.content || null, tool_calls: msg.tool_calls });
      for (const call of msg.tool_calls) {
        const name = call.function.name;
        let args: any = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* tolerate empty args */ }
        sse(out, { type: 'activity', text: activityLabel(name, args), tool: name, args });
        let result: ToolResult;
        try {
          const fn = tools[name];
          if (!fn) throw new Error(`Unknown tool ${name}`);
          result = await fn(args);
        } catch (err) {
          result = { summary: `Tool ${name} failed: ${String((err as Error).message || err)}` };
        }
        toolsUsed.push(name);
        const errMsg = result.summary.startsWith('Tool ' + name + ' failed') ? result.summary : null;
        for (const c of result.cards || []) seenCards.set(c.title, c);
        sse(out, { type: 'tool', name, args, summary: result.summary, rows: result.rows || [], error: errMsg });
        messages.push({ role: 'tool', tool_call_id: call.id, name, content: result.summary });
        await adminDb.from('chat_messages').insert({ session_id: sessionId, role: 'tool', tool_name: name, tool_payload: { args, summary: result.summary } });
      }
      continue;
    }

    finalText = msg.content || '';
    break;
  }
  if (!finalText) finalText = 'I worked through that but could not produce a final answer — please try rephrasing.';
  sse(out, { type: 'tools_summary', tools: toolsUsed });

  // 3. persist the exchange
  await adminDb.from('chat_messages').insert({ session_id: sessionId, role: 'user', content: userText });
  await adminDb.from('chat_messages').insert({ session_id: sessionId, role: 'assistant', content: finalText });

  return { finalText, toolsUsed, cards: [...seenCards.values()].slice(-4), usage };
}

/* ---------------- HTTP ---------------- */

// Pending approvals whose title (or item code) the reply actually names are
// offered as in-thread Approve buttons — real records, not decorations.
async function actionsForReply(db: Db, finalText: string) {
  try {
    const { data } = await db.from('approvals').select('*').eq('status', 'pending').order('created_at', { ascending: false }).limit(10);
    return (data || [])
      .filter((a: any) => {
        const itemCode = a.detail?.item_code || '';
        return finalText.includes(a.title) || (itemCode && finalText.includes(itemCode));
      })
      .slice(0, 3)
      .map((a: any) => ({ approvalId: a.id, title: a.detail?.item_code ? `${a.detail.item_code} — ${a.title}` : a.title }));
  } catch {
    return []; // approvals lookup is optional garnish; never break the reply
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });

  // Identity: every request must carry a signed-in staff session. All data
  // queries then run under that identity, so RLS restricts them to one school.
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  let user: any = null;
  if (token && token !== anonKey) {
    const { data } = await adminDb.auth.getUser(token);
    user = data?.user || null;
  }
  if (!user) {
    return new Response(JSON.stringify({ available: false, error: 'Sign in required: open the Khayt demo or sign in as staff to use the agent.' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  const db = scopedDb(token);

  // GET ?sessionId=… : stored conversation for re-showing the chat after a reopen.
  if (req.method === 'GET') {
    const sessionId = new URL(req.url).searchParams.get('sessionId');
    if (!sessionId) return new Response(JSON.stringify({ error: 'sessionId required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    try {
      const { data, error } = await db.from('chat_messages').select('role, content')
        .eq('session_id', sessionId).in('role', ['user', 'assistant'])
        .order('created_at', { ascending: true }).limit(100);
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ messages: data || [] }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    } catch (err) {
      return new Response(JSON.stringify({ error: String((err as Error).message || err) }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'POST only' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  let body: any;
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }); }
  const { message, sessionId } = body || {};
  if (!message || typeof message !== 'string' || !sessionId) {
    return new Response(JSON.stringify({ error: 'message and sessionId required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  const providers = activeProviders();
  if (!providers.length) {
    // No silent fallback, no fake AI: report exactly what is missing.
    return new Response(JSON.stringify({
      available: false,
      error: 'The conversational AI is not connected: no GEMINI_API_KEY is configured on the server. Add the key as an edge-function secret (and optionally GEMINI_MODEL) to enable real LLM chat.',
    }), { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const tools = makeTools(db);
        const { finalText, toolsUsed, model, cards, usage } = await runAgent(sessionId, message, tools, controller);
        const actions = await actionsForReply(db, finalText);
        await adminDb.from('ai_calls').insert({
          user_id: user.id,
          provider: providers[0].name,
          model,
          kind: 'chat',
          tokens_in: usage?.prompt_tokens ?? null,
          tokens_out: usage?.completion_tokens ?? null,
          tool_count: toolsUsed.length,
        });
        sse(controller, { type: 'reply', text: finalText, toolsUsed, model, cards, actions });
      } catch (err) {
        sse(controller, { type: 'error', message: String((err as Error).message || err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: { ...corsHeaders, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
});
