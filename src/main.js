import { openWorkspace } from './workspace.js';

function bind() {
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
  // floating button (mobile-friendly always-visible access)
  if (!document.getElementById('khayt-fab')) {
    const b = document.createElement('button');
    b.id = 'khayt-fab';
    b.textContent = 'Open Khayt agent';
    b.style.cssText = 'position:fixed;right:1.1rem;bottom:1.1rem;z-index:890;background:#B5482F;color:#fff;border:0;border-radius:999px;padding:.85rem 1.3rem;font:700 .95rem system-ui;cursor:pointer;box-shadow:0 16px 34px -12px rgba(0,0,0,.5)';
    b.addEventListener('click', openWorkspace);
    document.body.appendChild(b);
  }
}
bind();
