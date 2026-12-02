// 1.7.7 test21 MYLAB_APPS: programs next to the My Lab firmware: placed only in free flash (never the My Lab, its
// progress, our settings, the adapter or the rescue block), list in the adapter block, the port stays a port.
// node test/mylab_apps_test.js <mylab.bin> <p1.bin> <game.min>
const fs = require('fs'), S = __dirname + '/../';
const E = require(S + 'src/emu.js'), M = require(S + 'src/mylab.js');
const rd = (p) => new Uint8Array(fs.readFileSync(p));
const [mlf, p1, pmg] = process.argv.slice(2);
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const pdx = rd(S + 'mylab/pdx.bin');
const base = M.build(rd(mlf), pdx);
ok(pdx.length <= 0xF000, 'adapter leaves the list page free (' + pdx.length + ' bytes)');
const xs = [{ kind: 'v1', rom: rd(p1) }, { kind: 'pm', rom: rd(pmg), title: 'RACE MINI', keys: E.PM_KEYS_DEFAULT.slice(), inv: true, bios: null }];
const progs = { v1: rd(S + 'v1/v1.bin'), pm: rd(S + 'pm/pm.bin') };
const r = E.appsPlace(new Uint8Array(base), xs, progs, { lang: 'de', clock: false, nfc: true, launch: true, clean: true, noClock: true, keep: M.reserved(), dlApp: null });
const img = M.appTable(r.rom, r.list.map((a) => ({ off: a.off, name: a.name })));
ok(M.isPort(img), 'still a port');
const l = M.apps(img);
ok(l.length === 2 && l[0].name && l.every((a) => a.off % 0x1000 === 0), 'list: ' + l.map((a) => a.name + '@' + a.off.toString(16)).join(' '));
let diff = 0, badAt = -1;
for (let i = 0; i < img.length; i++) if (img[i] !== base[i]) { diff++; if (base[i] !== 0xFF && badAt < 0) badAt = i; }
ok(badAt < 0, 'only empty flash used (' + (diff >> 10) + ' KB changed)' + (badAt >= 0 ? ' FIRST USED ' + badAt.toString(16) : ''));
const inRes = (a) => M.reserved().some(([x, y]) => a >= x && a < y);
let resHit = -1; for (let i = 0; i < img.length && resHit < 0; i++) if (img[i] !== base[i] && inRes(i) && !(i >= M.APP_TAB && i < M.APP_TAB + 0x1000)) resHit = i;
ok(resHit < 0, 'My Lab progress, settings, adapter and rescue block untouched' + (resHit >= 0 ? ' HIT ' + resHit.toString(16) : ''));
for (const a of l) { const sp = (img[a.off] | img[a.off + 1] << 8 | img[a.off + 2] << 16 | img[a.off + 3] << 24) >>> 0; ok(sp >>> 24 === 0x18, a.name + ': program image at ' + a.off.toString(16)); }
ok(M.sameApps(img, img) && !M.sameApps(img, base), 'same programs recognised');
const none = M.appTable(new Uint8Array(base), []);
ok(M.apps(none).length === 0 && none.subarray(M.APP_TAB, M.APP_TAB + 0x1000).every((v) => v === 0xFF), 'no programs: list page empty');
if (process.env.OUT) fs.writeFileSync(process.env.OUT, img);
console.log(bad ? bad + ' FAIL' : 'all good'); process.exit(bad ? 1 : 0);
