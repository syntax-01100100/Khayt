# Project memory

## Product intent & audience

- **Khayt** — agentic school uniform lifecycle system (registration → 30-school-day holding → routing: return / resale / repair / charity / recycle) by Syntax 01100100, StackBlitz (Vite, vanilla `src/main.js`).
- Users: school staff managing lost-and-found uniforms and family uniform requests. Agent is an "intelligent operations manager": inspects real data, runs tools, creates tasks, prepares proposals, queues approvals — not a chatbot.
- Core flow: register uniforms → agent matches owners/family requests → monitors 30-school-day deadlines → proposes routing → staff approve → impact tracked from completed actions only.
- Privacy-conscious: no individual child profiles or unnecessary personal data; human approval before irreversible actions.
- Strong user expectation: agent must actually complete requested tasks, never stall; the agent's work must also be **visible** — user wants to see the cursor move and act during tasks.

## Brand personality & voice

- Honest and transparent: no fake sends, fake AI, or simulated operations; errors surface the true upstream reason verbatim; no green success indicators before an operation actually succeeds.
- Professional operations-tool tone; distinguish verified facts from labelled estimates; drafts are not sends, proposals are not completions.

## Visual design & UX direction

- Preserve existing Khayt visual identity, typography, palette, layouts, 3D uniform rack, carousel, impact charts; chat feels native. Landing entries "Open Khayt agent" / "Use agent now".
- **Agent presence**: animated Khayt-thread cursor glides to the workspace panel each real tool call reads from, pulses while working, labels actions; never fakes navigation. Status in top bar: Understanding → Planning → Retrieving → Completed/Failed.
- **Theatrical-but-truthful cursor journeys**: for section-targeting tools the cursor glides to the section's nav button ("Going to Inventory"), pauses, opens it, then sweeps into the panel. After a tool returns real rows, the cursor walks record-by-record across actual on-screen rows ("Inspecting KH-1003"), up to 4 records per call. Thread-trail dropping dots. SSE `tool` events carry retrieved `rows` to the frontend cursor runner; cursor only tours real returned records — failures show honestly. Reduced-motion users get a calm, non-travelling indicator.
- Live structured tool events stream from server; expandable activity timeline (session events with record IDs + real results, DB log beneath); task cards fill in as agent works, with deep-link buttons.
- Chat UX: clear user-vs-Khayt distinction, input locked while working, contextual in-thread Approve buttons, Enter-to-send, "New conversation" clears thread+context, conversation history rehydrates on reopen, AI engine indicator in chat.
- Impact dashboard: returned/reused/repaired/donated/recycled counters, family savings, textile weight diverted, water as labelled estimate with visible method. Counters must be honest — the "AI calls" card was relabelled "Template drafts" since it counted non-AI drafts; the real AI engine is shown separately in chat.
- **Animations must always work** (repeated explicit priority): all libraries (Three.js, GSAP, Supabase client) bundled locally — zero CDN/external loads; self-contained CSS/JS motion; respect reduced-motion; polished and restrained.
- **Panel-render race safety**: stale panel renders stop binding quietly; failed panels show a Retry button; visual glitches never block agent work.

## Decisions, constraints & rationale

- **Real server-side LLM tool-calling agent** (no canned replies/simulated engine, no hidden fallback). AI autonomously chains among **19+ real tools**, reads actual DB results before answering; structured tool events returned to frontend including retrieved rows for cursor choreography.
- **Chat LLM: Gemini primary (user key, server-side only), OpenAI backup (unfunded).** Google's OpenAI-compatible endpoint. Key storage: server-side only; edge function reads key from env var with private-table fallback via service role. Both `GEMINI_API_KEY` and `OPENAI_API_KEY` confirmed set as edge function secrets.
- **Failover fix**: when Gemini fails and OpenAI backup also fails, the error names each engine and its actual reason (Gemini free-tier 429/quota previously masked as an OpenAI billing error). OpenAI activates only if credits are added (no code change needed).
- **Agent can execute approvals**: real approval tool reuses staff approval logic (route → approved_route, handover → completed), records staff member + timestamp, updates inventory, logs to activity. Ambiguous matches → agent lists candidates and asks. Safety model: person in chat is the staff authorisation; physical handovers still need human confirmation. AI has no tool to release items, confirm owners, or send externally.
- **Chat persistence (recently finished)**: new private `chat_messages` table migration; edge function persists conversation history (model remembers earlier turns) and serves a history endpoint so the workspace rehydrates previous conversations on reopen/refresh; "New conversation" still clears thread+context. Reply events now carry pending-approval `actions` (in-thread Approve buttons) and item `cards`, wired to the same approval logic as the Approvals panel.
- Architecture: LLM interprets and coordinates; deterministic functions handle inventory queries, matching, school-day math, routing eligibility, impact. Event-driven triggers (new uniform → owner check; new request → match; day 30 → routing proposal; deadline → reminder draft); duplicate-proposal avoidance required; scheduled daily run remains a stub — manual "Run Agent" with honest limitation statement.
- Selective AI: deterministic rules for matching/deadlines/forecasts; AI for OCR, unstructured notes, drafting, explanations. Server-side keys only. MongoDB Voyage AI key (embeddings-only) not wired (no-fake-AI rule).
- Persistence: Supabase preferred (RLS tables); degrades to persistent local demo mode via adapter; changes must survive refresh. Calendar entry deletion was hardened against storage misconfiguration (previously crashed).
- Dead code cleanup: duplicated cursor routine removed (no behavior change).
- Demo data seeded and labelled: 8 uniforms across stages, 3 open family requests (+ FR-89367 from testing), 10-day calendar, holding/charity settings.
- Testing habit: build must pass; test logic isolated with stubbed network/db when sandbox blocks live calls; live free-text checks; manual verification of bundled animations.

## Open questions & assumptions

- Gemini key is free-tier; quota/rate-limit failures can recur — user may need a paid key or funded OpenAI backup. OpenAI key still unfunded.
- FR-89367 (test-created, real data): user hasn't said keep or delete.
- No staff authentication — shared demo data; per-user conversation isolation unaddressed.
- No messaging provider — drafts only; no background job execution — scheduled run is a stub.
- Supabase not fully configured (persistent local demo mode).
- Unresolved: adopt Voyage/MongoDB embeddings for semantic matching of fuzzy family requests to stock.
- Pending user live test: enhanced cursor journeys (e.g. "find all unclaimed uniforms" should visibly travel and inspect rows) and end-to-end chat-history rehydration (send a message, close/reopen workspace, verify restore).
- Full acceptance walkthrough (unclaimed-uniforms task → family-request matching → charity handover with staff confirmation) still to be demonstrated against the labelled demo records.