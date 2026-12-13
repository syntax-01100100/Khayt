/* Khayt agent cursor: a visible in-app pointer that reflects REAL agent
   operations. It never invents movement: workspace code calls moveTo(el),
   highlight(el), think/setLabel etc. in response to genuine tool activity.
   Reduced-motion users get a static, non-animated indicator. */

const RM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let el = null;
let labelEl = null;
let trailHost = null;
let pos = { x: window.innerWidth / 2, y: window.innerHeight * 0.3 };
let raf = null;
let trailTimer = null;
let visible = false;

const TRAIL_MAX = 8;
const trailDots = [];

function injectStyles() {
  if (document.getElementById('khayt-cursor-styles')) return;
  const s = document.createElement('style');
  s.id = 'khayt-cursor-styles';
  s.textContent = `
  #khayt-cursor{position:fixed;left:0;top:0;z-index:1200;pointer-events:none;will-change:transform;
    opacity:0;transition:opacity .3s}
  #khayt-cursor.on{opacity:1}
  #khayt-cursor .k-inner{position:relative;display:grid;place-items:center;width:44px;height:44px}
  #khayt-cursor .k-ring{position:absolute;inset:0;border-radius:50%;border:2px solid var(--acc,#B5482F);opacity:.55}
  #khayt-cursor.working .k-ring{animation:kc-pulse 1.4s ease-out infinite}
  #khayt-cursor .k-core{width:30px;height:30px;border-radius:50%;background:var(--fg,#1F2A44);color:var(--bg,#F6F1E7);
    display:grid;place-items:center;box-shadow:0 6px 16px -4px rgba(0,0,0,.45);transform:translate(-40%,-40%)}
  #khayt-cursor .k-core svg{width:19px;height:19px;display:block}
  #khayt-cursor.working .k-core{background:var(--acc,#B5482F)}
  #khayt-cursor .k-label{position:absolute;left:52px;top:50%;transform:translateY(-50%);white-space:nowrap;
    background:var(--fg,#1F2A44);color:var(--bg,#F6F1E7);font:600 .74rem/1.3 system-ui,sans-serif;
    padding:.32rem .6rem;border-radius:8px;box-shadow:0 8px 18px -6px rgba(0,0,0,.4);max-width:270px;
    overflow:hidden;text-overflow:ellipsis}
  #khayt-cursor .k-label:empty{display:none}
  .khayt-cursor-trail{position:fixed;width:7px;height:7px;border-radius:50%;background:var(--acc,#B5482F);
    opacity:.5;pointer-events:none;z-index:1199;transition:opacity .5s,transform .5s}
  #khayt-highlight{position:fixed;z-index:760;pointer-events:none;border:2px solid var(--acc,#B5482F);
    border-radius:12px;opacity:0;transition:opacity .35s,all .45s cubic-bezier(.4,0,.2,1);
    box-shadow:0 0 0 4px rgba(181,72,47,.12)}
  #khayt-highlight.on{opacity:1}
  @keyframes kc-pulse{0%{transform:scale(.92);opacity:.9}70%{transform:scale(1.28);opacity:0}100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){
    #khayt-cursor.working .k-ring{animation:none}
    .khayt-cursor-trail{display:none}
  }`;
  document.head.appendChild(s);
}

function ensure() {
  if (el) return;
  injectStyles();
  el = document.createElement('div');
  el.id = 'khayt-cursor';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="k-inner">
    <span class="k-ring"></span>
    <span class="k-core"><svg viewBox="0 0 48 48"><use href="#kmark"/></svg></span>
    <span class="k-label"></span>
  </div>`;
  document.body.appendChild(el);

  const hl = document.createElement('div');
  hl.id = 'khayt-highlight';
  hl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(hl);

  labelEl = el.querySelector('.k-label');
  trailHost = document.body;
  position();

  if (!RM) {
    // cursor glides towards its target via rAF; direct jumps only on first show
    const step = () => {
      raf = requestAnimationFrame(step);
    };
    step();
  }
}

function position() {
  if (!el) return;
  el.style.transform = `translate(${pos.x - 22}px, ${pos.y - 22}px)`;
}

function dropTrail() {
  if (RM || !visible) return;
  const d = document.createElement('span');
  d.className = 'khayt-cursor-trail';
  d.style.left = `${pos.x - 3.5}px`;
  d.style.top = `${pos.y - 3.5}px`;
  trailHost.appendChild(d);
  trailDots.push(d);
  if (trailDots.length > TRAIL_MAX) {
    const old = trailDots.shift();
    old.style.opacity = '0';
    setTimeout(() => old.remove(), 520);
  }
}

let lastTrail = 0;
function maybeTrail(now) {
  if (now - lastTrail > 45) { lastTrail = now; dropTrail(); }
}

function centerOf(target) {
  const r = target.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: r };
}

function glideTo(x, y, fast) {
  ensure();
  const from = { ...pos };
  const dist = Math.hypot(x - from.x, y - from.y);
  const duration = RM ? 0 : Math.min(1100, Math.max(420, dist * 2.2)) * (fast ? 0.6 : 1);
  if (!duration) { pos = { x, y }; position(); return Promise.resolve(); }
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      pos = { x: from.x + (x - from.x) * ease, y: from.y + (y - from.y) * ease };
      position();
      maybeTrail(t);
      if (p < 1) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
}

/* ---------------- public API (called by real agent operations) ---------------- */

export function showCursor(label) {
  ensure();
  visible = true;
  el.classList.add('on');
  setLabel(label || 'Working');
}

export async function moveTo(target, label, fast) {
  ensure();
  if (!visible) showCursor(label);
  if (label) setLabel(label);
  const c = centerOf(target);
  await glideTo(c.x, c.y, fast);
}

export function setLabel(text) {
  if (!el || !labelEl) return;
  labelEl.textContent = text || '';
}

export function setWorking(on) {
  if (el) el.classList.toggle('working', !!on);
}

export function hideCursor() {
  visible = false;
  if (el) { el.classList.remove('on'); setWorking(false); setLabel(''); }
  clearHighlight();
  trailDots.splice(0).forEach(d => d.remove());
}

export function highlight(target) {
  const hl = document.getElementById('khayt-highlight');
  if (!hl) return;
  if (!target) { hl.classList.remove('on'); return; }
  const r = target.getBoundingClientRect();
  hl.style.left = `${r.left - 6}px`;
  hl.style.top = `${r.top - 6}px`;
  hl.style.width = `${r.width + 12}px`;
  hl.style.height = `${r.height + 12}px`;
  hl.classList.add('on');
}

export function clearHighlight() {
  highlight(null);
}

/* Move to an element, highlight it, and briefly label it. Used for real
   retrieval events: the element exists because the pane actually rendered it. */
export async function inspect(target, label, holdMs) {
  ensure();
  if (label) setLabel(label);
  if (target) {
    await moveTo(target, label);
    highlight(target);
  }
  setWorking(true);
  const wait = RM ? 150 : (holdMs || 700);
  await new Promise(r => setTimeout(r, wait));
  setWorking(false);
  clearHighlight();
}

export async function glideStep(target, label) {
  if (label) setLabel(label);
  if (target) {
    const c = centerOf(target);
    await glideTo(c.x, c.y);
    if (label) dropTrail();
  }
}
