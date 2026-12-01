/* The Hard Part service worker — offline app shell, served FROM THE CACHE.
   The app is a slim index.html spine + css/*.css + js/*.js modules, fully local-first
   (no accounts, no cloud, no telemetry). The whole shell is cached at install, and every
   launch is answered from that cache: no network on the launch path at all.

   WHY CACHE-FIRST (was network-first until v2.3.0). Measured 2026-11-30: network-first
   re-downloaded the whole shell on every online launch (26 files, 1.2 MB), and on a
   connection that connects but never answers (one bar at the gym) the app did not open
   in 30 s although every file it needed was already cached. Cache-first opens instantly
   on any network, and an update costs one background download instead of one per launch.

   HOW AN UPDATE REACHES AN INSTALLED COPY — two platforms, one rule (download everything,
   verify, switch in one step, reload the page once when it is safe):

   WEB / installed PWA
     1. On launch (and on resume, at most hourly — see js/init.js) the browser re-fetches
        THIS file. Any byte change makes it install the new worker in the background.
     2. install fetches every SHELL file with cache:'no-store' (never a stale copy from the
        browser's HTTP cache — the old cause of mixed old/new files) and only THEN writes
        them, all or nothing. A failed download leaves the working version untouched.
     3. activate drops the old cache and takes over; the open page reloads itself ONCE
        onto the new shell (js/init.js — never in the middle of a check-in).

   ANDROID APK (v2.4.1) — LIVE UPDATE
     Inside the APK this file is baked into the app, so step 1 above can never see a newer
     one. Instead THIS WORKER fetches the shell from the published site (LIVE_URL):
     1. On launch (and when the page pings on resume) it reads LIVE_URL/shell.json — the
        manifest tools/_shellcheck.js --stamp writes: { version, sum, files }.
     2. If that is a newer shell than the one running, it downloads every file, recomputes
        the checksum and compares it with the manifest (a deploy still propagating serves a
        mix of old and new files for a few minutes — a mix never passes), and writes them
        to their own cache.
     3. Only then it flips one pointer (cache thp-meta) to that cache and tells the page,
        which reloads once when safe. From then on the shell is served from that cache;
        the files inside the APK stay as the baseline it falls back to.
     The updater lives HERE and not in the page on purpose: this file is not part of the
     shell, so a broken release can never break the thing that would deliver its fix.
     A new APK always wins over an older or equal downloaded shell (see activate).
     Only a change to this file or to the Android wrapper itself still needs a new APK.

   THE SHIPPING RULE (load-bearing — under cache-first a shell change that does not
   change this file NEVER reaches an installed copy):
     • bump CACHE with APP_VERSION in js/config.js (one app, one version), and
     • run `node tools/_shellcheck.js --stamp` — it rewrites SHELL_SUM below and shell.json
       from the shell files' contents. `node tools/_shellcheck.js` (no flag) is the gate: it
       fails when the stamp is stale, a SHELL file is missing, or the page uses a file SHELL
       does not list. The Pages deploy runs it and refuses to publish a stale shell. */
const CACHE = 'thp-shell-v2.4.1';
const SHELL_SUM = 'f437acb04929a1c4';   // stamped by tools/_shellcheck.js --stamp: changes this file's bytes (web update) and names the bundled shell (APK live update)
const SHELL = [
  './', './index.html', './manifest.json',
  './logo.webp', './icon-192.png',
  './fonts/fraunces-latin-var.woff2', './fonts/ibm-plex-sans-latin-var.woff2',
  './fonts/ibm-plex-mono-latin-400.woff2', './fonts/ibm-plex-mono-latin-500.woff2',
  './css/base.css', './css/components.css', './css/figures.css', './css/screens.css',
  './js/sprite.js', './js/config.js', './js/state.js', './js/program.js',
  './js/figure-poses.js', './js/figure.js', './js/foot.js',
  './js/engine.js', './js/storage.js', './js/util.js', './js/ui.js', './js/screens.js', './js/init.js',
];
// The large install icons (icon-512, icon-maskable-512) are deliberately NOT in SHELL: the
// browser fetches them itself when the app is installed; the running app never shows them.

