'use strict';
// ============================================================
// SHELL GATE (Node, zero-dep) — run before every ship; the Pages deploy runs it too.
// ------------------------------------------------------------
// sw.js serves the app from its cache, so a shell change only reaches an installed copy
// when sw.js itself changes (web), and only reaches an installed APK through shell.json
// (the manifest the APK's worker reads from the published site). This gate makes both
// impossible to forget:
//
//   node tools/_shellcheck.js           check; exit 1 with "expected X, got Y" on any miss
//   node tools/_shellcheck.js --stamp   rewrite SHELL_SUM in sw.js AND shell.json from the shell contents
//
// Checks:
//   1. CACHE in sw.js is 'thp-shell-v' + APP_VERSION (js/config.js) — one app, one version.
//   2. every SHELL file exists.
//   3. every file the page loads (index.html src/href, css url(), images named in js) is in
//      SHELL — a file left out would work online and be missing offline.
//   4. SHELL_SUM matches the shell files' contents — a stale stamp means the shell changed
//      and sw.js did not, i.e. installed copies would never get this version.
//   5. shell.json is exactly { version, sum, files } for this shell — the APK downloads the
//      files it lists and refuses them unless they hash to its sum.
//
// THE SUM (sw.js liveUpdate() recomputes it in the worker — keep the two in step):
//   sha256 over one "path:sha256(file bytes)\n" line per SHELL file, sorted by path; first 16 hex.
//   Text files are hashed with LF line endings, so a Windows checkout (CRLF) and the Linux
//   deploy runner (LF) agree — and LF is what the published site serves, byte for byte.
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SW = 'sw.js', MANIFEST = 'shell.json';
const sw = read(SW);
const fails = [];
const fail = (what, expected, got) => fails.push(`${what}: expected ${expected}, got ${got}`);

const cache = (sw.match(/const CACHE = '([^']+)'/) || [])[1];
const stamp = (sw.match(/const SHELL_SUM = '([^']+)'/) || [])[1];
const shellSrc = (sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || '';
const shell = [...shellSrc.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);   // '' is './' (the spine)
const files = shell.filter(Boolean).sort();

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

// 4. the sum — byte-exact, CRLF folded to LF in text files (a no-op on the LF bytes the site serves)
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const isText = (f) => /\.(js|css|html|json)$/.test(f);
const bytes = (f) => { const b = fs.readFileSync(path.join(ROOT, f)); return isText(f) ? Buffer.from(b.filter((v, i) => !(v === 13 && b[i + 1] === 10))) : b; };
const sum = sha(Buffer.from(files.filter((f) => fs.existsSync(path.join(ROOT, f))).map((f) => f + ':' + sha(bytes(f)) + '\n').join(''), 'utf8')).slice(0, 16);

// 5. the manifest the APK reads
const manifest = JSON.stringify({ version, sum, files }, null, 1) + '\n';
const manifestOnDisk = fs.existsSync(path.join(ROOT, MANIFEST)) ? read(MANIFEST).replace(/\r\n/g, '\n') : null;

if (process.argv.includes('--stamp')) {
  if (!stamp) { console.error('sw.js has no SHELL_SUM line to stamp'); process.exit(1); }
  if (stamp !== sum) fs.writeFileSync(path.join(ROOT, SW), sw.replace(/const SHELL_SUM = '[^']+'/, `const SHELL_SUM = '${sum}'`));
  if (manifestOnDisk !== manifest) fs.writeFileSync(path.join(ROOT, MANIFEST), manifest);
  console.log(`SHELL_SUM ${stamp === sum ? 'already current' : 'stamped'}: ${sum} (${files.length} files, ${cache}); ${MANIFEST} ${manifestOnDisk === manifest ? 'already current' : 'written'}`);
} else {
  if (stamp !== sum) fail('sw.js SHELL_SUM', `'${sum}' (the shell files changed — bump CACHE + APP_VERSION if this is a release, then run: node tools/_shellcheck.js --stamp)`, `'${stamp}'`);
  if (manifestOnDisk !== manifest) fail(MANIFEST, `version ${version}, sum ${sum}, ${files.length} files (run: node tools/_shellcheck.js --stamp)`, manifestOnDisk == null ? 'no file' : 'a different manifest');
}

if (fails.length) { console.error('SHELL GATE FAILED\n  ' + fails.join('\n  ')); process.exit(1); }
if (!process.argv.includes('--stamp')) console.log(`shell gate OK: ${files.length} files, ${cache}, sum ${sum}`);
