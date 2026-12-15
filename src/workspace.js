/* Khayt agent workspace: operational UI on top of the real engine. */
import { db } from './db.js';
import { tools, runAgent, calculateSchoolDaysRemaining, getAiUsageCount, evaluateNextLifecycleRoute } from './agent.js';
import { decideApproval, prepareCharityHandover } from './approvals.js';
import { handleStaffMessage, resetChatContext, loadChatHistory } from './chat.js';
import * as cursor from './cursor.js';
import { onActivity, getEvents } from './activity.js';
import { runVisibleTask } from './agentRunner.js';

const $ = (s, r) => (r || document).querySelector(s);

const STATUS_LABEL = {
  new: 'New', identifying: 'Identifying', awaiting_owner: 'Awaiting owner',
  unclaimed: 'Unclaimed', awaiting_staff_approval: 'Awaiting staff approval',
  approved_route: 'Approved route', completed: 'Completed', returned: 'Returned',
};
const STATUS_COLOUR = {
  new: '#5A6275', identifying: '#7C93C4', awaiting_owner: '#3F6B4F', unclaimed: '#D9A441',
  awaiting_staff_approval: '#B5482F', approved_route: '#4A6FA5', completed: '#3F6B4F', returned: '#8DBB9A',
};

let wsEl = null;

