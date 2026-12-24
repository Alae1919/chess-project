import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './server.js';

const PASS = 'mot de passe de test', TOKEN = 'jeton-de-test-assez-long-123456', MIN = 60e3;
process.env.TZ = 'Europe/Paris';

async function setup(t, extra = {}) {
  const s = { now: new Date('2026-12-24T10:00:00').getTime(), pushed: [] };
  const app = createApp({ dbPath: ':memory:', password: PASS, agentToken: TOKEN, origin: 'https://focus.test', now: () => s.now,
    push: { sendNotification: async (_, b) => { s.pushed.push(JSON.parse(b)); if (s.fail) throw { statusCode: s.fail }; } }, ...extra });
  await new Promise(r => app.server.listen(0, r)); t.after(app.close);
  const url = 'http://127.0.0.1:' + app.server.address().port;
  s.req = async (method, path, body, headers = {}) => {
    const r = await fetch(url + path, { method, redirect: 'manual', headers: { ...(s.cookie ? { cookie: s.cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
    const x = await r.text(); let v = x; try { v = JSON.parse(x); } catch { /* texte */ } return { status: r.status, headers: r.headers, body: v };
  };
  s.login = async () => { const r = await s.req('POST', '/api/login', { password: PASS }); s.cookie = r.headers.get('set-cookie').split(';')[0]; };
  s.agent = (b, path = '/api/agent') => s.req('POST', path, b, { authorization: 'Bearer ' + TOKEN });
  s.state = async () => (await s.req('GET', '/api/state')).body.docs;
  s.tick = app.tick; s.url = url; return s;
}

test('rien sans connexion, et les essais sont limités', async t => {
  const s = await setup(t);
  assert.equal((await s.req('GET', '/')).status, 302);
  for (const p of ['/api/state', '/api/events']) assert.equal((await s.req('GET', p)).status, 401);
  assert.equal((await s.req('PUT', '/api/doc/tasks/a', { x: 1 })).status, 401);
  for (let i = 0; i < 8; i++) assert.equal((await s.req('POST', '/api/login', { password: 'faux' })).status, 401);
  assert.equal((await s.req('POST', '/api/login', { password: PASS })).status, 429);
  s.now += 16 * MIN; await s.login(); assert.equal((await s.req('GET', '/api/state')).status, 200);
  s.cookie = s.cookie.replace(/dv=\d/, 'dv=9'); assert.equal((await s.req('GET', '/api/state')).status, 401);
});

test('documents, origine et temps réel', async t => {
  const s = await setup(t); await s.login();
  const es = await fetch(s.url + '/api/events', { headers: { cookie: s.cookie } }), rd = es.body.getReader();
  await rd.read();
  assert.equal((await s.req('PUT', '/api/doc/tasks/a', { title: 'x' })).status, 200);
  assert.match(new TextDecoder().decode((await rd.read()).value), /"c":"tasks","id":"a"/); await rd.cancel();
  assert.deepEqual((await s.state()).tasks, { a: { title: 'x' } });
  assert.equal((await s.req('PUT', '/api/doc/tasks/a', { x: 1 }, { origin: 'https://mechant.test' })).status, 403);
  assert.equal((await s.req('PUT', '/api/doc/kv/a', { x: 1 })).status, 404);
  await s.req('DELETE', '/api/doc/tasks/a'); assert.deepEqual((await s.state()).tasks, {});
});

test('un agent envoie ses états', async t => {
  const s = await setup(t); await s.login();
  await s.req('POST', '/api/push', { endpoint: 'https://push.test/1', keys: { p256dh: 'a', auth: 'b' } }); s.pushed.length = 0;
  assert.equal((await s.req('POST', '/api/agent', { state: 'working' })).status, 401);
  assert.equal((await s.agent({ state: 'nimporte' })).status, 400);
  await s.agent({ id: 'j1', title: 'Cache', state: 'working', est: 20 });
  await s.agent({ id: 'j1', state: 'waiting', message: 'Quelle durée ?' });
  await s.agent({ id: 'j1', state: 'finished', summary: 'Voilà.' });
  const [r, ...rest] = Object.values((await s.state()).runs); assert.equal(rest.length, 0);
  assert.deepEqual([r.title, r.state, r.est, r.summary, r.status], ['Cache', 'finished', 20, 'Voilà.', 'running']);
  assert.deepEqual(s.pushed.map(p => p.title), ['Ton agent t’attend', 'Ton agent a fini']);
  assert.equal((await s.req('GET', '/api/state', null, { cookie: '', authorization: 'Bearer ' + TOKEN })).status, 401);
});

test('hooks Claude Code', async t => {
  const s = await setup(t); await s.login(); const h = b => s.agent({ session_id: 's1', cwd: '/x/mon-projet', ...b }, '/api/agent/hook');
  await h({ hook_event_name: 'Stop', last_assistant_message: 'orphelin' }); assert.deepEqual((await s.state()).runs, {});
  assert.equal((await h({ hook_event_name: 'UserPromptSubmit', prompt: 'Ajoute le cache\ndétails' })).status, 204);
  await h({ hook_event_name: 'Notification', message: 'Autorisation ?' });
  await h({ hook_event_name: 'Stop', last_assistant_message: 'Fait.' });
  let [[id, r]] = Object.entries((await s.state()).runs);
  assert.deepEqual([r.title, r.project, r.state, r.summary], ['Ajoute le cache', 'mon-projet', 'finished', 'Fait.']);
  await s.req('PUT', '/api/doc/runs/' + id, { ...r, status: 'test' }); await h({ hook_event_name: 'UserPromptSubmit', prompt: 'Suite' });
  assert.equal(Object.keys((await s.state()).runs).length, 2);
  s.now += 25 * 60 * MIN; await s.tick(); assert.deepEqual(Object.keys((await s.state()).runs), [id]);
});

test('le code reste caché 24 heures', async t => {
  const s = await setup(t); await s.login(); const put = d => s.req('PUT', '/api/doc/vault/code', d), v = async () => (await s.state()).vault.code;
  await put({ code: '1234', state: 'setup' }); assert.equal((await v()).code, '1234');
  await put({ state: 'on' }); assert.equal((await v()).code, '');
  await put({ state: 'setup', code: '0000' }); assert.equal((await v()).code, '');
  assert.equal((await put({ state: 'seen', asked: 1 })).status, 403);
  await put({ state: 'on', asked: 1 }); assert.equal((await put({ state: 'seen' })).status, 403);
  assert.equal((await s.req('DELETE', '/api/doc/vault/code')).status, 403);
  s.now += 24 * 60 * MIN; assert.equal((await put({ state: 'seen' })).body.code, '1234');
  await put({ code: '5678', state: 'setup' }); assert.deepEqual([(await v()).code, (await v()).prev], ['5678', '1234']);
});

test('rappels : une fois chacun, et abonnements morts retirés', async t => {
  const s = await setup(t); await s.login();
  await s.req('POST', '/api/push', { endpoint: 'https://push.test/1', keys: { p256dh: 'a', auth: 'b' } }); s.pushed.length = 0;
  await s.req('PUT', '/api/doc/meta/active', { kind: 'work', title: 'Lire', start: s.now, min: 5 });
  await s.tick(); assert.equal(s.pushed.length, 0);
  s.now += 5 * MIN; await s.tick(); await s.tick(); assert.deepEqual(s.pushed.map(p => p.title), ['Temps écoulé']);
  s.now = new Date('2026-12-24T18:43:00').getTime(); await s.tick(); await s.tick();
  assert.equal(s.pushed.length, 2); assert.match(s.pushed[1].body, /2 candidature/);
  s.fail = 410; s.now += 24 * 60 * MIN; await s.tick(); s.now += 24 * 60 * MIN; await s.tick(); assert.equal(s.pushed.length, 3);
});

test('Claude : format, limite du jour et refus', async t => {
  let stop = 'end_turn', seen;
  const client = { beta: { messages: { create: async p => { seen = p; return { stop_reason: stop, content: [{ type: 'thinking' }, { type: 'text', text: '{"ok":true,"feedback":"x"}' }] }; } } } };
  const s = await setup(t, { ai: { client, model: 'm', daily: 2 } }); await s.login(); const ask = () => s.req('POST', '/api/ask', { prompt: 'p', kind: 'judge' });
  assert.deepEqual((await ask()).body, { ok: true, feedback: 'x' }); assert.equal(seen.output_config.format.type, 'json_schema');
  stop = 'refusal'; assert.equal((await ask()).status, 502); assert.equal((await ask()).status, 429);
});

test('le script Instagram pointe vers ce serveur', async t => {
  const s = await setup(t); assert.match((await s.req('GET', '/instagram.user.js')).body, /const APP = "https:\/\/focus\.test\/"/);
});
