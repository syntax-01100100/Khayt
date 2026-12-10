/* Conversational agent brain: understands free-form requests, remembers what was
   discussed, reports live activity while real tools run, and executes actions.
   Deterministic — it uses the same tools as the run cycle, never fake answers. */
import {
  tools, runAgent, getAiUsageCount, evaluateNextLifecycleRoute,
  calculateSchoolDaysRemaining, listHolidays, logActivity,
} from './agent.js';
import { prepareCharityHandover, decideApproval } from './approvals.js';
import { db } from './db.js';

const GARMENT_KEYS = ['pe tee', 'polo', 'jacket', 'jumper', 'trousers', 'skirt', 'shirt'];
const SIZES = ['5-6', '7-8', '8-9', '9-10', '10-11', '11-12', '13-14'];
const CONDITIONS = ['excellent', 'good', 'fair', 'damaged', 'poor'];
const COLOURS = ['navy', 'green', 'red', 'grey', 'gray', 'blue', 'white', 'black', 'cream', 'beige', 'khaki'];

/* conversation memory: the last list of items shown, and route evaluations of it */
const context = { items: [], label: '', evaluations: [] };
let pending = null;

export function resetChatContext() {
  context.items = []; context.label = ''; context.evaluations = [];
  pending = null;
}

function normSize(raw) {
  const s = String(raw).toLowerCase().replace(/[–—]/g, '-').replace(/\s*to\s*/g, '-').replace(/\s+/g, '');
  return SIZES.includes(s) ? s : null;
}
function findSize(q) {
  const m = q.match(/(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})/);
  if (m) { const s = normSize(m[1] + '-' + m[2]); if (s) return s; }
  const m2 = q.match(/size\s+(\d{1,2})\b/);
  if (m2) { const s = normSize(m2[1]); if (s) return s; }
  return null;
}
function findGarment(q) {
  for (const k of GARMENT_KEYS) if (q.includes(k)) {
    if (k === 'pe tee') return 'PE tee';
    if (k === 'polo') return 'Polo shirt';
    return k.charAt(0).toUpperCase() + k.slice(1);
  }
  return null;
}
const findCondition = q => CONDITIONS.find(c => q.includes(c)) || null;
const findColour = q => COLOURS.find(c => new RegExp('\\b' + c + '\\b').test(q)) || null;
function findCode(q) { const m = q.match(/kh-?\s?(\d{3,4})/i); return m ? 'KH-' + m[1] : null; }
const isCancel = q => /(^|\s)(cancel|nevermind|never mind|forget it|stop|no thanks)\b/.test(q);
const wants = (q, ...keys) => {
  const toks = q.split(/[^a-z0-9-]+/).filter(Boolean);
  return keys.some(k => {
    if (!k.includes(' ')) return q.includes(k);
    const p = k.split(' ');
    for (let i = 0; i <= toks.length - p.length; i++) {
      let ok = true;
      for (let j = 0; j < p.length; j++) if (!oneEditAway(toks[i + j], p[j]) && !toks[i + j].startsWith(p[j])) { ok = false; break; }
      if (ok) return true;
    }
    return false;
  });
};

/* typo tolerance: correct query words against a domain vocabulary (one edit away) */
const VOCAB = ('uniform uniforms garment polo shirt shirts jacket jackets blazer coat cardigan jumper sweater pullover hoodie trousers pants skirt tee tshirt available stock inventory claimed unclaimed collected uncollected returned approve approval approvals reject decline register donated donation charity recycled recycling repair resale reuse reused forecast demand shortage shortages deadline deadlines school days pending search find show impact savings saved water diverted landfill handover briefing summary attention today activity history total totals many much count number where which').split(' ');
function oneEditAway(a, b) {
  if (a === b) return true;
  if (a.length === b.length) {
    let diff = 0, first = -1, second = -1;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { if (first < 0) first = i; else if (second < 0) second = i; else return false; }
    if (second < 0) return first >= 0; /* single substitution */
    return first + 1 === second && a[first] === b[second] && a[second] === b[first]; /* transposition */
  }
  if (Math.abs(a.length - b.length) > 1) return false;
  const s = a.length < b.length ? a : b, l = a.length < b.length ? b : a;
  let i = 0, j = 0, skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; continue; }
    if (skipped) return false;
    skipped = true; j++;
  }
  return true;
}
function expandQuery(text) {
  const words = text.toLowerCase().replace(/[–—]/g, '-').split(/[^a-z0-9-]+/).filter(Boolean);
  const fixed = words.map(w => {
    if (VOCAB.includes(w) || w.length < 5) return w;
    return VOCAB.find(v => oneEditAway(w, v)) || w;
  });
  /* garment synonyms: understood as their canonical type */
  const MORE = { blazer: ' jacket', coat: ' jacket', cardigan: ' jacket', sweater: ' jumper', pullover: ' jumper', sweatshirt: ' jumper', hoodie: ' jumper', pants: ' trousers', tshirt: ' shirt' };
  let extra = '';
  for (const w of fixed) if (MORE[w]) extra += MORE[w];
  return (fixed.join(' ') + extra).trim();
}

