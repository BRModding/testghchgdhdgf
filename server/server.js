// bands — a link-in-bio + file hosting app for modders.
// Zero dependencies: needs Node.js 22.13+ (uses the built-in node:sqlite).
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

// ---------- config ----------
const CFG = {
  port: Number(process.env.PORT || 3000),
  siteName: process.env.SITE_NAME || 'bands',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data')),
  freeQuota: Number(process.env.FREE_QUOTA_MB || 1024) * 1024 * 1024,
  premiumQuota: Number(process.env.PREMIUM_QUOTA_MB || 5120) * 1024 * 1024,
  maxFile: Number(process.env.MAX_FILE_MB || 500) * 1024 * 1024,
  freeLinks: 12,
  premiumLinks: 50,
  discordUrl: process.env.DISCORD_URL || '#',
  premiumUrl: process.env.PREMIUM_URL || 'https://ko-fi.com/brteam', // e.g. a Stripe/Ko-fi payment link
  plusPrice: process.env.PLUS_PRICE || '$5',
  secureCookies: process.env.SECURE_COOKIES === '1',
};
const PUBLIC = path.join(__dirname, 'public');
const FILES_DIR = path.join(CFG.dataDir, 'files');
const AVATAR_DIR = path.join(CFG.dataDir, 'avatars');
for (const d of [CFG.dataDir, FILES_DIR, AVATAR_DIR]) fs.mkdirSync(d, { recursive: true });

// ---------- database ----------
const db = new DatabaseSync(path.join(CFG.dataDir, 'bands.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL,
  display TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '',
  avatar_mime TEXT,
  accent TEXT NOT NULL DEFAULT '#ff7a45',
  theme TEXT NOT NULL DEFAULT 'ink',
  premium INTEGER NOT NULL DEFAULT 0,
  gate_on INTEGER NOT NULL DEFAULT 0,
  gate_url TEXT NOT NULL DEFAULT '',
  gate_label TEXT NOT NULL DEFAULT '',
  custom_css TEXT NOT NULL DEFAULT '',
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, url TEXT NOT NULL, pos INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, size INTEGER NOT NULL,
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS views (
  user_id INTEGER NOT NULL, viewer TEXT NOT NULL, day TEXT NOT NULL,
  PRIMARY KEY (user_id, viewer, day)
);
CREATE INDEX IF NOT EXISTS links_user ON links(user_id, pos);
CREATE INDEX IF NOT EXISTS files_user ON files(user_id);
`);
const q = (sql) => db.prepare(sql);

const RESERVED = new Set(('api a f login signup logout dashboard leaderboard pricing compare rules ' +
  'admin static assets public favicon.ico robots.txt index settings about help terms privacy discord www app')
  .split(' '));
const NAME_RE = /^[a-z0-9_.-]{2,24}$/i;
const THEMES = ['ink', 'midnight', 'neon', 'paper'];

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(body);
}
const json = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
const fail = (res, status, error) => json(res, status, { error });

function readJson(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [, saltHex, keyHex] = String(stored).split('$');
  if (!saltHex || !keyHex) return false;
  const key = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
}

const SESSION_DAYS = 30;
function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  q('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)')
    .run(token, userId, Date.now() + SESSION_DAYS * 864e5);
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}` +
    (CFG.secureCookies ? '; Secure' : ''));
}
function currentUser(req) {
  const sid = cookies(req).sid;
  if (!sid) return null;
  const row = q('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?')
    .get(sid, Date.now());
  return row || null;
}

function clientIp(req) {
  // Trust X-Forwarded-For only behind a proxy (Render/Railway/Fly all set it).
  const fwd = req.headers['x-forwarded-for'];
  return (fwd ? String(fwd).split(',')[0] : req.socket.remoteAddress || '').trim();
}

// tiny in-memory rate limiter
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const b = buckets.get(key) || { n: 0, reset: now + windowMs };
  if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
  b.n++; buckets.set(key, b);
  return b.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60e3).unref();
setInterval(() => { q('DELETE FROM sessions WHERE expires < ?').run(Date.now()); }, 3600e3).unref();

