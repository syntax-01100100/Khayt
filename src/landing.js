import { siteConfig } from './siteConfig.js';
import { db, supabaseReady } from './db.js';

function embedUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.hostname.includes('youtube.com')) {
      const v = u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.split('/').filter(Boolean).pop();
      if (v) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}`;
    }
    if (u.hostname.includes('youtu.be')) {
      const v = u.pathname.split('/').filter(Boolean)[0];
      if (v) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}`;
    }
    if (u.hostname.includes('vimeo.com')) {
      const v = u.pathname.split('/').filter(Boolean).pop();
      if (v) return `https://player.vimeo.com/video/${encodeURIComponent(v)}`;
    }
  } catch (_) { /* not a parseable URL — the raw value is used as-is */ }
  return null;
}

function wireConfigSections() {
  const video = document.getElementById('see-it-work');
  if (video && siteConfig.videoUrl) {
    video.hidden = false;
    const wrap = document.getElementById('k-video-wrap');
    const src = embedUrl(siteConfig.videoUrl);
    const iframe = document.createElement('iframe');
    if (src) {
      iframe.src = src;
    } else {
      iframe.src = siteConfig.videoUrl;
    }
    iframe.title = 'Khayt agent walkthrough video';
    iframe.loading = 'lazy';
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.style.cssText = 'width:100%;height:100%;min-height:420px;border:0;display:block';
    iframe.dataset.agentVideo = src ? 'embed' : 'link';
    wrap.appendChild(iframe);
  }

  const deck = document.getElementById('pitch-deck');
  if (deck && siteConfig.deckUrl) {
    deck.hidden = false;
    const link = document.getElementById('k-deck-link');
    link.href = siteConfig.deckUrl;
  }

  const team = document.getElementById('team');
  if (team && Array.isArray(siteConfig.team) && siteConfig.team.length) {
    team.hidden = false;
    const grid = document.getElementById('k-team');
    siteConfig.team.forEach((m) => {
      const card = document.createElement('div');
      card.style.cssText = 'border:1px solid var(--line);border-radius:14px;padding:1.1rem;background:var(--card)';
      const photo = m.photo
        ? `<img src="${m.photo}" alt="" style="width:72px;height:72px;border-radius:50%;object-fit:cover;margin-bottom:.6rem">`
        : '';
      card.innerHTML = `${photo}<b style="font:700 1.15rem Fraunces,Georgia,serif;display:block"></b><span class="mut" style="font-size:.9rem"></span>`;
      card.querySelector('b').textContent = m.name || '';
      card.querySelector('span').textContent = m.role || '';
      grid.appendChild(card);
    });
  }
}

/* Landing "Pilot results": read from the real database, count completed actions only.
   Honest zeros when nothing is recorded; "No pilot data yet" when storage is unavailable. */
async function loadImpact() {
  const box = document.getElementById('pilot-impact');
  if (!box) return;
  const set = (html) => { box.innerHTML = html; };

  if (!supabaseReady) {
    set('<span>No pilot data yet — the database is not connected in this demo</span>');
    return;
  }
  try {
    const uniforms = await db.uniforms.list();
    if (!Array.isArray(uniforms)) throw new Error('Unexpected response from storage');
    const done = uniforms.filter(u => u && u.status === 'approved_route' || u && u.status === 'completed');
    const byRoute = {};
    done.forEach(u => { const r = u.proposed_route || 'unspecified'; byRoute[r] = (byRoute[r] || 0) + 1; });
    const total = done.length;
    if (!total) {
      set('<span>No pilot data yet — 0 items routed so far</span>');
      return;
    }
    const parts = Object.entries(byRoute).map(([r, n]) => `<span>${n} ${String(r).replace(/_/g, ' ')}</span>`);
    set(`<span>${total} items routed (completed actions, live from the database)</span>${parts.join('')}`);
  } catch (err) {
    set(`<span>Could not load pilot data: ${String(err && err.message || err)}</span>`);
  }
}

export function initLanding() {
  wireConfigSections();
  loadImpact();
}
