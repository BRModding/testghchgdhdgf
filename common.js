// bands (GitHub Pages edition) — shared code. No server: pages come from pages.json,
// files are GitHub Release assets, and download counts come from the GitHub API.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const fmtBytes = (b) => {
  if (!b && b !== 0) return '';
  if (b < 1024) return b + ' B';
  const u = ['KB', 'MB', 'GB']; let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return b.toFixed(b < 10 ? 1 : 0) + ' ' + u[i];
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const THEMES = ['ink', 'midnight', 'neon', 'paper'];
const NAME_RE = /^[a-z0-9_.-]{2,24}$/i;

function safeUrl(u) {
  u = String(u || '').trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  try { const p = new URL(u); return ['http:', 'https:', 'mailto:'].includes(p.protocol) ? p.href : ''; } catch { return ''; }
}
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#ff7a45');
const pageUrl = (name) => BASE + encodeURIComponent(name);

// ---- data ----
let _site, _pages;
async function getSite() {
  if (!_site) _site = await fetch(BASE + 'site.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
  _site.name ||= 'bands';
  return _site;
}
async function getPages() {
  if (!_pages) {
    const raw = await fetch(BASE + 'pages.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()).catch(() => []);
    _pages = (Array.isArray(raw) ? raw : []).filter((p) => p && NAME_RE.test(p.name || ''));
  }
  return _pages;
}

// roles set by the site owner in pages.json, e.g. "roles": ["owner", "vip"]
const ROLES = { owner: '👑 Owner', admin: '🛡️ Admin', vip: '💎 VIP', mod: '🔧 Mod', verified: '✓ Verified' };
function roleList(p) {
  const r = (Array.isArray(p.roles) ? p.roles : []).map((x) => String(x).toLowerCase()).filter((x) => x);
  if (p.plus && !r.includes('plus')) r.push('plus');
  return r;
}
function roleBadges(p) {
  const r = roleList(p); if (!r.length) return '';
  return `<div class="badges">${r.map((x) => `<span class="badge role-${esc(x.replace(/[^a-z0-9-]/g, ''))}">${esc(ROLES[x] || (x === 'plus' ? 'Plus' : x))}</span>`).join('')}</div>`;
}
const roleTags = (p) => roleList(p).map((x) => ` <span class="plus role-${esc(x.replace(/[^a-z0-9-]/g, ''))}">${esc(x === 'plus' ? 'PLUS' : x.toUpperCase())}</span>`).join('');

// GitHub release assets: /owner/repo/releases/download/<tag>/<file> or /releases/latest/download/<file>
const releaseCache = new Map();
function parseRelease(url) {
  try {
    const u = new URL(url);
    if (u.hostname !== 'github.com') return null;
    let m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/);
    if (m) return { repo: `${m[1]}/${m[2]}`, tag: decodeURIComponent(m[3]), asset: decodeURIComponent(m[4]) };
    m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/releases\/latest\/download\/([^/]+)$/);
    if (m) return { repo: `${m[1]}/${m[2]}`, tag: null, asset: decodeURIComponent(m[3]) };
  } catch {}
  return null;
}
async function assetInfo(url) {
  const r = parseRelease(url); if (!r) return null;
  const key = r.repo + '@' + (r.tag ?? 'latest');
  if (!releaseCache.has(key)) {
    const api = `https://api.github.com/repos/${r.repo}/releases/` + (r.tag ? 'tags/' + encodeURIComponent(r.tag) : 'latest');
    releaseCache.set(key, fetch(api).then((x) => (x.ok ? x.json() : null)).catch(() => null));
  }
  const rel = await releaseCache.get(key);
  const a = rel?.assets?.find((x) => x.name === r.asset);
  return a ? { size: a.size, downloads: a.download_count } : null;
}

