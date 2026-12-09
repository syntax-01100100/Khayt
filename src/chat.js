/* Chat connector: maps staff questions to real tool calls. Deterministic intent parsing. */
import { tools, getAiUsageCount, evaluateNextLifecycleRoute } from './agent.js';
import { prepareCharityHandover } from './approvals.js';
import { db } from './db.js';

export async function handleStaffMessage(text) {
  const q = text.toLowerCase();
  const reply = [];

  const wants = (...keys) => keys.some(k => q.includes(k));

  if (wants('attention', 'today', 'summary') && !wants('did')) {
    const [approaching, shortages, approvals] = await Promise.all([
      tools.get_items_approaching_deadline(5),
      tools.identify_stock_shortages(),
      db.approvals.list('pending'),
    ]);
    reply.push(`Right now: ${approvals.length} approval(s) waiting, ${approaching.length} item(s) approaching their deadline, ${shortages.length} size shortage(s).`);
    approvals.forEach(a => reply.push(`• Approval needed: ${a.title}`));
    approaching.forEach(u => reply.push(`• ${u.item_code}: ${u.remaining_school_days} school days left`));
    shortages.forEach(s => reply.push(`• Shortage: size ${s.size} (${s.available} available, ${s.requested} requested)`));
    if (!approvals.length && !approaching.length && !shortages.length) reply.push('Nothing needs immediate attention.');
    return { reply, toolsUsed: ['get_items_approaching_deadline', 'identify_stock_shortages'] };
  }

  if (wants('day 30', 'day30', 'deadline', 'approaching')) {
    const items = await tools.get_items_approaching_deadline(30);
    if (!items.length) return { reply: ['No uniforms are approaching their deadline right now.'], toolsUsed: ['get_items_approaching_deadline'] };
    return { reply: items.map(u => `• ${u.item_code} (${u.garment_type}, size ${u.size}): ${u.remaining_school_days} school days remaining`), toolsUsed: ['get_items_approaching_deadline'] };
  }

  const sizeMatch = q.match(/size\s+(\d+[-–]\d+|\d+)/);
  if (wants('find', 'available', 'show') && sizeMatch && wants('shirt', 'polo', 'jacket', 'jumper', 'trousers', 'tee', 'uniform')) {
    const size = sizeMatch[1].replace('–', '-');
    const type = wants('shirt') ? 'Polo shirt' : wants('jacket') ? 'Jacket' : wants('jumper') ? 'Jumper' : wants('trousers') ? 'Trousers' : wants('tee') ? 'PE tee' : null;
    const items = await tools.search_inventory({ size, available: true, garment_type: type });
    if (!items.length) return { reply: [`No available ${type ? type.toLowerCase() + 's' : 'items'} in size ${size}.`], toolsUsed: ['search_inventory'] };
    return { reply: items.map(u => `• ${u.item_code}: ${u.garment_type}, size ${u.size}, ${u.condition} (${u.status.replace(/_/g, ' ')})`), toolsUsed: ['search_inventory'] };
  }

  if (wants('families', 'family', 'requests') && wants('fulfil', 'can', 'open', 'which')) {
    const reqs = await tools.get_family_size_requests();
    if (!reqs.length) return { reply: ['There are no open family requests.'], toolsUsed: ['get_family_size_requests'] };
    const fulfilable = [];
    for (const r of reqs) {
      const matches = await tools.match_uniform_to_family_request({ garment_type: r.garment_type, size: r.size, status: 'awaiting_owner' });
      if (matches.length) fulfilable.push(`• ${r.reference}: ${r.garment_type} size ${r.size} — in stock (${matches[0].item_code})`);
      else reply.push(`• ${r.reference}: ${r.garment_type} size ${r.size} — not in stock yet`);
    }
    return { reply: [...fulfilable, ...reply.filter(r => r.startsWith('•') && !fulfilable.includes(r))], toolsUsed: ['get_family_size_requests', 'match_uniform_to_family_request'] };
  }

  if (wants('unclaimed', 'what should happen')) {
    const unclaimed = await tools.get_unclaimed_items();
    const withRoutes = unclaimed.map(u => {
      const r = evaluateNextLifecycleRoute(u);
      return `• ${u.item_code} (${u.garment_type}, ${u.condition}, ${u.logo_type.replace(/_/g, ' ')}): recommend ${r.route.replace(/_/g, ' ')}`;
    });
    return { reply: withRoutes.length ? withRoutes : ['No unclaimed items awaiting routing.'], toolsUsed: ['get_unclaimed_items', 'evaluate_next_lifecycle_route'] };
  }

  if (wants('sizes', 'demand', 'in demand', 'forecast')) {
    const forecast = await tools.forecast_size_demand();
    const lines = Object.entries(forecast.sizes).map(([size, v]) => `• Size ${size}: ${v.available} available, ${v.requested} requested`);
    return { reply: [...lines, forecast.note], toolsUsed: ['forecast_size_demand'] };
  }

  if (wants('charity', 'handover', 'donation batch')) {
    try {
      const { report } = await prepareCharityHandover();
      return { reply: [`Prepared a handover of ${report.itemCount} item(s) to ${report.destination}.`, 'It is now in Pending approvals — staff must confirm the real-world handover.'], toolsUsed: ['generate_handover_report', 'draft_charity_email'] };
    } catch (e) {
      return { reply: [e.message], toolsUsed: ['generate_handover_report'] };
    }
  }

  if (wants('what did you do', 'show me what', 'activity', 'log')) {
    const log = await tools.get_agent_activity_log(8);
    return { reply: log.reverse().map(l => `• [${l.category}] ${l.title}${l.detail ? ' — ' + l.detail : ''}`), toolsUsed: ['get_agent_activity_log'] };
  }

  if (wants('ai calls', 'ai usage')) {
    const usage = getAiUsageCount();
    return { reply: [`AI provider configured: ${usage.provider || 'none (templates in use)'}.`, `AI calls this session: ${usage.count}.`], toolsUsed: ['get_ai_usage_count'] };
  }

  const summary = await tools.get_inventory_summary();
  return {
    reply: [
      `I manage ${summary.total} uniform items. You can ask me things like:`,
      '"What needs my attention today?" · "Which uniforms are approaching day 30?"',
      '"Find all available size 11-12 shirts." · "Which families have requests we can fulfil?"',
      '"What should happen to these unclaimed items?" · "Which sizes are most in demand?"',
      '"Prepare a charity handover for the approved items." · "Show me what you did today."',
    ],
    toolsUsed: ['get_inventory_summary'],
  };
}