export function openWorkspace() {
  if (wsEl) { wsEl.style.display = 'grid'; refresh(); return; }
  wsEl = document.createElement('div');
  wsEl.id = 'khayt-ws';
  wsEl.innerHTML = `
  <style>
  #khayt-ws{position:fixed;inset:0;z-index:900;background:var(--bg);color:var(--fg);display:grid;grid-template-rows:auto 1fr;overflow:hidden;font:1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  #khayt-ws .wtop{display:flex;align-items:center;gap:1rem;padding:.8rem 1.2rem;border-bottom:1px solid var(--line);background:var(--card)}
  #khayt-ws .wtop b{font:700 1.3rem Fraunces,Georgia,serif}
  #khayt-ws .wtop .demo{font:700 .68rem system-ui;letter-spacing:.1em;color:#B5482F;border:1.5px solid #B5482F;border-radius:999px;padding:.2rem .6rem}
  #khayt-ws .wtop .sp{flex:1}
  #khayt-ws .body{display:grid;grid-template-columns:220px 1fr;overflow:hidden}
  #khayt-ws nav.wnav{border-right:1px solid var(--line);padding:1rem .7rem;display:grid;gap:.3rem;align-content:start;background:var(--card)}
  #khayt-ws nav.wnav button{text-align:left;font:600 .95rem system-ui;color:var(--fg);background:none;border:0;border-radius:10px;padding:.65rem .9rem;cursor:pointer}
  #khayt-ws nav.wnav button:hover{background:var(--bg)}
  #khayt-ws nav.wnav button[aria-current=true]{background:var(--fg);color:var(--bg)}
  #khayt-ws nav.wnav .badge{float:right;font:700 .72rem system-ui;background:#B5482F;color:#fff;border-radius:999px;padding:.1rem .5rem}
  #khayt-ws .pane{overflow-y:auto;padding:1.6rem 1.8rem}
  #khayt-ws h2{font:700 1.9rem Fraunces,Georgia,serif;margin:0 0 .3rem}
  #khayt-ws .sub{color:var(--mut);margin:0 0 1.4rem;font-size:.95rem}
  #khayt-ws .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.9rem;margin-bottom:1.6rem}
  #khayt-ws .card{border:1px solid var(--line);border-radius:14px;background:var(--card);padding:1rem 1.1rem}
  #khayt-ws .card span{font-size:.8rem;color:var(--mut);display:block}
  #khayt-ws .card b{font:700 1.8rem Fraunces,Georgia,serif;display:block;margin-top:.2rem}
  #khayt-ws .card.warn b{color:#B5482F}
  #khayt-ws .btn{font:700 .92rem system-ui;background:var(--acc);color:var(--onacc);border:0;border-radius:10px;padding:.7rem 1.2rem;cursor:pointer}
  #khayt-ws .btn.ghost{background:none;color:var(--fg);border:1.5px solid var(--fg)}
  #khayt-ws .btn.sm{padding:.4rem .85rem;font-size:.82rem}
  #khayt-ws .btn:disabled{opacity:.5;cursor:default}
  #khayt-ws .feed{display:grid;gap:.7rem}
  #khayt-ws .fi{border-left:3px solid var(--sf);padding:.5rem 0 .5rem 1rem}
  #khayt-ws .fi.warn{border-color:#D9A441}#khayt-ws .fi.error{border-color:#B5482F}#khayt-ws .fi.ok{border-color:#3F6B4F}
  #khayt-ws .fi b{display:block;font-size:.95rem}#khayt-ws .fi small{color:var(--mut);font-size:.85rem}#khayt-ws .fi .t{font-size:.75rem;color:var(--mut)}
  #khayt-ws .apv{border:1px solid var(--line);border-radius:14px;background:var(--card);padding:1.1rem 1.2rem;margin-bottom:1rem}
  #khayt-ws .apv h4{margin:0 0 .3rem;font:700 1.1rem Fraunces,Georgia,serif}
  #khayt-ws .apv p{margin:.3rem 0;font-size:.92rem;color:var(--mut)}
  #khayt-ws .apv .acts{display:flex;gap:.6rem;margin-top:.8rem;flex-wrap:wrap}
  #khayt-ws details{margin-top:.6rem}#khayt-ws summary{cursor:pointer;font-size:.88rem;color:var(--acc)}
  #khayt-ws pre{white-space:pre-wrap;font:.85rem/1.5 ui-monospace,Menlo,monospace;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:.8rem;margin:.6rem 0 0}
  #khayt-ws .bar2{display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:1rem}
  #khayt-ws input,#khayt-ws select,#khayt-ws textarea{font:inherit;padding:.55rem .8rem;border:1.5px solid var(--line);border-radius:8px;background:var(--card);color:var(--fg)}
  #khayt-ws .ov{overflow-x:auto}
  #khayt-ws table{width:100%;border-collapse:collapse;font-size:.92rem}
  #khayt-ws th{text-align:left;font-size:.76rem;color:var(--mut);padding:.4rem .5rem}
  #khayt-ws td{padding:.55rem .5rem;border-top:1px solid var(--line)}
  #khayt-ws .pill{display:inline-flex;align-items:center;gap:.4rem;font-size:.82rem;font-weight:600}
  #khayt-ws .pill::before{content:"";width:9px;height:9px;border-radius:50%;background:var(--c)}
  #khayt-ws form.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:.8rem;max-width:640px;margin-bottom:1rem}
  #khayt-ws .chat{display:grid;grid-template-rows:1fr auto;min-height:26rem;border:1px solid var(--line);border-radius:14px;background:var(--card);overflow:hidden}
  #khayt-ws .clog{padding:1rem;overflow-y:auto;display:grid;gap:.7rem;align-content:start}
  #khayt-ws .msg{max-width:80%;padding:.6rem .9rem;border-radius:12px;font-size:.93rem;line-height:1.5}
  #khayt-ws .msg b{font-weight:700}
  #khayt-ws .msg li{margin:.15rem 0}
  #khayt-ws .msg ul{margin:.3rem 0 .3rem 1.1rem;padding:0}
  #khayt-ws .msg p{margin:.25rem 0}
  #khayt-ws .msg.staff{background:var(--fg);color:var(--bg);justify-self:end}
  #khayt-ws .msg.agent{background:var(--bg);border:1px solid var(--line)}
  #khayt-ws .msg .tu{font-size:.72rem;color:var(--mut);margin-top:.4rem;font-style:italic}
  #khayt-ws .msg .ucards{display:grid;gap:.5rem;margin-top:.6rem}
  #khayt-ws .msg .ucard{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.5rem .7rem;font-size:.8rem}
  #khayt-ws .msg .ucard b{display:block;font-size:.85rem}
  #khayt-ws .msg .ucard small{color:var(--mut);display:block}
  #khayt-ws .msg .ucard em{font-style:normal;color:var(--acc);font-size:.75rem}
  #khayt-ws .msg .uacts{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.6rem}
  #khayt-ws .msg .act-line{color:var(--mut);font-style:italic;font-size:.82rem;display:flex;align-items:center;gap:.5rem}
  #khayt-ws .msg .act-line::before{content:"";width:.6rem;height:.6rem;border-radius:50%;border:2px solid var(--acc);border-top-color:transparent;animation:khspin .8s linear infinite}
  @keyframes khspin{to{transform:rotate(360deg)}}
  #khayt-ws .cform.busy #cin,#khayt-ws .cform.busy button{opacity:.6;pointer-events:none}
  #khayt-ws .chead{display:flex;align-items:center;justify-content:space-between;gap:1rem}
  #khayt-ws .chead .newchat{background:none;border:1.5px solid var(--line);border-radius:999px;padding:.3rem .8rem;font:600 .78rem system-ui;color:var(--fg);cursor:pointer}
  #khayt-ws .chead .newchat:hover{border-color:var(--acc);color:var(--acc)}
  #khayt-ws .cform{display:flex;gap:.6rem;padding:.8rem;border-top:1px solid var(--line)}
  #khayt-ws .cform input{flex:1}
  #khayt-ws .task-card{border:1px solid var(--line);border-radius:14px;background:var(--card);padding:1rem 1.1rem;font-size:.9rem}
  #khayt-ws .task-card .tc-head{display:flex;align-items:center;gap:.6rem;margin-bottom:.5rem}
  #khayt-ws .task-card .tc-status{margin-left:auto;font:700 .74rem system-ui;letter-spacing:.06em;text-transform:uppercase;color:#D9A441}
  #khayt-ws .task-card .tc-status.ok{color:#3F6B4F}
  #khayt-ws .task-card .tc-status.bad{color:#B5482F}
  #khayt-ws .task-card .tc-steps{margin:0 0 .4rem;padding-left:1.1rem;color:var(--mut);font-size:.84rem}
  #khayt-ws .task-card .tc-steps li{margin:.12rem 0}
  #khayt-ws .task-card .tc-result{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:.6rem .8rem;margin:.5rem 0;white-space:pre-wrap}
  #khayt-ws .task-card .tc-acts{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.6rem}
  #khayt-ws .task{display:flex;align-items:center;gap:.8rem;padding:.7rem 0;border-top:1px solid var(--line)}
  #khayt-ws .task:first-child{border-top:0}
  #khayt-ws .task b{font-size:.95rem}
  #khayt-ws .task small{display:block;color:var(--mut)}
  #khayt-ws .done-lab{color:#3F6B4F;font-weight:700;font-size:.85rem}
  #khayt-ws .toast{position:fixed;bottom:1.2rem;left:50%;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:.6rem 1.1rem;border-radius:999px;font:600 .88rem system-ui;box-shadow:0 14px 30px -12px rgba(0,0,0,.5);z-index:950}
  #khayt-ws .err{background:#B5482F;color:#fff;padding:.8rem 1.1rem;border-radius:10px;margin-bottom:1rem;font-size:.92rem}
  @media (max-width:820px){#khayt-ws .body{grid-template-columns:1fr;grid-template-rows:auto 1fr}
    #khayt-ws nav.wnav{display:flex;overflow-x:auto;border-right:0;border-bottom:1px solid var(--line)}
    #khayt-ws nav.wnav button{white-space:nowrap}
  }
  </style>
  <div class="wtop">
    <b>Khayt agent</b><span class="demo">DEMO DATA</span>
    <span class="sp"></span>
    <span id="ws-status" style="font-size:.85rem;color:var(--mut)">Ready</span>
    <button class="btn sm" id="run-btn">Run Khayt agent</button>
    <button class="btn sm ghost" id="ws-close">Close</button>
  </div>
  <div class="body">
    <nav class="wnav" id="wnav">
      <button data-pane="overview" aria-current="true">Overview</button>
      <button data-pane="inventory">Inventory</button>
      <button data-pane="approvals">Approvals <span class="badge" id="apv-badge" hidden></span></button>
      <button data-pane="requests">Family requests</button>
      <button data-pane="tasks">Tasks</button>
      <button data-pane="forecast">Forecast</button>
      <button data-pane="chat">Ask the agent</button>
      <button data-pane="log">Activity log</button>
    </nav>
    <div class="pane" id="wpane"></div>
  </div>`;
  document.body.appendChild(wsEl);
  document.body.style.overflow = 'hidden';

  $('#ws-close', wsEl).onclick = closeWorkspace;
  $('#run-btn', wsEl).onclick = runNow;
  $('#wnav', wsEl).addEventListener('click', (e) => {
    const b = e.target.closest('button[data-pane]');
    if (b) switchPane(b.dataset.pane);
  });

  // live timeline: new events appear immediately when the log pane is open
  onActivity((ev) => {
    if (ev.kind !== 'task') return;
    const feed = $('#live-feed', wsEl);
    if (feed) feed.innerHTML = ''; // events rebuild via renderLiveEvent on pane switch
    const st = $('#ws-status', wsEl);
    if (st) st.dataset.agentState = 'working';
  });

  switchPane('overview');
}