// ---- which cache is the shell? ----
// Web: always CACHE. APK: CACHE (the bundled files) until a live update has been downloaded,
// then the cache the pointer names. One lookup, used by every request.
const NATIVE = new URL(self.location.href).searchParams.get('native') === '1';   // js/init.js registers 'sw.js?native=1' inside the APK
const LIVE_URL = 'https://barknard.github.io/foundation-protocol-web/';          // the published site the APK updates from
const META = 'thp-meta', LIVE_KEY = './__live', LIVE_PREFIX = 'thp-live-';
const VERSION = CACHE.slice('thp-shell-v'.length);
function verCmp(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
let _live = null;   // promise of the pointer { cache, version, sum }, or of null; re-read after every change
function livePointer() {
  if (!_live) _live = caches.match(LIVE_KEY, { cacheName: META })
    .then((r) => (r ? r.json() : null))
    .then((p) => ((p && p.cache) ? caches.has(p.cache).then((ok) => (ok ? p : null)) : null))   // a pointer to a cache the OS evicted is no pointer
    .catch(() => null);
  return _live;
}
function shellCache() { return livePointer().then((p) => caches.open(p ? p.cache : CACHE)); }

self.addEventListener('install', (e) => {
  // All or nothing: download every shell file first, write the cache only when all arrived.
  // A partial shell must never activate — under cache-first it would be served forever.
  e.waitUntil(
    Promise.all(SHELL.map((u) => fetch(u, { cache: 'no-store' }).then((r) => {
      if (!r || !r.ok) throw new Error('shell fetch failed: ' + u);
      return [u, r];
    })))
      .then((pairs) => caches.open(CACHE).then((c) => Promise.all(pairs.map(([u, r]) => c.put(u, r)))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  // A new worker means a new build of the app (web deploy, or a new APK). Old shells go — including
  // a live-downloaded one, UNLESS it is strictly newer than the build that just arrived (an APK
  // reinstalled over a copy that had already updated itself past it must not roll the app back).
  e.waitUntil(
    livePointer().then((p) => {
      const keepLive = !!(p && verCmp(p.version, VERSION) > 0);
      _live = null;
      return caches.keys().then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE && !(keepLive && (k === META || k === p.cache))).map((k) => caches.delete(k))
      ));
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // the app makes no cross-origin requests — let the browser handle strays

  e.respondWith(
    shellCache().then((c) => c.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;                                   // the shell: always from the cache, never the network
      // Any other in-scope NAVIGATION is still the app — answer with the spine. A missing
      // js/css/font is never answered with HTML (it would execute a page as a subresource).
      if (req.mode === 'navigate') return c.match('./index.html').then((r) => r || fetch(req));
      return fetch(req);                                     // not part of the shell (e.g. the install icons): plain network, not cached
    }))
  );
  if (NATIVE && req.mode === 'navigate') e.waitUntil(checkLive());   // APK launch: look for a newer shell, after answering
});

// ---- APK live update ----
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'thp-check') e.waitUntil(checkLive());   // the page pings on resume (js/init.js)
});
let _checking = null, _lastCheck = 0;
function checkLive() {
  if (!NATIVE) return Promise.resolve();
  if (_checking) return _checking;
  if (Date.now() - _lastCheck < 600000) return Promise.resolve();   // at most every 10 minutes per worker life
  _lastCheck = Date.now();
  _checking = liveUpdate().catch(() => {}).then(() => { _checking = null; });   // offline, mid-deploy, damaged: silently try again next time
  return _checking;
}
async function sha256hex(buf) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function liveUpdate() {
  const get = (u) => fetch(u, { cache: 'no-store' }).then((r) => { if (!r || !r.ok) throw new Error('live fetch failed: ' + u); return r; });
  const p = await livePointer();
  const running = p ? { version: p.version, sum: p.sum } : { version: VERSION, sum: SHELL_SUM };
  const remote = await (await get(LIVE_URL + 'shell.json')).json();
  if (!remote || typeof remote.version !== 'string' || typeof remote.sum !== 'string' || !Array.isArray(remote.files) || !remote.files.length) return;
  if (remote.version === running.version && remote.sum === running.sum) return;   // already running it
  if (verCmp(remote.version, running.version) < 0) return;                         // never downgrade
  if (!remote.files.every((f) => typeof f === 'string' && /^[\w./-]+$/.test(f) && !f.includes('..') && f[0] !== '/')) return;
  // Download everything, then verify: the checksum is the same one tools/_shellcheck.js computes —
  // sha256 over one "path:sha256(file)\n" line per file, sorted by path, first 16 hex digits.
  const got = []; let lines = '';
  for (const f of [...remote.files].sort()) {
    const r = await get(LIVE_URL + f); const buf = await r.arrayBuffer();
    got.push([f, buf, r.headers.get('Content-Type') || 'application/octet-stream']);
    lines += f + ':' + (await sha256hex(buf)) + '\n';
  }
  const sum = (await sha256hex(new TextEncoder().encode(lines))).slice(0, 16);
  if (sum !== remote.sum) return;   // a mix of two deploys, or a damaged download: not this time
  const name = LIVE_PREFIX + remote.version + '-' + remote.sum;
  await caches.delete(name);
  const c = await caches.open(name);
  for (const [f, buf, type] of got) {
    await c.put('./' + f, new Response(buf, { headers: { 'Content-Type': type } }));
    if (f === 'index.html') await c.put('./', new Response(buf, { headers: { 'Content-Type': type } }));
  }
  // The switch: one pointer, written only now that the whole shell is in place.
  await (await caches.open(META)).put(LIVE_KEY, new Response(JSON.stringify({ cache: name, version: remote.version, sum: remote.sum }), { headers: { 'Content-Type': 'application/json' } }));
  _live = null;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith(LIVE_PREFIX) && k !== name).map((k) => caches.delete(k)));
  const pages = await self.clients.matchAll({ type: 'window' });
  pages.forEach((w) => w.postMessage({ type: 'thp-live-ready', version: remote.version }));   // the page reloads once, when safe (js/init.js)
}
