# Project memory

## Product intent & audience

- "Run Khayt" — a landing page project created on StackBlitz by Syntax 01100100.
- Content suggests a fashion/apparel brand theme (uniform rack imagery, demo landing sections) targeting site visitors/customers; exact audience intent not yet confirmed.

## Brand personality & voice

- Not yet established from available context.

## Visual design & UX direction

- Landing page includes a loader animation, a 3D uniform rack element, and multiple demo sections.
- Implemented as a single self-contained `index.html`: all styles and scripts are inline; animation libraries loaded from public CDNs.

## Decisions, constraints & rationale

- `index.html` must remain untouched; preview support was added purely via surrounding scaffolding.
- Added `package.json` and a minimal `vite.config.js` (Vite dev/preview server) to fix "could not read package.json" errors; dependencies installed and build verified.

## Open questions & assumptions

- Whether the demo content (uniform rack, sections) reflects final brand direction or is placeholder.
- No `.bolt/prompt` exists yet, so no global user instructions are recorded.
- Longer-term build setup (staying single-file vs. splitting assets) is undecided.
