// Page maker: build a page in the browser, then copy it into pages.json on GitHub.
const ACCENTS = ['#ff7a45', '#ffd166', '#7bdff2', '#b388ff', '#5ee6a0', '#ff5d8f', '#f3f1ea', '#3d8bff'];
const DRAFT = 'bands:draft';
const blank = () => ({ name: '', display: '', emoji: '', avatar: '', bio: '', accent: '#ff7a45', theme: 'ink',
  links: [{ title: '', url: '' }], files: [], unlock: { url: '', label: '' } });
let page, original = null, pages = [], site = {};

const get = (o, k) => k.split('.').reduce((a, b) => a?.[b], o);
const set = (o, k, v) => { const ks = k.split('.'); const last = ks.pop(); ks.reduce((a, b) => (a[b] ||= {}), o)[last] = v; };

function clean(p) {
  const out = {
    name: p.name.trim(), display: p.display.trim(), emoji: p.emoji.trim(), avatar: safeUrl(p.avatar), bio: p.bio.trim(),
    accent: safeColor(p.accent), theme: p.theme,
    links: p.links.map((l) => ({ title: l.title.trim(), url: safeUrl(l.url) })).filter((l) => l.url),
    files: p.files.map((f) => ({ name: f.name.trim(), url: safeUrl(f.url) })).filter((f) => f.url),
    unlock: { url: safeUrl(p.unlock?.url), label: (p.unlock?.label || '').trim() },
  };
  if (original?.plus) { out.plus = true; if (original.css) out.css = original.css; } // keep Plus perks set by the owner
  if (original?.roles?.length) out.roles = original.roles; // roles are set by the site owner, kept on edit
  for (const k of ['display', 'emoji', 'avatar', 'bio']) if (!out[k]) delete out[k];
  if (!out.unlock.url) delete out.unlock;
  return out;
}

let previewTimer;
function update() {
  try { localStorage.setItem(DRAFT, JSON.stringify(page)); } catch {}
  $('#url-preview').textContent = location.host + BASE + (page.name || 'yourname');
  const taken = pages.some((p) => p.name.toLowerCase() === page.name.toLowerCase()) && (!original || original.name.toLowerCase() !== page.name.toLowerCase());
  $('#name-err').textContent = !page.name ? '' : !NAME_RE.test(page.name) ? 'Page name: 2–24 letters, numbers, . _ -' : taken ? `“${page.name}” is already taken.` : '';
  $('#mode').textContent = original ? `editing @${original.name}` : 'new page';
  const c = clean(page);
  applyTheme($('#preview-wrap'), c);
  $('#preview').innerHTML = renderProfile(c, { preview: true });
  clearTimeout(previewTimer); previewTimer = setTimeout(() => hydrateFiles($('#preview'), c), 500);
}

function renderFields() {
  $$('[data-k]').forEach((el) => (el.value = get(page, el.dataset.k) ?? ''));
  $$('#themes button').forEach((b) => b.classList.toggle('on', b.dataset.theme === page.theme));
  $('#swatches').innerHTML = ACCENTS.map((c) => `<button style="background:${c}" data-c="${c}" class="${c === page.accent ? 'on' : ''}" aria-label="${c}"></button>`).join('');
  renderList('links', ['title', 'Title'], ['url', 'https://…']);
  renderList('files', ['name', 'menu-v4.apk (optional)'], ['url', 'https://github.com/…/releases/download/…']);
}
function renderList(kind, [k1, ph1], [k2, ph2]) {
  $('#' + kind).innerHTML = page[kind].map((it, i) => `
    <div class="link-row" draggable="true" data-i="${i}">
      <span class="handle" title="Drag">⋮⋮</span>
      <input class="input" data-f="${k1}" placeholder="${ph1}" value="${esc(it[k1])}">
      <input class="input" data-f="${k2}" placeholder="${ph2}" value="${esc(it[k2])}">
      <button class="btn-ghost" data-del title="Remove">✕</button>
    </div>`).join('');
}

