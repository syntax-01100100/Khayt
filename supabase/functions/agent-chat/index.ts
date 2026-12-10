/* agent-chat: optional LLM understanding upgrade for the Khayt chat.
   If an AI provider key is configured as a secret (OPENAI_API_KEY or
   ANTHROPIC_API_KEY), the message is classified by a real model into a strict
   intent JSON. If no key is set, the function reports { available: false } and
   the frontend silently uses its local deterministic understanding engine. */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const SYSTEM = `You classify school uniform office messages into ONE intent and extract fields.
Reply with ONLY a JSON object, no prose.
Allowed intents: route_of, prepare_proposal, why, approve, reject, register, family_request,
return_item, item_details, owner_match, draft_messages, unclaimed, deadline, counts, forecast,
search, fulfilment, briefing, impact, charity, log, ai_usage, run_agent, thanks, greeting, unknown.
Fields (omit if absent): item_code (e.g. "KH-1042"), size (e.g. "11-12"), garment_type
(one of Polo shirt, Shirt, Jacket, Jumper, PE tee, Trousers, Skirt), condition, colour,
owner_class (e.g. "5B"), quantity (number), route (charity|family_resale|repair|recycling), all (boolean).
Conversation context is provided so "which of these"/"those" resolve correctly.
If the message does not fit any intent, use "unknown".`;

function pickProviderKey() {
  const openai = Deno.env.get('OPENAI_API_KEY');
  const anthropic = Deno.env.get('ANTHROPIC_API_KEY');
  if (openai) return { name: 'openai', key: openai };
  if (anthropic) return { name: 'anthropic', key: anthropic };
  return null;
}

async function classifyOpenAI(key, message, contextSummary) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `Context: ${contextSummary || 'none'}\nMessage: ${message}` },
      ],
      temperature: 0,
      max_tokens: 200,
      response_format: { type: 'json_object' },
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const data = await res.json();
  return JSON.parse(data.choices[0].message.content);
}

async function classifyAnthropic(key, message, contextSummary) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-3-5-haiku-20241022',
      max_tokens: 200,
      system: SYSTEM,
      messages: [{ role: 'user', content: `Context: ${contextSummary || 'none'}\nMessage: ${message}` }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}`);
  const data = await res.json();
  const text = data.content[0].text.trim();
  return JSON.parse(text);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  try {
    if (req.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'POST only' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const { message, context } = await req.json();
    if (!message || typeof message !== 'string') {
      return new Response(JSON.stringify({ error: 'message required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const provider = pickProviderKey();
    if (!provider) {
      return new Response(JSON.stringify({ available: false, reason: 'no AI key configured' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const parsed = provider.name === 'openai'
      ? await classifyOpenAI(provider.key, message, context)
      : await classifyAnthropic(provider.key, message, context);
    if (!parsed || typeof parsed.intent !== 'string') {
      return new Response(JSON.stringify({ available: false, reason: 'unparseable model reply' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ available: true, intent: parsed.intent, fields: parsed.fields || {} }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ available: false, error: String(err.message || err) }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