export function closeWorkspace() {
  if (!wsEl) return;
  wsEl.remove(); wsEl = null;
  document.body.style.overflow = '';
}

function toast(msg, isError) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.style.background = isError ? '#B5482F' : '';
  t.textContent = msg;
  wsEl.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

function switchPane(name) {
  [...wsEl.querySelectorAll('#wnav button')].forEach(b => b.setAttribute('aria-current', b.dataset.pane === name));
  renderPane(name);
}

async function runNow() {
  const btn = $('#run-btn', wsEl), st = $('#ws-status', wsEl);
  btn.disabled = true; st.textContent = 'Running…';
  const result = await runAgent();
  btn.disabled = false;
  if (result.ok) {
    st.textContent = 'Last run: just now';
    toast(`Agent run complete: ${result.steps.length} actions taken`);
  } else {
    st.textContent = 'Last run failed';
    toast(`Agent run failed: ${result.error}`, true);
  }
  renderPane('overview');
}

async function refresh() { renderPane(wsEl.querySelector('#wnav button[aria-current=true]').dataset.pane); }

/* ---------------- panes ---------------- */

let renderSeq = 0;
async function renderPane(name) {
  const pane = $('#wpane', wsEl);
  if (!pane) return;
  const seq = ++renderSeq;
  try {
    if (name === 'overview') await paneOverview(pane);
    else if (name === 'inventory') await paneInventory(pane);
    else if (name === 'approvals') await paneApprovals(pane);
    else if (name === 'requests') await paneRequests(pane);
    else if (name === 'tasks') await paneTasks(pane);
    else if (name === 'forecast') await paneForecast(pane);
    else if (name === 'chat') await paneChat(pane);
    else if (name === 'log') await paneLog(pane);
  } catch (err) {
    // A newer render (or a pane switch mid-render) makes this one stale —
    // ignore it instead of wiping the panel the user is looking at.
    if (seq !== renderSeq) return;
    pane.innerHTML = `<div class="err">Could not load this panel: ${err.message} <button class="btn sm" onclick="document.querySelector('#wnav button[data-pane=${name}]')?.click()">Retry</button></div>`;
  }
}

