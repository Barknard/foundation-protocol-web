'use strict';
// INIT
// ============================================================
async function init() {
  loadLocal();
  pruneInjury();
  // Persistent storage (best-effort): a non-persistent origin can be silently evicted by the OS,
  // taking the entire offline-only training history with it. Try once at boot; the storage lane's
  // helper no-ops if already granted (guarded by state.settings.storagePersisted).
  if (typeof ensurePersistentStorage === 'function' && !state.settings.storagePersisted) {
    try { await ensurePersistentStorage(); } catch (_) {}
  }
  // Storage-pressure warning: if the device is nearly full, a save can silently fail — warn early.
  if (typeof storagePressure === 'function') {
    try { const est = await storagePressure(); if (est && est.pct > 0.8) toast('Phone storage is almost full — export a backup soon to avoid losing data.', 'error'); } catch (_) {}
  }
  navigate(state.profile ? 'today' : 'onboarding');
}
// Offline shell + updates. sw.js serves the whole app from its cache (no network on the launch path);
// a new version downloads in the background and this page reloads itself ONCE when it is ready.
// The update itself is driven by sw.js on BOTH platforms (see its header): on the web the browser
// installs a newer sw.js; inside the APK the worker downloads a newer shell from the published site.
// This page only (1) registers the worker, (2) nudges it to look again on resume, (3) reloads when safe.
(() => {
  const sw = (typeof navigator !== 'undefined') ? navigator.serviceWorker : null;
  if (!sw || !sw.addEventListener) return;
  const Cap = window.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());   // the APK: its worker is registered as sw.js?native=1
  let firstInstall = !sw.controller;   // the very first worker claiming this page is not an update
  let updateReady = false, reloading = false, reg = null, lastCheck = Date.now();
  // Reload onto the new shell — but never out from under an unsubmitted answer or the call just made.
  // If it is not safe now it happens when the app is next put in the background, or simply at next launch.
  const applyUpdate = () => {
    if (!updateReady || reloading) return;
    if (['check', 'result', 'onboarding', 'capstone'].includes(state.ui.screen)) return;
    reloading = true; location.reload();
  };
  sw.addEventListener('controllerchange', () => {
    if (firstInstall) { firstInstall = false; return; }
    updateReady = true; applyUpdate();
  });
  // APK live update: the worker has a newer shell downloaded, verified and switched in — reload onto it.
  sw.addEventListener('message', (e) => { if (e.data && e.data.type === 'thp-live-ready') { updateReady = true; applyUpdate(); } });
  // An installed app can stay alive for days without a navigation, so look for a newer version on resume
  // (at most hourly: one tiny request, and it fails harmlessly offline). Web: ask the browser for a newer
  // sw.js. APK: ask the worker to check the published site.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { applyUpdate(); return; }
    if (Date.now() - lastCheck <= 3600000) return;
    lastCheck = Date.now();
    try {
      if (native) { if (sw.controller) sw.controller.postMessage({ type: 'thp-check' }); }
      else if (reg) reg.update().catch(() => {});
    } catch (_) {}
  });
  window.addEventListener('load', () => { sw.register(native ? './sw.js?native=1' : './sw.js').then((r) => { reg = r; }).catch(() => {}); });
})();
// ANDROID BACK (APK): without this listener Capacitor's default finishes the Activity — the standard
// back-swipe closed the whole app from every screen. Mirror the in-app back arrow instead: sub-screens
// go back, non-Today tabs go to Today, and only the roots (Today / welcome / loading) exit the app.
(() => {
  try {
    const Cap = window.Capacitor;
    if (!(Cap && Cap.isNativePlatform && Cap.isNativePlatform() && Cap.Plugins && Cap.Plugins.App)) return;
    Cap.Plugins.App.addListener('backButton', () => {
      const s = state.ui.screen;
      if (s === 'onboarding' && state._onb && (state._onb.step || 1) > 1) { state._onb.step -= 1; render(); return; }
      if (s === 'today' || s === 'onboarding' || s === 'loading') { Cap.Plugins.App.exitApp(); return; }
      if (TAB_SCREENS.includes(s) || s === 'capstone') { navigate('today'); return; }   // capstone: never back onto the spent check-in form
      goBack('today');
    });
  } catch (_) { /* browser PWA / plugin missing — the in-app back arrow still covers navigation */ }
})();
// Keep the day-gate countdown ("next session opens in …") fresh without a full re-render,
// AND drive the day boundary: when the local day flips (e.g. an installed PWA left open past
// midnight), rerenderIfNewDay() re-renders Today so the check-in button comes back.
setInterval(() => {
  const el = document.getElementById('next-unlock'); if (el) el.textContent = fmtCountdown(msUntilTomorrow());
  rerenderIfNewDay();
}, 30000);
// Resuming a backgrounded standalone PWA does not re-run init(); these hooks catch the day flip
// on foreground (visibility), on bfcache restore (pageshow), and on window focus.
document.addEventListener('visibilitychange', () => { if (!document.hidden) rerenderIfNewDay(); });
window.addEventListener('pageshow', rerenderIfNewDay);
window.addEventListener('focus', rerenderIfNewDay);
init();

