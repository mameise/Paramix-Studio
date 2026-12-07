// 1.7.8: checks without a compiler (CI): no code behind #endif/#else (the preprocessor drops it silently: AUTO CARE in
// TamaEmu lost its hunger line, the settings menu its mask, V1Emu the Genjintchi entry), and the menu binary is built
// from the current source (1.7.7 shipped a feld.bin without the TOYS row)
const fs = require('fs'), path = require('path'), S = path.join(__dirname, '..');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
const skip = new Set(['dist', 'node_modules', '.git', 'test']);
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
  if (f.isDirectory()) { if (!skip.has(f.name)) walk(path.join(d, f.name)); }
  else if (/\.(c|h|S)$/.test(f.name)) files.push(path.join(d, f.name)); } })(S);
const hits = [];
for (const f of files) fs.readFileSync(f, 'latin1').split('\n').forEach((l, i) => {
  if (/^\s*#\s*(endif|else)\b\s*[^\s/]/.test(l) && !/^\s*#\s*(endif|else)\b\s*\/[*/]/.test(l)) hits.push(path.relative(S, f) + ':' + (i + 1));
});
ok(!hits.length, 'no code behind #endif or #else (' + files.length + ' files)' + (hits.length ? ': ' + hits.join(' ') : ''));
// feld.bin: each switch of build.sh with a text of its own must show that text
const feld = fs.readFileSync(path.join(S, 'feld/feld.bin')).toString('latin1');
const fb = fs.readFileSync(path.join(S, 'feld/src/feld/build.sh'), 'utf8');
for (const [sw, txt] of [['TOY_ONE', 'TOYS: 1 SLOT'], ['NEON_TRAVEL', 'PLANET TRAVEL ON'], ['FELD_LOOK', 'LOOK SAVED'], ['FELD_NOFILE', 'YOUR TAMA IS A BABY'], ['CARE_WIN', 'SCHEDULE']])
  if (fb.includes('-D' + sw + ' ')) ok(feld.includes(txt), 'feld.bin built with ' + sw + ' ("' + txt + '")');
ok(fs.statSync(path.join(S, 'feld/feld.bin')).size <= 47104, 'feld.bin fits (47104)');
ok(fs.statSync(path.join(S, 'emu/emu.bin')).size <= 65536, 'emu.bin fits (64 KB)');
console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
