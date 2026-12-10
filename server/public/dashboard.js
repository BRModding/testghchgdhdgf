// editor: autosaves everything
let state, saveTimer, linkTimer;
const ACCENTS = ['#ff7a45', '#ffd166', '#7bdff2', '#b388ff', '#5ee6a0', '#ff5d8f', '#f3f1ea', '#3d8bff'];

const setSave = (cls, text) => { const s = $('#save'); s.className = 'save-state ' + cls; s.textContent = text; };
const refreshPreview = () => { $('#preview').src = '/' + encodeURIComponent(state.user.username) + '?preview=' + Date.now(); };

async function load() {
  try { state = await api('/api/me'); } catch (e) { if (e.status === 401) location.href = '/login'; return; }
  const u = state.user;
  const url = `${location.origin}/${u.username}`;
  $('#page-url').href = $('#view-link').href = url;
  $('#page-url').textContent = url.replace(/^https?:\/\//, '');
  $('#badges').innerHTML = state.badges.map((b) => `<span class="badge badge-${b.id}">${escapeHtml(b.label)}</span>`).join('');
  $$('[data-k]').forEach((el) => {
    const v = u[el.dataset.k];
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  });
  $('#css-wrap').classList.toggle('locked', !u.premium);
  renderAvatar(); renderTheme(); renderLinks(); renderFiles(); renderQuota(); refreshPreview();
}

// ---- profile fields ----
function queueSave() {
  setSave('saving', 'Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const body = {};
    $$('[data-k]').forEach((el) => { body[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; });
    body.theme = state.user.theme;
    if (!state.user.premium) delete body.custom_css;
    try { await api('/api/me', { method: 'PATCH', body }); Object.assign(state.user, body); setSave('saved', 'Saved'); renderAvatar(); refreshPreview(); }
    catch (e) { setSave('', 'Save failed'); toast(e.message); }
  }, 600);
}
$$('[data-k]').forEach((el) => el.addEventListener(el.type === 'checkbox' || el.type === 'color' ? 'change' : 'input', queueSave));

// ---- look ----
function renderTheme() {
  $$('#themes button').forEach((b) => b.classList.toggle('on', b.dataset.theme === state.user.theme));
  $('#swatches').innerHTML = ACCENTS.map((c) =>
    `<button style="background:${c}" data-c="${c}" class="${c === state.user.accent ? 'on' : ''}" aria-label="${c}"></button>`).join('');
}
$('#themes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme]'); if (!b) return;
  state.user.theme = b.dataset.theme; renderTheme(); queueSave();
});
$('#swatches').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]'); if (!b) return;
  state.user.accent = $('[data-k="accent"]').value = b.dataset.c; renderTheme(); queueSave();
});

// ---- avatar ----
function renderAvatar() {
  const u = state.user;
  $('#av').innerHTML = u.hasAvatar ? `<img src="/a/${encodeURIComponent(u.username)}?t=${Date.now()}" alt="">`
    : escapeHtml(u.emoji || (u.display || u.username)[0].toUpperCase());
  $('#av-del').hidden = !u.hasAvatar;
}
$('#av-up').onclick = () => $('#av-file').click();
$('#av-file').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { await api('/api/avatar', { method: 'PUT', raw: f }); state.user.hasAvatar = true; renderAvatar(); refreshPreview(); toast('Avatar updated'); }
  catch (err) { toast(err.message); }
  e.target.value = '';
};
$('#av-del').onclick = async () => {
  await api('/api/avatar', { method: 'DELETE' }); state.user.hasAvatar = false; renderAvatar(); refreshPreview();
};

// ---- links ----
function renderLinks() {
  const max = state.usage.maxLinks;
  $('#links-text').textContent = `${state.links.length} of ${max} links · drag ⋮⋮ to reorder.`;
  $('#add-link').hidden = state.links.length >= max;
  $('#links').innerHTML = state.links.map((l, i) => `
    <div class="link-row" draggable="true" data-i="${i}">
      <span class="handle" title="Drag">⋮⋮</span>
      <input class="input" data-f="title" placeholder="Title" value="${escapeHtml(l.title)}" maxlength="60">
      <input class="input" data-f="url" placeholder="https://…" value="${escapeHtml(l.url)}">
      <button class="btn-ghost" data-del title="Remove">✕</button>
    </div>`).join('');
}
function saveLinks(delay = 700) {
  setSave('saving', 'Saving…');
  clearTimeout(linkTimer);
  linkTimer = setTimeout(async () => {
    try {
      const r = await api('/api/links', { method: 'PUT', body: { links: state.links.filter((l) => l.url.trim()) } });
      setSave('saved', 'Saved'); refreshPreview();
      // keep half-typed rows, but pick up normalised URLs for complete ones
      let j = 0; state.links = state.links.map((l) => (l.url.trim() ? r.links[j++] || l : l));
      $$('#links .link-row').forEach((row, i) => {
        const inp = row.querySelector('[data-f=url]');
        if (state.links[i] && inp !== document.activeElement) inp.value = state.links[i].url;
      });
    } catch (e) { setSave('', 'Save failed'); toast(e.message); }
  }, delay);
}
$('#links').addEventListener('input', (e) => {
  const row = e.target.closest('.link-row'); if (!row) return;
  state.links[row.dataset.i][e.target.dataset.f] = e.target.value; saveLinks();
});
$('#links').addEventListener('click', (e) => {
  if (!e.target.closest('[data-del]')) return;
  state.links.splice(e.target.closest('.link-row').dataset.i, 1); renderLinks(); saveLinks(0);
});
$('#add-link').onclick = () => {
  state.links.push({ title: '', url: '' }); renderLinks();
  $$('#links .link-row').at(-1).querySelector('input').focus();
};
let dragFrom = null;
$('#links').addEventListener('dragstart', (e) => { dragFrom = Number(e.target.closest('.link-row').dataset.i); });
$('#links').addEventListener('dragover', (e) => e.preventDefault());
$('#links').addEventListener('drop', (e) => {
  e.preventDefault();
  const row = e.target.closest('.link-row'); if (!row || dragFrom === null) return;
  const to = Number(row.dataset.i); const [m] = state.links.splice(dragFrom, 1);
  state.links.splice(to, 0, m); dragFrom = null; renderLinks(); saveLinks(0);
});

