// 1.7.7 SIX_PL3: six-field fixes from ParaLab 0.2.189/0.2.190 (ZW Cai). Local only, needs your own images.
// node test/six_pl3_test.js <tropical_or_glacier.bin> <land_water_or_sky.bin> [old_studio_dir]
// old_studio_dir: a copy of the Studio of test29 (src/, six/six.bin, feld/): an older ROM gets the fixes on saving
const fs = require('fs');
const rd = (p) => new Uint8Array(fs.readFileSync(p));
const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const hex = (b, o, n) => Buffer.from(b.subarray(o, o + n)).toString('hex');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
const [tropP, landP, oldDir] = process.argv.slice(2);
function load(dir) {
  for (const k of Object.keys(require.cache)) if (k.startsWith(dir)) delete require.cache[k];
  const C = require(dir + '/src/core.js'); globalThis.ParamixCore = C;
  return { C, E: require(dir + '/src/emu.js'), F: require(dir + '/src/feld.js'), S: require(dir + '/src/six.js'), blob: rd(dir + '/six/six.bin'),
    emb: { feld: rd(dir + '/feld/feld.bin'), stub: rd(dir + '/feld/stub_feld_tpl.bin') } };
}
const trop = rd(tropP), land = rd(landP);
const X = (o) => 0x10000000 + o - 0x11000;
// branch target of a 32-bit Thumb branch (bl or b.w) at file offset o
const brTo = (rom, o) => { const h1 = u16(rom, o), h2 = u16(rom, o + 2); if (h1 >> 11 !== 0x1E || (h2 >> 14) < 2) return -1;
  const S = (h1 >> 10) & 1, J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1, I1 = 1 - (J1 ^ S), I2 = 1 - (J2 ^ S);
  let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3FF) << 12) | ((h2 & 0x7FF) << 1); if (S) off -= 1 << 25;
  return (X(o) + 4 + off) >>> 0; };
const isBl = (rom, o) => (u16(rom, o + 2) >> 12 & 1) === 1 && (u16(rom, o + 2) >> 14 & 1) === 1;
const H = 0x100FE000;
function check(N, six, what) {
  const S = N.S, P = 0x10F000, entries = (k) => u32(six, P + 0xAD4 + 4 * k) & ~1;
  ok([0x55126, 0x552AE, 0x552D6].every((o) => brTo(six, o) === H + 0x168 && isBl(six, o)), what + ': toy picker field bit (positions 3..5) hooked');
  ok(six[P + 0x168] !== 0 || six[P + 0x169] !== 0, what + ': toy_field_bit code in the page');
  ok(brTo(six, 0x8263C) === entries(2) && brTo(six, 0x8287C) === entries(1), what + ': toy arrows use the six positions');
  ok(brTo(six, 0x91074) === H + 0x6C8 && !isBl(six, 0x91074), what + ': Shirotamas r0 site: plain branch (keeps LR)');
  ok(brTo(six, 0x6BB46) === H + 0x6D8 && isBl(six, 0x6BB46), what + ': Shirotamas r1 sites: call as before');
  ok(brTo(six, P + 0x1BC) === X(0x91074 + 8) && !isBl(six, P + 0x1BC), what + ': shiro_resume goes back behind the site');
  const hb = 0x11000 + 0x1815C;
  ok(hex(six, hb, 2) === 'f446' && brTo(six, hb + 2) === (u32(six, P + 0x1E0) & ~1) && hex(six, hb + 6, 2) === 'e646', what + ': egg hunt pictures: LR kept in r12 (leaf routine)');
  { let e = P + 0x380, hit = false; for (; u32(six, e); e += 12) if (u32(six, e) === ((X(hb) + 2 + 4) | 1)) hit = true;
    ok(hit, what + ': egg hunt pictures: site entry for the new call place'); }
  ok((u32(six, P + 32) & 0x11000) === 0x11000, what + ': Matching Meals results with the actor mapping');
  ok(!S.sixSceneUpdateNeeded(six) && !S.sixMatchingResultNeeded(six) && !S.sixMatchingActorNeeded(six) && !S.sixFieldsUpdateNeeded(six), what + ': nothing left to update');
  N.C.verifyRom(six, []);
}
const N = load(__dirname + '/..');
const base = N.F.feldStrip(trop, N.emb, N.E);
const six = N.S.sixApply(base, land, N.blob);
check(N, six, 'new');
ok(hex(N.S.sixStrip(six), 0x11000, 0x100000) === hex(base, 0x11000, 0x100000), 'new, strip: firmware as before');
ok(N.S.sixApply(six, land, N.blob) === six, 'second run changes nothing');
if (oldDir) {
  const O = load(oldDir), old = O.S.sixApply(O.F.feldStrip(trop, O.emb, O.E), land, O.blob);
  const N2 = load(__dirname + '/..');
  ok(N2.S.sixSceneUpdateNeeded(old) && N2.S.sixMatchingActorNeeded(old) && N2.S.sixFieldsUpdateNeeded(old), 'old ROM (test29): updates needed');
  // as the Studio does on saving (app.js), without the Land ROM
  let up = N2.S.sixShopUpdate(N2.S.sixLabGamesUpdate(N2.S.sixFieldsUpdate(old, N2.blob), N2.blob));
  up = N2.S.sixMatchingResultUpdate(N2.S.sixSceneUpdate(up, N2.blob), null);
  check(N2, up, 'old ROM updated');
  ok(hex(up, 0x10F000 + 0xB40, 0x200) === hex(six, 0x10F000 + 0xB40, 0x200), 'old ROM updated: toy code as new');
  ok(hex(up, 0x10F000 + 0x6C8, 0x28) === hex(six, 0x10F000 + 0x6C8, 0x28), 'old ROM updated: Shirotamas code as new');
  ok(hex(N2.S.sixStrip(up), 0x11000, 0x100000) === hex(base, 0x11000, 0x100000), 'old ROM updated, strip: firmware as before');
}
console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