async function paneOverview(pane) {
  const [items, approvals, tasks, log] = await Promise.all([
    db.uniforms.list(), db.approvals.list('pending'), db.tasks.list(), db.log.list(6),
  ]);
  const openTasks = tasks.filter(t => t.status === 'open').length;
  const monitored = items.filter(u => !['completed', 'returned'].includes(u.status)).length;
  const deadlines = [];
  for (const u of items.filter(i => ['awaiting_owner', 'unclaimed'].includes(i.status))) {
    const r = await calculateSchoolDaysRemaining(u);
    if (r.remaining <= 5) deadlines.push({ ...u, ...r });
  }
  const badge = $('#apv-badge', wsEl);
  badge.hidden = approvals.length === 0; badge.textContent = approvals.length;

  pane.innerHTML = `
    <h2>Agent overview</h2>
    <p class="sub">The agent observes inventory, reasons with rules, acts through its tools and verifies every result. Staff approve anything that releases an item.</p>
    <div class="cards">
      <div class="card"><span>Status</span><b>Active</b></div>
      <div class="card"><span>Items monitored</span><b>${monitored}</b></div>
      <div class="card ${approvals.length ? 'warn' : ''}"><span>Pending approvals</span><b>${approvals.length}</b></div>
      <div class="card ${openTasks ? 'warn' : ''}"><span>Open tasks</span><b>${openTasks}</b></div>
      <div class="card"><span>Upcoming deadlines</span><b>${deadlines.length}</b></div>
      <div class="card"><span>Template drafts (session)</span><b>${getAiUsageCount().count}</b></div>
    </div>
    <div style="display:flex;gap:.7rem;flex-wrap:wrap;margin-bottom:1.6rem">
      <button class="btn" id="ov-run">Run Khayt agent now</button>
      <button class="btn ghost" id="ov-handover">Prepare charity handover</button>
    </div>
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:0 0 .8rem">Recent agent activity</h3>
    <div class="feed">${log.map(f => `
      <div class="fi ${f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warn' : 'ok'}">
        <small class="t">${new Date(f.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} — ${f.category}</small>
        <b>${f.title}</b><small>${f.detail || ''}</small>
      </div>`).join('') || '<p class="sub">No activity yet — run the agent.</p>'}</div>`;
  $('#ov-run', pane).onclick = runNow;
  $('#ov-handover', pane).onclick = async () => {
    try {
      const { approval } = await prepareCharityHandover();
      toast(`Handover prepared: ${approval.title}`);
      renderPane('overview');
    } catch (e) { toast(e.message, true); }
  };
}

async function paneInventory(pane) {
  const items = await db.uniforms.list();
  const q = pane.dataset.q || '';
  const statusF = pane.dataset.status || 'all';
  const sortF = pane.dataset.sort || 'code';
  let rows = items.filter(u =>
    (statusF === 'all' || u.status === statusF) &&
    (!q || (u.item_code + u.garment_type + u.size + u.colour).toLowerCase().includes(q.toLowerCase()))
  );
  rows.sort((a, b) => sortF === 'code' ? a.item_code.localeCompare(b.item_code) : a.date_logged < b.date_logged ? 1 : -1);

  pane.innerHTML = `
    <h2>Inventory</h2>
    <p class="sub">Every uniform the agent manages. Changes you make here are saved to the database and picked up by the agent.</p>
    <div class="bar2">
      <input id="inv-q" type="search" placeholder="Search items" value="${q.replace(/"/g, '&quot;')}">
      <select id="inv-status">
        <option value="all">All statuses</option>
        ${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${statusF === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <select id="inv-sort"><option value="code" ${sortF === 'code' ? 'selected' : ''}>Sort: item code</option><option value="date" ${sortF === 'date' ? 'selected' : ''}>Sort: newest</option></select>
      <button class="btn sm" id="inv-add">Register uniform</button>
    </div>
    <div class="ov"><table><thead><tr><th>Item</th><th>Code</th><th>Size</th><th>Condition</th><th>Logo</th><th>Status</th><th>Hold</th><th></th></tr></thead>
    <tbody id="inv-rows">${rows.map(u => `<tr data-id="${u.id}">
      <td><b>${u.garment_type}</b></td><td>${u.item_code}</td><td>${u.size}</td><td>${u.condition}</td>
      <td>${u.logo_type.replace(/_/g, ' ')}</td>
      <td><span class="pill" style="--c:${STATUS_COLOUR[u.status] || '#888'}">${STATUS_LABEL[u.status] || u.status}</span></td>
      <td class="hold-cell" data-id="${u.id}">…</td>
      <td><button class="btn sm ghost inv-detail" data-id="${u.id}">Details</button></td>
    </tr>`).join('')}</tbody></table></div>
    <div id="inv-detail-box"></div>
    <div id="inv-form-box"></div>`;

  // fill hold countdowns (stale-safe: stop if this render was replaced)
  for (const cell of pane.querySelectorAll('.hold-cell')) {
    if (pane !== $('#wpane', wsEl)) return;
    const u = rows.find(r => r.id === cell.dataset.id);
    if (!u) continue;
    if (['completed', 'returned'].includes(u.status)) { cell.textContent = '—'; continue; }
    const r = await calculateSchoolDaysRemaining(u);
    cell.textContent = r.deadlineReached ? 'Day 30 reached' : `${r.remaining} days left`;
  }

  if (pane !== $('#wpane', wsEl)) return; // render replaced mid-flight
  $('#inv-q', pane).oninput = (e) => { pane.dataset.q = e.target.value; renderPane('inventory'); };
  $('#inv-status', pane).onchange = (e) => { pane.dataset.status = e.target.value; renderPane('inventory'); };
  $('#inv-sort', pane).onchange = (e) => { pane.dataset.sort = e.target.value; renderPane('inventory'); };
  $('#inv-add', pane).onclick = () => showRegisterForm(pane);

  pane.querySelectorAll('.inv-detail').forEach(b => b.onclick = () => showItemDetail(pane, b.dataset.id));
}

function showRegisterForm(pane) {
  const box = $('#inv-form-box', pane);
  const types = ['Polo shirt', 'Shirt', 'Jacket', 'Jumper', 'PE tee', 'Trousers', 'Skirt'];
  const sizes = ['5-6', '7-8', '8-9', '9-10', '10-11', '11-12', '13-14'];
  const conditions = ['excellent', 'good', 'fair', 'damaged', 'poor'];
  const logos = ['none', 'sewn_badge', 'printed', 'woven'];
  const nextCode = 'KH-' + (1000 + (window.__khaytCount = (window.__khaytCount || 1000) + 1));
  box.innerHTML = `
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.6rem 0 .8rem">Register a uniform</h3>
    <form class="grid" id="reg-form">
      <input name="item_code" placeholder="Item code" value="${nextCode}" required>
      <select name="garment_type">${types.map(t => `<option>${t}</option>`).join('')}</select>
      <select name="size">${sizes.map(s => `<option>${s}</option>`).join('')}</select>
      <select name="condition">${conditions.map(c => `<option>${c}</option>`).join('')}</select>
      <input name="colour" placeholder="Colour" value="navy">
      <select name="logo_type">${logos.map(l => `<option value="${l}">${l.replace(/_/g, ' ')}</option>`).join('')}</select>
      <input name="possible_owner_class" placeholder="Name label class (optional, e.g. 5B)">
      <input name="storage_location" placeholder="Storage location">
      <button class="btn" type="submit">Register & start 30-day hold</button>
    </form>`;
  $('#reg-form', box).onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const item = await tools.add_uniform(Object.fromEntries(f.entries()));
      toast(`${item.item_code} registered. Agent will check for owner matches.`);
      renderPane('inventory');
      runAgent().then(() => { if (wsEl) renderPane(wsEl.querySelector('#wnav button[aria-current=true]').dataset.pane); });
    } catch (err) { toast('Registration failed: ' + err.message, true); }
  };
}