// ---- files ----
function renderQuota() {
  const { used, quota } = state.usage;
  $('#quota-text').textContent = `${fmtBytes(used)} of ${fmtBytes(quota)} used` + (state.user.premium ? ' · Plus' : '');
  $('#quota-bar').style.width = Math.min(100, (used / quota) * 100) + '%';
}
function renderFiles() {
  $('#files').innerHTML = state.files.map((f) => `
    <div class="file-row" data-id="${f.id}">
      <span class="ext">${escapeHtml((f.name.split('.').pop() || 'file').slice(0, 4).toUpperCase())}</span>
      <div style="min-width:0"><input class="input" data-rename value="${escapeHtml(f.name)}" style="padding:6px 10px">
        <small>${fmtBytes(f.size)} · ${fmt(f.downloads)} downloads</small></div>
      <button class="btn-ghost" data-copy title="Copy download link">⧉</button>
      <a class="btn-ghost" href="/f/${f.id}" title="Download">⬇</a>
      <button class="btn-ghost" data-rm title="Delete">✕</button>
    </div>`).join('') || '<p class="muted" style="margin:0">No files yet.</p>';
}
function upload(file) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', '/api/files?name=' + encodeURIComponent(file.name));
    x.setRequestHeader('X-Requested-With', 'bands');
    x.upload.onprogress = (e) => { if (e.lengthComputable) $('#up-progress').textContent = `${file.name} — ${Math.round((e.loaded / e.total) * 100)}%`; };
    x.onload = () => {
      let d = {}; try { d = JSON.parse(x.responseText); } catch {}
      x.status < 300 ? resolve(d) : reject(new Error(d.error || 'Upload failed'));
    };
    x.onerror = () => reject(new Error('Upload failed'));
    x.send(file);
  });
}
async function uploadAll(list) {
  for (const f of list) {
    try {
      const r = await upload(f);
      state.files.unshift(r); state.usage.used += r.size; renderFiles(); renderQuota(); toast(`Uploaded ${f.name}`);
    } catch (e) { toast(e.message); }
  }
  $('#up-progress').textContent = ''; refreshPreview();
}
$('#drop').onclick = () => $('#file-input').click();
$('#file-input').onchange = (e) => { uploadAll([...e.target.files]); e.target.value = ''; };
['dragenter', 'dragover'].forEach((t) => $('#drop').addEventListener(t, (e) => { e.preventDefault(); $('#drop').classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => $('#drop').addEventListener(t, () => $('#drop').classList.remove('over')));
$('#drop').addEventListener('drop', (e) => { e.preventDefault(); uploadAll([...e.dataTransfer.files]); });
$('#files').addEventListener('click', async (e) => {
  const row = e.target.closest('.file-row'); if (!row) return;
  const id = row.dataset.id;
  if (e.target.closest('[data-copy]')) {
    try { await navigator.clipboard.writeText(`${location.origin}/f/${id}`); toast('Link copied'); } catch { toast('Couldn’t copy'); }
  }
  if (e.target.closest('[data-rm]')) {
    if (!confirm('Delete this file? Its download link will stop working.')) return;
    await api('/api/files/' + id, { method: 'DELETE' });
    const i = state.files.findIndex((f) => f.id === id);
    state.usage.used -= state.files[i].size; state.files.splice(i, 1); renderFiles(); renderQuota(); refreshPreview();
  }
});
$('#files').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-rename]')) return;
  const id = e.target.closest('.file-row').dataset.id;
  try { await api('/api/files/' + id, { method: 'PATCH', body: { name: e.target.value } });
    state.files.find((f) => f.id === id).name = e.target.value; toast('Renamed'); refreshPreview(); }
  catch (err) { toast(err.message); }
});

// ---- nav + account ----
$('#copy-link').onclick = async () => {
  try { await navigator.clipboard.writeText(`${location.origin}/${state.user.username}`); toast('Page link copied'); } catch {}
};
$('#logout').onclick = async (e) => { e.preventDefault(); await api('/api/logout', { method: 'POST' }); location.href = '/'; };
$('#del-acct').onclick = async () => {
  const pw = prompt('Type your password to permanently delete your account:'); if (!pw) return;
  try { await api('/api/account', { method: 'DELETE', body: { password: pw } }); location.href = '/'; }
  catch (e) { toast(e.message); }
};

load();
