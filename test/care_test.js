// 1.7.7 CARE_AUTO: the care hook goes in with the TAMA menu (all editions), comes out with the menu, removing gives
// the ROM back. node test/care_test.js <paradise.bin>...
const fs = require('fs'); const C = require('../src/core.js'); globalThis.ParamixCore = C;
const E = require('../src/emu.js'), F = require('../src/feld.js');
const rd = (p) => new Uint8Array(fs.readFileSync(p)); const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const emb = { feld: rd(__dirname + '/../feld/feld.bin'), stub: rd(__dirname + '/../feld/stub_feld_tpl.bin'), care: rd(__dirname + '/../feld/paradise-care.bin') };
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
for (const f of process.argv.slice(2)) {
  const r = rd(f), n = f.split('/').pop();
  let m; try { m = F.feldApply(r, { fields: true, bag: true, tama: true }, [], emb, E); } catch (e) { ok(false, n + ': ' + e.message); continue; }
  const fd = F.feldFind(m, emb.stub); let at = -1;
  for (let a = fd.stubOff; a + 0x60 <= fd.stubOff + 0x1000; a += 16) if (u32(m, a + 0x40) === 0x45524143) at = a;
  ok(at > 0, n + ': care hook at 0x' + at.toString(16));
  if (at > 0) { const tick = u32(m, at + 0x44); ok(u32(m, tick) !== u32(r, tick) && u32(m, at + 0x50) === u32(r, tick), n + ': care tick 0x' + tick.toString(16) + ' goes to the hook'); }
  const s = F.feldStrip(m, emb, E); let d = 0; for (let i = 0x11000; i < 0x90000; i++) if (s[i] !== r[i]) d++;
  ok(d === 0, n + ': removing the menu gives the firmware back');
  const m2 = F.feldApply(r, { fields: true, bag: true, tama: false }, [], emb, E); let h = false;
  const f2 = F.feldFind(m2, emb.stub); for (let a = f2.stubOff; a < f2.stubOff + 0x1000; a += 16) if (u32(m2, a + 0x40) === 0x45524143) h = true;
  ok(!h, n + ': without TAMA no hook');
}
console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