function cleanUrl(u) {
  u = String(u || '').trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  try {
    const p = new URL(u);
    if (!['http:', 'https:', 'mailto:'].includes(p.protocol)) return '';
    return p.href.slice(0, 2000);
  } catch { return ''; }
}
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const fmtBytes = (b) => {
  if (b < 1024) return b + ' B';
  const u = ['KB', 'MB', 'GB']; let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return b.toFixed(b < 10 ? 1 : 0) + ' ' + u[i];
};
const fmtNum = (n) => Number(n).toLocaleString('en-US');

function usage(userId) {
  return q('SELECT COALESCE(SUM(size), 0) AS used FROM files WHERE user_id = ?').get(userId).used;
}
const quotaFor = (u) => (u.premium ? CFG.premiumQuota : CFG.freeQuota);

function publicUser(u) {
  return {
    id: u.id, username: u.username, display: u.display, bio: u.bio, emoji: u.emoji,
    hasAvatar: !!u.avatar_mime, accent: u.accent, theme: u.theme, premium: !!u.premium,
    gate_on: !!u.gate_on, gate_url: u.gate_url, gate_label: u.gate_label,
    custom_css: u.custom_css, views: u.views, created_at: u.created_at,
  };
}
function badgesFor(u) {
  const b = [{ id: 'uid', label: `Member #${u.id}` }];
  if (u.id <= 100) b.push({ id: 'early', label: 'Early' });
  if (u.premium) b.push({ id: 'premium', label: 'Premium' });
  if (u.views >= 1000) b.push({ id: 'popular', label: '1k+ views' });
  return b;
}

