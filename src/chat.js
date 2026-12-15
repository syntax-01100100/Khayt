/* Thin client for the Khayt conversational agent.
   All understanding, reasoning and tool selection happen server-side in the
   agent-chat edge function, powered by Gemini with structured
   tool calling against the live database. This file contains no intent
   matching, no keywords and no canned replies: it opens the event stream,
   forwards live activity lines to the UI, and renders the model's reply.
   If the LLM is not configured, the honest server message is shown as-is. */

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/agent-chat`;

export function resetChatContext() {
  // A new conversation gets a fresh session id, so the model's memory starts clean.
  try { sessionStorage.removeItem('khayt-chat-session'); } catch { /* private mode */ }
}

function sessionId() {
  try {
    let id = sessionStorage.getItem('khayt-chat-session');
    if (!id) { id = 'chat-' + crypto.randomUUID(); sessionStorage.setItem('khayt-chat-session', id); }
    return id;
  } catch { return 'chat-' + crypto.randomUUID(); }
}

export async function loadChatHistory() {
  const sid = sessionId();
  try {
    const res = await fetch(`${FN_URL}?sessionId=${encodeURIComponent(sid)}`, {
      headers: {
        Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      },
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => null);
    return body && Array.isArray(body.messages) ? body.messages : [];
  } catch {
    return []; // history is a convenience; a failed load shows a fresh chat
  }
}

export async function handleStaffMessage(text, onActivity, uiHooks) {
  const say = typeof onActivity === 'function' ? onActivity : () => {};
  const hooks = uiHooks || {};
  const toolEvents = []; // structured {name, args, summary, error} for the visible run

  const res = await fetch(FN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({ message: text, sessionId: sessionId() }),
  });

  if (!res.ok && res.headers.get('Content-Type')?.includes('application/json')) {
    const body = await res.json().catch(() => null);
    if (body && body.available === false && body.error) {
      if (hooks.showModelUnavailable) hooks.showModelUnavailable();
      return { reply: [body.error], toolsUsed: [], unavailable: true };
    }
    if (body && body.error) throw new Error(body.error);
  }
  if (!res.ok || !res.body) throw new Error(`The agent service returned an error (${res.status}).`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const line = chunk.split('\n').find(l => l.startsWith('data: '));
      if (!line) continue;
      let evt;
      try { evt = JSON.parse(line.slice(6)); } catch { continue; }
      if (evt.type === 'activity') {
        if (evt.tool && hooks.onToolStart) await hooks.onToolStart(evt.tool, evt.args || {}, evt.text);
        say(evt.text);
      } else if (evt.type === 'tool') {
        toolEvents.push(evt);
        if (hooks.onToolDone) await hooks.onToolDone(evt.name, evt.args || {}, evt.summary, evt.error, evt.rows || []);
      } else if (evt.type === 'meta' && hooks.showModel) hooks.showModel(evt.model);
      else if (evt.type === 'reply') reply = evt;
      else if (evt.type === 'error') throw new Error(evt.message);
    }
  }

  if (!reply) throw new Error('The agent service closed the stream without a reply.');

  return {
    reply: [reply.text],
    cards: reply.cards || [],
    toolsUsed: reply.toolsUsed || [],
    toolEvents,
    model: reply.model,
  };
}