const refersToList = q => context.items.length > 0 &&
  /\b(these|those|them|they|which ones?|the (ones|items|uniforms))\b/.test(q);

function cardFor(u, extra) {
  return {
    title: `${u.item_code} — ${u.garment_type}`,
    subtitle: `Size ${u.size} · ${u.condition} · logo: ${u.logo_type.replace(/_/g, ' ')}`,
    meta: extra || u.storage_location || '',
  };
}

/* ---------- shared flows ---------- */

async function loadDeadlineInfo(items) {
  const hols = await listHolidays();
  const out = [];
  for (const u of items) out.push({ ...u, ...(await calculateSchoolDaysRemaining(u, hols)) });
  return out;
}

/* "Find uniforms unclaimed for 30 school days" */
async function findUnclaimed(say) {
  say('Checking the uniform inventory…');
  const items = await tools.get_unclaimed_items();
  say('Calculating school days with the school calendar…');
  const withDays = await loadDeadlineInfo(items);
  const reached = withDays.filter(u => u.deadlineReached);
  const shown = reached.length ? reached : withDays;
  context.items = shown; context.label = 'unclaimed'; context.evaluations = [];
  const reply = reached.length
    ? [`${reached.length} uniform(s) have passed their 30-school-day holding period and are ready for a routing decision:`]
    : withDays.length
      ? [`No items have fully reached day 30 yet. ${withDays.length} unclaimed item(s) are being monitored:`]
      : ['There are no unclaimed items right now — everything has been claimed or routed.'];
  shown.forEach(u => reply.push(`• ${u.item_code} (${u.garment_type}, size ${u.size}): ${u.deadlineReached ? 'day 30 reached' : u.remaining_school_days + ' school days left'}`));
  if (reached.length) reply.push('Ask me "Which of these can be donated?" and I will evaluate each one.');
  return { reply, cards: shown.map(u => cardFor(u, u.deadlineReached ? 'Day 30 reached' : u.remaining_school_days + ' school days left')), toolsUsed: ['get_unclaimed_items', 'calculate_school_days_remaining'] };
}

/* "Which of these can be donated / reused?" */
async function evaluateContextRoutes(say) {
  say('Checking condition, logo restrictions and holding status…');
  const evals = context.items.map(u => ({ item: u, r: evaluateNextLifecycleRoute(u) }));
  context.evaluations = evals;
  const wanted = [];
  return replyOfEvaluations(evals, wanted);
}
function replyOfEvaluations(evals, wanted) {
  const byTopic = route => evals.filter(e => e.r.route.includes(route));
  return list => {
    const chosen = list.length ? evals.filter(e => list.some(t => e.r.route.includes(t))) : evals;
    context.eligible = chosen.map(e => e.item);
    const reply = chosen.length
      ? chosen.map(e => `• ${e.item.item_code} (${e.item.condition}, ${e.item.logo_type.replace(/_/g, ' ')}): ${e.r.route.replace(/_/g, ' ')} — ${e.r.reason}`)
      : [`None of the ${context.items.length} item(s) we discussed match that route. Their recommendations are:`];
    if (!chosen.length) evals.forEach(e => reply.push(`• ${e.item.item_code}: ${e.r.route.replace(/_/g, ' ')} — ${e.r.reason}`));
    if (chosen.length) reply.push(`I can prepare the next step for these ${chosen.length} item(s). Say "prepare the proposal" — nothing happens without staff approval.`);
    return { reply, cards: chosen.map(e => cardFor(e.item, 'Recommended: ' + e.r.route.replace(/_/g, ' '))), toolsUsed: ['evaluate_next_lifecycle_route'] };
  };
}