async function showItemDetail(pane, id) {
  const u = await db.uniforms.get(id);
  const box = $('#inv-detail-box', pane);
  const hist = (u.action_history || []).map(h => `<li>${new Date(h.at).toLocaleString('en-GB')} — ${h.what}</li>`).join('');
  box.innerHTML = `
    <div class="apv" style="margin-top:1rem">
      <h4>${u.item_code} — ${u.garment_type}</h4>
      <p>Size ${u.size} · ${u.condition} · ${u.colour} · logo: ${u.logo_type.replace(/_/g, ' ')} · status: ${STATUS_LABEL[u.status] || u.status}</p>
      ${u.possible_owner_class ? `<p>Possible owner class: <b>${u.possible_owner_class}</b></p>` : ''}
      ${u.proposed_route ? `<p>Proposed route: <b>${u.proposed_route.replace(/_/g, ' ')}</b> — ${u.route_reason || ''}</p>` : ''}
      <details><summary>Action history</summary><ul style="margin:.5rem 0 0;font-size:.88rem">${hist || '<li>No history</li>'}</ul></details>
      <div class="acts">
        ${u.status === 'awaiting_owner' ? '<button class="btn sm" id="d-claim">Mark claimed / returned</button>' : ''}
        ${u.status === 'unclaimed' ? '<button class="btn sm" id="d-route">Evaluate route</button>' : ''}
        <button class="btn sm ghost" id="d-close">Close</button>
      </div>
    </div>`;
  $('#d-close', box).onclick = () => { box.innerHTML = ''; };
  const claim = $('#d-claim', box);
  if (claim) claim.onclick = async () => {
    await tools.change_uniform_status(id, 'returned');
    await logActivity('inventory', `${u.item_code} returned to owner`, 'Staff confirmed handback.');
    toast(`${u.item_code} marked as returned`); renderPane('inventory');
  };
  const route = $('#d-route', box);
  if (route) route.onclick = async () => {
    const r = evaluateNextLifecycleRoute(u);
    await tools.create_routing_proposal(id, r.route, r.reason, r.preparation);
    await logActivity('routing', `Route proposed for ${u.item_code}`, `${r.reason} Staff approval requested.`, 'warning');
    toast(`Route proposed: ${r.route.replace(/_/g, ' ')}. See Approvals.`);
    renderPane('inventory');
  };
}

