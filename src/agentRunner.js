/* Agent run orchestrator: connects the LLM's real tool calls (chat.js) to the
   visible workspace — cursor movement, record highlighting, live timeline.
   Every visual step is driven by an actual tool call and its actual result.
   Nothing here invents movement: if an operation has no on-screen element,
   the event simply appears in the timeline without fake navigation. */

import * as cursor from './cursor.js';
import { beginTask, completeTask, failTask, record } from './activity.js';

const RM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Which workspace pane each tool reads from or writes to. */
const TOOL_PANE = {
  search_inventory: 'inventory',
  get_uniform_details: 'inventory',
  get_unclaimed_items: 'inventory',
  register_uniform: 'inventory',
  mark_item_returned: 'inventory',
  get_inventory_summary: 'inventory',
  calculate_school_days_remaining: 'inventory',
  get_items_approaching_deadline: 'inventory',
  find_possible_owner_matches: 'inventory',
  get_open_family_requests: 'requests',
  match_uniform_to_family_request: 'requests',
  submit_family_request: 'requests',
  evaluate_next_lifecycle_route: 'approvals',
  create_routing_proposal: 'approvals',
  list_pending_approvals: 'approvals',
  decide_approval: 'approvals',
  prepare_charity_handover: 'approvals',
  forecast_size_demand: 'forecast',
  calculate_reuse_impact: 'forecast',
  get_agent_activity_log: 'log',
};

const STATUS_VERB = {
  ok: 'Verified',
  warning: 'Needs attention',
  error: 'Failed',
};

let runSeq = 0;

export async function runVisibleTask(handleStaffMessage, userText, { activityLine, setBusy, onStatus, onToolStart } = {}) {
  const taskId = ++runSeq;
  const task = beginTask(userText);
  const recorded = []; // timeline events created during this task
  const seen = new Map(); // pane -> last element the cursor already visited

  const say = (text) => { if (typeof activityLine === 'function') activityLine(text); };
  if (onStatus) onStatus('Understanding request');
  cursor.showCursor('Understanding request');
  cursor.setWorking(true);
  if (setBusy) setBusy(true);

  // Map a pane name to its rendered element (nav button + pane heading).
  const paneTargets = () => {
    const nav = document.querySelector('#khayt-ws #wnav button[aria-current=true]');
    const pane = document.querySelector('#khayt-ws #wpane');
    return { nav, pane };
  };

  async function focusPane(name, label) {
    const { nav, pane } = paneTargets();
    const current = nav && nav.dataset ? nav.dataset.pane : null;
    // switch panes only through the real UI: find the nav button and click it
    const btn = document.querySelector(`#khayt-ws #wnav button[data-pane="${name}"]`);
    if (btn && current !== name) {
      if (onStatus) onStatus('Retrieving records');
      btn.click();
      await new Promise((r) => setTimeout(r, RM ? 60 : 420)); // pane renders
    }
    const after = paneTargets();
    if (after.pane) {
      await cursor.inspect(after.pane, label, 600);
      seen.set(name, after.pane);
    }
  }

  async function focusPane(name, label) {
    const { nav, pane } = paneTargets();
    const current = nav && nav.dataset ? nav.dataset.pane : null;
    // switch panes only through the real UI: find the nav button and click it
    const btn = document.querySelector(`#khayt-ws #wnav button[data-pane="${name}"]`);
    if (btn && current !== name) {
      if (onStatus) onStatus('Retrieving records');
      // visible journey: glide to the section button first, then open it
      cursor.setLabel(`Going to ${btn.textContent.trim()}`);
      await cursor.moveTo(btn, null);
      await new Promise((r) => setTimeout(r, RM ? 60 : 250));
      btn.click();
      await new Promise((r) => setTimeout(r, RM ? 60 : 420)); // pane renders
    }
    const after = paneTargets();
    if (after.pane) {
      await cursor.inspect(after.pane, label, 600);
      seen.set(name, after.pane);
    }
  }

  // After a tool returns real rows, walk the cursor across the matching
  // records actually rendered on screen (up to 4, for pace).
  async function visitRecords(name, args, result) {
    const rows = result && Array.isArray(result.rows) ? result.rows : [];
    if (!rows.length || !wsOpen()) return;
    const pane = paneTargets().pane;
    if (!pane) return;
    const codes = rows.slice(0, 4).map((r) => r.item_code).filter(Boolean);
    for (const code of codes) {
      const el = [...pane.querySelectorAll('tr, .apv, .ucard')].find((n) => n.textContent && n.textContent.includes(code));
      if (el) {
        cursor.setLabel(`Inspecting ${code}`);
        await cursor.inspect(el, null, 380);
      }
    }
  }

  const hooks = {
    showModel: null,
    showModelUnavailable: null,
    // Each real tool call: move the cursor to the tool's pane, show the label,
    // record the structured event once the call has actually completed.
    onToolStart: async (name, args, labelText) => {
      cursor.setWorking(true);
      if (typeof onToolStart === 'function') onToolStart(name, args, labelText);
      const pane = TOOL_PANE[name];
      if (pane && wsOpen()) {
        await focusPane(pane, labelText);
      } else {
        cursor.setLabel(labelText);
      }
    },
    onToolDone: async (name, args, summary, error, result) => {
      const ev = record(name, {
        title: labelTextFor(name, args),
        detail: error ? `Failed: ${error}` : summaryText(summary),
        status: error ? 'error' : 'ok',
        recordIds: idsFromArgs(args),
        args,
        result: error ? { error } : { summary: summaryText(summary) },
        task,
      });
      recorded.push(ev);
      say(error ? `${labelTextFor(name, args)} — failed.` : `${labelTextFor(name, args)} — done.`);
      if (!error) await visitRecords(name, args, result);
    },
    onToolError: () => {},
  };

  try {
    if (onStatus) onStatus('Planning task');
    const result = await handleStaffMessage(userText, say, hooks);
    if (result.unavailable) {
      failTask(task, 'AI engine not connected');
      if (onStatus) onStatus('Failed');
      cursor.setLabel('AI engine not connected');
      return result;
    }
    completeTask(task, result.reply && result.reply[0] ? result.reply[0].slice(0, 140) : 'Done');
    if (onStatus) onStatus('Completed');
    cursor.setLabel('Task complete');
    return result;
  } catch (err) {
    failTask(task, String(err.message || err));
    if (onStatus) onStatus('Failed');
    cursor.setLabel('Task failed');
    throw err;
  } finally {
    cursor.setWorking(false);
    if (setBusy) setBusy(false);
  }
}

