// 1.7.7 VISIT_PICK: every visitor of a ROM gives a valid package (local only, needs your own images).
// node test/visit_rom_test.js <rom.bin>... [package.bin from a playdate: the own Tama rebuilt must match it]
const fs = require('fs'), C = require('../src/core.js'), V = require('../src/visit.js');
let bad = 0; const ok = (c, m) => { if (!c) { console.log('WRONG ' + m); bad++; } };
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const args = process.argv.slice(2), pk = args.find((a) => /package|their/.test(a)), roms = args.filter((a) => a !== pk);
const tpl = pk ? new Uint8Array(fs.readFileSync(pk)) : new Uint8Array(0x20014);
for (const r of roms) {
  const ctx = C.openRom(new Uint8Array(fs.readFileSync(r))), vs = V.visitorsOf(ctx, C);
  ok(vs.length > 30, r + ': visitors ' + vs.length);
  let n = 0;
  for (const v of vs) {
    const a = V.visitorGhost(tpl, ctx, C, v.id);
    ok(a.length === 0x20014 && u32(a, 0) === V.ghostSum(a) && ((u32(a, 0) + u32(a, 4)) >>> 0) === 0, r + ' ' + v.id + ': sum');
    ok(u32(a, 0x10C) <= 0x1B000 && (a[0xFC] | a[0xFD] << 8) === v.stage, r + ' ' + v.id + ': pictures, stage');
    n++;
  }
  console.log(r, vs.length, 'visitors,', n, 'packages');
  if (pk && r === roms[0]) { const id = tpl[0xE] | tpl[0xF] << 8; if (vs.some((v) => v.id === id)) { const a = V.visitorGhost(tpl, ctx, C, id); let d = 0; for (let i = 0x600; i < 0x1D34; i++) if (a[i] !== tpl[i]) d++; ok(!d, r + ': poses of the own Tama differ in ' + d + ' bytes'); } }
}
console.log(bad ? bad + ' wrong' : 'all good'); process.exit(bad ? 1 : 0);
