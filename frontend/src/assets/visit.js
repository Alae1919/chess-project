// Tells the portfolio's /api/visit that someone opened the site, once per browser tab, so that I get a
// notification on my phone (portfolio repository: src/app/api/visit). It sends the page's path and the
// referring site, nothing about the account. Opening any page with ?me=1 turns it off for good in that
// browser (my own visits), ?me=0 turns it back on. A file rather than an inline script: see the
// Content-Security-Policy, which also has to allow this address in connect-src.
(function () {
  var HUB = 'https://alae-el-haouat.vercel.app/api/visit';
  // nothing from a development server or a test
  if (!/^(www\.)?chessmind\.eu$/.test(location.hostname) || navigator.webdriver) return;
  try {
    var me = new URLSearchParams(location.search).get('me');
    if (me === '1') localStorage.setItem('visit:me', '1');
    if (me === '0') localStorage.removeItem('visit:me');
    if (localStorage.getItem('visit:me') || sessionStorage.getItem('visit:sent')) return;
    sessionStorage.setItem('visit:sent', '1');
    navigator.sendBeacon(HUB, JSON.stringify({ path: location.pathname, referrer: document.referrer }));
  } catch (e) {
    // storage blocked: no notification, and nothing breaks
  }
})();
