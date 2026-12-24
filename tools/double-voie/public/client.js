// Donne à la page les mêmes services qu'un artefact Claude, mais servis par ton serveur.
(() => {
  const subs = {}; let docs = null, info = null, loading = null;
  const call = async (method, url, body) => {
    let r;
    try { r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw { code: 'unavailable' }; }
    if (r.status === 401) { location.replace('/login' + location.hash); throw { code: 'session_expired' }; }
    const v = await r.json().catch(() => ({}));
    if (!r.ok) throw { code: { 429: 'rate_limited', 503: 'sampling_disabled', 502: 'upstream_error' }[r.status] || (r.status >= 500 ? 'unavailable' : 'invalid_argument'), message: v.error };
    return v;
  };
  const fire = c => (subs[c] || []).forEach(f => f({ docs: Object.entries(docs[c] || {}).map(([id, d]) => ({ id, exists: true, data: () => d })), metadata: { fromCache: false } }));
  const load = () => loading ||= call('GET', '/api/state').then(v => { info = v; docs = v.docs; Object.keys(docs).forEach(fire); }).finally(() => { loading = null; });
  let started = null;
  const start = () => started ||= (async () => {
    for (;;) { try { await load(); break; } catch (e) { if (e.code === 'session_expired') throw e; await new Promise(r => setTimeout(r, 3000)); } }
    let first = true; const es = new EventSource('/api/events');
    es.onopen = () => { if (!first) load().catch(() => {}); first = false; };
    es.onmessage = m => { const { c, id, d } = JSON.parse(m.data); docs[c] ??= {}; if (d) docs[c][id] = d; else delete docs[c][id]; fire(c); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load().catch(() => {}); });
  })();
  const col = c => ({ orderBy() { return this; }, limit() { return this; }, onSnapshot(f) { (subs[c] ||= []).push(f); queueMicrotask(() => fire(c)); } });
  const db = { collection: col, doc: p => { const [c, id] = p.split('/'), url = `/api/doc/${c}/${encodeURIComponent(id)}`; return {
    async set(d) { if (c !== 'vault') docs[c][id] = d; const v = await call('PUT', url, d); docs[c][id] = v; return v; },
    async delete() { delete docs[c][id]; await call('DELETE', url); } }; } };
  const sample = async () => { throw { code: 'invalid_request' }; };
  sample.json = (prompt, o = {}) => new Promise((ok, no) => {
    o.signal?.addEventListener('abort', () => no({ code: 'cancelled' }));
    call('POST', '/api/ask', { prompt, kind: prompt.includes('"mcq"') ? 'quiz' : 'judge' }).then(ok, no);
  });
  window.claude = { use: async n => { await start(); return n === 'db' ? db : n === 'sample' && info.ai ? sample : null; } };

  const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  window.DV = {
    home: location.origin + '/',
    async logout() { await call('POST', '/api/logout', {}); location.replace('/login'); },
    async push() {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'Sur iPhone, ajoute d’abord cette page à l’écran d’accueil, puis ouvre-la depuis son icône.';
      if (await Notification.requestPermission() !== 'granted') return 'Les notifications sont refusées dans les réglages de cet appareil.';
      await navigator.serviceWorker.register('/sw.js'); const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(info.vapid) });
      const { sent } = await call('POST', '/api/push', s.toJSON());
      return sent ? 'C’est activé. Un essai vient de partir.' : 'Activé, mais l’essai n’est pas parti. Regarde les journaux du serveur.';
    },
  };
})();
