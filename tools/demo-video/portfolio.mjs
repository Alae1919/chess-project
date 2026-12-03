// Records the REXCHESS portfolio demo (French captions) against the live app.
//
// Unlike record.mjs, which needs `ng serve` (it reads Angular's dev-mode hooks to click the
// 3D board), this script only uses the DOM, so it works against a production build such as
// https://chessmind.eu. Games are played on the 2D board; the 3D scene appears in stills.
// It also saves stills of key screens to out/portfolio-shots/.
//
//   APP_URL=https://chessmind.eu API_URL=https://chessmind.eu/api npm run record:portfolio
//
// Optional: CHROME_PATH (a Chrome to drive), GL=swiftshader on machines without a GPU.
// The demo accounts alice@rexchess.dev and bob@rexchess.dev are deleted and recreated each run.
import { chromium } from 'playwright';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = process.env.APP_URL ?? 'http://localhost:4200';
const API = process.env.API_URL ?? 'http://localhost:8080/api';
const OUT = path.join(HERE, 'out');
const WORK = path.join(OUT, 'portfolio-work');
const SHOTS = path.join(OUT, 'portfolio-shots');
const CARDS = pathToFileURL(path.join(HERE, 'portfolio-cards.html')).href;

// Pages are laid out at 1280x720 CSS px and rendered at 1.5x, so frames are a real 1920x1080.
// (The screencast ignores an emulated device scale factor; it honours the browser-wide one.)
const VIEWPORT = { width: 1280, height: 720 };
const W = 1920, H = 1080, FPS = 30;
const FADE = 0.6;  // cross-fade between scenes (s)
const PANE = { w: 928, h: 522, y: 250, left: 20, right: 972 };

const ALICE = { username: 'alice', email: 'alice@rexchess.dev', password: 'demo-alice-2026' };
const BOB = { username: 'bob', email: 'bob@rexchess.dev', password: 'demo-bob-2026' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);

