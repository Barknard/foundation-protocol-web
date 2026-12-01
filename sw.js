/* The Hard Part service worker — offline app shell, served FROM THE CACHE (v2.4.0).
   The app is a slim index.html spine + css/*.css + js/*.js modules, fully local-first
   (no accounts, no cloud, no telemetry). The whole shell is cached at install, and every
   launch is answered from that cache: no network on the launch path at all.

   WHY CACHE-FIRST (was network-first until v2.3.0). Measured 2026-11-30: network-first
   re-downloaded the whole shell on every online launch (26 files, 1.2 MB), and on a
   connection that connects but never answers (one bar at the gym) the app did not open
   in 30 s although every file it needed was already cached. Cache-first opens instantly
   on any network, and an update costs one background download instead of one per launch.

   HOW AN UPDATE REACHES AN INSTALLED COPY:
     1. On launch (and on resume, at most hourly — see js/init.js) the browser re-fetches
        THIS file. Any byte change makes it install the new worker in the background.
     2. install fetches every SHELL file with cache:'no-store' (never a stale copy from the
        browser's HTTP cache — the old cause of mixed old/new files) and only THEN writes
        them, all or nothing. A failed download leaves the working version untouched.
     3. activate drops the old cache and takes over; the open page reloads itself ONCE
        onto the new shell (js/init.js — never in the middle of a check-in).

   THE SHIPPING RULE (now load-bearing — under cache-first a shell change that does not
   change this file NEVER reaches an installed copy):
     • bump CACHE with APP_VERSION in js/config.js (one app, one version), and
     • run `node tools/_shellcheck.js --stamp` — it rewrites SHELL_SUM below from the shell
       files' contents. `node tools/_shellcheck.js` (no flag) is the gate: it fails when the
       stamp is stale, a SHELL file is missing, or the page uses a file SHELL does not list.
       The Pages deploy runs it and refuses to publish a stale shell. */
const CACHE = 'thp-shell-v2.4.0';
const SHELL_SUM = '278c15568d9da43f';   // stamped by tools/_shellcheck.js --stamp; its only job is to change this file's bytes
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
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // the app makes no cross-origin requests — let the browser handle strays

  e.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;                                   // the shell: always from the cache, never the network
      // Any other in-scope NAVIGATION is still the app — answer with the spine. A missing
      // js/css/font is never answered with HTML (it would execute a page as a subresource).
      if (req.mode === 'navigate') return c.match('./index.html').then((r) => r || fetch(req));
      return fetch(req);                                     // not part of the shell (e.g. the install icons): plain network, not cached
    }))
  );
});