// ---- profile rendering (used by the public page and the editor preview) ----
function linkIcon(url) {
  let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch {}
  for (const [k, v] of [['discord', 'discord'], ['youtu', 'youtube'], ['tiktok', 'tiktok'], ['github', 'github'],
    ['twitter', 'x'], ['x.com', 'x'], ['twitch', 'twitch'], ['instagram', 'instagram'], ['patreon', 'patreon'],
    ['ko-fi', 'kofi'], ['paypal', 'paypal']]) if (h.includes(k)) return v;
  return 'link';
}
function renderProfile(p, { preview = false } = {}) {
  const name = p.display || p.name || 'yourname';
  const avatar = safeUrl(p.avatar);
  const links = (p.links || []).map((l) => ({ title: l.title, url: safeUrl(l.url) })).filter((l) => l.url);
  const files = (p.files || []).map((f) => ({ ...f, url: safeUrl(f.url) })).filter((f) => f.url);
  const gate = p.unlock && safeUrl(p.unlock.url);

  const fileHtml = files.map((f, i) => {
    const fname = f.name || decodeURIComponent(f.url.split('/').pop());
    const extOf = (n) => { const m = String(n).match(/\.([a-z0-9]{1,4})$/i); return m ? m[1].toUpperCase() : ''; };
    const ext = extOf(decodeURIComponent(f.url.split(/[?#]/)[0].split('/').pop())) || extOf(fname) || 'FILE';
    return `<div class="pf-file">
      <span class="ext">${esc(ext)}</span>
      <div class="pf-file-meta"><b>${esc(fname)}</b><small data-asset="${i}">${esc(f.size || '')}</small></div>
      <button class="btn-ghost copy" data-copy="${esc(f.url)}" title="Copy link">⧉</button>
      <a class="btn-sm" href="${esc(f.url)}" rel="noopener">Download</a></div>`;
  }).join('');
  const linkHtml = links.map((l) => `<a class="pf-link" href="${esc(l.url)}" target="_blank" rel="noopener nofollow">
      <span class="ico ico-${linkIcon(l.url)}"></span><span class="pf-link-title">${esc(l.title || l.url.replace(/^https?:\/\//, ''))}</span><span class="arrow">↗</span></a>`).join('');
  const body = fileHtml || linkHtml
    ? `${fileHtml ? `<section class="pf-section"><h2>Files</h2>${fileHtml}</section>` : ''}${linkHtml ? `<section class="pf-section"><h2>Links</h2>${linkHtml}</section>` : ''}`
    : '<p class="pf-empty">Nothing here yet.</p>';

  return `<header class="pf-head">
    ${avatar ? `<img class="pf-avatar" src="${esc(avatar)}" alt="" data-fallback="${esc(p.emoji || name[0].toUpperCase())}">` : `<div class="pf-avatar pf-avatar--txt">${esc(p.emoji || name[0].toUpperCase())}</div>`}
    <h1>${esc(name)}</h1><p class="pf-handle">@${esc(p.name || 'yourname')}</p>
    ${p.bio ? `<p class="pf-bio">${esc(p.bio)}</p>` : ''}
    ${roleBadges(p)}
    <p class="pf-views" data-total hidden><span class="dot"></span><span></span></p>
  </header>
  ${gate && !preview ? `<div class="gate" id="gate"><p>🔒 Visit the link below to unlock this page.</p>
    <a class="btn" id="gate-btn" href="${esc(gate)}" target="_blank" rel="noopener">${esc(p.unlock.label || 'Visit to unlock')}</a>
    <small id="gate-wait" hidden>Unlocking…</small></div><div id="gated" hidden>${body}</div>` : body}`;
}
// fill in sizes + live download counts from GitHub
async function hydrateFiles(root, p) {
  const files = (p.files || []).map((f) => ({ ...f, url: safeUrl(f.url) })).filter((f) => f.url);
  let total = 0, any = false;
  await Promise.all(files.map(async (f, i) => {
    const info = await assetInfo(f.url); const el = root.querySelector(`[data-asset="${i}"]`);
    if (!info || !el) return;
    any = true; total += info.downloads;
    el.textContent = `${fmtBytes(info.size)} · ${fmt(info.downloads)} downloads`;
  }));
  const t = root.querySelector('[data-total]');
  if (t && any) { t.hidden = false; t.lastElementChild.textContent = `${fmt(total)} downloads`; }
  return total;
}
function applyTheme(el, p) {
  THEMES.forEach((t) => el.classList.remove('theme-' + t));
  el.classList.add('theme-' + (THEMES.includes(p.theme) ? p.theme : 'ink'));
  el.style.setProperty('--accent', safeColor(p.accent));
}

function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.append(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2000);
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  try { await navigator.clipboard.writeText(new URL(b.dataset.copy, location.href).href); toast('Link copied'); } catch { toast('Couldn’t copy'); }
});

// broken avatar photo → fall back to the emoji / initial
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG') return;
  if (img.dataset.fallback !== undefined) {
    const d = document.createElement('div'); d.className = 'pf-avatar pf-avatar--txt'; d.textContent = img.dataset.fallback; img.replaceWith(d);
  } else if (img.parentElement?.classList.contains('mini')) img.remove();
}, true);

// site name, footer year, discord link
getSite().then((s) => {
  $$('[data-site]').forEach((e) => (e.textContent = s.name));
  $$('[data-discord]').forEach((e) => { if (s.discord) e.href = s.discord; else e.remove(); });
  $$('[data-repo]').forEach((e) => { if (s.repo) e.href = 'https://github.com/' + s.repo; });
  const yr = $('#yr'); if (yr) yr.textContent = new Date().getFullYear();
});
