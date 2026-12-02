// 1.7.7 SIX_PL2: six-field fixes from ParaLab 0.2.186 (ZW Cai). Local only, needs your own images.
// node test/six_pl2_test.js <tropical_or_glacier.bin> <land_water_or_sky.bin> [old_six_dir]
// old_six_dir: a copy of src/ and six/six.bin of test22 (to check that an older ROM gets the fixes on saving)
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
const N = load(__dirname + '/..'), trop = rd(tropP), land = rd(landP);
const X = (o) => 0x10000000 + o - 0x11000;
// a bl into the helper page at entry e?
const blTo = (rom, o, e) => { const h1 = u16(rom, o), h2 = u16(rom, o + 2); if (h1 >> 11 !== 0x1E || (h2 >> 14) < 2) return false;
  const S = (h1 >> 10) & 1, J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1, I1 = 1 - (J1 ^ S), I2 = 1 - (J2 ^ S);
  let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3FF) << 12) | ((h2 & 0x7FF) << 1); if (S) off -= 1 << 25;
  return ((X(o) + 4 + off) >>> 0) === 0x100FE000 + e; };
function check(six, what) {
  ok(blTo(six, 0x62C5A, 0xAC8), what + ': Catching Poop spawn hooked');
  ok(blTo(six, 0xA03C0, 0x350) && blTo(six, 0xA0606, 0x350), what + ': Catching Poop pickup hooked');
  ok(blTo(six, 0x26E1C, 0x36C), what + ': snow only on Glacier hooked');
  ok(blTo(six, 0x63DC6, 0x6A8) && u16(six, 0x10F000 + 0x6C0) === 2587, what + ': Cleaning Dust time-out animation');
  ok(blTo(six, 0x6BB46, 0x6D8) && blTo(six, 0x91074, 0x6C8) && u16(six, 0x10F000 + 0x6F2) > 0, what + ': Shirotamas pictures per field');
  ok((u32(six, 0x10F000 + 32) & 0x1000) !== 0, what + ': Matching Meals results of Land');
  ok((u32(six, 0x10F000 + 32) & 0x4400) === 0x4400, what + ': shop meals from the same level');
  ok(hex(six, 0x10F000 + 0x710, 8) !== 'ffffffffffffffff', what + ': egg hunt pictures (huntBg) still at 0x710');
  ok(!N.S.sixSceneUpdateNeeded(six) && !N.S.sixMatchingResultNeeded(six) && !N.S.sixLabGamesUpdateNeeded(six) && !N.S.sixShopUpdateNeeded(six), what + ': nothing left to update');
  N.C.verifyRom(six, []);
}
const base = N.F.feldStrip(trop, N.emb, N.E);
const six = N.S.sixApply(base, land, N.blob);
check(six, 'new');
{ const st = N.S.sixStrip(six);
  ok(hex(st, 0x11000, 0x100000) === hex(base, 0x11000, 0x100000), 'strip: firmware as before'); }
ok(N.S.sixApply(six, land, N.blob) === six, 'second run changes nothing');
if (oldDir) {
  const O = load(oldDir), old = O.S.sixApply(O.F.feldStrip(trop, O.emb, O.E), land, O.blob);
  ok(!blTo(old, 0x62C5A, 0xAC8), 'old ROM (test22) without the fixes');
  const N2 = load(__dirname + '/..');
  ok(N2.S.sixSceneUpdateNeeded(old) && N2.S.sixMatchingResultNeeded(old) && N2.S.sixLabGamesUpdateNeeded(old), 'old ROM: updates needed');
  // as the Studio does on saving (app.js): lab games, shop, scene, then Matching Meals with the Land ROM
  let up = N2.S.sixSceneUpdate(N2.S.sixShopUpdate(N2.S.sixLabGamesUpdate(N2.S.sixFieldsUpdate(old, N2.blob), N2.blob)), N2.blob);
  up = N2.S.sixFix(N2.S.sixMatchingResultUpdate(up, land));
  Object.assign(N, N2); check(up, 'old ROM updated');
  const st = N2.S.sixStrip(up);
  ok(hex(st, 0x11000, 0x100000) === hex(base, 0x11000, 0x100000), 'old ROM updated, strip: firmware as before');
}
console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
