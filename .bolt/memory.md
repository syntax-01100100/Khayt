# Project memory

## Product intent & audience

- **Khayt** — an agentic school uniform lifecycle system (registration → 30-school-day holding → routing: return / resale / repair / charity / recycle) built by Syntax 01100100 on StackBlitz (Vite, vanilla `src/main.js` architecture).
- Primary users: school staff managing lost-and-found uniforms and family uniform requests. The agent is an "intelligent operations manager" (not a chatbot): inspects real data, runs tools, creates tasks, prepares actions, queues approvals.
- Core flow: staff register uniforms → agent matches owners/family requests → monitors 30-school-day deadlines → proposes routing → staff approve → impact tracked from completed actions only.
- Privacy-conscious: no individual child profiles or unnecessary personal data; human approval before irreversible actions.
- Workspace chat is a **conversational operator**: free-text is the primary interaction (suggested prompts optional); must execute real tools against app data — never simulate.

## Brand personality & voice

- Honest and transparent: no fake sends, fake AI, or fake jobs; limitations stated explicitly (demo data, unavailable AI).
- Professional operations-tool tone; assistant replies summarize reasoning, tools used, outcomes plainly; distinguish verified facts from estimates.
- Fallback when misunderstanding must be honest and specific: state what wasn't grasped, attempt a stock check if a garment/size was mentioned, log the miss, ask for clearer wording — never repeat canned boilerplate.

## Visual design & UX direction

- Preserve existing Khayt visual identity, typography, palette, animations, layouts — chat feels native, not a generic widget. Preserve loader, thread animation, 3D uniform rack, carousel, impact charts; landing entry points "Open Khayt agent" / "Use agent now".
- Chat UX (implemented): clear user-vs-Khayt message distinction, live activity lines tied to real operations, input+send locked while working, compact result cards, contextual in-thread action buttons (e.g. Approve), Enter-to-send, "New conversation" clears thread+context, conversation history.
- Impact dashboard: returned/reused/repaired/donated/recycled counters, family savings, textile weight diverted, water as labelled estimate with visible method.
- **Animations must always work** (repeated explicit user priority): all libraries (Three.js, GSAP, Supabase client) are bundled locally — no CDN/external loads; embedded 3D logo demo iframe points at local copies; all other motion is self-contained CSS/JS.

## Decisions, constraints & rationale

- **Natural-language understanding replaced fixed question-matching** (user explicitly demanded this after repeated canned "I manage 8 uniform items" replies). Implemented: local intent engine with token/stem scoring, synonym expansion (blazer/coat → jacket, pants → trousers), typo tolerance incl. inside multi-word phrases, letter-swaps treated as one edit; intent **ordering matters** so capability questions ("how many reused" → impact, "what did you do today" → activity log, "blazer in stock" → inventory) each hit their real tool first; "approve all pending" not caught by list-approvals intent; context retained for coreference follow-ups; asks follow-up when info missing (e.g. size before registering); "what can you do?" capability listing.
- Optional real AI: server edge function (OpenAI/Anthropic) only when API key configured; otherwise silent fallback to local engine, reported honestly. Sandbox "Failed to fetch" is expected.
- No external CDN dependencies at all (animation + db libs) — CDN loads silently failed on network hiccups, root cause of recurring "animations stopped" and agent failures; load order guaranteed before dependent code.
- Persistence: Supabase preferred (RLS tables for uniforms, requests, matches, tasks, approvals, activity, calendar, routing); degrades to persistent local demo mode via adapter. Changes must survive refresh.
- Demo data seeded and labelled: 8 uniforms across stages, 3 open family requests, 10-day calendar, holding/charity settings.
- Selective AI: deterministic rules engine for inventory/deadlines/matching/forecasts/routing; AI only for OCR, unstructured notes, drafting, explanations. Server-side keys only.
- Tool layer: named real functions (`search_inventory`, `get_uniform_details`, `find_possible_owner_matches`, `match_uniform_to_family_request`, `calculate_school_days_remaining`, `get_items_approaching_deadline`, `get_unclaimed_items`, `evaluate_next_lifecycle_route`, `create_routing_proposal`, draft_* notifications, `forecast_size_demand`, `identify_stock_shortages`, `analyse_lost_item_patterns`, `calculate_reuse_impact`, `generate_handover_report`, `get_agent_activity_log`).
- Chat agent: context retains prior results for follow-ups; `resetChatContext` in workspace.js; input locking; in-chat approvals execute really and update inventory.
- Event-driven triggers (new uniform → matching; new request → inventory check; day 30 → routing proposal; deadline → reminder) plus scheduled daily run stub; no fake timers.
- Testing habit: run logic in isolation with stubbed network/db when sandbox blocks live calls; verify build passes; recommend live preview testing for free-text understanding.

## Open questions & assumptions

- No staff authentication — shared demo data; per-user conversation isolation unaddressed.
- No messaging provider — drafts only.
- No AI API key configured — local engine in use; provider choice (OpenAI vs Anthropic) undecided.
- No background job execution — scheduled-run integration is a stub.
- Supabase not yet configured (persistent local demo mode).
- New typo-tolerant understanding verified via build + stubbed-DB tests; live manual testing of varied phrasings in preview still recommended, as is manual verification of bundled animation libs (3D rack, counters, carousel, embedded logo demo).