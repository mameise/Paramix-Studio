// 1.7.7 test22 MYLAB_GFX: My Lab pictures: round trip unchanged, changed pictures that do not fit in front of the
// version page go behind it ("PXOV"), read back, back to the original gives the original.
// node test/mylab_gfx_test.js <mylab.bin>
const fs = require('fs'), C = require('../src/core.js');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const d = new Uint8Array(fs.readFileSync(process.argv[2]));
const ctx = C.openRom(d);
ok(ctx.mylab && ctx.entries.length === 1773 && ctx.groups.length === 169, 'opened: ' + ctx.entries.length + ' pictures, ' + ctx.groups.length + ' characters');
ok(Buffer.compare(Buffer.from(C.buildRom(ctx, new Map()).rom), Buffer.from(d)) === 0, 'nothing changed: same image');
const ch = new Map();
const big = ctx.entries.map((e, i) => [e.length, i]).sort((a, b) => b[0] - a[0]).slice(0, 3);
for (const [, i] of big) { const dd = C.spriteDecode(ctx.entries[i]); const subs = dd.subs.map((s) => { const o = { w: s.w, h: s.h, data: new Uint8ClampedArray(s.data) }; for (let k = 0; k < o.data.length; k += 4) { o.data[k] = (k * 13) & 255; o.data[k + 1] = (k * 7) & 255; o.data[k + 3] = 255; } return o; }); ch.set(i, C.spriteEncode(ctx.entries[i], subs, { allowMoreColors: true })); }
const r = C.buildRom(ctx, ch);
ok(r.ovf > 0 && r.rom.subarray(C.MYLAB_OVF, C.MYLAB_OVF + 4).every((v, i) => v === 'PXOV'.charCodeAt(i)), 'too big for the room in front: pictures behind the version page (' + (r.ovf >> 10) + ' KB)');
ok(r.rom.subarray(0xA6B000, 0xA6C000).every((v, i) => v === d[0xA6B000 + i]) && r.rom.subarray(0, 0x211000).every((v, i) => v === d[i]), 'firmware and version page unchanged');
const c2 = C.openRom(r.rom);
ok([...ch].every(([i, e]) => Buffer.compare(Buffer.from(c2.entries[i].subarray(0, e.length)), Buffer.from(e)) === 0), 'changed pictures read back');
let same = true; for (let i = 0; i < c2.entries.length && same; i++) if (!ch.has(i)) { const l = C.spriteHeader(ctx.entries[i]).dataLength; same = Buffer.compare(Buffer.from(c2.entries[i].subarray(0, l)), Buffer.from(ctx.entries[i].subarray(0, l))) === 0; }
ok(same, 'all other pictures the same');
const back = new Map(); for (const i of ch.keys()) back.set(i, ctx.entries[i]);
ok(Buffer.compare(Buffer.from(C.buildRom(c2, back).rom), Buffer.from(d)) === 0, 'back to the original pictures: the original image');
ok(C.textGet(d, 295) === 'BABYMARUTCHI' && C.textGet(C.textApply(d, new Map([[295, 'MAMEISE']])), 295) === 'MAMEISE', 'names read and changed');
console.log(bad ? bad + ' FAIL' : 'all good'); process.exit(bad ? 1 : 0);
