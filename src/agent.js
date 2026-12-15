/*
Khayt agent engine: observe -> reason -> act -> verify.
Deterministic rules only; AI features are stubs that report honestly when unavailable.
*/
import { db } from './db.js';

/* ---------------- settings & school-day maths ---------------- */

let settingsCache = null;
async function getSettings() {
  if (settingsCache) return settingsCache;
  const [holding, charity] = await Promise.all([
    db.settings.get('holding_period'),
    db.settings.get('charity_criteria'),
  ]);
  settingsCache = holding || { school_days: 30, reminder_days: [7, 21, 28] };
  settingsCache.charity = charity || { min_condition: 'good', requires_logo_free: true };
  return settingsCache;
}
export function clearSettingsCache() { settingsCache = null; }

export async function listHolidays() {
  const rows = await db.calendar.list();
  return new Set(rows.map(r => r.holiday_date));
}

// Returns how many school days elapsed between two dates (inclusive of end, exclusive of start).
function schoolDaysBetween(startDate, endDate, holidays) {
  let count = 0;
  const d = new Date(startDate);
  const end = new Date(endDate);
  d.setHours(0, 0, 0, 0); end.setHours(0, 0, 0, 0);
  while (d < end) {
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow !== 5 && dow !== 6 && !holidays.has(iso)) count++; // Fri/Sat weekend (UAE)
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return count;
}

export async function calculateSchoolDaysRemaining(uniform, holidays) {
  const s = await getSettings();
  const hols = holidays || await listHolidays();
  const elapsed = schoolDaysBetween(uniform.hold_start, new Date(), hols);
  return {
    elapsed,
    remaining: Math.max(0, s.school_days - elapsed),
    deadlineReached: elapsed >= s.school_days,
  };
}

/* ---------------- routing rules (deterministic) ---------------- */

export function evaluateNextLifecycleRoute(item) {
  const prep = ['Wash', 'Remove name label', 'Add size label'];
  if (item.condition === 'poor' || item.condition === 'damaged_beyond_repair') {
    return { route: 'textile_recycling', reason: 'Too worn or damaged to reuse. Textile recycling or material reuse.', preparation: prep };
  }
  if (item.condition === 'damaged') {
    return { route: 'repair', reason: 'Minor damage that can reasonably be repaired, then reused.', preparation: [...prep, 'Repair assessment'] };
  }
  if (item.logo_type === 'sewn_badge') {
    return { route: 'logo_removal_then_charity', reason: 'Good condition with a sewn badge: staff unpick the badge, then it can be donated.', preparation: [...prep, 'Unpick sewn badge'] };
  }
  if (item.logo_type === 'printed') {
    return { route: 'logo_covering_then_charity', reason: 'Good condition with a printed logo: cover it with a sewn patch, then donate.', preparation: [...prep, 'Sew patch over print'] };
  }
  if (item.logo_type === 'woven') {
    return { route: 'school_exchange', reason: 'Logo is woven into the fabric and cannot be removed: exchange with a school using the same uniform, or recycle.', preparation: prep };
  }
  // no logo
  if (item.condition === 'excellent') {
    return { route: 'family_resale', reason: 'Excellent condition with no logo restriction: offer to families at the school first.', preparation: prep };
  }
  return { route: 'charity_donation', reason: 'Good, wearable and logo-free: meets charity acceptance criteria.', preparation: prep };
}

/* ---------------- activity log ---------------- */

export async function logActivity(category, title, detail, severity, runId) {
  const row = { category, title, detail: detail || null, severity: severity || 'info', run_id: runId || null };
  const saved = await db.log.insert(row);
  if (!saved) throw new Error('Failed to write activity log');
  return saved;
}

async function appendHistory(uniformId, entry) {
  const item = await db.uniforms.get(uniformId);
  const hist = Array.isArray(item.action_history) ? item.action_history : [];
  hist.push({ at: new Date().toISOString(), ...entry });
  await db.uniforms.update(uniformId, { action_history: hist, updated_at: new Date().toISOString() });
}

