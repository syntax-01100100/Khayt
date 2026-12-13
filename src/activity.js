/* Live agent activity timeline. Every event is created by a real operation
   (a tool call, a record change, a verification read) — nothing is simulated.
   Events carry operation name, explanation, timestamp, status, record ids and
   the structured args/result so staff can inspect exactly what happened. */

const listeners = new Set();
let events = [];

export function onActivity(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(ev) {
  events.unshift(ev);
  if (events.length > 200) events.pop();
  listeners.forEach((fn) => { try { fn(ev); } catch { /* listener error must not break the run */ } });
}

export function beginTask(title) {
  const task = { id: 'task-' + Date.now(), title, status: 'in_progress', events: [] };
  emit({ kind: 'task', task });
  return task;
}

export function completeTask(task, summary) {
  task.status = 'completed';
  task.summary = summary || null;
  emit({ kind: 'task', task });
}

export function failTask(task, reason) {
  task.status = 'failed';
  task.summary = reason || null;
  emit({ kind: 'task', task });
}

/* Record one real operation. status: ok | warning | error | working */
export function record(op, { title, detail, status, recordIds, args, result, task } = {}) {
  const ev = {
    id: 'ev-' + Date.now() + '-' + Math.floor(Math.random() * 1e4),
    op,
    title: title || op,
    detail: detail || '',
    status: status || 'ok',
    recordIds: recordIds || [],
    args: args ?? null,
    result: result != null ? result : null,
    at: new Date().toISOString(),
    task: task ? task.id : null,
  };
  emit(ev);
  return ev;
}

export function getEvents() {
  return events;
}

export function clearEvents() {
  events = [];
  emit({ kind: 'cleared' });
}
