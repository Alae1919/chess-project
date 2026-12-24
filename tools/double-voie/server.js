// Double voie : un seul processus, une base SQLite, un seul utilisateur.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import webpush from 'web-push';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIN = 60e3, DAY = 864e5, MONTH = 30 * DAY;
const COLS = { tasks: 2000, sessions: 1000, runs: 400, cards: 2000, apps: 2000, urges: 500, days: 500, meta: 50, vault: 1 };
const ID = /^[\w.-]{1,100}$/;
const DEF = { candidature: 2, projet: 50, apprendre: 25, lecture: 15 };
const LABEL = { candidature: 'candidature(s)', projet: 'min de projet', apprendre: "min d'apprentissage", lecture: 'min de lecture' };

class Refus extends Error { constructor(status, message) { super(message); this.status = status; } }
const sha = v => createHash('sha256').update(String(v)).digest();
const same = (a, b) => timingSafeEqual(sha(a), sha(b));
const text = (v, n) => String(v ?? '').trim().slice(0, n);
const dayKey = t => { const d = new Date(t); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };

export function createApp({ dbPath, password, agentToken, origin, contact, ai, push = webpush, now = Date.now }) {
  if (!password || password.length < 12) throw new Error('APP_PASSWORD : 12 caractères au moins.');
  if (!agentToken || agentToken.length < 24) throw new Error('AGENT_TOKEN : 24 caractères au moins (openssl rand -hex 24).');

  /* ---------- base ---------- */
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS docs(col TEXT, id TEXT, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(col, id));
    CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
  const q = {
    get: db.prepare('SELECT data FROM docs WHERE col=? AND id=?'),
    all: db.prepare('SELECT id, data FROM docs WHERE col=? ORDER BY at DESC LIMIT ?'),
    set: db.prepare('INSERT INTO docs(col,id,data,at) VALUES(?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data, at=excluded.at'),
    del: db.prepare('DELETE FROM docs WHERE col=? AND id=?'),
    kget: db.prepare('SELECT v FROM kv WHERE k=?'),
    kset: db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'),
  };
  const kv = (k, make) => { const r = q.kget.get(k); if (r) return JSON.parse(r.v); if (make === undefined) return null; const v = make(); q.kset.run(k, JSON.stringify(v)); return v; };
  const kvSet = (k, v) => q.kset.run(k, JSON.stringify(v));
  const get = (c, id) => { const r = q.get.get(c, id); return r ? JSON.parse(r.data) : null; };
  const all = c => q.all.all(c, COLS[c]).map(r => ({ id: r.id, ...JSON.parse(r.data) }));

  // Le code de Temps d'écran ne sort du serveur que pendant l'installation ou après 24 h d'attente
  const view = (c, d) => { if (c !== 'vault' || !d || d.state === 'setup' || d.state === 'seen') return d; const { code, prev, ...rest } = d; return { ...rest, code: '' }; };
  function guardVault(d) {
    const old = get('vault', 'code');
    if (!old || old.state === 'seen') {
      if (d.state === 'seen') return old ?? (() => { throw new Refus(400, 'Aucun code.'); })();
      if (!/^\d{4}$/.test(d.code)) throw new Refus(400, 'Code invalide.');
      return { code: d.code, prev: old?.code || '', state: 'setup', asked: 0, at: now() };
    }
    if (d.state === 'seen') {
      if (!old.asked || now() < old.asked + DAY) throw new Refus(403, 'Il faut attendre 24 heures.');
      return { ...old, state: 'seen' };
    }
    return { ...old, state: d.state === 'on' ? 'on' : old.state, asked: d.asked ? old.asked || now() : 0 };
  }

  /* ---------- temps réel ---------- */
  const live = new Set();
  const cast = (c, id, d) => { const m = `data: ${JSON.stringify({ c, id, d })}\n\n`; for (const r of live) r.write(m); };
  function put(c, id, d) {
    if (c === 'vault') { if (id !== 'code') throw new Refus(400, 'Document inconnu.'); d = guardVault(d); }
    q.set.run(c, id, JSON.stringify(d), now());
    const v = view(c, d); cast(c, id, v); return v;
  }
  function del(c, id) { if (c === 'vault') throw new Refus(403, 'Le code ne peut pas être supprimé.'); q.del.run(c, id); cast(c, id, null); }

  /* ---------- notifications ---------- */
  const vapid = kv('vapid', () => webpush.generateVAPIDKeys());
  async function notify(title, body, kind) {
    if (kind && get('meta', 'notify')?.[kind] === false) return 0;
    const subs = kv('subs', () => []);
    const res = await Promise.allSettled(subs.map(s => push.sendNotification(s, JSON.stringify({ title, body }),
      { TTL: 3600, urgency: 'high', timeout: 10000, vapidDetails: { subject: contact || origin, publicKey: vapid.publicKey, privateKey: vapid.privateKey } })));
    const gone = subs.filter((_, i) => [404, 410].includes(res[i].reason?.statusCode)).map(s => s.endpoint);
    if (gone.length) kvSet('subs', kv('subs').filter(s => !gone.includes(s.endpoint)));
    res.forEach(r => { if (r.status === 'rejected' && ![404, 410].includes(r.reason?.statusCode)) console.error('notification refusée', r.reason?.statusCode || r.reason?.message); });
    return res.filter(r => r.status === 'fulfilled').length;
  }
  function missing() {
    const c = { ...DEF, ...get('meta', 'settings') }, today = dayKey(now()), p = { candidature: 0, projet: 0, apprendre: 0, lecture: 0 };
    for (const s of all('sessions')) if (s.status === 'done' && s.pillar !== 'candidature' && s.pillar in p && dayKey(s.start) === today) p[s.pillar] += s.minutes;
    for (const a of all('apps')) if (a.sentAt && dayKey(a.sentAt) === today) p.candidature++;
    return Object.keys(p).filter(k => p[k] < c[k]).map(k => `${Math.ceil(c[k] - p[k])} ${LABEL[k]}`);
  }
  async function tick() {
    const t = now(), d = new Date(t), hm = d.getHours() * 60 + d.getMinutes(), today = dayKey(t);
    const x = get('meta', 'active');
    if (x?.kind && t >= x.start + x.min * MIN && kv('fin') !== x.start) {
      kvSet('fin', x.start);
      if (t < x.start + x.min * MIN + 5 * MIN) await notify('Temps écoulé', x.kind === 'scroll' ? 'Pose le téléphone et reviens dans Double voie.' : `${x.title} : donne ta preuve.`);
    }
    const slot = hm >= 523 && hm < 583 ? 'matin' : hm >= 1123 && hm < 1183 ? 'soir' : ''; // 8 h 43 et 18 h 43
    if (slot && kv('rappel') !== today + slot) {
      kvSet('rappel', today + slot);
      if (slot === 'matin') {
        const l = all('apps').filter(a => a.status === 'sent' && t - (a.followed || a.sentAt) > 7 * DAY).map(a => a.company);
        if (l.length) await notify('Candidatures à relancer', l.slice(0, 5).join(', '), 'relance');
      } else { const m = missing(); if (m.length) await notify('Ton contrat du jour', `Il manque ${m.join(', ')}. Commence par 5 min.`, 'contrat'); }
      const n = all('runs').filter(r => r.status === 'test').length, r = all('cards').filter(k => k.due <= t).length;
      if (n + r) await notify('À revoir', [n && `${n} test(s) en attente`, r && `${r} question(s) à réviser`].filter(Boolean).join(', '), 'tests');
    }
    for (const r of all('runs')) if (r.status === 'running' && r.source === 'hook' && t - r.seen > DAY) del('runs', r.id);
  }

  /* ---------- agents ---------- */
  const STATES = ['working', 'waiting', 'finished'];
  async function agent({ id, title, state, message, summary, project, est, source = 'api' }) {
    const key = text(id, 120) || randomUUID(), t = now();
    if (!STATES.includes(state)) throw new Refus(400, `state doit valoir : ${STATES.join(', ')}.`);
    const old = all('runs').find(r => r.agent === key && r.status === 'running');
    if (!old && source === 'hook' && state !== 'working') return { id: key }; // session commencée avant l'installation
    const { id: oldId, ...prev } = old || {};
    const docId = oldId || `a-${randomUUID()}`;
    const run = {
      kind: 'agent', status: 'running', start: t, est: 15, ...prev, agent: key, source, state, seen: t,
      title: text(title, 140) || prev.title || 'Tâche d’un agent', message: text(message, 300),
      project: text(project, 80) || prev.project || '', summary: text(summary, 20000) || prev.summary || '',
    };
    if (Number(est) >= 1 && Number(est) <= 1440) run.est = Number(est);
    if (state === 'working') { if (prev.state !== 'working') run.turn = t; run.stopped = 0; } else if (state === 'finished') run.stopped = t;
    put('runs', docId, run);
    if (prev.state !== state) {
      if (state === 'waiting') notify('Ton agent t’attend', run.message || run.title, 'agents');
      if (state === 'finished' && (source !== 'hook' || t - (run.turn || run.start) > 2 * MIN)) notify('Ton agent a fini', `${run.title}. Passe le test.`, 'agents');
    }
    return { id: key };
  }
  // Événements envoyés par les hooks HTTP de Claude Code
  function hook(e) {
    if (!e?.session_id) throw new Refus(400, 'session_id manquant.');
    const base = { id: 'claude-' + e.session_id, source: 'hook', project: path.basename(String(e.cwd || '')) };
    if (e.hook_event_name === 'UserPromptSubmit') {
      const p = String(e.prompt || '').trim();
      return p.startsWith('<') ? null : agent({ ...base, state: 'working', title: p.split('\n')[0] });
    }
    if (e.hook_event_name === 'Notification') return agent({ ...base, state: 'waiting', message: e.message });
    if (e.hook_event_name === 'Stop') return agent({ ...base, state: 'finished', summary: e.last_assistant_message });
    return null;
  }

  /* ---------- Claude ---------- */
  const obj = p => ({ type: 'object', properties: p, required: Object.keys(p), additionalProperties: false }), str = { type: 'string' };
  const SCHEMAS = {
    quiz: obj({ mcq: { type: 'array', items: obj({ q: str, choices: { type: 'array', items: str }, answer: { type: 'integer' }, why: str }) }, open: str }),
    judge: obj({ ok: { type: 'boolean' }, feedback: str }),
  };
  async function ask({ prompt, kind }) {
    if (!ai) throw new Refus(503, 'Claude n’est pas configuré.');
    if (!SCHEMAS[kind] || typeof prompt !== 'string' || !prompt || prompt.length > 60000) throw new Refus(400, 'Demande invalide.');
    const u = kv('ia', () => ({})), today = dayKey(now()), n = u.day === today ? u.n : 0;
    if (n >= ai.daily) throw new Refus(429, 'Limite du jour atteinte.');
    kvSet('ia', { day: today, n: n + 1 });
    let r;
    try {
      r = await ai.client.beta.messages.create({
        model: ai.model, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMAS[kind] } },
        messages: [{ role: 'user', content: prompt }],
      });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) throw new Refus(429, 'Claude est limité pour le moment.');
      if (e instanceof Anthropic.APIError) { console.error('Claude', e.status, e.message); throw new Refus(502, 'Claude n’a pas pu répondre.'); }
      throw e;
    }
    if (r.stop_reason !== 'end_turn') throw new Refus(502, `Réponse inutilisable (${r.stop_reason}).`);
    try { return JSON.parse(r.content.filter(b => b.type === 'text').map(b => b.text).join('')); } catch { throw new Refus(502, 'Réponse illisible.'); }
  }

  /* ---------- connexion ---------- */
  const secret = kv('secret', () => randomBytes(32).toString('hex'));
  const sign = exp => createHmac('sha256', secret + password).update(String(exp)).digest('base64url');
  const logged = req => {
    const c = /(?:^|;\s*)dv=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
    return !!c && Number(c[1]) > now() && same(c[2], sign(c[1]));
  };
  const cookie = (v, age) => `dv=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${origin.startsWith('https:') ? '; Secure' : ''}`;
  const fails = new Map();
  const ip = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  function login(req, pass) {
    const k = ip(req), f = (fails.get(k) || []).filter(t => now() - t < 15 * MIN);
    if (f.length >= 8) throw new Refus(429, 'Trop d’essais. Attends 15 minutes.');
    if (!same(pass, password)) { if (fails.size > 5000) fails.clear(); fails.set(k, [...f, now()]); throw new Refus(401, 'Mot de passe incorrect.'); }
    fails.delete(k);
    const exp = now() + MONTH; return cookie(`${exp}.${sign(exp)}`, MONTH / 1000);
  }

  /* ---------- fichiers ---------- */
  const read = f => fs.readFileSync(path.join(HERE, f));
  const page = read('public/index.html').toString().replace('</title>', `</title>
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-192.png"><link rel="icon" href="/icon-192.png">
<script src="/client.js"></script>`);
  const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
  const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8';
  const FILES = {
    '/': [HTML, page], '/login': [HTML, read('public/login.html')], '/login.js': [JS, read('public/login.js')], '/client.js': [JS, read('public/client.js')], '/sw.js': [JS, read('public/sw.js')],
    '/manifest.webmanifest': ['application/manifest+json', read('public/manifest.webmanifest')],
    '/icon-192.png': ['image/png', read('public/icon-192.png')], '/icon-512.png': ['image/png', read('public/icon-512.png')],
    '/instagram.user.js': ['text/plain; charset=utf-8', read('instagram.user.js').toString().replace(/const APP = '[^']*'/, () => `const APP = ${JSON.stringify(origin + '/')}`)],
  };
  const HEAD = {
    'Content-Security-Policy': `default-src 'none'; script-src 'self' ${inline}; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-cache',
  };

  /* ---------- routes ---------- */
  async function body(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Refus(415, 'JSON attendu.');
    const parts = []; let n = 0;
    for await (const b of req) { n += b.length; if (n > 1e6) throw new Refus(413, 'Trop gros.'); parts.push(b); }
    let v; try { v = JSON.parse(Buffer.concat(parts)); } catch { throw new Refus(400, 'JSON invalide.'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Refus(400, 'Objet JSON attendu.');
    return v;
  }
  async function route(req, res) {
    const p = new URL(req.url, 'http://x').pathname, M = req.method;
    const send = (status, v, h = {}) => { res.writeHead(status, { ...HEAD, 'Content-Type': 'application/json; charset=utf-8', ...h }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    if (M === 'GET' && p === '/health') return send(200, { ok: true });
    if ((M === 'GET' || M === 'HEAD') && FILES[p]) {
      if (p === '/' && !logged(req)) { res.writeHead(302, { ...HEAD, Location: '/login' }); return res.end(); }
      res.writeHead(200, { ...HEAD, 'Content-Type': FILES[p][0] }); return res.end(FILES[p][1]);
    }
    if (p.startsWith('/api/agent')) {
      const t = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      if (!t || !same(t, agentToken)) throw new Refus(401, 'Jeton d’agent refusé.');
      if (M === 'POST' && p === '/api/agent') { const b = await body(req); return send(200, await agent({ ...b, source: 'api' })); }
      if (M === 'POST' && p === '/api/agent/hook') { await hook(await body(req)); res.writeHead(204); return res.end(); }
      throw new Refus(404, 'Inconnu.');
    }
    if (M !== 'GET' && req.headers.origin && req.headers.origin !== origin) throw new Refus(403, 'Origine refusée.');
    if (M === 'POST' && p === '/api/login') return send(200, { ok: true }, { 'Set-Cookie': login(req, (await body(req)).password) });
    if (!logged(req)) throw new Refus(401, 'Connecte-toi.');
    if (M === 'POST' && p === '/api/logout') return send(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    if (M === 'GET' && p === '/api/state') return send(200, {
      ai: !!ai, vapid: vapid.publicKey,
      docs: Object.fromEntries(Object.keys(COLS).map(c => [c, Object.fromEntries(all(c).map(({ id, ...d }) => [id, view(c, d)]))])),
    });
    if (M === 'GET' && p === '/api/events') {
      res.writeHead(200, { ...HEAD, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n'); live.add(res);
      const beat = setInterval(() => res.write(':\n\n'), 25000);
      return res.on('close', () => { clearInterval(beat); live.delete(res); });
    }
    const m = /^\/api\/doc\/([a-z]+)\/([^/]+)$/.exec(p);
    if (m && Object.hasOwn(COLS, m[1]) && ID.test(m[2])) {
      if (M === 'PUT') return send(200, put(m[1], m[2], await body(req)));
      if (M === 'DELETE') { del(m[1], m[2]); return send(200, { ok: true }); }
    }
    if (M === 'POST' && p === '/api/ask') return send(200, await ask(await body(req)));
    if (M === 'POST' && p === '/api/push') {
      const s = await body(req);
      if (!/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) throw new Refus(400, 'Abonnement invalide.');
      kvSet('subs', [...kv('subs', () => []).filter(x => x.endpoint !== s.endpoint), { endpoint: s.endpoint, keys: s.keys }].slice(-10));
      return send(200, { sent: await notify('Double voie', 'Les notifications fonctionnent sur cet appareil.') });
    }
    throw new Refus(404, 'Inconnu.');
  }
  const server = http.createServer((req, res) => route(req, res).catch(e => {
    if (!(e instanceof Refus)) console.error(e);
    if (res.headersSent) return res.end();
    res.writeHead(e instanceof Refus ? e.status : 500, { ...HEAD, 'Content-Type': 'application/json; charset=utf-8', ...(e.status === 413 ? { Connection: 'close' } : {}) });
    res.end(JSON.stringify({ error: e instanceof Refus ? e.message : 'Erreur du serveur.' }));
  }));
  return { server, tick, close: () => { for (const r of live) r.end(); server.close(); server.closeAllConnections(); db.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env, port = Number(e.PORT) || 3000;
  const app = createApp({
    dbPath: e.DB_PATH || path.join(HERE, 'double-voie.db'), password: e.APP_PASSWORD, agentToken: e.AGENT_TOKEN,
    origin: (e.APP_ORIGIN || `http://localhost:${port}`).replace(/\/$/, ''), contact: e.PUSH_CONTACT,
    ai: e.ANTHROPIC_API_KEY ? { client: new Anthropic({ timeout: 120e3 }), model: e.CLAUDE_MODEL || 'claude-opus-5-6', daily: Number(e.CLAUDE_DAILY_LIMIT) || 60 } : null,
  });
  app.server.listen(port, () => console.log(`Double voie écoute sur le port ${port}`));
  const t = setInterval(() => app.tick().catch(x => console.error(x)), 15e3);
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { clearInterval(t); app.close(); process.exit(0); });
}
