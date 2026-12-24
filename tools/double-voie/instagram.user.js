// ==UserScript==
// @name         Double voie : Instagram sous contrôle
// @description  N'ouvre d'Instagram que ce que Double voie a autorisé : messages, stories ou vidéos des comptes suivis, pour un temps limité.
// @version      1.0.0
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @run-at       document-start
// @inject-into  content
// @grant        none
// @noframes
// ==/UserScript==
(() => {
  'use strict';
  const APP = 'https://claude.ai/artifact/6aYEFzrwkCCtLQmSyZsurr';
  const KEY = 'double-voie';
  const MAX = 20 * 60e3; // un laissez-passer ne dépasse jamais 20 minutes

  const POST = /^(\/[\w.]+)?\/(p|reel)\/[\w-]+\/?$/;
  const MODES = {
    messages: { nom: 'Messages', home: '/direct/inbox/', ok: p => p.startsWith('/direct/') },
    stories: { nom: 'Stories', home: '/', ok: p => p === '/' || p.startsWith('/stories/') },
    suivis: { nom: 'Comptes suivis', home: '/?variant=following', ok: p => p === '/' || POST.test(p) },
  };
  // Connexion et vérifications de sécurité : toujours possibles avec un laissez-passer
  const LOGIN = /^\/(accounts\/(login|onetap|two_factor|password|suspended)|challenge|auth_platform|two_factor|consent)(\/|$)/;

  const CSS = `
    html[data-dv] a[href^="/explore"], html[data-dv] a[href^="/reels/"] { display: none !important }
    html[data-dv=stories][data-dv-home], html[data-dv=stories][data-dv-home] body { overflow-y: hidden !important }
    html[data-dv=stories][data-dv-home] article { display: none !important }
    html[data-dv=suivis][data-dv-home] article:not(:has(video)) { display: none !important }
    html[data-dv=stop] { overflow: hidden !important }
    html[data-dv=stop] body { visibility: hidden !important }
    #dv-stop { position: fixed; inset: 0; z-index: 2147483647; background: #2340ff; color: #fff; display: flex; flex-direction: column;
      justify-content: center; align-items: flex-start; gap: 20px; padding: 32px; font: 18px/1.5 system-ui, sans-serif }
    #dv-stop b { font-size: 36px; line-height: 1.1 }
    #dv-stop a { background: #fff; color: #1a2fc4; padding: 14px 20px; border-radius: 8px; font-weight: 600; text-decoration: none }
    #dv-pill { position: fixed; right: 0; top: 38%; z-index: 2147483646; background: #2340ff; color: #fff; padding: 12px 10px; border-radius: 10px 0 0 10px;
      font: 600 14px/1.3 system-ui, sans-serif; text-align: center; text-decoration: none; font-variant-numeric: tabular-nums }`;

  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* sans stockage, tout reste bloqué */ } },
  };

  // Laissez-passer reçu de Double voie : #dv=<mode>.<fin en ms>
  const m = /^#dv=([a-z]+)\.(\d{13})$/.exec(location.hash);
  if (m && MODES[m[1]] && Number(m[2]) <= Date.now() + MAX) {
    store.set({ mode: m[1], fin: Number(m[2]) });
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  let root = null;
  const style = document.createElement('style');
  style.textContent = CSS;

  // Si Instagram annule notre redirection, on s'arrête au lieu de recharger sans fin
  function redirect(url) {
    let n = [];
    try { n = JSON.parse(sessionStorage.getItem(KEY)) || []; } catch { /* rien */ }
    n = n.filter(t => Date.now() - t < 10e3).concat(Date.now());
    try { sessionStorage.setItem(KEY, JSON.stringify(n)); } catch { /* rien */ }
    if (n.length > 4) { looping = true; return; }
    location.replace(url);
  }

  function stop(titre, texte, hash) {
    root.dataset.dv = 'stop';
    document.querySelectorAll('video, audio').forEach(v => v.pause());
    document.getElementById('dv-pill')?.remove();
    if (document.getElementById('dv-stop')) return;
    const box = document.createElement('div');
    box.id = 'dv-stop';
    const b = document.createElement('b'), p = document.createElement('span'), a = document.createElement('a');
    b.textContent = titre; p.textContent = texte; a.textContent = 'Retour à Double voie'; a.href = APP + hash;
    box.append(b, p, a);
    root.append(box);
  }

  let leaving = '', looping = false;
  function tick() {
    root = document.documentElement;
    if (!root) return;
    if (!style.isConnected) root.append(style);
    const pass = store.get(), mode = MODES[pass?.mode];
    if (!mode || !(pass.fin <= Date.now() + MAX)) return stop('Instagram est fermé', 'Passe par Double voie pour l’ouvrir.', '#pause');
    const left = pass.fin - Date.now();
    if (left <= 0) return stop('Temps écoulé', 'C’est fini pour cette fois. Retourne à ta tâche.', '#fin');

    if (looping) return stop('Instagram a changé', 'Ce mode ne marche plus. Dis-le à Claude pour mettre le script à jour.', '#fin');
    document.getElementById('dv-stop')?.remove();
    const path = location.pathname, login = LOGIN.test(path);
    root.dataset.dv = pass.mode;
    root.toggleAttribute('data-dv-home', path === '/');
    const wrong = !login && (!mode.ok(path) || (pass.mode === 'suivis' && path === '/' && !location.search.includes('variant=following')));
    if (wrong) {
      if (leaving !== location.href) { leaving = location.href; redirect(mode.home); }
      return;
    }
    leaving = '';
    let pill = document.getElementById('dv-pill');
    if (!pill) {
      pill = document.createElement('a');
      pill.id = 'dv-pill';
      pill.href = APP + '#fin';
      root.append(pill);
    }
    const s = Math.ceil(left / 1000), t = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    if (pill.dataset.t !== t) {
      pill.dataset.t = t;
      pill.textContent = t + ' Quitter';
      pill.setAttribute('aria-label', mode.nom + ', reste ' + t + '. Quitter');
    }
  }
  tick();
  if (!root) new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); tick(); } }).observe(document, { childList: true });
  setInterval(tick, 250); // Instagram change de page sans recharger : on surveille l'adresse
})();
