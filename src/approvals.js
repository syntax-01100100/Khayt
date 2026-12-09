/* Approval execution: what actually happens when staff approve or reject. */
import { db } from './db.js';
import { tools, logActivity, evaluateNextLifecycleRoute, aiDraft } from './agent.js';

export async function decideApproval(approvalId, decision, staffName) {
  const approvals = await db.approvals.list();
  const approval = approvals.find(a => a.id === approvalId);
  if (!approval) throw new Error('Approval not found');
  if (approval.status !== 'pending') throw new Error('Already decided');

  const detail = approval.detail || {};
  const staff = staffName || 'Staff';

  if (decision === 'reject') {
    await db.approvals.update(approvalId, { status: 'rejected', decided_by: staff, decided_at: new Date().toISOString() });
    // put the item back into unclaimed hold; no routing happens
    if (detail.uniform_id) {
      await db.uniforms.update(detail.uniform_id, { status: 'unclaimed', updated_at: new Date().toISOString() });
    }
    await logActivity('approval', `Rejected: ${approval.title}`, `${staff} rejected the proposal. No action taken; the item stays in holding.`, 'warning');
    return { ok: true, outcome: 'rejected' };
  }

  // approved
  await db.approvals.update(approvalId, { status: 'approved', decided_by: staff, decided_at: new Date().toISOString() });
  let outcome = 'approved';

  if (approval.action_type === 'owner_notification' && detail.uniform_id) {
    // confirm the owner match: item waits to be collected by the confirmed owner
    await db.uniforms.update(detail.uniform_id, { status: 'awaiting_owner', updated_at: new Date().toISOString() });
    await db.matches.update(detail.match_id, { status: 'approved', decided_at: new Date().toISOString() });
    await logActivity('approval', `Owner notification approved: ${detail.item_code}`, `${staff} approved the notification for class ${detail.matched_ref}. Draft handed to staff to send; the item stays held for collection.`, 'info');
    outcome = 'owner_notified';
  } else if (approval.action_type === 'family_match' && detail.uniform_id) {
    // complete the exchange: item leaves inventory, request closes
    await db.uniforms.update(detail.uniform_id, { status: 'completed', proposed_route: 'family_exchange', updated_at: new Date().toISOString() });
    if (detail.request_id) await db.requests.update(detail.request_id, { status: 'fulfilled' });
    if (detail.match_id) await db.matches.update(detail.match_id, { status: 'approved', decided_at: new Date().toISOString() });
    await logActivity('approval', `Exchange completed: ${detail.item_code}`, `${staff} approved the match. Item released to the family and marked completed. Inventory updated.`, 'info');
    outcome = 'exchange_completed';
  } else if (approval.action_type === 'route_item' && detail.uniform_id) {
    // approved route: item moves to approved_route, agent then prepares handover doc on demand
    await db.uniforms.update(detail.uniform_id, { status: 'approved_route', updated_at: new Date().toISOString() });
    await logActivity('approval', `Route approved: ${detail.item_code} -> ${(detail.route || '').replace(/_/g, ' ')}`, `${staff} approved the routing proposal. Preparation steps: ${(detail.preparation || []).join(', ')}.`, 'info');
    outcome = 'route_approved';
  } else if (approval.action_type === 'charity_handover') {
    await logActivity('approval', `Charity handover confirmed`, `${staff} confirmed the real-world handover of ${detail.report ? detail.report.itemCount : 0} item(s) to ${detail.destination}. Marked completed in inventory.`, 'info');
    for (const line of (detail.report ? detail.report.lines : [])) {
      const items = await db.uniforms.list();
      const item = items.find(u => u.item_code === line.item_code);
      if (item) {
        await db.uniforms.update(item.id, {
          status: 'completed',
          proposed_route: 'charity_donation',
          storage_location: `Handed over (${detail.destination})`,
          updated_at: new Date().toISOString(),
        });
      }
    }
    outcome = 'handover_completed';
  }

  return { ok: true, outcome };
}

/* Prepare the charity handover: creates an approval + report from approved items. */
export async function prepareCharityHandover(destination) {
  const items = await db.uniforms.list();
  const ready = items.filter(u => u.status === 'approved_route' && ['charity_donation', 'logo_removal_then_charity', 'logo_covering_then_charity'].includes(u.proposed_route));
  if (!ready.length) throw new Error('No approved items are ready for donation.');
  const report = await tools.generate_handover_report(ready.map(u => u.id), destination || 'Partner charity (demo)');
  const email = await aiDraft('charity', {
    charityName: destination || 'Partner charity',
    count: ready.length,
    items: ready.map(i => `- ${i.item_code}: ${i.garment_type}, size ${i.size}, ${i.condition}`).join('\n'),
    minCondition: 'good',
  });
  const saved = await db.approvals.insert({
    action_type: 'charity_handover',
    title: `Confirm handover of ${ready.length} item(s) to ${report.destination}`,
    detail: { report, destination: report.destination, email: email.text, uniform_ids: ready.map(u => u.id) },
    reason: 'All items are approved for donation and prepared.',
    requested_by: 'Khayt agent',
  });
  await logActivity('routing', 'Charity handover prepared', `${ready.length} item(s) prepared for ${report.destination}. Staff must confirm the real-world handover.`, 'warning');
  return { approval: saved, report, email: email.text };
}
