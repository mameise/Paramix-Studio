// 1.7.7 LOOK_ED: look block and rebuild patch on real ROMs (local only, needs your own images).
// node test/look_rom_test.js <land.bin> <neon.bin> <glacier.bin> [jade.bin]
const fs = require('fs');
const C = require('../src/core.js'); globalThis.ParamixCore = C;
const E = require('../src/emu.js'), F = require('../src/feld.js');
const rd = (p) => new Uint8Array(fs.readFileSync(p));
const emb = { feld: rd(__dirname + '/../feld/feld.bin'), stub: rd(__dirname + '/../feld/stub_feld_tpl.bin'), oldStub: rd(__dirname + '/../emu/stub_tpl.bin') };
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const want = [['Land', 66, 66, 22, 0xDEE000, false], ['Neon', 218, 64, 22, 0xE4E000, false], ['Glacier', 132, 66, 22, 0xDCE000, false], ['Jade', 88, 66, 22, 0xDEE000, true]];
process.argv.slice(2, 6).forEach((p, i) => {
  const [name, nl, np, nm, rec, stub] = want[i];
  const rom0 = F.feldStrip(rd(p), emb, E), site = F.lookSite(rom0);
  ok(!!site, name + ': rebuild place found at 0x' + (site && site.at.toString(16)));
  const o = F.feldApply(rom0, { fields: true, bag: true, tama: true }, [], emb, E), f = F.feldFind(o, emb.stub), at = F.lookAt(o, f);
  ok(at > 0 && (at === f.stubOff + 0x400) === stub, name + ': look block at 0x' + at.toString(16) + (stub ? ' (stub page)' : ' (behind the catalog)'));
  ok(u16(o, at + 8) === nl && u16(o, at + 10) === np && u16(o, at + 12) === nm, name + ': ' + u16(o, at + 8) + ' looks, ' + u16(o, at + 10) + ' Tama files, ' + u16(o, at + 12) + ' missions');
  ok(u32(o, at + 16) === rec && (u16(o, at + 14) & 5) === 5, name + ': picture record 0x' + rec.toString(16) + ', patch and colours');
  ok(u16(o, site.at + 4) === 0xE00D && (u16(o, site.at) & 0xF800) === 0xF000, name + ': rebuild place calls the patch');
  const cave = at + 232; ok(u16(o, cave + 16) === 0x6800 && u16(o, cave + 18) === 0xF1B0 && u16(o, cave + 24) === 0x4770 && u16(o, cave + 52) === 0x4770, name + ': patch code checks the record length');
  ok(o.subarray(f.off + 0x1000, f.off + emb.feld.length).every((v, k) => v === emb.feld[0x1000 + k]), name + ': the new menu (no fallback to the 1.7.5 menu)');
  const s = F.feldStrip(o, emb, E); ok(s.every((v, k) => v === rom0[k]), name + ': removing the menu restores the ROM');
  const o2 = F.feldApply(rom0, { fields: true, bag: true, tama: false }, [], emb, E);
  ok(F.lookAt(o2, F.feldFind(o2, emb.stub)) < 0 && o2.subarray(site.at, site.at + 6).every((v, k) => v === rom0[site.at + k]), name + ': without TAMA no look block and no patch');
});
console.log(bad ? bad + ' wrong' : 'all good'); process.exit(bad ? 1 : 0);