async function paneApprovals(pane) {
  const approvals = await db.approvals.list();
  const pending = approvals.filter(a => a.status === 'pending');
  const decided = approvals.filter(a => a.status !== 'pending').slice(0, 6);
  const badge = $('#apv-badge', wsEl);
  badge.hidden = pending.length === 0; badge.textContent = pending.length;

  pane.innerHTML = `
    <h2>Pending approvals</h2>
    <p class="sub">The agent prepares; staff decide. Nothing is released, sold, donated or sent without approval here.</p>
    ${pending.map(a => {
      const d = a.detail || {};
      return `<div class="apv" data-id="${a.id}">
      <h4>${a.title}</h4>
      <p><b>What the agent wants to do:</b> ${a.reason || ''}</p>
      <p><b>Items involved:</b> ${d.item_code || (d.report ? d.report.lines.map(l => l.item_code).join(', ') : (d.uniform_id ? 'One item' : '—'))}</p>
      ${d.preparation ? `<p><b>Preparation:</b> ${d.preparation.join(', ')}</p>` : ''}
      ${d.draft_message ? `<details open><summary>Draft message (nothing sent yet)</summary><pre>${d.draft_message.replace(/</g, '&lt;')}</pre></details>` : ''}
      ${d.email ? `<details><summary>Charity email draft (nothing sent yet)</summary><pre>${d.email.replace(/</g, '&lt;')}</pre></details>` : ''}
      <p><b>If approved:</b> ${ifApprovedText(a)}</p>
      <div class="acts">
        <button class="btn sm apv-approve" data-id="${a.id}">Approve</button>
        <button class="btn sm ghost apv-reject" data-id="${a.id}">Reject</button>
      </div></div>`;
    }).join('') || '<p class="sub">No approvals waiting.</p>'}
    ${decided.length ? `<h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.6rem 0 .8rem">Recently decided</h3>${decided.map(a => `
      <div class="apv"><h4>${a.title}</h4><p><span class="pill" style="--c:${a.status === 'approved' ? '#3F6B4F' : '#B5482F'}">${a.status}</span> by ${a.decided_by || '—'} at ${a.decided_at ? new Date(a.decided_at).toLocaleString('en-GB') : '—'}</p></div>`).join('')}` : ''}`;

  pane.querySelectorAll('.apv-approve').forEach(b => b.onclick = () => decide(b.dataset.id, 'approve'));
  pane.querySelectorAll('.apv-reject').forEach(b => b.onclick = () => decide(b.dataset.id, 'reject'));

  async function decide(id, decision) {
    try {
      const res = await decideApproval(id, decision, 'Demo staff');
      toast(decision === 'approve' ? 'Approved. Inventory updated.' : 'Rejected. No action taken.');
      renderPane('approvals');
    } catch (e) { toast(e.message, true); }
  }
}

function ifApprovedText(a) {
  switch (a.action_type) {
    case 'owner_notification': return 'The owner match is confirmed and the notification draft is handed to staff to send. The item stays held for collection.';
    case 'family_match': return 'The item is released to the requesting family, the request closes and inventory is updated.';
    case 'route_item': return `The item moves to "Approved route" and preparation begins (${(a.detail.preparation || []).join(', ')}).`;
    case 'charity_handover': return 'The handover is recorded as completed and every item is marked donated in inventory.';
    default: return 'The action is recorded.';
  }
}

async function paneRequests(pane) {
  const reqs = await db.requests.list();
  pane.innerHTML = `
    <h2>Family requests</h2>
    <p class="sub">When a request is submitted the agent checks available inventory and proposes matches. Requests with no stock stay open and keep being monitored.</p>
    <div class="ov"><table><thead><tr><th>Ref</th><th>Garment</th><th>Size</th><th>Qty</th><th>Status</th><th>Submitted</th></tr></thead>
    <tbody>${reqs.map(r => `<tr><td>${r.reference}</td><td>${r.garment_type}</td><td>${r.size}</td><td>${r.quantity}</td>
      <td><span class="pill" style="--c:${r.status === 'open' ? '#D9A441' : '#3F6B4F'}">${r.status}</span></td>
      <td>${new Date(r.date_submitted).toLocaleDateString('en-GB')}</td></tr>`).join('')}</tbody></table></div>
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.6rem 0 .8rem">New request</h3>
    <form class="grid" id="req-form">
      <select name="garment_type">${['Polo shirt', 'Shirt', 'Jacket', 'Jumper', 'PE tee', 'Trousers', 'Skirt'].map(t => `<option>${t}</option>`).join('')}</select>
      <select name="size">${['5-6', '7-8', '8-9', '9-10', '10-11', '11-12', '13-14'].map(s => `<option>${s}</option>`).join('')}</select>
      <input name="quantity" type="number" min="1" value="1" style="max-width:90px">
      <button class="btn" type="submit">Submit request</button>
    </form>`;
  $('#req-form', pane).onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const ref = 'FR-' + String(reqs.length + 1).padStart(3, '0') + '-' + Math.floor(Math.random() * 90 + 10);
    try {
      await db.requests.insert({ reference: ref, garment_type: f.get('garment_type'), size: f.get('size'), quantity: +f.get('quantity') });
      toast(`Request ${ref} submitted. Agent is checking stock…`);
      runAgent().then(() => { if (wsEl) renderPane(wsEl.querySelector('#wnav button[aria-current=true]').dataset.pane); });
      renderPane('requests');
    } catch (err) { toast('Failed: ' + err.message, true); }
  };
}

async function paneTasks(pane) {
  const tasks = await db.tasks.list();
  pane.innerHTML = `
    <h2>Agent tasks</h2>
    <p class="sub">Operational tasks created by the agent or by staff.</p>
    <div>${tasks.map(t => `
      <div class="task"><div style="flex:1"><b>${t.title}</b><small>${t.detail || ''} · ${t.source === 'agent' ? 'created by agent' : 'created by staff'}</small></div>
      ${t.status === 'open' ? `<button class="btn sm ghost task-done" data-id="${t.id}">Mark done</button>` : '<span class="done-lab">Done</span>'}</div>`).join('') || '<p class="sub">No tasks yet.</p>'}</div>
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.6rem 0 .8rem">New task</h3>
    <form class="grid" id="task-form">
      <input name="title" placeholder="Task title" required style="grid-column:1/-1">
      <input name="detail" placeholder="Details (optional)" style="grid-column:1/-1">
      <button class="btn" type="submit" style="justify-self:start">Add task</button>
    </form>`;
  pane.querySelectorAll('.task-done').forEach(b => b.onclick = async () => {
    await db.tasks.update(b.dataset.id, { status: 'done', completed_at: new Date().toISOString() });
    renderPane('tasks');
  });
  $('#task-form', pane).onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await db.tasks.insert({ title: f.get('title'), detail: f.get('detail') || null, source: 'staff' });
    renderPane('tasks');
  };
}

async function paneForecast(pane) {
  const [forecast, shortages, patterns, recs, impact] = await Promise.all([
    tools.forecast_size_demand(), tools.identify_stock_shortages(), tools.analyse_lost_item_patterns(),
    tools.recommend_prevention_actions(), tools.calculate_reuse_impact(),
  ]);
  pane.innerHTML = `
    <h2>Forecast & impact</h2>
    <p class="sub">${forecast.note}</p>
    <div class="cards">
      <div class="card"><span>Returned</span><b>${impact.returned}</b></div>
      <div class="card"><span>Reused / resold</span><b>${impact.reused + impact.resale}</b></div>
      <div class="card"><span>Donated</span><b>${impact.donated}</b></div>
      <div class="card"><span>Recycled</span><b>${impact.recycled}</b></div>
      <div class="card"><span>Family savings</span><b>Dh ${impact.familySavingsAed.toLocaleString('en')}</b></div>
      <div class="card"><span>Weight diverted</span><b>${impact.kgDiverted} kg</b></div>
      <div class="card"><span>Water avoided (est.)</span><b>${impact.waterLitres.lo.toLocaleString('en')}–${impact.waterLitres.hi.toLocaleString('en')} L</b></div>
      <div class="card"><span>Template drafts</span><b>${getAiUsageCount().count}</b></div>
    </div>
    <p class="sub">Water estimate method: ${impact.waterLitres.method}. Only completed actions are counted.</p>
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.4rem 0 .6rem">Shortages</h3>
    ${shortages.length ? shortages.map(s => `<p>• Size <b>${s.size}</b>: ${s.requested} requested, ${s.available} available (short by ${s.shortage}).</p>`).join('') : '<p class="sub">No shortages right now.</p>'}
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.4rem 0 .6rem">Recommendations</h3>
    ${recs.map(r => `<p>• ${r}</p>`).join('') || '<p class="sub">Not enough history yet.</p>'}
    <p class="sub">${patterns.note}</p>`;
}

async function paneLog(pane) {
  const log = await db.log.list(60);
  const live = getEvents();
  pane.innerHTML = `
    <h2>Activity log</h2>
    <p class="sub">Chronological record of what the agent actually did. Every entry comes from a real tool call or database operation — expand one to see exactly what was checked and why.</p>
    <div class="feed" id="live-feed">${live.map(renderLiveEvent).join('') || '<p class="sub">No live activity yet this session — ask the agent to do a task.</p>'}</div>
    <h3 style="font:700 1.2rem Fraunces,Georgia,serif;margin:1.6rem 0 .8rem">Previous runs (database)</h3>
    <div class="feed">${log.map(f => `
      <div class="fi ${f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warn' : 'ok'}">
        <small class="t">${new Date(f.created_at).toLocaleString('en-GB')} — ${f.category}</small>
        <b>${f.title}</b><small>${f.detail || ''}</small>
      </div>`).join('') || '<p class="sub">Nothing logged yet.</p>'}</div>`;

  pane.querySelectorAll('.live-ev').forEach((d) => {
    d.querySelector('summary').onclick = null; // native toggle
  });
}

function renderLiveEvent(ev) {
  const statusColor = ev.status === 'error' ? '#B5482F' : ev.status === 'warning' ? '#D9A441' : '#3F6B4F';
  const detail = ev.result ? (ev.result.summary || (ev.result.error ? 'Error: ' + ev.result.error : '')) : '';
  return `<details class="fi live-ev" style="border-left-color:${statusColor}">
    <summary style="list-style:none;cursor:pointer;display:block">
      <small class="t">${new Date(ev.at).toLocaleTimeString('en-GB')} — ${ev.op.replace(/_/g, ' ')}</small>
      <b>${ev.title}</b><small>${ev.detail}</small>
      ${ev.recordIds.length ? `<small>Records: ${ev.recordIds.join(', ')}</small>` : ''}
    </summary>
    ${detail ? `<pre>${detail.replace(/</g, '&lt;')}</pre>` : '<pre>No structured result recorded.</pre>'}
  </details>`;
}

/* ---------------- chat pane ---------------- */

async function paneChat(pane) {
  pane.innerHTML = `
    <div class="chead"><div><h2>Ask the agent</h2>
    <p class="sub">Speak naturally — it runs the real tools, shows its work, and asks you to approve anything that releases an item.</p>
    <p class="sub" id="model-line" hidden>AI engine: <b>connecting…</b></p></div>
    <button class="newchat" id="newchat" type="button">New conversation</button></div>
    <div class="chat"><div class="clog" id="clog"></div>
    <form class="cform" id="cform"><input id="cin" placeholder="Try: Find uniforms unclaimed for 30 school days" autocomplete="off"><button class="btn" type="submit">Send</button></form></div>`;
  const clog = $('#clog', pane);
  const form = $('#cform', pane);
  const input = $('#cin', pane);

  function inlineMd(s) {
    const esc = s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    return esc.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/`([^`\n]+)`/g, '<code>$1</code>');
  }

  function addMsg(text, who, opts) {
    const d = document.createElement('div');
    d.className = 'msg ' + who;
    if (who === 'agent') {
      // the model replies in lightweight markdown; render it safely (no HTML from the model)
      text.split(/\n+/).forEach(par => {
        if (!par.trim()) return;
        const isList = /^[*•-] /.test(par.trim());
        let host = d;
        if (isList) {
          let ul = d.querySelector('ul:last-of-type');
          if (!ul) { ul = document.createElement('ul'); d.appendChild(ul); }
          host = ul;
          const li = document.createElement('li');
          li.innerHTML = inlineMd(par.trim().slice(2));
          host.appendChild(li);
          return;
        }
        const p = document.createElement('p');
        p.innerHTML = inlineMd(par);
        d.appendChild(p);
      });
    } else {
      d.textContent = text;
    }
    const o = opts || {};
    if (o.cards && o.cards.length) {
      const wrap = document.createElement('div');
      wrap.className = 'ucards';
      o.cards.forEach(c => {
        const card = document.createElement('div');
        card.className = 'ucard';
        const b = document.createElement('b'); b.textContent = c.title; card.appendChild(b);
        if (c.subtitle) { const s = document.createElement('small'); s.textContent = c.subtitle; card.appendChild(s); }
        if (c.meta) { const m = document.createElement('em'); m.textContent = c.meta; card.appendChild(m); }
        wrap.appendChild(card);
      });
      d.appendChild(wrap);
    }
    if (o.actions && o.actions.length) {
      const acts = document.createElement('div');
      acts.className = 'uacts';
      o.actions.forEach(a => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn sm';
        btn.textContent = 'Approve: ' + a.title;
        btn.onclick = async () => {
          btn.disabled = true; btn.textContent = 'Approving…';
          try {
            const res = await decideApproval(a.approvalId, 'approve', 'Chat staff');
            btn.textContent = 'Approved ✓';
            addMsg('Approved. Inventory and records are updated — see the Approvals panel for the record.', 'agent');
          } catch (err) { btn.textContent = 'Failed — try again'; btn.disabled = false; }
        };
        acts.appendChild(btn);
      });
      d.appendChild(acts);
    }
    if (o.toolsUsed && o.toolsUsed.length) {
      const tu = document.createElement('div');
      tu.className = 'tu';
      tu.textContent = 'Tools used: ' + o.toolsUsed.join(', ');
      d.appendChild(tu);
    }
    clog.appendChild(d);
    clog.scrollTop = clog.scrollHeight;
    return d;
  }

  function setBusy(busy) {
    form.classList.toggle('busy', busy);
    input.placeholder = busy ? 'The agent is working — one moment…' : input.placeholder;
    if (busy) cursor.setWorking(true); else cursor.setWorking(false);
  }

  /* Task card: built from real tool events of the current run. */
  function addTaskCard(taskTitle) {
    const card = document.createElement('div');
    card.className = 'task-card';
    card.innerHTML = `<div class="tc-head"><b>Task</b><span class="tc-title"></span><span class="tc-status">In progress</span></div><ul class="tc-steps"></ul><div class="tc-result" hidden></div><div class="tc-acts"></div>`;
    card.querySelector('.tc-title').textContent = taskTitle;
    clog.appendChild(card);
    clog.scrollTop = clog.scrollHeight;
    return card;
  }
  function taskCardStep(card, text) {
    const li = document.createElement('li');
    li.textContent = text;
    card.querySelector('.tc-steps').appendChild(li);
    clog.scrollTop = clog.scrollHeight;
  }
  function taskCardFinish(card, ok, resultText, toolEvents) {
    const st = card.querySelector('.tc-status');
    st.textContent = ok ? 'Completed' : 'Failed';
    st.classList.add(ok ? 'ok' : 'bad');
    const res = card.querySelector('.tc-result');
    res.hidden = false;
    res.textContent = resultText;
    const acts = card.querySelector('.tc-acts');
    const itemCodes = new Set();
    (toolEvents || []).forEach(te => { if (te.args && te.args.item_code) itemCodes.add(te.args.item_code); });
    if (itemCodes.size) {
      const b = document.createElement('button');
      b.className = 'btn sm ghost';
      b.textContent = 'View affected uniforms';
      b.onclick = () => switchPane('inventory');
      acts.appendChild(b);
    }
    if ((toolEvents || []).some(te => ['create_routing_proposal', 'prepare_charity_handover'].includes(te.name))) {
      const b2 = document.createElement('button');
      b2.className = 'btn sm ghost';
      b2.textContent = 'Review proposals';
      b2.onclick = () => switchPane('approvals');
      acts.appendChild(b2);
    }
    const b3 = document.createElement('button');
    b3.className = 'btn sm ghost';
    b3.textContent = 'View activity log';
    b3.onclick = () => switchPane('log');
    acts.appendChild(b3);
    clog.scrollTop = clog.scrollHeight;
  }

  function activityLine(text) {
    let line = clog.querySelector('.act-line');
    if (!line) {
      const d = document.createElement('div');
      d.className = 'msg agent';
      const s = document.createElement('span');
      s.className = 'act-line';
      d.appendChild(s);
      clog.appendChild(d);
      line = s;
    }
    line.textContent = text;
    clog.scrollTop = clog.scrollHeight;
  }

  function endActivityLine(finalText) {
    const holder = clog.querySelector('.act-line');
    if (holder) {
      const d = holder.closest('.msg');
      d.remove();
    }
    if (finalText) addMsg(finalText, 'agent');
  }

  addMsg("Hello. I'm the Khayt agent. Tell me what you need in your own words — I'll show you each step as I work, and I'll ask before anything leaves the school. Try: \"Find uniforms unclaimed for 30 school days\".", 'agent');

  // Re-show the stored conversation for this session so closing and reopening
  // the workspace (or refreshing) does not lose the thread.
  (async () => {
    const history = await loadChatHistory();
    if (!history.length) return;
    const greeting = clog.querySelector('.msg');
    if (greeting) greeting.remove();
    for (const m of history) addMsg(m.content || '', m.role === 'user' ? 'staff' : 'agent');
  })();

  $('#newchat', pane).onclick = () => {
    resetChatContext();
    clog.innerHTML = '';
    addMsg("New conversation started. What would you like me to do?", 'agent');
  };

  const modelLine = $('#model-line', pane);
  function showModel(model) {
    if (!modelLine || !model) return;
    modelLine.hidden = false;
    modelLine.querySelector('b').textContent = `connected — ${model} (server-side)`;
  }
  function showModelUnavailable() {
    if (!modelLine) return;
    modelLine.hidden = false;
    modelLine.querySelector('b').textContent = 'not connected — no AI API key configured on the server';
  }

  $('#cform', pane).onsubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    addMsg(text, 'staff');
    setBusy(true);
    activityLine('Understanding your request…');
    const card = addTaskCard(text);
    const timer = setTimeout(() => activityLine('Still working — checking records and applying rules…'), 4000);
    try {
      const result = await runVisibleTask(handleStaffMessage, text, {
        activityLine,
        setBusy,
        onStatus: (s) => { const st = $('#ws-status', wsEl); if (st) st.textContent = s; },
        onToolStart: (name, args, label) => { taskCardStep(card, label.replace(/…$/, '')); },
      });
      clearTimeout(timer);
      endActivityLine();
      if (result.unavailable) {
        showModelUnavailable();
        taskCardFinish(card, false, result.reply[0], result.toolEvents || []);
      } else {
        showModel(result.model);
        taskCardFinish(card, true, result.reply[0], result.toolEvents || []);
        result.reply.forEach(r => addMsg(r, 'agent', { cards: result.cards, actions: result.actions, toolsUsed: result.toolsUsed }));
      }
    } catch (err) {
      clearTimeout(timer);
      endActivityLine('Sorry, that failed: ' + err.message + '. Nothing was changed unless a tool confirmed it.');
      taskCardFinish(card, false, 'Failed: ' + err.message, []);
    } finally {
      setBusy(false);
      cursor.hideCursor();
      input.focus();
    }
  };
}

/* boot: scheduled daily run while app is open */
import { scheduleDailyRun } from './agent.js';
scheduleDailyRun();
