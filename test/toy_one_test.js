// 1.7.7 TOY_ONE (ParaLab 0.2.103): with the TAMA menu the placement check of outdoor toys calls a helper in the stub
// page (TAMA, TOYS on the device). Local only: node test/toy_one_test.js <paradise.bin>...
const fs = require('fs'), S = __dirname + '/../';
const C = require(S + 'src/core.js'); globalThis.ParamixCore = C;
const E = require(S + 'src/emu.js'), F = require(S + 'src/feld.js');
const rd = (p) => new Uint8Array(fs.readFileSync(p));
const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const fe = { feld: rd(S + 'feld/feld.bin'), stub: rd(S + 'feld/stub_feld_tpl.bin'), care: rd(S + 'feld/paradise-care.bin') };
const SITES = { gen1: 0x4D85C, jade: 0x4F804, gen3: 0x54FCC, neon: 0x55692 };
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
for (const p of process.argv.slice(2)) {
  const rom0 = rd(p), ed = F.edition(rom0), name = p.split('/').pop() + ' (' + (ed ? ed.profile.name : '?') + ')';
  if (!ed) { ok(false, name + ': edition'); continue; }
  const base = F.feldStrip(rom0, fe, E), s = SITES[ed.profile.name];
  ok(u32(base, s) === 0x28038AC0, name + ': original placement check');
  const on = F.feldApply(base, { fields: true, bag: true, tama: true, saves: true, launch: false }, [], fe, E);
  const f = F.feldFind(on, fe.stub);
  ok(!!(f.flags & F.F_TOY_ONE), name + ': flag for the TAMA menu');
  ok((u16(on, s) & 0xF800) === 0xF000 && (u16(on, s + 2) & 0xD000) === 0xD000, name + ': bl at the placement check');
  let hit = -1; for (let a = f.stubOff; a < f.stubOff + 0x1000; a += 16) if (u32(on, a + 0x1C) === 0x31594F54) hit = a;
  const SET = { gen1: 0x18000B9C, jade: 0x18000B9C, gen3: 0x18000BE4, neon: 0x18000290 }[ed.profile.name];
  ok(hit >= f.stubOff + 0x2E0 && u16(on, hit) === 0x8AC0 && u32(on, hit + 0x18) === SET + 0xFE4, name + ': helper at 0x' + hit.toString(16));
  { const h1 = u16(on, s), h2 = u16(on, s + 2), S1 = (h1 >> 10) & 1, I1 = (~(((h2 >> 13) & 1) ^ S1)) & 1, I2 = (~(((h2 >> 11) & 1) ^ S1)) & 1;
    let o = (S1 << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3FF) << 12) | ((h2 & 0x7FF) << 1); if (S1) o -= 1 << 25;
    ok(s + 4 + o === hit, name + ': bl goes to the helper'); }
  // the AUTO CARE hook and the helper do not overlap
  let care = -1; for (let a = f.stubOff; a + 0x60 <= f.stubOff + 0x1000; a += 16) if (u32(on, a + 0x40) === 0x45524143) care = a;
  ok(care < 0 || hit + 0x20 <= care || hit >= care + fe.care.length, name + ': AUTO CARE hook ' + (care >= 0 ? 'at 0x' + care.toString(16) : 'none') + ', no overlap');
  const off = F.feldApply(base, { fields: true, bag: true, tama: false, saves: true, launch: false }, [], fe, E);
  ok(u32(off, s) === 0x28038AC0 && !(F.feldFind(off, fe.stub).flags & F.F_TOY_ONE), name + ': without TAMA menu as before');
  const st = F.feldStrip(on, fe, E);
  ok(Buffer.compare(Buffer.from(st), Buffer.from(base)) === 0, name + ': strip gives the ROM back');
  const again = F.feldApply(F.feldStrip(on, fe, E), { fields: true, bag: true, tama: true, saves: true, launch: false }, [], fe, E);
  ok(Buffer.compare(Buffer.from(again), Buffer.from(on)) === 0, name + ': build again gives the same ROM');
  // 1.7.8 TOY_FOREIGN: a ROM whose placement check another tool turned into a bl (helper elsewhere) gets ours
  { const fr = new Uint8Array(on); const [h1, h2] = F.thumbBl ? F.thumbBl(s, 0xEF0000) : [0, 0];
    if (h1) { fr[s] = h1 & 0xFF; fr[s + 1] = h1 >> 8; fr[s + 2] = h2 & 0xFF; fr[s + 3] = h2 >> 8;
      const st2 = F.feldStrip(fr, fe, E); ok(u32(st2, s) === 0x28038AC0, name + ': foreign toy patch: strip restores the check');
      const on2 = F.feldApply(st2, { fields: true, bag: true, tama: true, saves: true, launch: false }, [], fe, E);
      ok(!!(F.feldFind(on2, fe.stub).flags & F.F_TOY_ONE), name + ': foreign toy patch: TOYS in the TAMA menu'); } }
}
console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