/* "Prepare the donation proposal (for those)" */
async function prepareProposalFromContext(say) {
  if (!context.items.length) {
    say('No list in our conversation yet — checking the unclaimed items…');
    const unclaimed = await tools.get_unclaimed_items();
    if (!unclaimed.length) return { reply: ['There are no unclaimed items to prepare a proposal for right now.'], toolsUsed: ['get_unclaimed_items'] };
    context.items = unclaimed; context.label = 'unclaimed'; context.evaluations = [];
  }
  say('Evaluating the best route for each item…');
  let evals = context.evaluations.length ? context.evaluations : context.items.map(u => ({ item: u, r: evaluateNextLifecycleRoute(u) }));
  const chosen = evals.filter(e => e.r.route.includes('charity'));
  const target = chosen.length ? chosen : evals;
  say('Creating routing proposals and approval requests…');
  const created = [];
  for (const { item, r } of target) {
    if (!item.proposed_route) {
      const saved = await tools.create_routing_proposal(item.id, r.route, r.reason, r.preparation);
      await logActivity('routing', `Route proposed for ${item.item_code} (via chat)`, `${r.reason} Staff approval requested.`, 'warning');
      created.push(saved);
    }
  }
  const ids = target.map(e => e.item.id);
  const pendingApprovals = (await db.approvals.list('pending'))
    .filter(a => a.action_type === 'route_item' && ids.includes(a.detail && a.detail.uniform_id));
  const reply = [
    `I prepared ${target.length} routing proposal(s)${chosen.length ? ' for donation' : ''} and queued them for staff review.`,
    created.length ? `${created.length} new proposal(s) created; the rest already had one waiting.` : 'They were already waiting in Pending approvals.',
    'Nothing has been transferred, donated or released yet. You can approve right here, or in the Approvals panel.',
  ];
  return {
    reply,
    cards: target.map(e => cardFor(e.item, 'Proposal: ' + e.r.route.replace(/_/g, ' '))),
    actions: pendingApprovals.map(a => ({ approvalId: a.id, title: a.title })),
    toolsUsed: ['evaluate_next_lifecycle_route', 'create_routing_proposal'],
  };
}

async function doRegister(fields, toolsUsed) {
  toolsUsed.push('add_uniform');
  const item = await tools.add_uniform(fields);
  say('Running a full check for matches and deadlines…');
  const run = await runAgent();
  const attention = run.steps.filter(s => s.severity === 'warning').length;
  return {
    reply: [
      `Registered ${item.item_code}: ${item.garment_type}, size ${item.size}, ${item.condition} condition${fields.possible_owner_class ? `, name label shows class ${fields.possible_owner_class}` : ''}. The 30-school-day hold has started.`,
      `I ran a full check afterwards: ${run.steps.length} step(s) taken${attention ? `, ${attention} need(s) your attention in Approvals` : ', nothing needs approval yet'}.`,
    ],
    toolsUsed,
  };
}

async function decideMany(approvals, decision) {
  const results = [];
  for (const a of approvals) {
    try {
      const r = await decideApproval(a.id, decision, 'Chat staff');
      results.push(`• ${a.title}: ${r.outcome.replace(/_/g, ' ')}`);
    } catch (e) { results.push(`• ${a.title}: failed — ${e.message}`); }
  }
  return results;
}

async function handleApprovalIntent(q, toolsUsed) {
  toolsUsed.push('list_approvals');
  const decision = wants(q, 'reject', 'decline', 'deny') ? 'reject' : 'approve';
  const all = await db.approvals.list('pending');
  if (!all.length) return { reply: ['There are no pending approvals right now — nothing to ' + decision + '.'], toolsUsed };

  let chosen;
  if (wants(q, 'all', 'everything', 'them all', 'all of them')) chosen = all;
  else {
    const code = findCode(q);
    chosen = all.filter(a => {
      const d = a.detail || {};
      const codes = [d.item_code, ...((d.report && d.report.lines) || []).map(l => l.item_code)].filter(Boolean);
      return (code && codes.some(c => c.toLowerCase() === code.toLowerCase())) || (a.title || '').toLowerCase().includes(q.replace(/[^a-z0-9 ]/g, ' ').trim());
    });
    if (!chosen.length && all.length === 1) chosen = all;
  }
  if (!chosen.length) {
    pending = { kind: 'approve_pick', decision, ids: all.map(a => a.id) };
    return {
      reply: [`I found ${all.length} pending approval(s). Which one should I ${decision}? Say a number, the item code, or "all".`,
        ...all.map((a, i) => `${i + 1}. ${a.title}`)],
      toolsUsed,
    };
  }
  const results = await decideMany(chosen, decision);
  return {
    reply: [decision === 'approve' ? `Approved ${chosen.length} action(s). Inventory and records are updated:` : `Rejected ${chosen.length} action(s). No items were released:`, ...results],
    toolsUsed,
  };
}