// ── ffmpeg ────────────────────────────────────────────────────────────────────

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`))));
  });
}

// PRESET=slow for the final cut on a fast machine; veryfast keeps a 2-CPU box usable.
const X264 = ['-c:v', 'libx264', '-preset', process.env.PRESET ?? 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS)];
// The finished film plays this much faster than real time (typing and engine waits feel long).
const SPEED = Number(process.env.SPEED ?? 1.25);
const fwd = (p) => p.replace(/\\/g, '/');

/** Screencast frames (variable rate, wall-clock stamped) -> constant-rate clip covering [t0, t1]. */
async function encodeFrames(frames, t0, t1, name) {
  let first = 0;
  frames.forEach((f, i) => { if (f.at <= t0) first = i; });
  const shown = frames.slice(first).filter((f, i) => i === 0 || f.at < t1);
  if (!shown.length) throw new Error(`${name}: no frames captured`);

  const lines = ['ffconcat version 1.0'];
  shown.forEach((f, i) => {
    const from = i === 0 ? t0 : f.at;
    const to = i + 1 < shown.length ? shown[i + 1].at : t1;
    lines.push(`file '${fwd(f.file)}'`, `duration ${Math.max(to - from, 0.001).toFixed(4)}`);
  });
  lines.push(`file '${fwd(shown[shown.length - 1].file)}'`);
  const list = path.join(WORK, `${name}.ffconcat`);
  fs.writeFileSync(list, lines.join('\n'));

  const out = path.join(WORK, `${name}.mp4`);
  const duration = Math.round((t1 - t0) * FPS) / FPS;
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list,
    '-vf', `fps=${FPS},scale=${W}:${H}:flags=lanczos,setsar=1`, '-t', duration.toFixed(3), ...X264, out]);
  return { file: out, duration };
}

// ── screencast recorder ───────────────────────────────────────────────────────

class Recorder {
  constructor(page, name) {
    this.page = page;
    this.name = name;
    this.dir = path.join(WORK, name);
    this.frames = [];
    this.writes = [];
    this.skew = Infinity; // wall clock minus screencast clock
  }

  async start() {
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', (f) => {
      const file = path.join(this.dir, `${String(this.frames.length).padStart(6, '0')}.jpg`);
      this.skew = Math.min(this.skew, now() - f.metadata.timestamp);
      this.frames.push({ file, ts: f.metadata.timestamp });
      this.writes.push(fs.promises.writeFile(file, Buffer.from(f.data, 'base64')));
      this.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
    await sleep(250);
  }

  async stop() {
    await this.cdp.send('Page.stopScreencast');
    await Promise.all(this.writes);
    await this.cdp.detach();
    for (const f of this.frames) f.at = f.ts + this.skew;
    log(`${this.name}: ${this.frames.length} frames`);
    return this.frames;
  }
}

/** Record one page from now until the returned function is called. */
async function recordScene(page, name) {
  const rec = new Recorder(page, name);
  await rec.start();
  const t0 = now();
  return async (tailMs = 0) => {
    await sleep(tailMs);
    const t1 = now();
    return encodeFrames(await rec.stop(), t0, t1, name);
  };
}


// ── API: fresh demo accounts ──────────────────────────────────────────────────

async function api(route, { method = 'GET', token, body } = {}) {
  const res = await fetch(API + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, data: text ? JSON.parse(text) : null };
}

/** Delete the demo account if an earlier run left it behind. */
async function resetUser(u) {
  const login = await api('/auth/login', { method: 'POST', body: { email: u.email, password: u.password } });
  // deleting an account asks for the password again
  if (login.ok) await api('/users/me', { method: 'DELETE', token: login.data.accessToken, body: { password: u.password } });
}

async function registerUser(u) {
  const r = await api('/auth/register', { method: 'POST', body: u });
  if (!r.ok) throw new Error(`could not register ${u.username}: ${r.status} ${JSON.stringify(r.data)}`);
}

// ── browser helpers ───────────────────────────────────────────────────────────

let browser;

async function newPage(emulation = { viewport: null }) {
  const ctx = await browser.newContext({ ...emulation, locale: 'fr-FR' });
  await ctx.addInitScript({ path: path.join(HERE, 'overlay.js') });
  const page = await ctx.newPage();
  page.pos = { x: VIEWPORT.width * 0.62, y: VIEWPORT.height * 0.55 };
  page.on('pageerror', (e) => log('page error:', e.message));
  return page;
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

async function moveTo(page, x, y, ms) {
  const { x: x0, y: y0 } = page.pos;
  const dist = Math.hypot(x - x0, y - y0);
  const duration = ms ?? Math.min(900, Math.max(320, 260 + dist * 0.55));
  const steps = Math.max(6, Math.round(duration / 18));
  for (let i = 1; i <= steps; i++) {
    const e = ease(i / steps);
    await page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e);
    await sleep(12);
  }
  page.pos = { x, y };
}

async function clickAt(page, x, y) {
  await moveTo(page, x, y);
  await sleep(120);
  await page.mouse.down();
  await sleep(70);
  await page.mouse.up();
  await sleep(160);
}

async function clickEl(page, target) {
  const loc = typeof target === 'string' ? page.locator(target).first() : target;
  await loc.waitFor({ state: 'visible', timeout: 15000 });
  // wait for smooth scrolling / animations to settle so the click lands where the element is
  let b = await loc.boundingBox();
  for (let i = 0; i < 40; i++) {
    await sleep(60);
    const next = await loc.boundingBox();
    const still = Math.abs(next.x - b.x) < 0.5 && Math.abs(next.y - b.y) < 0.5;
    b = next;
    if (still) break;
  }
  await clickAt(page, b.x + b.width / 2, b.y + b.height / 2);
}

async function typeInto(page, target, text) {
  await clickEl(page, target);
  await page.keyboard.type(text, { delay: 75 });
}

const caption = (page, title, sub = '') => page.evaluate(([t, s]) => window.__demo.caption(t, s), [title, sub]);
const hideCaption = (page) => page.evaluate(() => window.__demo.hideCaption());
const smoothScroll = (page, selector, block = 'start') =>
  page.evaluate(([s, b]) => document.querySelector(s)?.scrollIntoView({ behavior: 'smooth', block: b }), [selector, block]);

/** Put the drawn cursor where the mouse is (after a full page load it starts off-screen). */
async function showCursor(page) {
  await page.mouse.move(page.pos.x + 1, page.pos.y);
  await page.mouse.move(page.pos.x, page.pos.y);
}


// ── board helpers (production build: no Angular dev hooks, so the 2D board's DOM) ──

const toSquare = (alg) => ({ row: 8 - Number(alg[1]), col: alg.charCodeAt(0) - 97 });

/** Centre of a square on the 2D board, whichever side is at the bottom. */
async function squarePoint(page, alg) {
  const p = await page.evaluate(({ row, col }) => {
    const sqs = [...document.querySelectorAll('.board-stage app-chess-board .sq')];
    if (sqs.length !== 64) return null;
    // the top-left square carries the rank label: 8 when White is at the bottom, 1 when flipped
    const flipped = sqs[0].querySelector('.sq-coord--rank')?.textContent.trim() === '1';
    const r = sqs[flipped ? 63 - (row * 8 + col) : row * 8 + col].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, toSquare(alg));
  if (!p) throw new Error(`no 2D board square for ${alg}`);
  return p;
}

/** The legal-move hints for the selected piece, once the server has answered (best effort). */
async function waitForHints(page, timeout = 4000) {
  await page.waitForFunction(() => document.querySelector(
    '.board-stage .sq.hint, .board-stage .sq.capture, .board-stage [class*="hint"], .board-stage [class*="legal"]',
  ), null, { timeout }).catch(() => {});
}

async function clickSquare(page, alg) {
  const p = await squarePoint(page, alg);
  await clickAt(page, p.x, p.y);
}

async function playMove(page, from, to) {
  await clickSquare(page, from);
  await waitForHints(page);
  await sleep(500); // let the hints be seen
  await clickSquare(page, to);
}

const movesShown = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.notation-table__mv')].filter((td) => td.textContent.trim()).length);

async function waitForMoves(page, n, timeout = 25000) {
  await page.waitForFunction(
    (n) => [...document.querySelectorAll('.notation-table__mv')].filter((td) => td.textContent.trim()).length >= n,
    n, { timeout },
  );
}

/** Switch the game to the flat board (the choice is saved to the account) and wait for it. */
async function useFlatBoard(page) {
  await page.waitForSelector('.act-btn', { timeout: 60000 });
  if (await page.locator('.board-stage app-chess-board .sq').count() === 64) return;
  await page.locator('.act-btn', { hasText: 'Plateau' }).first().click();
  await page.locator('.bsp__mode', { hasText: '2D' }).first().click();
  await sleep(600);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('.board-stage app-chess-board .sq').length === 64, null, { timeout: 30000 });
  await sleep(800);
}

async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  // stills are for the portfolio: hide the drawn cursor and the caption bar for the picture
  await page.addStyleTag({ content: '#demo-cursor,#demo-caption,.demo-ripple{visibility:hidden!important}' }).then(async (tag) => {
    await sleep(80);
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    await tag.evaluate((el) => el.remove());
  });
  log(`still: ${name}.png`);
}

/** Quit any game an earlier run left open, so 'Lancer la partie' starts a fresh one. */
async function leaveGame(page) {
  if (!page.url().includes('/game/')) return;
  const quit = page.locator('.act-btn', { hasText: 'Quitter' }).first();
  if (await quit.count()) await quit.click().catch(() => {});
  await sleep(1500);
}

// ── scenes ────────────────────────────────────────────────────────────────────

async function recordCard(card, seconds) {
  const page = await newPage();
  await page.goto(`${CARDS}`);
  await page.evaluate(() => Promise.all([
    document.fonts.load('600 84px "Cormorant Garamond"'),
    document.fonts.load('italic 500 30px "Cormorant Garamond"'),
    document.fonts.load('500 16px "Jost"'),
    document.fonts.load('400 16px "Jost"'),
  ]));
  const stop = await recordScene(page, `card-${card}`);
  await page.evaluate((id) => document.getElementById(id).classList.remove('hidden'), card);
  const clip = await stop(seconds * 1000);
  await page.context().close();
  return clip;
}

/** Sign up, pick the engine with live analysis, and launch (the 3D scene loads off camera). */
async function sceneSignup(alice) {
  await alice.goto(`${APP}/register`, { waitUntil: 'networkidle' });
  await alice.waitForSelector('#username');
  await alice.evaluate(() => document.fonts.ready);
  const stop = await recordScene(alice, 'signup');
  await showCursor(alice);
  await sleep(400);
  await caption(alice, 'Création de compte', 'Spring Security · JWT avec refresh token');
  await typeInto(alice, '#username', ALICE.username);
  await typeInto(alice, '#email', ALICE.email);
  await typeInto(alice, '#password', ALICE.password);
  await sleep(300);
  await clickEl(alice, '.auth-submit');
  await alice.waitForURL('**/home', { timeout: 30000 });
  await hideCaption(alice);

  await alice.waitForSelector('.mode-card');
  await sleep(900);
  await caption(alice, 'Choisir un adversaire', 'Moteur Java à 6 niveaux · partie locale · en ligne classé');
  for (const i of [1, 2]) {
    const b = await alice.locator('.mode-card').nth(i).boundingBox();
    await moveTo(alice, b.x + b.width * 0.55, b.y + b.height / 2);
    await sleep(350);
  }
  await clickEl(alice, alice.locator('.mode-card').nth(0));
  await clickEl(alice, alice.locator('.opt-btn:visible', { hasText: 'Moyen' }).first());
  await clickEl(alice, alice.locator('.opt-btn:visible', { hasText: 'Blancs' }).first());
  const analysis = alice.locator('.toggle:visible').nth(3);
  if (!(await analysis.getAttribute('class')).includes('on')) await clickEl(alice, analysis);
  await sleep(700);
  await shot(alice, 'accueil-choix-adversaire');
  await hideCaption(alice);
  await clickEl(alice, '.launch__go');
  return stop(400);
}

/** A few moves against the engine with live analysis, on the flat board. */
async function sceneSoloGame(alice) {
  await alice.waitForURL('**/game/**', { timeout: 30000 });
  await useFlatBoard(alice);
  const stop = await recordScene(alice, 'solo');
  alice.pos = { x: 900, y: 600 };
  await showCursor(alice);
  await sleep(500);
  await caption(alice, 'Chaque coup est validé par le moteur Java', 'Coups légaux affichés · notation · pendules côté serveur');
  const plan = [['e2', 'e4'], ['g1', 'f3'], ['f1', 'c4'], ['b1', 'c3'], ['d2', 'd3'], ['h2', 'h3']];
  let played = 0;
  for (const [from, to] of plan) {
    if (played === 4) break;
    if (played === 2) await caption(alice, 'Analyse en temps réel', 'Évaluation de la position par le moteur (alpha-bêta + NNUE)');
    const before = await movesShown(alice);
    await playMove(alice, from, to);
    try {
      await waitForMoves(alice, before + 2); // our move and the engine's reply
    } catch {
      log(`move ${from}${to} not accepted, skipping`);
      await alice.keyboard.press('Escape');
      continue;
    }
    played++;
    await sleep(900);
  }
  await shot(alice, 'partie-ia-2d-analyse');
  const hint = alice.locator('.dock__btn', { hasText: 'Indice' }).first();
  if (await hint.count()) {
    await caption(alice, 'Un indice si besoin', 'Le moteur propose le meilleur coup');
    await clickEl(alice, hint);
    await sleep(2200);
    await shot(alice, 'partie-ia-indice');
  }
  await hideCaption(alice);
  return stop(900);
}

/** Alice challenges Bob, Bob accepts, and they play a short game in two browsers side by side. */
async function sceneOnline(alice, bob) {
  await leaveGame(alice);
  await bob.goto(`${APP}/online`);
  await alice.goto(`${APP}/online`);
  await Promise.all([alice.waitForSelector('.seg__btn'), bob.waitForSelector('.seg__btn')]);
  await sleep(2000); // lobby sockets connect
  await showCursor(alice);
  bob.pos = { x: 900, y: 420 };
  await showCursor(bob);

  const recA = new Recorder(alice, 'online-alice');
  const recB = new Recorder(bob, 'online-bob');
  await Promise.all([recA.start(), recB.start()]);
  const t0 = now();
  const captions = [];
  const say = (cap, sub) => captions.push({ at: now() - t0, cap, sub });

  await sleep(600);
  say('Défier un ami par son pseudo', 'API REST + WebSocket du lobby');
  await clickEl(alice, alice.locator('.seg__btn', { hasText: 'Défier un ami' }));
  await typeInto(alice, '.search-input', BOB.username);
  await clickEl(alice, alice.locator('.search-result-item', { hasText: BOB.username }));
  await sleep(400);
  await clickEl(alice, alice.locator('.time', { hasText: 'Blitz' }));
  await clickEl(alice, '.cta-block');

  await bob.waitForSelector('.invitation-toast', { timeout: 15000 });
  say('L’invitation arrive instantanément', 'Bob accepte : les deux joueurs rejoignent la partie');
  await sleep(1400);
  await clickEl(bob, '.invitation-toast .btn-accept');

  await Promise.all([alice.waitForURL('**/game/**'), bob.waitForURL('**/game/**')]);
  await Promise.all([useFlatBoard(alice), useFlatBoard(bob)]);
  await sleep(1200);
  say('Coups et chat synchronisés en temps réel', 'Pendules tenues par le serveur · reconnexion et abandon gérés');

  // Alice is White when her board isn't flipped
  const aliceWhite = await alice.evaluate(() => {
    const sqs = document.querySelectorAll('.board-stage app-chess-board .sq');
    return sqs[0]?.querySelector('.sq-coord--rank')?.textContent.trim() === '8';
  });
  const white = aliceWhite ? alice : bob;
  const black = aliceWhite ? bob : alice;
  // Alice delivers mate either way: the scholar's mate as White, the fool's mate as Black
  const plies = aliceWhite
    ? [['e2', 'e4'], ['e7', 'e5'], ['f1', 'c4'], ['b8', 'c6'], ['d1', 'h5'], ['g8', 'f6'], ['h5', 'f7']]
    : [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']];
  log(`online: alice plays ${aliceWhite ? 'white' : 'black'}`);

  for (let i = 0; i < plies.length; i++) {
    const mover = i % 2 === 0 ? white : black;
    if (i === plies.length - 1) say('Mat détecté par le serveur', 'Les deux classements Elo sont mis à jour');
    await playMove(mover, ...plies[i]);
    await Promise.all([waitForMoves(alice, i + 1), waitForMoves(bob, i + 1)]);
    await sleep(500);

    if (i === 1) {
      try { // a quick exchange in the chat
        await clickEl(bob, bob.locator('.tabs__btn', { hasText: 'Chat' }));
        await clickEl(alice, alice.locator('.tabs__btn', { hasText: 'Chat' }));
        const input = '.chat-pane .chat-input, .chat-pane input, .chat-pane textarea';
        await typeInto(alice, input, 'Bonne partie !');
        await alice.keyboard.press('Enter');
        await sleep(900);
        await typeInto(bob, input, 'Merci, toi aussi !');
        await bob.keyboard.press('Enter');
        await sleep(1100);
        await shot(alice, 'en-ligne-chat');
      } catch (e) {
        log('chat skipped:', e.message.split('\n')[0]);
      }
      await clickEl(alice, alice.locator('.tabs__btn', { hasText: 'Notation' })).catch(() => {});
      await clickEl(bob, bob.locator('.tabs__btn', { hasText: 'Notation' })).catch(() => {});
      await sleep(300);
    }
  }

  await Promise.all([alice.waitForSelector('app-game-over-dialog', { timeout: 15000 }), bob.waitForSelector('app-game-over-dialog', { timeout: 15000 })]).catch(() => {});
  await sleep(3200);
  await shot(alice, 'en-ligne-fin-de-partie');
  const t1 = now();
  const [framesA, framesB] = await Promise.all([recA.stop(), recB.stop()]);
  const [left, right] = await Promise.all([
    encodeFrames(framesA, t0, t1, 'online-alice'),
    encodeFrames(framesB, t0, t1, 'online-bob'),
  ]);
  return composeSplit(left, right, captions, t1 - t0);
}

async function sceneAccount(alice) {
  await alice.goto(`${APP}/account`, { waitUntil: 'networkidle' });
  await alice.evaluate(() => document.fonts.ready);
  await sleep(2500);
  const stop = await recordScene(alice, 'account');
  alice.pos = { x: 700, y: 360 };
  await showCursor(alice);
  await sleep(400);
  await caption(alice, 'Profil, historique et classement', 'Statistiques · parties jouées · évolution Elo');
  await sleep(1800);
  await shot(alice, 'compte-profil');
  await alice.mouse.wheel(0, 500);
  await sleep(2200);
  await hideCaption(alice);
  return stop(700);
}

// ── post-production ───────────────────────────────────────────────────────────

// ── post-production ───────────────────────────────────────────────────────────

async function overlayImage(name, query) {
  const page = await newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto(`${CARDS}?${new URLSearchParams(query)}`);
  await page.evaluate(() => Promise.all([
    document.fonts.load('500 64px "Cormorant Garamond"'),
    document.fonts.load('500 34px "Jost"'),
    document.fonts.load('400 18px "Jost"'),
  ]));
  const file = path.join(WORK, `${name}.png`);
  await page.screenshot({ path: file, omitBackground: !query.splitbg });
  await page.context().close();
  return file;
}

/** Both players' recordings side by side, with a header, labels and timed captions. */
async function composeSplit(left, right, captions, total) {
  const duration = Math.round(total * FPS) / FPS;
  const bg = await overlayImage('split-bg', { splitbg: 1 });
  const frame = await overlayImage('split-frame', {
    split: 'frame', ln: ALICE.username, lm: '· navigateur 1', rn: BOB.username, rm: '· navigateur 2',
  });
  const caps = [];
  for (const [i, c] of captions.entries()) {
    const end = i + 1 < captions.length ? captions[i + 1].at : duration;
    caps.push({ ...c, end, file: await overlayImage(`split-cap-${i}`, { split: 'cap', cap: c.cap, sub: c.sub }) });
  }

  // Only the background loops (bounded by -t); the frame and captions are single images that
  // overlay keeps showing. Looping every image at 1080p made ffmpeg buffer gigabytes of frames.
  const inputs = ['-loop', '1', '-framerate', String(FPS), '-t', duration.toFixed(3), '-i', bg, '-i', left.file, '-i', right.file, '-i', frame];
  caps.forEach((c) => inputs.push('-i', c.file));

  const f = [
    `[1:v]scale=${PANE.w}:${PANE.h}:flags=lanczos[l]`,
    `[2:v]scale=${PANE.w}:${PANE.h}:flags=lanczos[r]`,
    `[0:v][l]overlay=${PANE.left}:${PANE.y}[a]`,
    `[a][r]overlay=${PANE.right}:${PANE.y}[b]`,
    `[b][3:v]overlay=0:0[v0]`,
  ];
  caps.forEach((c, i) => {
    f.push(`[v${i}][${4 + i}:v]overlay=0:0:enable='between(t,${c.at.toFixed(3)},${c.end.toFixed(3)})'[v${i + 1}]`);
  });

  const out = path.join(WORK, 'online.mp4');
  await ffmpeg([...inputs, '-filter_complex', f.join(';'), '-map', `[v${caps.length}]`, '-t', duration.toFixed(3), ...X264, out]);
  return { file: out, duration };
}

/** Join the scenes with short cross-fades. */
async function assemble(clips, outFile) {
  const inputs = clips.flatMap((c) => ['-i', c.file]);
  // setpts first: with ffmpeg 7 a setpts after fps drops the constant frame rate xfade needs
  const f = clips.map((_, i) => `[${i}:v]setpts=PTS-STARTPTS,settb=AVTB,fps=${FPS}[s${i}]`);
  let prev = 's0';
  let length = clips[0].duration;
  for (let i = 1; i < clips.length; i++) {
    const offset = length - FADE;
    f.push(`[${prev}][s${i}]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(3)}[x${i}]`);
    prev = `x${i}`;
    length += clips[i].duration - FADE;
  }
  f.push(`[${prev}]fade=t=in:st=0:d=0.4,fade=t=out:st=${(length - 0.8).toFixed(3)}:d=0.8,setpts=PTS/${SPEED},fps=${FPS}[final]`);
  await ffmpeg([...inputs, '-filter_complex', f.join(';'), '-map', '[final]', ...X264, '-movflags', '+faststart', outFile]);
  return length / SPEED;
}


// ── main ──────────────────────────────────────────────────────────────────────

function launchArgs() {
  const gl = process.env.GL ?? (process.platform === 'win32' ? 'd3d11' : 'swiftshader');
  const glArgs = gl === 'swiftshader'
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : [`--use-angle=${gl}`, '--enable-gpu', '--force_high_performance_gpu'];
  return [...glArgs, '--ignore-gpu-blocklist',
    `--force-device-scale-factor=${W / VIEWPORT.width}`, `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];
}

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  for (const [url, what] of [[`${APP}/`, 'frontend'], [`${API}/auth/login`, 'backend']]) {
    const ok = await fetch(url, { method: what === 'backend' ? 'POST' : 'GET' }).then(() => true, () => false);
    if (!ok) throw new Error(`${what} is not reachable at ${url}`);
  }

  log('resetting demo accounts');
  await resetUser(ALICE);
  await resetUser(BOB);
  await registerUser(BOB); // Alice signs up on camera

  browser = await chromium.launch({
    headless: !process.env.HEADED,
    ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }),
    args: launchArgs(),
  });

  try {
    // Off camera: Bob signs in and switches his boards to 2D (saved to his account).
    const bob = await newPage();
    await bob.goto(`${APP}/login`);
    await bob.fill('#email', BOB.email);
    await bob.fill('#password', BOB.password);
    await bob.click('.auth-submit');
    await bob.waitForURL('**/home');
    await bob.locator('.mode-card').nth(0).click();
    await bob.click('.launch__go');
    await bob.waitForURL('**/game/**');
    await useFlatBoard(bob);
    await leaveGame(bob);

    const clips = [];
    log('scene: title card');
    clips.push(await recordCard('title', 4.6));

    const alice = await newPage();
    log('scene: sign up and pick the engine');
    clips.push(await sceneSignup(alice));
    log('scene: game vs engine');
    clips.push(await sceneSoloGame(alice));
    log('scene: online game');
    try {
      clips.push(await sceneOnline(alice, bob));
    } catch (err) {
      log('online scene failed, leaving it out:', err.message.split('\n')[0]);
      for (const [i, p] of [alice, bob].entries()) await p.screenshot({ path: path.join(OUT, `online-failure-${i}.png`) }).catch(() => {});
    }
    log('scene: account');
    try {
      clips.push(await sceneAccount(alice));
    } catch (err) {
      log('account scene failed, leaving it out:', err.message.split('\n')[0]);
    }
    log('scene: end card');
    clips.push(await recordCard('end', 6));

    const outFile = path.join(OUT, 'rexchess-portfolio.mp4');
    log('assembling');
    const length = await assemble(clips, outFile);
    log(`done: ${outFile} (${length.toFixed(1)} s)`);
  } catch (err) {
    const pages = browser.contexts().flatMap((c) => c.pages());
    for (const [i, p] of pages.entries()) {
      await p.screenshot({ path: path.join(OUT, `failure-${i}.png`) }).catch(() => {});
    }
    throw err;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
