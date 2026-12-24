document.querySelector('form').addEventListener('submit', async e => {
  e.preventDefault(); const p = document.querySelector('p'); p.textContent = '';
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: document.getElementById('p').value }) });
    if (r.ok) return location.replace('/' + location.hash);
    p.textContent = (await r.json()).error;
  } catch { p.textContent = 'Le serveur ne répond pas.'; }
});