// field edits
$$('[data-k]').forEach((el) => el.addEventListener('input', () => {
  let v = el.value;
  if (el.dataset.k === 'name') { v = v.replace(/[^a-z0-9_.-]/gi, ''); el.value = v; }
  set(page, el.dataset.k, v); update();
}));
$('#themes').addEventListener('click', (e) => { const b = e.target.closest('[data-theme]'); if (!b) return; page.theme = b.dataset.theme; renderFields(); update(); });
$('#swatches').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; page.accent = b.dataset.c; renderFields(); update(); });

// list editors (links + files)
for (const kind of ['links', 'files']) {
  const box = $('#' + kind); let from = null;
  box.addEventListener('input', (e) => { const r = e.target.closest('.link-row'); page[kind][r.dataset.i][e.target.dataset.f] = e.target.value; update(); });
  box.addEventListener('click', (e) => { if (!e.target.closest('[data-del]')) return; page[kind].splice(e.target.closest('.link-row').dataset.i, 1); renderFields(); update(); });
  box.addEventListener('dragstart', (e) => { from = Number(e.target.closest('.link-row').dataset.i); });
  box.addEventListener('dragover', (e) => e.preventDefault());
  box.addEventListener('drop', (e) => {
    e.preventDefault(); const r = e.target.closest('.link-row'); if (!r || from === null) return;
    const [m] = page[kind].splice(from, 1); page[kind].splice(Number(r.dataset.i), 0, m); from = null; renderFields(); update();
  });
}
$('#add-link').onclick = () => { page.links.push({ title: '', url: '' }); renderFields(); $$('#links .link-row').at(-1).querySelector('input').focus(); };
$('#add-file').onclick = () => { page.files.push({ name: '', url: '' }); renderFields(); $$('#files .link-row').at(-1).querySelector('input').focus(); };

// publishing
function ready() {
  if (!NAME_RE.test(page.name)) { toast('Pick a page name first'); $('[data-k=name]').focus(); return false; }
  if ($('#name-err').textContent) { toast($('#name-err').textContent); return false; }
  return true;
}
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { prompt('Copy this:', text); }
}
$('#copy-all').onclick = () => {
  if (!ready()) return;
  const mine = clean(page);
  const others = pages.filter((p) => p.name.toLowerCase() !== (original?.name || mine.name).toLowerCase());
  copy(JSON.stringify([...others, mine], null, 2) + '\n', 'Copied — now paste it over pages.json on GitHub');
};
$('#copy-one').onclick = () => { if (ready()) copy(JSON.stringify(clean(page), null, 2), 'Your page is copied'); };
$('#reset').onclick = () => {
  if (!confirm('Clear the page maker and start over?')) return;
  try { localStorage.removeItem(DRAFT); } catch {}
  original = null; page = blank(); renderFields(); update();
};

// start: ?name=existing → edit it; ?name=new → prefill; else restore draft
(async () => {
  [site, pages] = await Promise.all([getSite(), getPages()]);
  const repo = site.repo, branch = site.branch || 'main';
  if (repo) {
    $('#gh-edit').href = `https://github.com/${repo}/edit/${branch}/pages.json`;
    $('#rel-link').href = `https://github.com/${repo}/releases/new`;
  } else { $('#gh-edit').remove(); $('#rel-link').removeAttribute('href'); }

  const want = new URLSearchParams(location.search).get('name');
  const existing = want && pages.find((p) => p.name.toLowerCase() === want.toLowerCase());
  let draft = null; try { draft = JSON.parse(localStorage.getItem(DRAFT)); } catch {}
  if (existing) {
    original = existing;
    page = { ...blank(), ...JSON.parse(JSON.stringify(existing)) };
    page.unlock ||= { url: '', label: '' };
    page.files = page.files.map((f) => ({ name: f.name || '', url: f.url || '' }));
  } else if (want) page = { ...blank(), name: want.replace(/[^a-z0-9_.-]/gi, '') };
  else page = draft ? { ...blank(), ...draft } : blank();
  if (!existing && page.name) original = pages.find((p) => p.name.toLowerCase() === page.name.toLowerCase() && draft?.name === p.name) || null;
  renderFields(); update();
})();
