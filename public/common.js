// shared helpers for every page
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const fmtBytes = (b) => {
  if (b < 1024) return b + ' B';
  const u = ['KB', 'MB', 'GB']; let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return b.toFixed(b < 10 ? 1 : 0) + ' ' + u[i];
};
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  const opts = { method, headers: { 'X-Requested-With': 'bands', ...headers }, credentials: 'same-origin' };
  if (raw !== undefined) opts.body = raw;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `Request failed (${r.status})`), { status: r.status });
  return data;
}

function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.append(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
}

function miniAvatar(u) {
  return u.hasAvatar
    ? `<span class="mini"><img src="/a/${encodeURIComponent(u.username)}" alt="" loading="lazy"></span>`
    : `<span class="mini">${escapeHtml(u.emoji || (u.display || u.username)[0].toUpperCase())}</span>`;
}

function renderBoard(el, rows, offset = 0) {
  if (!rows.length) { el.innerHTML = '<div class="empty">No pages yet — be the first.</div>'; return; }
  el.innerHTML = rows.map((u, i) => `
    <a href="/${encodeURIComponent(u.username)}">
      <span class="rank">#${i + 1 + offset}</span>${miniAvatar(u)}
      <span><b>${escapeHtml(u.display || u.username)}</b>${u.premium ? ' <span class="plus">PLUS</span>' : ''}<br>
      <small class="muted mono">@${escapeHtml(u.username)}</small></span>
      <span class="v">${fmt(u.views)} views</span>
    </a>`).join('');
}

// nav: show "Dashboard" when logged in
(async () => {
  const yr = $('#yr'); if (yr) yr.textContent = new Date().getFullYear();
  const a = $('#nav-auth'); if (!a) return;
  try { await api('/api/me'); a.textContent = 'Dashboard'; a.href = '/dashboard'; a.className = 'btn-sm'; } catch {}
})();
