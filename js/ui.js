'use strict';
// ============================================================
// ROUTER + RENDER
// ============================================================
const backStack = [];
// The local calendar day the screen was last rendered for. An installed PWA resumes from OS
// background (init() never re-runs), so we compare this against isoToday() on every resume/tick
// and re-render Today when the day has flipped — otherwise Today is stranded on yesterday's
// locked card with no check-in button. Set in render(); checked by rerenderIfNewDay().
let _renderedDay = (typeof isoToday === 'function') ? isoToday() : null;
function rerenderIfNewDay() {
  if (typeof isoToday !== 'function') return;
  const today = isoToday();
  if (today !== _renderedDay && state.ui && state.ui.screen === 'today') {
    if (typeof ensureSession === 'function') ensureSession();   // roll the per-day exercise checklist over
    render();   // render() re-stamps _renderedDay
  }
}
function navigate(screen, params) {
  const prev = state.ui.screen;
  // Leaving an unsubmitted check-in (not heading to its result) → drop the draft so it never leaks
  // into the next "Daily check-in" / "Pain re-check" entry. (Submit already deletes _chk before navigating.)
  if (prev === 'check' && screen !== 'result') { delete state._chk; state._focusFeel = null; state._focusAfter = null; }
  if (prev === 'health' && screen !== 'health') delete state._health;   // an unsaved health-check draft never leaks into the next visit
  if (TAB_SCREENS.includes(screen)) {
    backStack.length = 0;   // tabs are top-level — Back shouldn't cycle through them
  } else if (prev && prev !== screen && prev !== 'loading') {
    backStack.push({ screen: prev, params: state.ui.params });
    if (backStack.length > 20) backStack.shift();
  }
  state.ui.screen = screen; state.ui.params = params || {};
  render(); window.scrollTo(0,0);
}
function goBack(fallback) {
  const leaving = state.ui.screen;
  if (leaving === 'health') delete state._health;   // an unsaved health-check draft never leaks into the next visit
  if (backStack.length > 0) { const prev = backStack.pop();
    if (leaving === 'check' && prev.screen !== 'result') { delete state._chk; state._focusFeel = null; state._focusAfter = null; }
    state.ui.screen = prev.screen; state.ui.params = prev.params; render(); window.scrollTo(0,0); }
  else navigate(fallback || 'today');
}
const TAB_SCREENS = ['today','library','progress','phase'];
// Frozen header content = "where you are". Tab screens show the journey; sub-screens show back + title.
function journeyHeader() {
  const phaseIdx = state.phase?.phase ?? state.profile?.startingPhase ?? 0;
  const pd = PHASES[phaseIdx] || PHASES[0];
  // Absolute program week (cumulative) so "Wk N" matches the phase labels ("Weeks 5–12", etc.).
  const wk = (typeof globalWeek === 'function') ? globalWeek() : (state.phase?.week ?? 1);
  const dayInWeek = state.phase?.dayInWeek ?? 1;
  return `<button class="hd-journey" data-go="progress" aria-label="Your progress — phase ${phaseIdx + 1} of ${PHASES.length}, ${escHtml(pd.name)}, week ${wk}, session ${dayInWeek} of ${pd.week.length}">
      <span class="hd-phase">Phase ${phaseIdx + 1}/${PHASES.length} · ${escHtml(pd.name)} · Wk ${wk} · Day ${dayInWeek}/${pd.week.length}</span>
    </button>`;
}
const SCREEN_TITLES = { settings: 'Settings', log: 'Activity log', health: 'Health check' };
// The stone emblem (logo with the "HARD PART" text cropped off) — a constant home/login button on every tab.
function brandHome() {
  return `<button class="hd-home" data-go-login aria-label="The Hard Part — back to the login screen"><img class="hd-emblem" src="logo.webp" alt=""></button>`;
}
function appHeader(screen) {
  if (screen === 'loading' || screen === 'capstone') return '';
  if (screen === 'onboarding') return `<header class="app-header"><div class="hd-inner" style="display:block;padding-top:12px;padding-bottom:12px;">${onbCrumb()}</div></header>`;
  let inner;
  if (screen === 'today') {
    inner = `${brandHome()}${journeyHeader()}<button class="hd-gear icon" data-go="settings" aria-label="Settings">${svgUse('ic-settings', 22)}</button>`;
  } else if (TAB_SCREENS.includes(screen)) {
    const t = { library: 'Library', progress: 'Progress', phase: 'Phases' }[screen] || '';
    inner = `${brandHome()}<button class="hd-back" data-go="today" aria-label="Back to Today">${svgUse('ic-back', 22)}</button><span class="hd-title">${t}</span><button class="hd-gear icon" data-go="settings" aria-label="Settings">${svgUse('ic-settings', 22)}</button>`;
  } else {
    let title = SCREEN_TITLES[screen] || '';
    if (screen === 'check') title = (injuryActive() && !(state.injury && state.injury.kind === 'medical')) ? 'Pain re-check' : 'Daily check-in';
    if (screen === 'exerciseDetail') { const ex = EXERCISES.find(e => e.key === state.ui.params?.key); title = ex ? ex.name : 'Exercise'; }
    if (screen === 'phaseDetail') { const p = PHASES[state.ui.params?.index]; title = p ? p.name : 'Phase'; }
    // On Settings, the gear shows gold (active) AND acts as a toggle: clicking it again
    // closes Settings (data-back returns to wherever you opened it from).
    const gearActive = (screen === 'settings') ? `<button class="hd-gear icon active" data-back aria-label="Close Settings" aria-current="page">${svgUse('ic-settings', 22)}</button>` : '';
    inner = `<button class="hd-back" data-back aria-label="Back">${svgUse('ic-back', 22)}</button><span class="hd-title">${escHtml(title)}</span>${gearActive}`;
  }
  return `<header class="app-header"><div class="hd-inner">${inner}</div></header>`;
}
// Frozen footer = the bottom bar. Tab + sub-screens get the nav; action screens get their action bar.
// Child screens reached from a tab keep that tab's nav item highlighted
// (e.g. tapping an exercise in Library opens exerciseDetail — Library stays lit).
const NAV_PARENT = { exerciseDetail: 'library', phaseDetail: 'phase' };
function appFooter(screen) {
  if (screen === 'loading' || screen === 'capstone') return '';
  if (screen === 'onboarding') return onbFooter();
  if (screen === 'check') return checkFooter();
  return renderNav(NAV_PARENT[screen] || screen);
}
function render() {
  const root = document.getElementById('app');
  const screen = state.ui.screen;
  if (typeof isoToday === 'function') _renderedDay = isoToday();   // record the day this render reflects (day-rollover guard)
  let body = '';
  switch (screen) {
    case 'onboarding':     body = renderOnboarding(); break;
    case 'today':          body = renderToday(); break;
    case 'check':          body = renderCheck(); break;
    case 'result':         body = renderResult(state.ui.params.outcome); break;
    case 'capstone':       body = renderCapstone(); break;
    case 'library':        body = renderLibrary(); break;
    case 'progress':       body = renderProgress(); break;
    case 'phase':          body = renderPhaseList(); break;
    case 'phaseDetail':    body = renderPhaseDetail(state.ui.params.index); break;
    case 'exerciseDetail': body = renderExerciseDetail(state.ui.params.key); break;
    case 'settings':       body = renderSettings(); break;
    case 'log':            body = renderLog(); break;
    case 'health':         body = renderHealth(); break;
    default:               body = renderLoading();
  }
  const header = appHeader(screen), footer = appFooter(screen);
  const cls = ['app-main'];
  if (!header) cls.push('no-header');
  if (footer) cls.push('has-footer');
  if (screen === 'onboarding') cls.push('onb-main');
  root.innerHTML = header + `<main class="${cls.join(' ')}">${body}</main>` + footer;
  bindEvents();
  syncHeaderOffset();
  requestAnimationFrame(updateScrollCue);   // show/hide the "scroll for more" hint for this screen
}
// Show the bobbing "scroll" cue only when the page is scrollable AND not yet at the bottom; hide otherwise.
// Height is max(html, body): body carries overflow-x:hidden (base.css), which makes it a scroll box whose
// overflow doesn't reliably show up in scrollingElement.scrollHeight right after an in-place height change.
function updateScrollCue() {
  const cue = document.getElementById('scroll-cue'); if (!cue) return;
  const se = document.scrollingElement || document.documentElement;
  const height = Math.max(se.scrollHeight, document.body ? document.body.scrollHeight : 0);
  const remaining = height - se.scrollTop - se.clientHeight;
  const scrollable = height > se.clientHeight + 8;
  cue.classList.toggle('show', scrollable && remaining > 24);
}
if (typeof window !== 'undefined' && !window._scrollCueBound) {
  window._scrollCueBound = true;
  window.addEventListener('scroll', updateScrollCue, { passive: true });
  window.addEventListener('resize', updateScrollCue);
}
// The header is fixed; clear the scrolling main by the header's ACTUAL height so a 2-line journey crumb
// (long phase names on narrow phones), a 1-line title screen, and notch safe-areas all clear exactly.
function syncHeaderOffset() {
  const h = document.querySelector('.app-header'), m = document.querySelector('.app-main');
  if (h && m) m.style.paddingTop = h.offsetHeight + 'px';
}
if (typeof window !== 'undefined' && !window._hdOffsetBound) {
  window._hdOffsetBound = true;
  window.addEventListener('resize', syncHeaderOffset);
  // Font swap can change the header height AND the page height — refresh the cue with the offset.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { syncHeaderOffset(); updateScrollCue(); });
}
function renderNav(active) {
  return `<nav class="nav">
    <button class="tab ${active==='today'?'active':''}" data-go="today">${svgUse('ic-today',22)}<span>Today</span></button>
    <button class="tab ${active==='library'?'active':''}" data-go="library">${svgUse('ic-library',22)}<span>Library</span></button>
    <button class="tab ${active==='progress'?'active':''}" data-go="progress">${svgUse('ic-progress',22)}<span>Progress</span></button>
    <button class="tab ${active==='phase'?'active':''}" data-go="phase">${svgUse('ic-phase',22)}<span>Phase</span></button>
  </nav>`;
}
function bindEvents() {
  document.querySelectorAll('[data-go]').forEach(el => {
    const goNav = () => {
      const target = el.getAttribute('data-go');
      const params = {};
      for (const a of el.attributes) if (a.name.startsWith('data-p-')) params[a.name.slice(7)] = a.value;
      navigate(target, params);
    };
    el.addEventListener('click', goNav);
    // Keyboard activation for non-button elements that act as buttons (e.g. the whole exercise card).
    if (el.getAttribute('tabindex') === '0') el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goNav(); } });
  });
  document.querySelectorAll('[data-back]').forEach(el => el.addEventListener('click', () => goBack('today')));
  // Brand emblem → back to the login/welcome screen (soft logout; data stays saved, resume anytime).
  document.querySelectorAll('[data-go-login]').forEach(el => el.addEventListener('click', () => {
    if (typeof logout === 'function') logout();
    navigate('onboarding');
    if (typeof toast === 'function') toast('Back to login — your data is saved', 'success');
  }));
  // Capstone celebration → mark seen so it shows once, then on to Today.
  document.querySelectorAll('[data-celebrate-done]').forEach(el => el.addEventListener('click', () => {
    state.celebrationSeen = true; if (typeof saveLocal === 'function') saveLocal();
    navigate('today');
  }));
  // Expanding/collapsing changes page height WITHOUT a render — the scroll cue must be told, once now
  // and once after the 340ms max-height transition settles (else a screen that just became scrollable
  // shows no cue until the user happens to scroll — the one moment the cue exists for).
  const cueAfterHeightChange = () => { updateScrollCue(); setTimeout(updateScrollCue, 380); };
  document.querySelectorAll('[data-exp]').forEach(el => el.addEventListener('click', () => {
    const i = el.getAttribute('data-exp');
    const panel = document.getElementById('ex-panel-' + i);
    if (!panel) return;
    const open = panel.classList.toggle('open');
    el.setAttribute('aria-expanded', open ? 'true' : 'false');
    state.ui.openBlocks[i] = open;   // persist so it survives re-renders
    cueAfterHeightChange();
  }));
  document.querySelectorAll('[data-exp-why]').forEach(el => el.addEventListener('click', () => {
    const panel = document.getElementById('why-panel');
    if (!panel) return;
    const open = panel.classList.toggle('open');
    el.setAttribute('aria-expanded', open ? 'true' : 'false');
    state.ui.whyOpen = open;
    cueAfterHeightChange();
  }));
  document.querySelectorAll('[data-toggle-ex]').forEach(el => el.addEventListener('click', (e) => { e.stopPropagation(); toggleEx(el.getAttribute('data-toggle-ex')); render(); }));
  document.querySelectorAll('[data-markall]').forEach(el => el.addEventListener('click', () => { markBlockDone(el.getAttribute('data-markall')); render(); }));
}