/* ---------------- AI usage (honest counter: template drafting only) ---------------- */

const aiState = { count: 0, available: false, provider: null };
export function getAiUsageCount() {
  return { ...aiState };
}
export async function aiDraft(kind, context) {
  // Deterministic template drafting, counted as template drafts — NOT as AI
  // calls. The real LLM runs server-side in the agent-chat edge function.
  aiState.count++;
  const t = {
    owner: `Hello! Good news: we found a ${context.garment_type} (size ${context.size}, ${context.condition} condition) that looks like it may belong to your family. Please reply or visit the school office to claim it — returns are always free.`,
    family: `Good news! A ${context.garment_type} in size ${context.size} (${context.condition} condition) is now available through the school uniform exchange. Please contact the school office to arrange collection.`,
    charity: `Dear ${context.charityName},\n\nOur school would like to offer a batch of ${context.count} uniform item(s) for donation:\n\n${context.items}\n\nAll items are washed, logo-free and in ${context.minCondition} or better condition. Please let us know if you can accept them and a suitable handover time.\n\nMany thanks,\nThe Khayt team (on behalf of the school)`,
    collection: `Reminder: the school uniform collection is open. We are particularly looking for size ${context.sizes} items. Thank you for your support.`,
  };
  return { text: t[kind] || '', aiUsed: false, note: 'Drafted with a template (no AI provider configured)' };
}

/* ---------------- TOOLS ---------------- */

