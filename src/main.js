import { openWorkspace } from './workspace.js';
import { initLanding } from './landing.js';

initLanding();

const RM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* One stylesheet for both entry points: hover lift, pulse halo, entrance. */
function injectStyles() {
  if (document.getElementById('khayt-agent-styles')) return;
  const s = document.createElement('style');
  s.id = 'khayt-agent-styles';
  s.textContent = `
  .khayt-agent-fab{position:fixed;right:1.1rem;bottom:1.1rem;z-index:890;display:flex;align-items:center;gap:.6rem;
    background:linear-gradient(135deg,#C9563A,#B5482F 60%,#9E3C27);color:#fff;border:0;border-radius:999px;
    padding:.95rem 1.45rem .95rem 1.15rem;font:700 1rem system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    cursor:pointer;box-shadow:0 18px 38px -12px rgba(181,72,47,.65),0 4px 10px rgba(0,0,0,.18);
    transition:transform .25s cubic-bezier(.3,1.4,.5,1),box-shadow .25s,background .25s;
    transform:translateY(0)}
  .khayt-agent-fab:hover{transform:translateY(-3px) scale(1.03);
    box-shadow:0 24px 46px -12px rgba(181,72,47,.8),0 6px 14px rgba(0,0,0,.22);background:linear-gradient(135deg,#D4603F,#C0502F 60%,#A8442B)}
  .khayt-agent-fab:active{transform:translateY(-1px) scale(.98)}
  .khayt-agent-fab:focus-visible{outline:3px solid #D9A441;outline-offset:3px}
  .khayt-agent-fab .fab-ic{width:1.7rem;height:1.7rem;flex:none;display:block;border-radius:50%;
    background:rgba(255,255,255,.16);padding:.22rem;box-sizing:border-box}
  .khayt-agent-fab .fab-ic svg{width:100%;height:100%;display:block}
  .khayt-agent-fab .fab-dot{position:absolute;top:-2px;right:-2px;width:.85rem;height:.85rem;border-radius:50%;
    background:#3F6B4F;border:2px solid var(--bg,#F6F1E7)}
  .khayt-agent-fab .fab-dot::after{content:"";position:absolute;inset:-2px;border-radius:50%;
    border:2px solid #3F6B4F;animation:khayt-ping 2.2s ease-out infinite}
  @keyframes khayt-ping{0%{transform:scale(.6);opacity:.9}70%{transform:scale(1.9);opacity:0}100%{opacity:0}}
  .khayt-agent-fab.entered{animation:khayt-fab-in .7s cubic-bezier(.3,1.4,.5,1) both}
  @keyframes khayt-fab-in{from{opacity:0;transform:translateY(1.4rem) scale(.9)}to{opacity:1;transform:none}}
  .khayt-nav-cta{display:inline-flex;align-items:center;gap:.5rem;font:700 .95rem system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    background:var(--acc);color:var(--onacc);border:0;border-radius:999px;padding:.6rem 1.2rem;cursor:pointer;
    box-shadow:0 10px 20px -10px rgba(181,72,47,.8);transition:transform .2s,box-shadow .2s}
  .khayt-nav-cta:hover{transform:translateY(-2px);box-shadow:0 14px 26px -10px rgba(181,72,47,.9)}
  .khayt-nav-cta:focus-visible{outline:3px solid var(--acc);outline-offset:3px}
  .khayt-nav-cta .fab-ic{width:1.35rem;height:1.35rem;border-radius:50%;background:rgba(255,255,255,.16);padding:.14rem;box-sizing:border-box}
  .khayt-nav-cta .fab-ic svg{width:100%;height:100%;display:block}
  @media (max-width:640px){.khayt-agent-fab{padding:.85rem 1.15rem .85rem .95rem;font-size:.9rem}
    .khayt-nav-cta span{display:none}.khayt-nav-cta{padding:.55rem .7rem}}
  @media (prefers-reduced-motion:reduce){.khayt-agent-fab,.khayt-nav-cta{transition:none;animation:none}
    .khayt-agent-fab .fab-dot::after{animation:none}}
  `;
  document.head.appendChild(s);
}

/* small thread mark, same mark as the site logo */
function iconSvg() {
  return '<svg viewBox="0 0 48 48" aria-hidden="true"><use href="#kmark"/></svg>';
}

function buildFab() {
  if (document.getElementById('khayt-fab')) return;
  const b = document.createElement('button');
  b.id = 'khayt-fab';
  b.className = 'khayt-agent-fab' + (RM ? '' : ' entered');
  b.type = 'button';
  b.setAttribute('aria-label', 'Open the Khayt agent workspace');
  b.innerHTML = `<span class="fab-ic">${iconSvg()}</span><span>Ask the agent</span><span class="fab-dot" aria-hidden="true"></span>`;
  b.addEventListener('click', openWorkspace);
  if (RM) b.style.animation = 'none';
  document.body.appendChild(b);
  if (!RM) requestAnimationFrame(() => requestAnimationFrame(() => b.classList.add('entered')));
}

function buildNavCta() {
  const nav = document.querySelector('header.nv nav');
  if (!nav || document.getElementById('khayt-nav-cta')) return;
  const b = document.createElement('button');
  b.id = 'khayt-nav-cta';
  b.className = 'khayt-nav-cta';
  b.type = 'button';
  b.innerHTML = `<span class="fab-ic">${iconSvg()}</span><span>Ask the agent</span>`;
  b.addEventListener('click', openWorkspace);
  nav.appendChild(b);
}

function bind() {
  injectStyles();
  buildFab();
  buildNavCta();
  const targets = [
    ...document.querySelectorAll('a[href="#live"]'),
    ...document.querySelectorAll('a[href="#pilot"]'),
  ];
  targets.forEach(a => {
    if (a.dataset.agentBound) return;
    a.dataset.agentBound = '1';
    a.addEventListener('click', (e) => {
      e.preventDefault();
      openWorkspace();
    });
  });
}
bind();
