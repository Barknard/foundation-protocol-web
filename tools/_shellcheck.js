'use strict';
// ============================================================
// SHELL GATE (Node, zero-dep) — run before every ship; the Pages deploy runs it too.
// ------------------------------------------------------------
// sw.js serves the app from its cache, so a shell change only reaches an installed copy
// when sw.js itself changes. This gate makes that impossible to forget:
//
//   node tools/_shellcheck.js           check; exit 1 with "expected X, got Y" on any miss
//   node tools/_shellcheck.js --stamp   rewrite SHELL_SUM in sw.js from the shell contents
//
// Checks:
//   1. CACHE in sw.js is 'thp-shell-v' + APP_VERSION (js/config.js) — one app, one version.
//   2. every SHELL file exists.
//   3. every file the page loads (index.html src/href, css url(), images named in js) is in
//      SHELL — a file left out would work online and be missing offline.
//   4. SHELL_SUM matches the shell files' contents — a stale stamp means the shell changed
//      and sw.js did not, i.e. installed copies would never get this version.
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SW = 'sw.js';
const sw = read(SW);
const fails = [];
const fail = (what, expected, got) => fails.push(`${what}: expected ${expected}, got ${got}`);

const cache = (sw.match(/const CACHE = '([^']+)'/) || [])[1];
const stamp = (sw.match(/const SHELL_SUM = '([^']+)'/) || [])[1];
const shellSrc = (sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || '';
const shell = [...shellSrc.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);   // '' is './' (the spine)
const files = shell.filter(Boolean);

// 1. one version
const version = (read('js/config.js').match(/const APP_VERSION = '([^']+)'/) || [])[1];
if (cache !== 'thp-shell-v' + version) fail('sw.js CACHE', `'thp-shell-v${version}' (APP_VERSION in js/config.js)`, `'${cache}'`);

// 2. every SHELL file exists
for (const f of files) if (!fs.existsSync(path.join(ROOT, f))) fail('SHELL entry', 'a file on disk', `'${f}' missing`);

// 3. everything the page loads is in SHELL
const used = new Set();
for (const m of read('index.html').matchAll(/(?:src|href)="([^"#:]+)"/g)) used.add(m[1].replace(/^\.\//, ''));
for (const css of fs.readdirSync(path.join(ROOT, 'css'))) for (const m of read('css/' + css).matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) { if (!/^data:/.test(m[1])) used.add(path.posix.normalize('css/' + m[1])); }
for (const js of fs.readdirSync(path.join(ROOT, 'js'))) for (const m of read('js/' + js).matchAll(/["'`=(]([\w./-]+\.(?:png|webp|jpg|jpeg|svg|gif|woff2))\b/g)) used.add(m[1].replace(/^\.\//, ''));
for (const u of used) if (!files.includes(u)) fail('SHELL list', `'${u}' listed (the page loads it)`, 'not listed');

// 4. the stamp
// Text files are hashed with LF line endings, so a Windows checkout (CRLF) and the Linux deploy
// runner (LF) compute the same sum for the same commit.
const h = crypto.createHash('sha256');
const isText = (f) => /\.(js|css|html|json)$/.test(f);
for (const f of [...files].sort()) {
  if (!fs.existsSync(path.join(ROOT, f))) continue;
  h.update(f + '\n');
  h.update(isText(f) ? read(f).replace(/\r\n/g, '\n') : fs.readFileSync(path.join(ROOT, f)));
}
const sum = h.digest('hex').slice(0, 16);

if (process.argv.includes('--stamp')) {
  if (!stamp) { console.error('sw.js has no SHELL_SUM line to stamp'); process.exit(1); }
  if (stamp !== sum) fs.writeFileSync(path.join(ROOT, SW), sw.replace(/const SHELL_SUM = '[^']+'/, `const SHELL_SUM = '${sum}'`));
  console.log(`SHELL_SUM ${stamp === sum ? 'already current' : 'stamped'}: ${sum} (${files.length} files, ${cache})`);
} else if (stamp !== sum) {
  fail('sw.js SHELL_SUM', `'${sum}' (the shell files changed — bump CACHE + APP_VERSION if this is a release, then run: node tools/_shellcheck.js --stamp)`, `'${stamp}'`);
}

if (fails.length) { console.error('SHELL GATE FAILED\n  ' + fails.join('\n  ')); process.exit(1); }
if (!process.argv.includes('--stamp')) console.log(`shell gate OK: ${files.length} files, ${cache}, sum ${sum}`);