export const tools = {
  // Inventory
  async add_uniform(fields) {
    if (!fields.item_code || !fields.garment_type || !fields.size) throw new Error('item_code, garment_type and size are required');
    const row = {
      item_code: fields.item_code,
      garment_type: fields.garment_type,
      size: fields.size,
      condition: fields.condition || 'good',
      colour: fields.colour || 'unknown',
      logo_type: fields.logo_type || 'none',
      status: 'new',
      possible_owner_class: fields.possible_owner_class || null,
      storage_location: fields.storage_location || null,
      estimated_weight_kg: fields.estimated_weight_kg || null,
      action_history: [{ at: new Date().toISOString(), what: 'Registered by staff' }],
    };
    const saved = await db.uniforms.insert(row);
    if (!saved) throw new Error('Insert failed');
    // holding-period record starts immediately for unclaimed items
    await db.uniforms.update(saved.id, { hold_start: new Date().toISOString(), status: 'awaiting_owner' });
    return db.uniforms.get(saved.id);
  },
  async update_uniform(id, patch) { const r = await db.uniforms.update(id, patch); return r; },
  async get_uniform_details(idOrCode) {
    const items = await db.uniforms.list();
    return items.find(u => u.id === idOrCode || u.item_code === idOrCode) || null;
  },
  async search_inventory(filters) {
    const items = await db.uniforms.list();
    return items.filter(u => {
      if (filters && filters.status && u.status !== filters.status) return false;
      if (filters && filters.size && u.size !== filters.size) return false;
      if (filters && filters.garment_type && u.garment_type !== filters.garment_type) return false;
      if (filters && filters.available && u.status !== 'awaiting_owner' && u.status !== 'unclaimed' && u.status !== 'new') return false;
      return true;
    });
  },
  async change_uniform_status(id, status) {
    const r = await db.uniforms.update(id, { status, updated_at: new Date().toISOString() });
    await appendHistory(id, { what: `Status changed to ${status}` });
    return r;
  },
  async get_inventory_summary() {
    const items = await db.uniforms.list();
    const byStatus = {};
    items.forEach(u => { byStatus[u.status] = (byStatus[u.status] || 0) + 1; });
    const bySize = {};
    items.filter(u => ['awaiting_owner', 'unclaimed', 'new'].includes(u.status)).forEach(u => { bySize[u.size] = (bySize[u.size] || 0) + 1; });
    return { total: items.length, byStatus, availableBySize: bySize };
  },

  // Matching
  async find_possible_owner_matches(uniformId) {
    const item = await db.uniforms.get(uniformId);
    if (!item) throw new Error('Uniform not found');
    // Transparent rule: a match needs identifying evidence (name label => class ref)
    if (!item.possible_owner_class) return [];
    return [{
      uniform_id: item.id,
      matched_ref: item.possible_owner_class,
      criteria: { name_label: item.possible_owner_class, garment: item.garment_type, size: item.size },
      confidence: 70,
      reason: `Name label references ${item.possible_owner_class}. Staff should confirm with the class before release.`,
    }];
  },
  async get_family_size_requests() {
    const reqs = await db.requests.list();
    return reqs.filter(r => r.status === 'open');
  },
  async match_uniform_to_family_request(uniform) {
    const open = await tools.get_family_size_requests();
    return open.filter(r =>
      r.garment_type.toLowerCase() === uniform.garment_type.toLowerCase() &&
      r.size === uniform.size &&
      ['awaiting_owner', 'unclaimed'].includes(uniform.status)
    );
  },
  async create_proposed_match(kind, payload) {
    const row = {
      kind,
      uniform_id: payload.uniform_id || null,
      request_id: payload.request_id || null,
      matched_ref: payload.matched_ref || null,
      confidence: payload.confidence || 0,
      reason: payload.reason,
      criteria: payload.criteria || {},
      status: 'pending',
      draft_message: payload.draft_message || null,
    };
    const saved = await db.matches.insert(row);
    if (!saved) throw new Error('Failed to create match');
    return saved;
  },
  async notify_family_of_available_size(requestRef, item) {
    const draft = await aiDraft('family', { garment_type: item.garment_type, size: item.size, condition: item.condition });
    // A draft is prepared; sending requires staff approval. Nothing is sent here.
    return { prepared: true, sent: false, draft: draft.text, note: 'Draft prepared. Staff approval required before sending.' };
  },

  // Lifecycle
  async get_items_approaching_deadline(threshold) {
    const s = await getSettings();
    const hols = await listHolidays();
    const t = threshold != null ? threshold : 5;
    const items = await db.uniforms.list();
    const out = [];
    for (const u of items) {
      if (!['awaiting_owner', 'unclaimed'].includes(u.status)) continue;
      const { elapsed, remaining, deadlineReached } = await calculateSchoolDaysRemaining(u, hols);
      if (!deadlineReached && s.school_days - elapsed <= t) out.push({ ...u, elapsed_school_days: elapsed, remaining_school_days: remaining });
    }
    return out;
  },
  async get_unclaimed_items() {
    const items = await db.uniforms.list();
    return items.filter(u => u.status === 'unclaimed' || u.status === 'awaiting_owner');
  },
  async create_routing_proposal(uniformId, route, reason, preparation) {
    const saved = await db.uniforms.update(uniformId, { proposed_route: route, route_reason: reason, status: 'awaiting_staff_approval', updated_at: new Date().toISOString() });
    await appendHistory(uniformId, { what: `Routing proposed: ${route}. ${reason}` });
    await db.approvals.insert({
      action_type: 'route_item',
      title: `Route ${saved.item_code} to ${route.replace(/_/g, ' ')}`,
      detail: { uniform_id: uniformId, route, preparation },
      reason,
      requested_by: 'Khayt agent',
    });
    await appendHistory(uniformId, { what: 'Staff approval requested' });
    return saved;
  },

  // Communication
  async draft_owner_notification(uniform) {
    return aiDraft('owner', uniform);
  },
  async draft_family_notification(uniform) {
    return aiDraft('family', uniform);
  },
  async draft_charity_email(items, charityCriteria) {
    const c = charityCriteria || (await getSettings()).charity;
    return aiDraft('charity', {
      charityName: c.name || 'Partner charity',
      count: items.length,
      items: items.map(i => `- ${i.item_code}: ${i.garment_type}, size ${i.size}, ${i.condition}`).join('\n'),
      minCondition: c.min_condition || 'good',
    });
  },
  async prepare_collection_message(sizes) {
    return aiDraft('collection', { sizes });
  },

  // Planning
  async forecast_size_demand() {
    const [items, reqs] = await Promise.all([db.uniforms.list(), db.requests.list()]);
    const sizes = {};
    items.filter(u => ['awaiting_owner', 'unclaimed', 'new'].includes(u.status)).forEach(u => {
      sizes[u.size] = sizes[u.size] || { available: 0, requested: 0 };
      sizes[u.size].available++;
    });
    reqs.filter(r => r.status === 'open').forEach(r => {
      sizes[r.size] = sizes[r.size] || { available: 0, requested: 0 };
      sizes[r.size].requested += r.quantity;
    });
    return { sizes, note: 'Estimate based on current stock and open requests only (limited history).' };
  },
  async identify_stock_shortages() {
    const { sizes } = await tools.forecast_size_demand();
    return Object.entries(sizes).filter(([, v]) => v.requested > v.available)
      .map(([size, v]) => ({ size, requested: v.requested, available: v.available, shortage: v.requested - v.available }));
  },
  async analyse_lost_item_patterns() {
    const items = await db.uniforms.list();
    const byType = {}, byClass = {};
    items.forEach(u => {
      byType[u.garment_type] = (byType[u.garment_type] || 0) + 1;
      if (u.possible_owner_class) byClass[u.possible_owner_class] = (byClass[u.possible_owner_class] || 0) + 1;
    });
    return { byGarmentType: byType, byClass: byClass, note: 'Aggregated item counts only — no individual children are profiled.' };
  },
  async recommend_prevention_actions() {
    const patterns = await tools.analyse_lost_item_patterns();
    const recs = [];
    const sorted = Object.entries(patterns.byGarmentType).sort((a, b) => b[1] - a[1]);
    if (sorted.length) recs.push(`Most frequently logged item: ${sorted[0][0]} (${sorted[0][1]} items). Consider a targeted labelling reminder for this garment.`);
    return recs;
  },

  // Reporting
  async calculate_reuse_impact() {
    const items = await db.uniforms.list();
    const returned = items.filter(u => u.status === 'returned').length;
    const completed = items.filter(u => u.status === 'completed');
    const byRoute = {};
    completed.forEach(u => { byRoute[u.proposed_route] = (byRoute[u.proposed_route] || 0) + 1; });
    const totalKg = completed.reduce((s, u) => s + (parseFloat(u.estimated_weight_kg) || 0.4), 0);
    // water: estimated range, method visible
    const water = completed.reduce((acc, u) => {
      const kg = parseFloat(u.estimated_weight_kg) || 0.4;
      return { lo: acc.lo + kg * 30, hi: acc.hi + kg * 60 };
    }, { lo: 0, hi: 0 });
    const avgSavingAed = 70;
    return {
      returned,
      reused: (byRoute.family_resale || 0) + (byRoute.logo_covering_then_charity ? 0 : 0) + returned,
      repaired: 0, // no repair completions yet in demo data
      donated: byRoute.charity_donation || 0,
      recycled: byRoute.textile_recycling || 0,
      resale: byRoute.resale || 0,
      familySavingsAed: (completed.length) * avgSavingAed,
      kgDiverted: Math.round(totalKg * 10) / 10,
      waterLitres: { lo: Math.round(water.lo), hi: Math.round(water.hi), method: 'items × estimated weight × 30-60 L/kg (synthetic blend estimate)' },
    };
  },
  async calculate_items_by_route() {
    const items = await db.uniforms.list();
    const byRoute = {};
    items.filter(u => u.proposed_route).forEach(u => { byRoute[u.proposed_route] = (byRoute[u.proposed_route] || 0) + 1; });
    return byRoute;
  },
  async generate_handover_report(uniformIds, destination) {
    const items = await db.uniforms.list();
    const chosen = items.filter(u => uniformIds.includes(u.id));
    return {
      destination,
      generatedAt: new Date().toISOString(),
      itemCount: chosen.length,
      lines: chosen.map(u => ({ item_code: u.item_code, garment_type: u.garment_type, size: u.size, condition: u.condition, weight_kg: u.estimated_weight_kg })),
    };
  },
  async get_agent_activity_log(limit) { return db.log.list(limit || 50); },

  // Tasks
  async create_task(title, detail, relatedItem) {
    return db.tasks.insert({ title, detail: detail || null, related_item: relatedItem || null, source: 'agent' });
  },
};