function wsOpen() {
  return !!document.getElementById('khayt-ws');
}

function summaryText(summary) {
  if (!summary) return '';
  const s = String(summary);
  return s.length > 300 ? s.slice(0, 300) + '…' : s;
}

function labelTextFor(name, args) {
  const a = args || {};
  switch (name) {
    case 'search_inventory': return `Searched inventory${a.size ? ` for size ${a.size}` : ''}`;
    case 'get_uniform_details': return `Retrieved ${a.item_code || 'item'}`;
    case 'get_unclaimed_items': return 'Retrieved unclaimed items';
    case 'register_uniform': return 'Registered new uniform';
    case 'mark_item_returned': return `Recorded return of ${a.item_code || 'item'}`;
    case 'calculate_school_days_remaining': return `Calculated holding days for ${a.item_code || 'item'}`;
    case 'get_items_approaching_deadline': return 'Checked holding deadlines';
    case 'find_possible_owner_matches': return `Reviewed owner evidence for ${a.item_code || 'item'}`;
    case 'get_open_family_requests': return 'Retrieved family requests';
    case 'match_uniform_to_family_request': return 'Matched requests against stock';
    case 'submit_family_request': return 'Submitted family request';
    case 'evaluate_next_lifecycle_route': return `Evaluated route for ${a.item_code || 'item'}`;
    case 'create_routing_proposal': return `Created routing proposal for ${a.item_code || 'item'}`;
    case 'list_pending_approvals': return 'Checked pending approvals';
    case 'decide_approval': return `Recorded staff decision on ${a.title_contains || 'approval'}`;
    case 'prepare_charity_handover': return 'Prepared charity handover';
    case 'forecast_size_demand': return 'Forecast demand by size';
    case 'calculate_reuse_impact': return 'Calculated verified impact';
    case 'get_agent_activity_log': return 'Read activity log';
    case 'get_inventory_summary': return 'Counted inventory';
    default: return name.replace(/_/g, ' ');
  }
}

function idsFromArgs(args) {
  const a = args || {};
  const out = [];
  if (a.item_code) out.push(a.item_code);
  if (a.reference) out.push(a.reference);
  return out;
}
