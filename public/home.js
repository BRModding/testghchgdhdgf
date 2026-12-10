// landing page
$$('.host').forEach((el) => (el.textContent = location.host));

api('/api/stats').then((s) => {
  $('#s-creators').textContent = fmt(s.creators);
  $('#s-files').textContent = fmt(s.files);
  $('#s-views').textContent = fmt(s.views);
}).catch(() => {});

api('/api/top?limit=5').then((rows) => renderBoard($('#top-list'), rows)).catch(() => {
  $('#top-list').innerHTML = '<div class="empty">Couldn’t load the leaderboard.</div>';
});

api('/api/config').then((c) => {
  $$('.q-free').forEach((e) => (e.textContent = fmtBytes(c.freeQuota)));
  $$('.q-plus').forEach((e) => (e.textContent = fmtBytes(c.premiumQuota)));
  $$('.l-free').forEach((e) => (e.textContent = c.freeLinks));
  $$('.l-plus').forEach((e) => (e.textContent = c.premiumLinks));
  $('#plus-price').textContent = c.plusPrice;
  if (c.premiumUrl) { $('#plus-btn').href = c.premiumUrl; $('#plus-btn').target = '_blank'; }
}).catch(() => {});

// name claim boxes: live availability check, then go to sign-up with the name filled in
$$('[data-claim]').forEach((form) => {
  const input = form.querySelector('input');
  const msg = form.nextElementSibling;
  let timer, last = '';
  const check = async () => {
    const name = input.value.trim();
    if (!name || name === last) return;
    last = name;
    try {
      const r = await api('/api/check/' + encodeURIComponent(name));
      if (input.value.trim() !== name) return;
      msg.className = 'claim-msg ' + (r.available ? 'ok' : 'bad');
      msg.textContent = r.available ? `✓ ${location.host}/${name} is free`
        : r.reason === 'taken' ? `✕ ${name} is taken` : '✕ 2–24 characters: letters, numbers, . _ -';
    } catch {}
  };
  input.addEventListener('input', () => {
    input.value = input.value.replace(/[^a-z0-9_.-]/gi, '');
    if (!input.value) { msg.textContent = ''; last = ''; }
    clearTimeout(timer); timer = setTimeout(check, 300);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim();
    location.href = '/signup' + (name ? '?name=' + encodeURIComponent(name) : '');
  });
});