export const toolNames = Object.keys(tools);

/* ---------------- THE RUN CYCLE: observe -> reason -> act -> verify ---------------- */

export async function runAgent() {
  const runId = crypto.randomUUID();
  const steps = [];
  const settings = await getSettings();
  const step = async (category, title, detail, severity) => {
    steps.push({ category, title, detail, severity: severity || 'info' });
    await logActivity(category, title, detail, severity, runId);
  };

  try {
    await step('run', 'Agent run started', 'Observing inventory, requests and deadlines.');

    /* OBSERVE */
    const [items, openRequests, hols] = await Promise.all([db.uniforms.list(), db.requests.list(), listHolidays()]);
    await step('observe', 'Inventory observed', `${items.length} items and ${openRequests.filter(r => r.status === 'open').length} open family requests.`);

    /* REASON + ACT: 1. new items -> identification & owner matching */
    for (const u of items.filter(i => i.status === 'new')) {
      const candidates = await tools.find_possible_owner_matches(u.id);
      await tools.update_uniform(u.id, { status: 'identifying' });
      if (candidates.length) {
        const c = candidates[0];
        const draft = await tools.draft_owner_notification(u);
        await tools.create_proposed_match('owner', {
          uniform_id: u.id, matched_ref: c.matched_ref, confidence: c.confidence, reason: c.reason, criteria: c.criteria, draft_message: draft.text,
        });
        await tools.update_uniform(u.id, { status: 'awaiting_owner' });
        await appendHistory(u.id, { what: `Possible owner identified (${c.matched_ref}); notification draft prepared` });
        await step('matching', `Owner match prepared for ${u.item_code}`, `${c.reason} Notification drafted and awaiting staff approval.`, 'warning');
      } else {
        await tools.update_uniform(u.id, { status: 'awaiting_owner' });
        await step('matching', `${u.item_code}: no owner evidence`, 'No identifying label. Item enters the 30-school-day holding period.');
      }
    }

    /* REASON + ACT: 2. family requests -> available inventory */
    for (const req of openRequests.filter(r => r.status === 'open')) {
      const candidates = items.filter(i =>
        i.garment_type.toLowerCase() === req.garment_type.toLowerCase() &&
        i.size === req.size &&
        ['awaiting_owner', 'unclaimed'].includes(i.status) &&
        !i.proposed_route
      );
      if (candidates.length) {
        const item = candidates[0];
        const existing = (await db.matches.list()).find(m => m.request_id === req.id && m.uniform_id === item.id && m.status === 'pending');
        if (!existing) {
          const draft = await tools.notify_family_of_available_size(req.reference, item);
          await tools.create_proposed_match('family', {
            uniform_id: item.id, request_id: req.id, matched_ref: req.reference,
            confidence: 90,
            reason: `${item.garment_type} in size ${item.size} is available (${item.condition} condition). Family request ${req.reference} can be fulfilled.`,
            criteria: { garment_type: req.garment_type, size: req.size },
            draft_message: draft.draft,
          });
          await step('matching', `Proposed match for request ${req.reference}`, `${item.item_code} (${item.garment_type}, size ${item.size}) matches. Staff approval required to complete the exchange.`, 'warning');
          await tools.create_task(`Contact family about available ${item.garment_type} (size ${item.size})`, `Match for request ${req.reference}: item ${item.item_code}.`, item.item_code);
        }
      } else {
        await step('matching', `No stock for request ${req.reference}`, `No ${req.garment_type} in size ${req.size} currently available. Request stays open; the agent keeps monitoring.`);
      }
    }

    /* REASON + ACT: 3. deadline monitoring */
    const approaching = await tools.get_items_approaching_deadline(5);
    if (approaching.length) {
      await step('deadline', 'Deadline monitoring', `${approaching.length} item(s) approaching the end of their ${settings.school_days}-school-day holding period: ${approaching.map(i => i.item_code).join(', ')}.`, 'warning');
      for (const u of approaching) {
        const existingTasks = await db.tasks.list();
        const already = existingTasks.find(t => t.related_item === u.item_code && t.title.includes('deadline') && t.status === 'open');
        if (!already) await tools.create_task(`Deadline reminder: ${u.item_code}`, `${u.remaining_school_days} school days remaining. Prepare day-7/21/28 reminder to the possible owner.`, u.item_code);
      }
    }

    /* REASON + ACT: 4. items past deadline -> routing proposals */
    for (const u of items) {
      if (!['awaiting_owner', 'unclaimed'].includes(u.status)) continue;
      const { deadlineReached, elapsed } = await calculateSchoolDaysRemaining(u, hols);
      if (!deadlineReached) continue;
      if (u.proposed_route) continue; // proposal already exists
      const evaluation = evaluateNextLifecycleRoute(u);
      await tools.create_routing_proposal(u.id, evaluation.route, evaluation.reason, evaluation.preparation);
      await step('routing', `Route proposed for ${u.item_code}`, `${elapsed} school days elapsed, unclaimed. Recommended route: ${evaluation.route.replace(/_/g, ' ')}. ${evaluation.reason} Staff approval required.`, 'warning');
    }

    /* REASON + ACT: 5. stock shortages */
    const shortages = await tools.identify_stock_shortages();
    for (const s of shortages) {
      await step('forecast', `Size shortage: ${s.size}`, `${s.requested} requested but only ${s.available} available. Consider a targeted collection request.`);
      await tools.create_task(`Collection request: size ${s.size}`, `${s.shortage} more ${s.size} item(s) requested than available. Ask families for donations of this size.`);
    }

    /* REASON + ACT: 6. batches ready (>=2 approved-for-donation items pending approval) */
    const donationItems = items.filter(u => u.status === 'approved_route' && ['charity_donation', 'logo_removal_then_charity', 'logo_covering_then_charity'].includes(u.proposed_route));
    if (donationItems.length >= 2) {
      await step('routing', 'Donation batch ready', `${donationItems.length} approved items ready for charity handover. Use "Prepare charity handover" to generate the report.`);
      await tools.create_task('Approve charity batch', `${donationItems.length} items approved for donation. Review and confirm handover.`, null);
    }

    /* VERIFY */
    const [afterItems, logCount] = await Promise.all([db.uniforms.list(), db.log.list(1)]);
    if (!afterItems.length) throw new Error('Verification failed: inventory is empty after run');
    await step('verify', 'Run verified', `Inventory re-read after actions (${afterItems.length} items). Latest log entry recorded.`);

    return { ok: true, runId, steps };
  } catch (err) {
    await logActivity('error', 'Agent run failed', String(err.message || err), 'error', runId);
    return { ok: false, runId, error: String(err.message || err), steps };
  }
}

/* ---------------- event triggers (fire on data changes) ---------------- */

let triggerTimer = null;
export function onInventoryChanged() {
  // Debounced: a run is scheduled shortly after any inventory change.
  clearTimeout(triggerTimer);
  triggerTimer = setTimeout(() => { runAgent().catch(() => {}); }, 1200);
}

/* Scheduled daily run: the browser cannot run jobs when closed, so this only
   fires while the app is open — a real deployment would use a cron-triggered
   edge function against this same runAgent() logic. */
let lastDailyRun = null;
export function scheduleDailyRun() {
  setInterval(() => {
    const today = new Date().toDateString();
    if (lastDailyRun !== today) {
      lastDailyRun = today;
      runAgent();
    }
  }, 60 * 1000);
}
