// End-to-end tests: node --test test/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bands-test-'));
process.env.FREE_QUOTA_MB = '1';
const { server } = require('../server.js');

let base;
test.before(() => new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); server.closeAllConnections?.(); });

const H = { 'X-Requested-With': 'bands', 'Content-Type': 'application/json' };
const UA = { 'User-Agent': 'Mozilla/5.0 test-browser' };
async function call(p, { method = 'GET', body, cookie, raw, headers = {} } = {}) {
  const r = await fetch(base + p, { method, redirect: 'manual',
    headers: { ...H, ...UA, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0], headers: r.headers };
}

test('full flow', async () => {
  let r = await call('/');
  assert.equal(r.status, 200); assert.match(r.text, /One band/);

  r = await call('/api/check/nova'); assert.equal(r.json.available, true);
  r = await call('/api/check/dashboard'); assert.equal(r.json.available, false);

  // CSRF guard
  r = await call('/api/signup', { method: 'POST', body: { username: 'x1', password: 'longpassword' }, headers: { 'X-Requested-With': '' } });
  assert.equal(r.status, 403);

  r = await call('/api/signup', { method: 'POST', body: { username: 'nova', password: 'short' } });
  assert.equal(r.status, 400);
  r = await call('/api/signup', { method: 'POST', body: { username: 'nova', password: 'hunter2hunter2' } });
  assert.equal(r.status, 201);
  const cookie = r.cookie; assert.match(cookie, /^sid=/);
  r = await call('/api/signup', { method: 'POST', body: { username: 'NOVA', password: 'hunter2hunter2' } });
  assert.equal(r.status, 409, 'names are case-insensitive');

  r = await call('/api/login', { method: 'POST', body: { username: 'nova', password: 'wrongwrong' } });
  assert.equal(r.status, 401);

  r = await call('/api/me', { method: 'PATCH', cookie, body: { display: 'Nova <b>', bio: 'quest mods', theme: 'neon', accent: '#123456', custom_css: 'body{}' } });
  assert.equal(r.json.premiumRequired, true);

  r = await call('/api/links', { method: 'PUT', cookie, body: { links: [{ title: 'Discord', url: 'discord.gg/abc' }, { title: 'bad', url: 'javascript:alert(1)' }] } });
  assert.equal(r.json.links.length, 1); assert.equal(r.json.links[0].url, 'https://discord.gg/abc');

  r = await call('/api/links', { method: 'PUT', cookie, body: { links: Array.from({ length: 13 }, (_, i) => ({ title: 't', url: `https://e.com/${i}` })) } });
  assert.equal(r.status, 400, 'free plan link limit');

  r = await call('/api/files?name=menu.apk', { method: 'PUT', cookie, raw: Buffer.alloc(5000, 1), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(r.status, 201); const fileId = r.json.id;
  r = await call('/api/files?name=huge.zip', { method: 'PUT', cookie, raw: Buffer.alloc(2 * 1024 * 1024), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(r.status, 413, 'quota enforced');

  // public profile: escaped, counts a view once per visitor/day, not for owner
  r = await call('/nova');
  assert.equal(r.status, 200); assert.match(r.text, /Nova &lt;b&gt;/); assert.match(r.text, /menu\.apk/);
  assert.doesNotMatch(r.text, /javascript:/); assert.doesNotMatch(r.text, /user-css/);
  await call('/nova'); await call('/nova', { cookie });
  await call('/nova', { headers: { 'User-Agent': 'Discordbot/2.0' } });
  r = await call('/api/stats'); assert.equal(r.json.views, 1); assert.equal(r.json.files, 1);

  r = await call('/f/' + fileId);
  assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition'), /attachment/);
  r = await call('/api/me', { cookie }); assert.equal(r.json.files[0].downloads, 1);

  r = await call('/api/top'); assert.equal(r.json[0].username, 'nova');
  r = await call('/nobody'); assert.equal(r.status, 404);
  r = await call('/dashboard'); assert.equal(r.status, 302);
  r = await call('/../server.js'); assert.notEqual(r.text.includes('DatabaseSync'), true);

  r = await call('/api/files/' + fileId, { method: 'DELETE', cookie }); assert.equal(r.status, 200);
  r = await call('/api/account', { method: 'DELETE', cookie, body: { password: 'hunter2hunter2' } }); assert.equal(r.status, 200);
  r = await call('/nova'); assert.equal(r.status, 404);
});
