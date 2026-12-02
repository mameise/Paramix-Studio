// 1.7.7 MAIN_FAR: a P's save too big for the unpacked area beside the Paradise firmware keeps every block unpacked, the
// last ones go behind the Paradise's save. node test/emu_far_test.js <paradise.bin> <firmware: ps, idl, 4u...>
const fs = require('fs'), S = __dirname + '/../';
const E = require(S + 'src/emu.js'), SV = require(S + 'src/saves.js');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const rd = (p) => new Uint8Array(fs.readFileSync(p));
const [para, fw] = process.argv.slice(2);
const F0 = rd(fw); let nb = 0; for (let b = 0; b < (F0.length >> 16); b++) if (!F0.subarray(b << 16, (b + 1) << 16).every((v) => v === 0xFF)) nb++;
const P = rd(para), app = rd(S + 'emu/emu.bin'), stub = rd(S + 'emu/stub_tpl.bin');
const big = (n) => { const g = new Uint8Array(rd(fw)); let seed = 3, f = 0; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
  for (let b = 0x30; b < 128 && f < n; b++) if (g.subarray(b << 16, (b + 1) << 16).every((v) => v === 0xFF)) { for (let i = 0; i < 0x10000; i++) g[(b << 16) + i] = rnd(); f++; } return g; };
const guestOf = async (r) => SV.emuGuestAsync((a, n) => r.subarray(a, a + n), SV.emuCfg(r.subarray(0xA0000, 0xA1000)));
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
(async () => {
  // fresh firmware: as before (no far blocks)
  const r0 = E.emuPatch(P, rd(fw), app, stub, {}).rom, c0 = E.extraCfg(r0, 0xA0000, r0.length);
  const nz0 = c0.lzOff ? E.lzCount(r0, c0.lzOff) : 0;
  ok(c0.farK ? !nz0 : nz0 <= E.PACK_FEW, 'fresh firmware: ' + (c0.farK ? 'unpacked with far blocks (as 4U+)' : nz0 + ' blocks packed (as before)'));
  // 86 blocks in all (as the user's P's): far, unpacked
  const g1 = big(86 - nb), r1 = E.emuPatch(P, g1, app, stub, {}).rom, c1 = E.extraCfg(r1, 0xA0000, r1.length);
  ok(c1.farK && !c1.lzOff && r1[0xA0144] === 6, '86 blocks: unpacked, far blocks at 0x' + (c1.farOff || 0).toString(16));
  ok(same(await guestOf(r1), g1.subarray(0, 0x800000)), 'the guest reads back the same');
  ok(E.mainSpareOf(r1).n >= 40, 'spare pages ' + E.mainSpareOf(r1).n);
  // 93 blocks: far full, a few cold blocks packed
  const g2 = big(93 - nb), r2 = E.emuPatch(P, g2, app, stub, {}).rom, c2 = E.extraCfg(r2, 0xA0000, r2.length);
  const nz = c2.lzOff ? E.lzCount(r2, c2.lzOff) : 0;
  ok(c2.farK && nz > 0 && nz <= 12, '93 blocks: far blocks plus ' + nz + ' cold blocks packed');
  ok(same(await guestOf(r2), g2.subarray(0, 0x800000)), 'the guest reads back the same');
  // placed again over the far layout (the old far blocks count as free) and with a smaller save
  const r3 = E.emuPatch(r1, g1, app, stub, {}).rom; ok(same(r3, r1), 'placed again: same ROM');
  const r4 = E.emuPatch(r1, rd(fw), app, stub, {}).rom, c4 = E.extraCfg(r4, 0xA0000, r4.length);
  ok(same(r4, r0), 'firmware alone again: same ROM as fresh (old far blocks cleared)');
  // program update keeps the far layout
  const old = new Uint8Array(r1); old.fill(0, 0xA0400, 0xA0500); const u = E.emuUpgrade(old, app);
  ok(u && u[0xA0144] === 6 && E.extraCfg(u, 0xA0000, u.length).farOff === c1.farOff, 'program update keeps the far blocks');
  console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
})();
