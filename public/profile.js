// public profile page: copy buttons + unlock gate
(() => {
  const toast = (msg) => {
    const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2000);
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(location.origin + b.dataset.copy); toast('Link copied'); }
    catch { toast('Couldn’t copy'); }
  });

  const gate = document.getElementById('gate'); if (!gate) return;
  const key = 'unlocked:' + location.pathname;
  const open = () => { gate.hidden = true; document.getElementById('gated').hidden = false; };
  try { if (localStorage.getItem(key)) return open(); } catch {}
  document.getElementById('gate-btn').addEventListener('click', () => {
    document.getElementById('gate-wait').hidden = false;
    setTimeout(() => { try { localStorage.setItem(key, '1'); } catch {} open(); toast('Unlocked'); }, 4000);
  });
})();