/* ---------- main entry ---------- */

export async function handleStaffMessage(text, onActivity) {
  const q = expandQuery(text);
  const toolsUsed = [];
  const track = name => { toolsUsed.push(name); return name; };
  const has = (...keys) => wants(q, ...keys);
  const say = typeof onActivity === 'function' ? onActivity : () => {};

  /* continue a pending question */
  if (pending) {
    const p = pending;
    if (isCancel(q)) { pending = null; return { reply: ['Cancelled — nothing was changed.'], toolsUsed: [] }; }
    if (p.kind === 'register_uniform') {
      const size = findSize(q);
      if (!size) return { reply: [`I still need a size for the ${p.fields.garment_type.toLowerCase()} — for example "size 11-12". Or say "cancel".`], toolsUsed: [] };
      p.fields.size = size;
      pending = null;
      return doRegister(p.fields, toolsUsed);
    }
    if (p.kind === 'approve_pick') {
      const all = (await db.approvals.list('pending')).filter(a => p.ids.includes(a.id));
      let chosen = [];
      const num = q.match(/^\D*?(\d+)\b/);
      if (wants(q, 'all')) chosen = all;
      else if (num && all[+num[1] - 1]) chosen = [all[+num[1] - 1]];
      else chosen = all.filter(a => (a.title || '').toLowerCase().includes(q));
      if (!chosen.length) return { reply: ['I could not tell which one you mean. Reply with a number from the list, the item code, or "all".'], toolsUsed: [] };
      pending = null;
      const results = await decideMany(chosen, p.decision);
      return { reply: [p.decision === 'approve' ? 'Done — approved and recorded:' : 'Done — rejected, nothing released:', ...results], toolsUsed };
    }
  }

  if (isCancel(q)) return { reply: ['Nothing to cancel — no action was in progress.'], toolsUsed: [] };

  /* greetings */
  if (/(^|\s)(hi|hello|hey|good (morning|afternoon|evening))\b/.test(q)) {
    return { reply: ["Hello! I'm the Khayt agent. Tell me what to do in your own words — for example \"Find all uniforms unclaimed for 30 school days\", \"A parent needs a size 9-10 skirt\", or \"Prepare the donation proposal\"."], toolsUsed: [] };
  }
  if (wants(q, 'thank')) return { reply: ['You are welcome. Anything else for me to do?'], toolsUsed: [] };

  /* capability question */
  if (has('what can you do', 'what do you do', 'help me', 'can you help', 'your capabilities', 'your features', 'commands', 'what tools')) {
    return {
      reply: [
        'I run the real uniform operations. In your own words you can ask me to:',
        '• Search stock — "do we have any size 11-12 jackets?"',
        '• Register a found uniform — "register a navy jumper size 9-10 class 6A"',
        '• Record a return — "KH-1003 was returned"',
        '• Submit or check family requests — "a parent needs a size 7-8 skirt", "which requests can we fulfil?"',
        '• Check deadlines — "which uniforms are past their 30 days?"',
        '• Propose routes and prepare approvals — "which of these can be donated?", "prepare the donation proposal", "approve all pending approvals"',
        '• Report impact — "how many items have been donated?", "what did you do today?"',
      ],
      toolsUsed: [],
    };
  }

  /* context follow-ups — must come before single-word intents */
  if (refersToList(q) && has('donat', 'charity')) {
    return (await evaluateContextRoutes(say))(['charity_donation', 'logo_removal_then_charity', 'logo_covering_then_charity']);
  }
  if (refersToList(q) && has('reuse', 'resale', 'sell')) {
    return (await evaluateContextRoutes(say))(['family_resale']);
  }
  if (refersToList(q) && has('repair')) {
    return (await evaluateContextRoutes(say))(['repair']);
  }
  if (refersToList(q) && has('recycl')) {
    return (await evaluateContextRoutes(say))(['textile_recycling', 'school_exchange']);
  }
  if (/^why\b/.test(q) && context.evaluations.length) {
    return {
      reply: context.evaluations.map(e => `• ${e.item.item_code}: ${e.r.route.replace(/_/g, ' ')} — ${e.r.reason}`),
      toolsUsed: ['evaluate_next_lifecycle_route'],
    };
  }
  if (context.items.length && has('prepare', 'create', 'draft', 'propose') && has('proposal', 'handover', 'donation', 'batch', 'route')) {
    return prepareProposalFromContext(say);
  }

  /* run the agent */
  if (has('run the agent', 'run agent', 'run khayt', 'do a run', 'check everything now', 'run now', 'do a full run', 'full run', 'scan everything', 'check all', 'start a run', 'run a check', 'check now', 'process everything')) {
    track('run_agent');
    say('Observing inventory, requests and deadlines…');
    const run = await runAgent();
    if (!run.ok) return { reply: ['The run failed: ' + run.error], toolsUsed };
    const warnings = run.steps.filter(s => s.severity === 'warning').length;
    return { reply: [`Run complete: ${run.steps.length} step(s) recorded in the activity log.`, `${warnings} thing(s) need your attention — see Approvals and Tasks.`], toolsUsed };
  }

  /* register a uniform */
  if (has('register', 'add a uniform', 'add uniform', 'log a uniform', 'log a new', 'log a', 'log an', 'new uniform', 'new item', 'we found', 'we got', 'found a', 'found this', 'found one', 'logged a', 'record a', 'record an', 'someone left', 'turned in', 'handed in', 'just came in')) {
    const garment = findGarment(q);
    const size = findSize(q);
    if (!garment) return { reply: ['Happy to register it. What garment is it — polo shirt, shirt, jacket, jumper, PE tee, trousers or skirt?'], toolsUsed: [] };
    const fields = {
      item_code: 'KH-' + Math.floor(1000 + Math.random() * 9000),
      garment_type: garment,
      condition: findCondition(q) || 'good',
      colour: findColour(q) || 'unknown',
    };
    const classM = q.match(/class\s+([0-9a-z]{1,4})/i);
    if (classM) fields.possible_owner_class = classM[1].toUpperCase();
    if (!size) {
      pending = { kind: 'register_uniform', fields };
      return { reply: [`Got it — a ${fields.colour === 'unknown' ? '' : fields.colour + ' '}${garment.toLowerCase()} in ${fields.condition} condition. What size is it?`], toolsUsed: [] };
    }
    fields.size = size;
    return doRegister(fields, toolsUsed);
  }

  /* family request */
  if (has('request', 'needs a', 'need a', 'needs an', 'need an', 'looking for a', 'looking for an', 'asked for', 'asking for', 'family needs', 'parent needs', 'mother needs', 'father needs', 'can we help', 'does anyone need', 'anyone need', 'requires', 'short of', 'wants a', 'wants an', 'submitted a request', 'new request')) {
    const garment = findGarment(q);
    const size = findSize(q);
    if (garment && size) {
      const qtyM = q.match(/(\d+)\s*(?:of them|items|pieces)/);
      const ref = 'FR-' + String(Date.now()).slice(-5);
      say('Submitting the request, then checking available stock…');
      const row = await db.requests.insert({ reference: ref, garment_type: garment, size, quantity: qtyM ? +qtyM[1] : 1, status: 'open', date_submitted: new Date().toISOString() });
      const run = await runAgent();
      const matchStep = run.steps.find(s => s.title.includes(ref));
      return {
        reply: [
          `Request ${row.reference} submitted: ${garment}, size ${size}${qtyM ? ', quantity ' + qtyM[1] : ''}.`,
          matchStep ? `I checked stock: ${matchStep.detail}` : 'I checked stock: no match found yet. The request stays open and I keep monitoring.',
        ],
        toolsUsed: ['submit_family_request', 'run_agent'],
      };
    }
    if (garment) return { reply: [`What size is needed for the ${garment.toLowerCase()} request?`], toolsUsed: [] };
    if (size) return { reply: ['What garment type is the request for?'], toolsUsed: [] };
  }

  /* list pending approvals (no decision implied) */
  if (!has('approve', 'confirm', 'accept', 'reject', 'decline', 'deny', 'sign off', 'go ahead', 'green light') &&
      has('pending approval', 'approvals waiting', 'waiting for approval', 'awaiting approval', 'show approval', 'list approval', 'what approvals', 'which approvals', 'see approvals', 'approval queue')) {
    const all = await db.approvals.list('pending');
    toolsUsed.push('list_approvals');
    if (!all.length) return { reply: ['There are no pending approvals right now.'], toolsUsed };
    return { reply: [`${all.length} approval(s) waiting for a decision:`, ...all.map((a, i) => `${i + 1}. ${a.title} — say "approve ${i + 1}" or "approve all"`)], toolsUsed };
  }

  /* approve / reject */
  if (has('approve', 'confirm', 'accept', 'reject', 'decline', 'deny', 'sign off', 'go ahead', 'green light')) {
    return handleApprovalIntent(q, toolsUsed);
  }

  /* mark returned / claimed */
  if (has('returned', 'return it', 'was returned', 'claimed', 'claim it', 'got claimed', 'collected', 'was collected', 'picked up', 'handback', 'handed back', 'came back', 'owner took', 'family took')) {
    const code = findCode(q);
    if (code) {
      say('Updating the item record…');
      const item = await tools.get_uniform_details(code);
      if (!item) return { reply: [`I could not find an item coded ${code}.`], toolsUsed: [] };
      await tools.change_uniform_status(item.id, 'returned');
      await logActivity('inventory', `${item.item_code} returned to owner`, 'Staff confirmed handback via chat.');
      track('change_uniform_status');
      return { reply: [`${item.item_code} (${item.garment_type}, size ${item.size}) is marked returned. The hold is closed and it is no longer routed anywhere.`], toolsUsed };
    }
    return { reply: ['Which item was returned? Give me its code, e.g. "KH-1002 was returned".'], toolsUsed: [] };
  }

  /* item details */
  const code = findCode(q);
  if (code) {
    say('Looking up the item record…');
    const item = await tools.get_uniform_details(code);
    if (!item) return { reply: [`I could not find an item coded ${code}.`], toolsUsed: ['get_uniform_details'] };
    say('Checking for possible owner evidence…');
    const candidates = await tools.find_possible_owner_matches(item.id);
    const hist = (item.action_history || []).slice(-3).map(h => `• ${new Date(h.at).toLocaleDateString('en-GB')}: ${h.what}`);
    return {
      reply: [
        `${item.item_code}: ${item.garment_type}, size ${item.size}, ${item.condition}, ${item.colour}, logo: ${item.logo_type.replace(/_/g, ' ')}. Status: ${item.status.replace(/_/g, ' ')}${item.storage_location ? '. Location: ' + item.storage_location : ''}.`,
        candidates.length ? `Possible owner: ${candidates[0].reason} (confidence ${candidates[0].confidence}%). Staff must confirm before anything is released.` : 'There is no owner evidence on this item, so I will not guess. It stays in the holding process.',
        ...hist,
      ],
      cards: [cardFor(item)],
      toolsUsed: ['get_uniform_details', 'find_possible_owner_matches'],
    };
  }

  /* impact — before generic counts so "how many were reused" answers with impact numbers */
  if (has('reused', 'reuse', 'resale', 'resold', 'sold', 'donated', 'donation count', 'how many donations', 'recycled', 'savings', 'saved', 'diverted', 'water', 'landfill', 'impact', 'environmental', 'environment', 'stats', 'statistics')) {
    say('Counting only completed, verified actions…');
    const impact = await tools.calculate_reuse_impact();
    track('calculate_reuse_impact');
    return {
      reply: [
        `Completed outcomes so far: ${impact.returned} returned, ${impact.reused + impact.resale} reused/resold, ${impact.donated} donated, ${impact.recycled} recycled.`,
        `Families saved about Dh ${impact.familySavingsAed.toLocaleString('en')}; ${impact.kgDiverted} kg diverted from landfill.`,
        `Water avoided is an estimate, not a measurement: ${impact.waterLitres.lo.toLocaleString('en')}–${impact.waterLitres.hi.toLocaleString('en')} L. Method: ${impact.waterLitres.method}.`,
        'These are all-time totals of completed actions only — I do not track per-month history yet.',
      ],
      toolsUsed,
    };
  }

  /* counts */
  if (has('how many', 'count of', 'how much stock', 'how much', 'number of', 'in total', 'total number', 'stock level', 'enough', 'quantity')) {
    const garment = findGarment(q);
    say('Counting the current inventory…');
    const size = findSize(q);
    const items = await tools.search_inventory({ garment_type: garment || undefined, size: size || undefined });
    const available = items.filter(u => ['awaiting_owner', 'unclaimed', 'new'].includes(u.status));
    track('search_inventory');
    const openReq = garment || size ? (await db.requests.list()).filter(r => r.status === 'open' && (!garment || r.garment_type === garment) && (!size || r.size === size)) : [];
    const enough = available.length >= openReq.reduce((s, r) => s + r.quantity, 0);
    const reply = [garment || size
      ? `${garment ? garment : 'Items'}${size ? ' in size ' + size : ''}: ${available.length} available (of ${items.length} total on record).`
      : `${available.length} items available across all types (${items.length} total on record).`];
    if (openReq.length) reply.push(`There ${openReq.length === 1 ? 'is 1 open family request' : 'are ' + openReq.length + ' open family requests'} for this — current stock is ${enough ? 'enough' : 'not enough'} to cover it.`);
    reply.push(...Object.entries(items.reduce((m, u) => { m[u.status] = (m[u.status] || 0) + 1; return m; }, {})).map(([s, n]) => `• ${s.replace(/_/g, ' ')}: ${n}`));
    return { reply, toolsUsed };
  }

  /* activity log — before the briefing so "what did you do today?" reads the log */
  if (has('what did you do', 'what have you done', 'show me what', 'activity', 'history', 'audit', 'recent actions', 'actions taken', 'your log', 'the log', 'what happened')) {
    say('Reading the activity log…');
    const log = await tools.get_agent_activity_log(8);
    track('get_agent_activity_log');
    if (!log.length) return { reply: ['Nothing is in the activity log yet — ask me to run a full check and everything I do will be recorded there.'], toolsUsed };
    return { reply: log.reverse().map(l => `• [${l.category}] ${l.title}${l.detail ? ' — ' + l.detail : ''}`), toolsUsed };
  }

  /* daily briefing */
  if (has('attention', 'today', 'summary', 'briefing', 'overview', 'anything need', 'need my attention', 'current state', 'situation', 'status right now')) {
    say('Checking approvals, deadlines and shortages…');
    const [approaching, shortages, approvals] = await Promise.all([
      tools.get_items_approaching_deadline(5),
      tools.identify_stock_shortages(),
      db.approvals.list('pending'),
    ]);
    const reply = [`Right now: ${approvals.length} approval(s) waiting, ${approaching.length} item(s) approaching their deadline, ${shortages.length} size shortage(s).`];
    approvals.forEach(a => reply.push(`• Approval needed: ${a.title}`));
    approaching.forEach(u => reply.push(`• ${u.item_code}: ${u.remaining_school_days} school days left`));
    shortages.forEach(s => reply.push(`• Shortage: size ${s.size} (${s.available} available, ${s.requested} requested)`));
    if (!approvals.length && !approaching.length && !shortages.length) reply.push('Nothing needs immediate attention.');
    return { reply, toolsUsed: [track('get_items_approaching_deadline'), 'identify_stock_shortages'] };
  }

  /* unclaimed + day 30 finder */
  if (has('unclaimed', 'uncollected', 'nobody has collected', 'no one has collected', 'nobody claimed', 'no one claimed', 'not been collected', 'not collected', 'still held', 'past 30', 'past their 30', 'over 30', 'beyond 30', 'after 30 days', '30 school days')) {
    return findUnclaimed(say);
  }

  /* deadlines */
  if (has('day 30', 'day30', 'deadline', 'deadlines', 'approaching', 'days left', 'remaining', 'running out', 'expiring', 'due', 'how long')) {
    say('Checking the 30-school-day clock on every held item…');
    const items = await tools.get_items_approaching_deadline(30);
    track('get_items_approaching_deadline');
    if (!items.length) return { reply: ['No uniforms are approaching their deadline right now.'], toolsUsed };
    return { reply: items.map(u => `• ${u.item_code} (${u.garment_type}, size ${u.size}): ${u.remaining_school_days} school days remaining`), toolsUsed };
  }

  /* search inventory */
  const sizeMatch = findSize(q);
  if (has('find', 'available', 'show', 'in stock', 'stock', 'have any', 'have some', 'do we have', 'is there a', 'are there any', 'got any', 'any of', 'search') && (sizeMatch || findGarment(q))) {
    const type = findGarment(q);
    say(type ? `Searching for ${type.toLowerCase()}s in stock…` : 'Searching the inventory…');
    const items = await tools.search_inventory({ size: sizeMatch || undefined, available: true, garment_type: type });
    track('search_inventory');
    context.items = items; context.label = 'search'; context.evaluations = [];
    if (!items.length) return { reply: [`No available ${type ? type.toLowerCase() + 's' : 'items'}${sizeMatch ? ' in size ' + sizeMatch : ''} right now. I can add it to watch — submit a family request and I will flag the match as soon as stock arrives.`], toolsUsed };
    return {
      reply: [`I found ${items.length} available item(s)${sizeMatch ? ' in size ' + sizeMatch : ''}${type ? ' (' + type + ')' : ''}:`,
        ...items.map(u => `• ${u.item_code}: ${u.garment_type}, size ${u.size}, ${u.condition} (${u.status.replace(/_/g, ' ')})`)],
      cards: items.map(u => cardFor(u)),
      toolsUsed,
    };
  }

  /* family requests fulfilment */
  if (has('families', 'family', 'requests') && has('fulfil', 'fulfill', 'can', 'open', 'which', 'waiting', 'pending', 'outstanding', 'cover', 'satisfy')) {
    say('Checking each open request against stock…');
    const reqs = await tools.get_family_size_requests();
    track('get_family_size_requests');
    if (!reqs.length) return { reply: ['There are no open family requests.'], toolsUsed };
    const reply = [];
    for (const r of reqs) {
      const matches = await tools.match_uniform_to_family_request({ garment_type: r.garment_type, size: r.size, status: 'awaiting_owner' });
      reply.push(matches.length
        ? `• ${r.reference}: ${r.garment_type} size ${r.size} — in stock (${matches[0].item_code}). Say "approve ${matches[0].item_code}" to release it.`
        : `• ${r.reference}: ${r.garment_type} size ${r.size} — not in stock yet`);
    }
    return { reply, toolsUsed: ['get_family_size_requests', 'match_uniform_to_family_request'] };
  }

  /* forecast */
  if (has('sizes', 'demand', 'in demand', 'forecast', 'next term', 'which size', 'popular', 'most needed', 'shortage', 'shortages', 'running low', 'low stock', 'running short')) {
    say('Comparing stock against open requests…');
    const forecast = await tools.forecast_size_demand();
    track('forecast_size_demand');
    const lines = Object.entries(forecast.sizes).map(([size, v]) => `• Size ${size}: ${v.available} available, ${v.requested} requested`);
    const shortages = await tools.identify_stock_shortages();
    if (shortages.length) lines.push(`Sizes short for next term: ${shortages.map(s => s.size).join(', ')}. Consider a targeted collection request.`);
    return { reply: [...lines, forecast.note], toolsUsed };
  }

  /* charity handover */
  if (has('charity', 'handover', 'hand over', 'donation batch', 'give away', 'donate everything')) {
    try {
      say('Selecting approved items and generating the report…');
      const { report } = await prepareCharityHandover();
      return { reply: [`Prepared a handover of ${report.itemCount} item(s) to ${report.destination}.`, 'It is now in Pending approvals — nothing has left the school. You can approve it here or in the Approvals panel.'], toolsUsed: ['generate_handover_report', 'draft_charity_email'] };
    } catch (e) {
      return { reply: [e.message], toolsUsed: ['generate_handover_report'] };
    }
  }

  /* AI usage */
  if (has('ai calls', 'ai usage', 'using ai', 'are you ai', 'are you real', 'real ai', 'artificial intelligence', 'which model', 'am i talking to')) {
    const usage = getAiUsageCount();
    return { reply: [`AI provider configured: ${usage.provider || 'none (templates in use)'}.`, `AI calls this session: ${usage.count}.`], toolsUsed: [] };
  }

  /* last honest attempt: a garment or size mentioned alone still triggers a stock check */
  const garment = findGarment(q);
  const size = findSize(q);
  if (garment || size) {
    say('Searching the inventory…');
    const items = await tools.search_inventory({ size: size || undefined, available: true, garment_type: garment });
    track('search_inventory');
    context.items = items; context.label = 'search'; context.evaluations = [];
    return {
      reply: items.length
        ? [`I read that as a stock check for ${garment ? garment.toLowerCase() : 'items'}${size ? ' in size ' + size : ''}. Found ${items.length} available:`, ...items.map(u => `• ${u.item_code}: ${u.garment_type}, size ${u.size}, ${u.condition}`)]
        : [`I read that as a stock check for ${garment ? garment.toLowerCase() : 'items'}${size ? ' in size ' + size : ''}, but nothing is available right now.`],
      cards: items.map(u => cardFor(u)),
      toolsUsed,
    };
  }

  /* fallback: admit it, log it, ask for a clearer wording */
  const summary = await tools.get_inventory_summary();
  track('get_inventory_summary');
  try { await logActivity('chat', 'Unrecognised request phrasing', text.slice(0, 120)); } catch (e) { /* logging must not block the reply */ }
  return {
    reply: [
      `I did not fully understand "${text.trim().slice(0, 120)}" — that one is on me, not you.`,
      `For context: I currently manage ${summary.total} uniform items. I can search stock, register items, check deadlines, match family requests, prepare proposals and report impact.`,
      'In your own words, try things like: "which uniforms are past their 30 days?", "do we have any size 11-12 jackets?", "a parent needs a size 7-8 skirt", "how many items have been donated?", "what did you do today?", or "what can you do?".',
    ],
    toolsUsed,
  };
}