// ---------- static files ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};
function serveStatic(res, rel) {
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return false;
  let st; try { st = fs.statSync(file); } catch { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(file);
  send(res, 200, fs.readFileSync(file), {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  return true;
}
function servePage(res, name) {
  const html = fs.readFileSync(path.join(PUBLIC, name), 'utf8')
    .replaceAll('{{SITE}}', esc(CFG.siteName))
    .replaceAll('{{DISCORD}}', esc(CFG.discordUrl));
  send(res, 200, html, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
}

// ---------- profile page (server-rendered) ----------
const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|embed|preview|discord|telegram|whatsapp|curl|wget|python|headless/i;

function countView(req, u, viewer) {
  if (viewer && viewer.id === u.id) return;                // owners don't count
  if (BOT_RE.test(req.headers['user-agent'] || '')) return; // bots + link unfurlers don't count
  const day = new Date().toISOString().slice(0, 10);
  const who = crypto.createHash('sha256').update(clientIp(req) + '|' + (req.headers['user-agent'] || '') + '|' + day)
    .digest('hex').slice(0, 32);                            // hashed, rotates daily — no raw IPs stored
  const r = q('INSERT OR IGNORE INTO views (user_id, viewer, day) VALUES (?, ?, ?)').run(u.id, who, day);
  if (r.changes) { q('UPDATE users SET views = views + 1 WHERE id = ?').run(u.id); u.views++; }
}

function linkIcon(url) {
  const h = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  const map = [['discord', 'discord'], ['youtu', 'youtube'], ['tiktok', 'tiktok'], ['github', 'github'],
    ['twitter', 'x'], ['x.com', 'x'], ['twitch', 'twitch'], ['instagram', 'instagram'], ['patreon', 'patreon'],
    ['ko-fi', 'kofi'], ['paypal', 'paypal']];
  for (const [k, v] of map) if (h.includes(k)) return v;
  return 'link';
}

function renderProfile(u, viewer) {
  const links = q('SELECT title, url FROM links WHERE user_id = ? ORDER BY pos').all(u.id);
  const files = q('SELECT id, name, size, downloads FROM files WHERE user_id = ? ORDER BY created_at DESC').all(u.id);
  const name = u.display || u.username;
  const avatar = u.avatar_mime
    ? `<img class="pf-avatar" src="/a/${esc(u.username)}?v=${u.id}" alt="">`
    : `<div class="pf-avatar pf-avatar--txt">${esc(u.emoji || name[0].toUpperCase())}</div>`;
  const gated = u.gate_on && u.gate_url;
  const css = u.premium && u.custom_css ? u.custom_css.replace(/<\/?style/gi, '') : '';

  const linkHtml = links.map((l) => `
      <a class="pf-link" href="${esc(l.url)}" target="_blank" rel="noopener nofollow ugc">
        <span class="ico ico-${linkIcon(l.url)}"></span><span class="pf-link-title">${esc(l.title)}</span><span class="arrow">↗</span>
      </a>`).join('');
  const fileHtml = files.map((f) => {
    const ext = (f.name.split('.').pop() || 'file').slice(0, 4).toUpperCase();
    return `
      <div class="pf-file">
        <span class="ext">${esc(ext)}</span>
        <div class="pf-file-meta"><b>${esc(f.name)}</b><small>${fmtBytes(f.size)} · ${fmtNum(f.downloads)} downloads</small></div>
        <button class="btn-ghost copy" data-copy="/f/${f.id}" title="Copy link">⧉</button>
        <a class="btn-sm" href="/f/${f.id}" download>Download</a>
      </div>`;
  }).join('');

  const body = (linkHtml || fileHtml)
    ? `${fileHtml ? `<section class="pf-section"><h2>Files</h2>${fileHtml}</section>` : ''}
       ${linkHtml ? `<section class="pf-section"><h2>Links</h2>${linkHtml}</section>` : ''}`
    : `<p class="pf-empty">Nothing here yet.</p>`;

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="theme-color" content="#0b0b0c">
<title>${esc(name)} · ${esc(CFG.siteName)}</title>
<meta property="og:title" content="${esc(name)} on ${esc(CFG.siteName)}">
<meta property="og:description" content="${esc(u.bio || `${files.length} files · ${links.length} links`)}">
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/style.css">
<style>:root{--accent:${/^#[0-9a-f]{6}$/i.test(u.accent) ? u.accent : '#ff7a45'}}</style>
${css ? `<style id="user-css">${css}</style>` : ''}
</head>
<body class="profile theme-${THEMES.includes(u.theme) ? u.theme : 'ink'}">
<main class="pf">
  <header class="pf-head">
    ${avatar}
    <h1>${esc(name)}</h1>
    <p class="pf-handle">@${esc(u.username)}</p>
    ${u.bio ? `<p class="pf-bio">${esc(u.bio)}</p>` : ''}
    <div class="badges">${badgesFor(u).map((b) => `<span class="badge badge-${b.id}">${esc(b.label)}</span>`).join('')}</div>
    <p class="pf-views"><span class="dot"></span>${fmtNum(u.views)} views</p>
  </header>
  ${gated ? `
  <div class="gate" id="gate">
    <p>🔒 Visit the link below to unlock this page.</p>
    <a class="btn" id="gate-btn" href="${esc(u.gate_url)}" target="_blank" rel="noopener">${esc(u.gate_label || 'Visit to unlock')}</a>
    <small id="gate-wait" hidden>Unlocking…</small>
  </div>
  <div class="gated" id="gated" hidden>${body}</div>` : body}
  <footer class="pf-foot">
    ${viewer && viewer.id === u.id ? '<a href="/dashboard">Edit page</a> · ' : ''}
    <a href="/">Get your own ${esc(CFG.siteName)} page</a>
  </footer>
</main>
<div class="toast" id="toast" hidden></div>
<script src="/profile.js" defer></script>
</body></html>`;
}

function notFound(res, msg = 'This page is unclaimed.') {
  const html = fs.readFileSync(path.join(PUBLIC, '404.html'), 'utf8')
    .replaceAll('{{SITE}}', esc(CFG.siteName)).replaceAll('{{MSG}}', esc(msg));
  send(res, 404, html, { 'Content-Type': MIME['.html'] });
}

// ---------- uploads ----------
function streamToFile(req, dest, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0; let aborted = false;
    const out = fs.createWriteStream(dest);
    const abort = (err) => {
      if (aborted) return; aborted = true;
      out.destroy(); fs.rm(dest, { force: true }, () => {}); req.resume(); reject(err);
    };
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) abort(Object.assign(new Error('File is larger than your remaining storage or the per-file limit.'), { status: 413 }));
    });
    req.on('error', abort);
    out.on('error', abort);
    out.on('finish', () => { if (!aborted) resolve(size); });
    req.pipe(out);
  });
}
function sniffImage(buf) {
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString() === 'GIF8') return 'image/gif';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

// ---------- API ----------
async function api(req, res, url, user) {
  const p = url.pathname; const m = req.method;

  // Basic CSRF defence: state-changing API calls must come from our own JS.
  if (m !== 'GET' && req.headers['x-requested-with'] !== 'bands') return fail(res, 403, 'Bad request origin');

  if (p === '/api/stats' && m === 'GET') {
    const s = q(`SELECT (SELECT COUNT(*) FROM users) AS creators, (SELECT COUNT(*) FROM files) AS files,
      (SELECT COALESCE(SUM(views),0) FROM users) AS views`).get();
    return json(res, 200, s);
  }
  if (p === '/api/config' && m === 'GET') {
    return json(res, 200, { siteName: CFG.siteName, freeQuota: CFG.freeQuota, premiumQuota: CFG.premiumQuota,
      freeLinks: CFG.freeLinks, premiumLinks: CFG.premiumLinks, premiumUrl: CFG.premiumUrl, plusPrice: CFG.plusPrice, discordUrl: CFG.discordUrl });
  }
  if (p === '/api/top' && m === 'GET') {
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 10));
    const rows = q(`SELECT id, username, display, emoji, avatar_mime, views, premium FROM users
      ORDER BY views DESC, id ASC LIMIT ?`).all(limit);
    return json(res, 200, rows.map((r) => ({ id: r.id, username: r.username, display: r.display, emoji: r.emoji,
      hasAvatar: !!r.avatar_mime, views: r.views, premium: !!r.premium })));
  }
  if (p.startsWith('/api/check/') && m === 'GET') {
    const name = decodeURIComponent(p.slice(11));
    if (!NAME_RE.test(name) || RESERVED.has(name.toLowerCase())) return json(res, 200, { available: false, reason: 'invalid' });
    const taken = q('SELECT 1 FROM users WHERE username = ?').get(name);
    return json(res, 200, { available: !taken, reason: taken ? 'taken' : null });
  }

  if (p === '/api/signup' && m === 'POST') {
    if (limited('signup:' + clientIp(req), 10, 3600e3)) return fail(res, 429, 'Too many sign-ups, try again later.');
    const { username = '', password = '' } = await readJson(req);
    if (!NAME_RE.test(username)) return fail(res, 400, 'Names are 2–24 characters: letters, numbers, . _ -');
    if (RESERVED.has(username.toLowerCase())) return fail(res, 400, 'That name is reserved.');
    if (String(password).length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
    if (q('SELECT 1 FROM users WHERE username = ?').get(username)) return fail(res, 409, 'That name is taken.');
    const r = q('INSERT INTO users (username, pass, display, created_at) VALUES (?, ?, ?, ?)')
      .run(username, hashPassword(String(password)), username, Date.now());
    createSession(res, Number(r.lastInsertRowid));
    return json(res, 201, { ok: true, username });
  }
  if (p === '/api/login' && m === 'POST') {
    if (limited('login:' + clientIp(req), 20, 15 * 60e3)) return fail(res, 429, 'Too many attempts, wait a few minutes.');
    const { username = '', password = '' } = await readJson(req);
    const u = q('SELECT id, username, pass FROM users WHERE username = ?').get(String(username));
    if (!u || !checkPassword(String(password), u.pass)) return fail(res, 401, 'Wrong name or password.');
    createSession(res, u.id);
    return json(res, 200, { ok: true, username: u.username });
  }
  if (p === '/api/logout' && m === 'POST') {
    const sid = cookies(req).sid;
    if (sid) q('DELETE FROM sessions WHERE token = ?').run(sid);
    res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return json(res, 200, { ok: true });
  }

  // ---- everything below needs a login ----
  if (!user) return fail(res, 401, 'Log in first.');

  if (p === '/api/me' && m === 'GET') {
    return json(res, 200, {
      user: publicUser(user), badges: badgesFor(user),
      links: q('SELECT title, url FROM links WHERE user_id = ? ORDER BY pos').all(user.id),
      files: q('SELECT id, name, size, downloads, created_at FROM files WHERE user_id = ? ORDER BY created_at DESC').all(user.id),
      usage: { used: usage(user.id), quota: quotaFor(user), maxLinks: user.premium ? CFG.premiumLinks : CFG.freeLinks },
    });
  }
  if (p === '/api/me' && m === 'PATCH') {
    const b = await readJson(req);
    const next = {
      display: b.display !== undefined ? clip(b.display, 40) : user.display,
      bio: b.bio !== undefined ? clip(b.bio, 280) : user.bio,
      emoji: b.emoji !== undefined ? clip(b.emoji, 8) : user.emoji,
      accent: /^#[0-9a-f]{6}$/i.test(b.accent || '') ? b.accent : user.accent,
      theme: THEMES.includes(b.theme) ? b.theme : user.theme,
      gate_on: b.gate_on !== undefined ? (b.gate_on ? 1 : 0) : user.gate_on,
      gate_url: b.gate_url !== undefined ? cleanUrl(b.gate_url) : user.gate_url,
      gate_label: b.gate_label !== undefined ? clip(b.gate_label, 40) : user.gate_label,
      custom_css: b.custom_css !== undefined ? (user.premium ? clip(b.custom_css, 20000) : user.custom_css) : user.custom_css,
    };
    q(`UPDATE users SET display=?, bio=?, emoji=?, accent=?, theme=?, gate_on=?, gate_url=?, gate_label=?, custom_css=?
       WHERE id = ?`).run(next.display, next.bio, next.emoji, next.accent, next.theme, next.gate_on,
      next.gate_url, next.gate_label, next.custom_css, user.id);
    return json(res, 200, { ok: true, premiumRequired: b.custom_css !== undefined && !user.premium });
  }
  if (p === '/api/links' && m === 'PUT') {
    const b = await readJson(req);
    const max = user.premium ? CFG.premiumLinks : CFG.freeLinks;
    if (!Array.isArray(b.links)) return fail(res, 400, 'links must be a list');
    const links = b.links.map((l) => ({ title: clip(l.title, 60), url: cleanUrl(l.url) })).filter((l) => l.url);
    if (links.length > max) return fail(res, 400, `Your plan allows ${max} links.`);
    db.exec('BEGIN');
    try {
      q('DELETE FROM links WHERE user_id = ?').run(user.id);
      const ins = q('INSERT INTO links (user_id, title, url, pos) VALUES (?, ?, ?, ?)');
      links.forEach((l, i) => ins.run(user.id, l.title || l.url.replace(/^https?:\/\//, ''), l.url, i));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return json(res, 200, { ok: true, links });
  }
  if (p === '/api/files' && m === 'PUT') {
    if (limited('upload:' + user.id, 60, 3600e3)) return fail(res, 429, 'Upload limit reached, try again later.');
    const name = clip(url.searchParams.get('name') || 'file', 120).replace(/[\\/\0\r\n"]/g, '_');
    const remaining = quotaFor(user) - usage(user.id);
    const declared = Number(req.headers['content-length'] || 0);
    const max = Math.min(remaining, CFG.maxFile);
    if (declared > max) { req.resume(); return fail(res, 413, declared > CFG.maxFile ? `Files can be up to ${fmtBytes(CFG.maxFile)}.` : 'Not enough storage left on your plan.'); }
    const id = crypto.randomBytes(9).toString('base64url');
    const size = await streamToFile(req, path.join(FILES_DIR, id), max);
    if (size === 0) { fs.rmSync(path.join(FILES_DIR, id), { force: true }); return fail(res, 400, 'Empty file.'); }
    q('INSERT INTO files (id, user_id, name, size, created_at) VALUES (?, ?, ?, ?, ?)').run(id, user.id, name, size, Date.now());
    return json(res, 201, { id, name, size, downloads: 0 });
  }
  const fm = p.match(/^\/api\/files\/([\w-]+)$/);
  if (fm && m === 'DELETE') {
    const r = q('DELETE FROM files WHERE id = ? AND user_id = ?').run(fm[1], user.id);
    if (!r.changes) return fail(res, 404, 'File not found.');
    fs.rmSync(path.join(FILES_DIR, fm[1]), { force: true });
    return json(res, 200, { ok: true });
  }
  if (fm && m === 'PATCH') {
    const b = await readJson(req);
    const name = clip(b.name, 120).replace(/[\\/\0\r\n"]/g, '_');
    if (!name) return fail(res, 400, 'Name required.');
    const r = q('UPDATE files SET name = ? WHERE id = ? AND user_id = ?').run(name, fm[1], user.id);
    if (!r.changes) return fail(res, 404, 'File not found.');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/avatar' && m === 'PUT') {
    const tmp = path.join(AVATAR_DIR, `${user.id}.tmp`);
    await streamToFile(req, tmp, 2 * 1024 * 1024);
    const head = Buffer.alloc(16); const fd = fs.openSync(tmp, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
    const mime = sniffImage(head);
    if (!mime) { fs.rmSync(tmp, { force: true }); return fail(res, 400, 'Avatar must be PNG, JPG, GIF or WebP.'); }
    if (mime === 'image/gif' && !user.premium) { fs.rmSync(tmp, { force: true }); return fail(res, 402, 'Animated avatars are a Premium feature.'); }
    fs.renameSync(tmp, path.join(AVATAR_DIR, String(user.id)));
    q('UPDATE users SET avatar_mime = ? WHERE id = ?').run(mime, user.id);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/avatar' && m === 'DELETE') {
    fs.rmSync(path.join(AVATAR_DIR, String(user.id)), { force: true });
    q('UPDATE users SET avatar_mime = NULL WHERE id = ?').run(user.id);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/account' && m === 'DELETE') {
    const { password = '' } = await readJson(req);
    if (!checkPassword(String(password), user.pass)) return fail(res, 401, 'Wrong password.');
    for (const f of q('SELECT id FROM files WHERE user_id = ?').all(user.id)) fs.rmSync(path.join(FILES_DIR, f.id), { force: true });
    fs.rmSync(path.join(AVATAR_DIR, String(user.id)), { force: true });
    q('DELETE FROM views WHERE user_id = ?').run(user.id);
    q('DELETE FROM users WHERE id = ?').run(user.id);
    res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  return fail(res, 404, 'Not found');
}

// ---------- router ----------
const PAGES = { '/': 'index.html', '/login': 'auth.html', '/signup': 'auth.html', '/dashboard': 'dashboard.html',
  '/leaderboard': 'leaderboard.html', '/rules': 'rules.html' };

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const user = currentUser(req);

  if (p.startsWith('/api/')) return api(req, res, url, user);

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  if (p === '/dashboard' && !user) return send(res, 302, '', { Location: '/login' });
  if ((p === '/login' || p === '/signup') && user) return send(res, 302, '', { Location: '/dashboard' });
  if (p === '/pricing') return send(res, 302, '', { Location: '/#pricing' });
  if (PAGES[p]) return servePage(res, PAGES[p]);

  // file downloads
  const f = p.match(/^\/f\/([\w-]+)$/);
  if (f) {
    const row = q('SELECT * FROM files WHERE id = ?').get(f[1]);
    const disk = row && path.join(FILES_DIR, row.id);
    if (!row || !fs.existsSync(disk)) return notFound(res, 'That file is gone.');
    if (!BOT_RE.test(req.headers['user-agent'] || '')) q('UPDATE files SET downloads = downloads + 1 WHERE id = ?').run(row.id);
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': row.size,
      'Content-Disposition': `attachment; filename="${row.name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    return fs.createReadStream(disk).pipe(res);
  }
  // avatars
  const a = p.match(/^\/a\/([^/]+)$/);
  if (a) {
    const u = q('SELECT id, avatar_mime FROM users WHERE username = ?').get(decodeURIComponent(a[1]));
    if (!u || !u.avatar_mime) return send(res, 404, '');
    return send(res, 200, fs.readFileSync(path.join(AVATAR_DIR, String(u.id))),
      { 'Content-Type': u.avatar_mime, 'Cache-Control': 'public, max-age=300' });
  }
  // static assets
  if (p.includes('.') && serveStatic(res, p.slice(1))) return;

  // profile pages: /username
  const pm = p.match(/^\/([^/]+)\/?$/);
  if (pm) {
    const name = decodeURIComponent(pm[1]);
    const u = NAME_RE.test(name) && q('SELECT * FROM users WHERE username = ?').get(name);
    if (!u) return notFound(res, `@${name} is unclaimed — it could be yours.`);
    countView(req, u, user);
    return send(res, 200, renderProfile(u, user), { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
  }
  return notFound(res, 'Nothing here.');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (!err.status) console.error(err);
    if (!res.headersSent) fail(res, err.status || 500, err.status ? err.message : 'Server error');
    else res.end();
  });
});
server.requestTimeout = 0; // allow long uploads
if (require.main === module) {
  server.listen(CFG.port, () => console.log(`${CFG.siteName} running on http://localhost:${CFG.port}`));
}
module.exports = { server, db, CFG };
