// Self test without a real image (runs on GitHub, where no ROMs may be stored).
// Builds a synthetic Paradise image and checks archive, sprites, eye rule,
// character palette, sheets and ZIP. Usage: node test/unit_test.js
const C = require('../src/core.js');
const zlib = require('zlib');
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) fails++; };
const img = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(fn(x, y), (y * w + x) * 4); return { w, h, data: d }; };
// a fake "original" sprite in the character format: 4 bpp, palette, transparency
function fakeSprite(w, h, n, seed) {
  const head = new Uint8Array(24); head[5] = 2; head[6] = n; head[8] = w; head[9] = h; head[12] = 1; head[13] = 1; head[14] = 0x11; head[15] = 1; head[4] = 0xa7;
  const tmpl = new Uint8Array([...head]);
  const subs = []; for (let i = 0; i < n; i++) subs.push(img(w, h, (x, y) => ((x + y + i + seed) % 7 === 0) ? [0, 0, 0, 0] : [(x * 9 + seed * 40) & 255, (y * 7) & 255, (i * 30) & 255, 255]));
  // encode through the generic path using a minimal original
  const orig = new Uint8Array(24 + 32 + 8 * n); orig.set(tmpl); orig[18] = 24; orig[20] = 56;
  return C.spriteEncode(orig, subs, {});
}
// 1) archive + pack
const parts = [];
for (let i = 0; i < 6; i++) parts.push(fakeSprite(16, 16, 2, i));
const shapes = [[64, 64, 20], [64, 32, 20], [64, 32, 18], [32, 32, 24], [32, 16, 14], [32, 16, 14]];
const group = shapes.map(([w, h, n], k) => fakeSprite(w, h, n, 10 + k));
const egg = [fakeSprite(32, 32, 5, 1), fakeSprite(16, 16, 1, 2), fakeSprite(16, 16, 1, 3), fakeSprite(64, 64, 5, 4), fakeSprite(16, 16, 1, 5), fakeSprite(16, 16, 1, 6)];
const entries = [...parts, ...egg, ...group];
const pack = C.packJoin(entries);
ok(C.packSplit(pack).every((e, i) => e.length >= entries[i].length), 'pack split/join');
const root = C.arc2Build([new Uint8Array(64).fill(7), pack, C.arc2Build([new Uint8Array(10)])]);
const rom = new Uint8Array(0x1000000).fill(0xff);
rom.set([...'SONIXDEV'].map(c => c.charCodeAt(0)), 0);
rom.set(root, C.ASSET_BASE);
const verPage = (C.ASSET_BASE + root.length + 0x200000) & ~0xfff;
rom.set([1, 0, 0, 0], verPage);
const ctx = C.openRom(rom);
ok(ctx.edition === 'Land', 'edition from version page');
ok(ctx.limit === verPage, 'free space ends at version page');
ok(ctx.groups.length === 1 && ctx.groups[0] === 12, 'character group found');
ok(ctx.egg === 6, 'egg found');
const same = C.buildRom(ctx, new Map());
ok(Buffer.compare(Buffer.from(same.rom), Buffer.from(rom)) === 0, 'rebuild without changes is byte identical');
// 2) roundtrip of every sprite
let rt = true;
for (const e of ctx.entries) { const d = C.spriteDecode(e); const d2 = C.spriteDecode(C.spriteEncode(e, d.subs, {})); rt = rt && d2.subs.every((s, k) => C.sameImage(s, d.subs[k])); }
ok(rt, 'decode/encode roundtrip is pixel exact');
// 3) character rules
const g = ctx.groups[0];
const red = img(64, 64, (x, y) => (x > 10 && x < 50 && y > 10) ? [250, 30, 40, 255] : (x === 10 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
const body = C.spriteEncode(ctx.entries[g], Array(20).fill(red), C.partOptions(0));
const h = C.spriteHeader(body), dec = C.spriteDecode(body);
const used = new Set(); dec.cells.forEach(c => c.forEach(v => used.add(v)));
ok(![2, 3, 4, 5, 6, 7].some(v => used.has(v)), 'new colours avoid the recoloured slots 2-7');
ok(used.has(1) && dec.palettes[0][1] === 0x000c, 'outline on slot 1 = 0x000C');
ok(dec.palettes[0][0] === 0x07e0 && h.bpp === 2, 'slot 0 colour key, 4 bpp');
const eyesOrig = ctx.entries[g + 1];
const eyesBlank = C.spriteBlank(eyesOrig, C.partOptions(1));
ok(eyesBlank.length === eyesOrig.length && C.spriteHeader(eyesBlank).dataLength === eyesOrig.length, 'blank eyes keep the original byte length');
let threw = false; try { C.spriteEncode(eyesOrig, Array(20).fill(img(64, 32, (x, y) => [(x * 37 + y * 91) & 255, (x * 13) & 255, (y * 71) & 255, 255])), C.partOptions(1)); } catch (e) { threw = true; }
ok(threw, 'too detailed eyes are rejected');
// 4) sheets
const parts6 = [0, 1, 2, 3, 4, 5].map(k => C.spriteDecode(ctx.entries[g + k]).subs);
const sheet = C.groupSheet(parts6);
ok(sheet.w === 1280 && sheet.h === 192, 'character sheet 1280x192');
ok(C.groupFromSheet(sheet).every((p, k) => p.every((s, i) => C.sameImage(s, parts6[k][i]))), 'character sheet splits back');
const ss = C.sheetFromSubs(parts6[3]);
ok(C.subsFromSheet(ss, 32, 32, 24).every((s, i) => C.sameImage(s, parts6[3][i])), 'sprite sheet splits back');
// 5) changed ROM
const changed = new Map([[g, body], [g + 1, eyesBlank]]);
const out = C.buildRom(ctx, changed);
const ctx2 = C.openRom(out.rom);
ok(C.sameImage(C.spriteDecode(ctx2.entries[g]).subs[0], C.spriteDecode(body).subs[0]), 'changed ROM reads back');
// 6) zip
const z = C.zipBuild([{ name: 'figur_0012.png', data: new Uint8Array([1, 2, 3]) }, { name: 'a/b.txt', data: new TextEncoder().encode('hallo') }]);
C.zipRead(z, async (b) => new Uint8Array(zlib.inflateRawSync(b))).then(files => {
  ok(files.length === 2 && files[1].name === 'a/b.txt' && new TextDecoder().decode(files[1].data) === 'hallo', 'zip write/read');
  // 7) card pose placement
  const ch = { baby: false, frames: { idle1: img(64, 56, () => [200, 100, 50, 255]) } };
  const p = C.dimCharParts(ch);
  ok(p[0].length === 20 && p[3].length === 24 && p[0][0].w === 64, 'card character parts');
  // 8) hide eye layer: body 10 at (5,-20), eye 11 follows; eye moves far away, rest unchanged
  const dp = new Uint8Array(new Uint16Array([0, 10, 1027, 5, 65516, 1, 11, 1539, 0, 65520, 15, 12, 1031, 0, 0, 0, 0, 0]).buffer);
  const hd = C.hideEyes(dp, 10, 11);
  const hw = new Uint16Array(hd.dataPack.buffer.slice(0));
  ok(hd.count === 1 && hw[8] === 2005 && hw[9] === ((-2020) & 0xffff) && hw[3] === 5 && hw[13] === 0, 'eye layer hidden');
  // 9) DOOM without WAD: read/write WAD, find episodes, converter runs (synthetic mini WAD without game data)
  const D = require('../src/doom.js'), fs2 = require('fs');
  const mini = D.writeWad([['E2M1', new Uint8Array(0)], ['THINGS', new Uint8Array(10)], ['PLAYPAL', new Uint8Array(768)]], 'IWAD');
  const back = D.readWad(mini);
  ok(back.length === 3 && back[0][0] === 'E2M1' && back[2][1].length === 768, 'doom wad write/read');
  ok(JSON.stringify(D.wadEpisodes(mini)) === '["2"]', 'doom episodes');
  return WebAssembly.instantiate(fs2.readFileSync(__dirname + '/../doom/mcuwad.wasm'), {}).then(({ instance }) => {
    ok(typeof instance.exports.convert === 'function' && typeof instance.exports.alloc === 'function', 'doom converter loads');
  });
}).then(() => {
  // 10) field switch on a synthetic ROM (scene table, ID Land)
  const E = require('../src/emu.js'), F = require('../src/feld.js'), fs3 = require('fs');
  const r = new Uint8Array(0x1000000); r.fill(0xFF);
  const put32 = (o, v) => { r[o] = v & 255; r[o + 1] = (v >>> 8) & 255; r[o + 2] = (v >>> 16) & 255; r[o + 3] = (v >>> 24) & 255; };
  const xp = (o) => 0x10000000 + o - 0x11000;
  ['PSID_TEST', 'PSID_HOME', 'PSID_MORE'].forEach((n, k) => { const o = 0x200000 + k * 16; for (let i = 0; i < n.length; i++) r[o + i] = n.charCodeAt(i); r[o + n.length] = 0; put32(0x300004 + k * 28, xp(o)); });
  for (let k = 0; k < 3; k++) for (let h = 0; h < 4; h++) put32(0x300000 + k * 28 + 12 + 4 * h, 0x10001001 + k * 0x100 + h * 0x10);
  put32(0x111008, 0x1000); put32(0xD49000, 1);
  const fe = { feld: new Uint8Array(fs3.readFileSync(__dirname + '/../feld/feld.bin')), stub: new Uint8Array(fs3.readFileSync(__dirname + '/../feld/stub_feld_tpl.bin')), oldStub: new Uint8Array(fs3.readFileSync(__dirname + '/../emu/stub_tpl.bin')) };
  const a = F.feldApply(r, { fields: true, bag: true }, [], fe, E), fa = F.feldFind(a, fe.stub);
  ok(fa && fa.off === 0xB1000 && fa.slotOff === 0x830000 && fa.nslots === 3, 'field switch built in');
  const home = E.sceneTable(a).PSID_HOME;
  ok(((a[home + 12] | a[home + 13] << 8 | a[home + 14] << 16 | a[home + 15] << 24) >>> 0) === (xp(0xB0040) | 1), 'home screen hooked');
  ok(Buffer.compare(Buffer.from(F.feldStrip(a, fe, E)), Buffer.from(r)) === 0, 'field switch removed again');
  const g = new Uint8Array(r); g[0xD49000] = 5; let err = ''; try { F.feldApply(g, { fields: true, bag: true }, [], fe, E); } catch (e) { err = e.message; }
  ok(F.feldId(g) === 0 && err, 'other editions refused');
}).then(async () => {
  // 11) flasher: CRC, frames, write with "only changes" and "keep saves" against a fake device
  const FL = require('../src/flash.js'), F = require('../src/feld.js'), E = require('../src/emu.js');
  ok(FL.crc32(Buffer.from('123456789')) === 0xCBF43926, 'flash crc32');
  const order = FL.sectorOrder();
  ok(order.length === 4096 && order[0] === 0x111000 && order[4095] === 0, 'flash sector order');
  const pd = FL.buildPdlo(new Uint8Array([1, 2, 3, 4]));
  { const m = ((pd[0] | pd[1] << 8 | pd[2] << 16 | pd[3] << 24) ^ 0x4F4C4450) >>> 0;   // the mask, from the known header word
    const lv = Buffer.concat([Buffer.from(FL.linkKey, 'latin1'), Buffer.from(pd.subarray(8, 12).map((x, i) => x ^ (m >>> (8 * i) & 255))), Buffer.from(pd.subarray(12, 16).map((x, i) => x ^ (m >>> (8 * i) & 255))), Buffer.from([m & 255, m >>> 8 & 255, m >>> 16 & 255, m >>> 24])]);
    ok(pd.length === 0x10010 && require('crypto').createHash('sha256').update(lv).digest('hex') === 'e42c852be360af2b76316a5f02058a90d68db0a946a7b556819c07ec0db23cdb', 'flash PDLO header and link values'); }
  // fake device: 16 MB flash, answers PAU1 like the flash app
  function fakeDevice(mem) {
    const devSide = new FL.Link({ write: async () => {} });
    const sec = new Uint8Array(0x1000), io = { onData: null };
    // FAST_BAUD: mem.baudOk = the device can do 921600 (fast app), mem.adapterSlow = the adapter cannot (frames lost)
    if (mem.baudOk) { mem.devBaud = mem.devBaud || 460800; io.baud = 460800; io.setBaud = async (b) => { io.baud = b; (mem.setBauds = mem.setBauds || []).push(b); }; }
    io.write = async (d) => {
      if (mem.baudOk && (io.baud !== mem.devBaud || (io.baud === 921600 && mem.adapterSlow))) {
        if (mem.trial) { mem.trial = false; setTimeout(() => { mem.devBaud = 460800; }, 50); }   // the device goes back by itself
        return;
      }
      devSide.feed(d);
      for (const f of devSide.frames.splice(0)) {
        const p = f.payload, u = (o) => (p[o] | p[o + 1] << 8 | p[o + 2] << 16 | p[o + 3] << 24) >>> 0;
        let out = new Uint8Array(0);
        (mem.types = mem.types || {})[f.type] = (mem.types[f.type] || 0) + 1;
        if (f.type === 1) { out = new Uint8Array(44); out[8] = mem[0xD49000]; out[10] = 0; out[11] = 16; out.set([0, 0, 0, 1], 32); if (mem.fast) out[40] = 64 | (mem.baudOk ? 128 : 0); if (mem.batch) out[41] = 8; }
        else if (f.type === 5) out = mem.slice(f.off, f.off + u(0));
        else if (f.type === 6) { const c = FL.crc32(mem, f.off, u(0)); out = new Uint8Array([c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24]); }
        else if (f.type === 13) { out = new Uint8Array(16); out[12] = 1; }
        else if (f.type === 9) out = new Uint8Array(4);
        else if (f.type === 10) { sec.set(p, f.off & 0xFFF); if (mem.spoil && !--mem.spoil) sec[f.off & 0xFFF] ^= 0x55; }   // a packet that arrives wrong
        else if (f.type === 11) {
          if (mem.precheck && FL.crc32(sec) !== u(0)) { out = new Uint8Array(8); const c = FL.crc32(sec); out.set([c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24, 2]); mem.prechecked = (mem.prechecked || 0) + 1; }
          else { mem.set(sec, f.off & ~0xFFF); out = new Uint8Array(8); const c = FL.crc32(sec); out.set([c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24]); } }
        else if (f.type === 14) { out = new Uint8Array(8); out.set([mem.clk & 255, mem.clk >>> 8 & 255, mem.clk >>> 16 & 255, mem.clk >>> 24, 0x80]); }
        else if (f.type === 15) { if (!mem.clkStuck) mem.clk = u(0); out = new Uint8Array([mem.clk & 255, mem.clk >>> 8 & 255, mem.clk >>> 16 & 255, mem.clk >>> 24]); }
        else if (f.type === 18 && mem.fast) { mem.set(p, f.off); out = new Uint8Array(8); const c = FL.crc32(p); out.set([c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24]); }   // FAST_UART WRITE_SECTOR
        else if (f.type === 19 && mem.fast) { let m = 0; for (let i = 0; i < 16; i++) if (FL.crc32(mem, f.off + i * 0x1000, 0x1000) !== u(4 * i)) m |= 1 << i; out = new Uint8Array([m & 255, m >> 8]); }   // COMPARE_SECTORS
        else if (f.type === 26 && mem.batch) {   // FW_BATCH: 16 frames of 4 KB, then the empty status frame (batchDrop: one frame lost)
          for (let i = 0; i < 16; i++) { const o = f.off + i * 0x1000, d = devSide.frame(26, f.seq, o, mem.slice(o, o + 0x1000)); if (mem.batchDrop && !--mem.batchDrop) continue; setImmediate(() => io.onData(d)); }
        }
        else if (f.type === 20 && mem.baudOk) { setImmediate(() => { mem.devBaud = u(0) === 13 ? 921600 : 460800; mem.trial = u(0) === 13; }); }   // SET_BAUD after its answer
        if (f.type !== 20) mem.trial = false;
        setImmediate(() => io.onData(devSide.frame(f.type, f.seq, f.off, out)));
      }
    };
    return io;
  }
  const mem = new Uint8Array(0x1000000); mem.fill(0xFF);
  mem.set(Buffer.from('SONIXDEV')); mem[0xD49000] = 1; mem[0xD49001] = 0; mem[0xD49002] = 0; mem[0xD49003] = 0;
  for (let i = 0; i < 0x1000; i++) mem[0xEFE000 + i] = i & 255;          // save data on the device
  const io = fakeDevice(mem);
  const { dev } = await FL.connect(io, new Uint8Array(16), {});
  ok(dev.info.edition === 1 && dev.info.capacity === 0x1000000, 'flash hello');
  const img = new Uint8Array(mem); img.fill(0, 0xEFE000, 0xEFF000); img[0x200000] = 0x42;
  const keep = FL.keepPlan(F, E, null, {});
  let r = await dev.write(img, { onlyChanged: true, keep }, null);
  ok(r.written === 1 && r.kept === 1 && mem[0x200000] === 0x42 && mem[0xEFE001] === 1, 'flash: only changes, save kept');
  r = await dev.write(img, { onlyChanged: true, keep: null }, null);
  ok(r.written === 1 && mem[0xEFE001] === 0, 'flash: without keep the save is written');
  const other = new Uint8Array(img); other[0xD49000] = 4; let e2 = '';
  try { await dev.write(other, { onlyChanged: true, keep }, null); } catch (e) { e2 = e.code || e.message; console.log('   (' + e2 + ')'); }
  ok(e2 === 'otherEd', 'flash: other edition refused with keep');
  // 1.7.8 FORK_GUARD: a device with the fork's Neon item import keeps no save; a ROM with it is not opened
  if (F.FORK_GUARD) {
    const w = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = v >>> 24; };
    const fk = new Uint8Array(0x1000000).fill(0xFF);
    ok(!F.forkMarks(fk) && !F.forkMarks(img), 'fork guard: plain image is no fork');
    w(fk, 0x107000, 0x5747524E); w(fk, 0x107004, 2); w(fk, 0x107008, 17); ok(F.forkMarks(fk), 'fork guard: growth page found');
    const fk2 = new Uint8Array(0x1000000).fill(0xFF); w(fk2, 0x107FD0, 0x31495A4E); w(fk2, 0x107FD4, 0x003B0123); w(fk2, 0x107FD8, ~0x003B0123 >>> 0);
    ok(F.forkMarks(fk2), 'fork guard: item manifest found');
    const fk3 = new Uint8Array(0x1000000).fill(0xFF); w(fk3, 0x107FD0, 0x31495A4E); w(fk3, 0x107FD4, 0x003B0123);
    ok(!F.forkMarks(fk3), 'fork guard: magic without its complement is no fork (save data)');
    const keepMem = new Uint8Array(mem.subarray(0x107000, 0x108000));
    w(mem, 0x107000, 0x5747524E); w(mem, 0x107004, 2); w(mem, 0x107008, 17);
    let e3 = ''; try { await dev.write(img, { onlyChanged: true, keep }, null); } catch (e) { e3 = e.code || e.message; }
    ok(e3 === 'forkDev', 'flash: fork device refused with keep (' + e3 + ')');
    mem.set(keepMem, 0x107000);
  }
  // 1.6.6: same firmware (Land on the device, Water in the ROM): save and the device's ID page stay
  const fam = new Uint8Array(img); fam[0xD49000] = 2; fam[0x200001] = 0x43;
  r = await dev.write(fam, { onlyChanged: true, keep }, null);
  ok(mem[0xD49000] === 1 && mem[0x200001] === 0x43 && (r.notes || []).some((n) => n.code === 'noteEdKept'), 'flash: same family (Land device, Water ROM): device keeps its edition and save');
  // 1.6.13 test13: rescue start (second load table at 0xFFE000, the flash app at 0xFF0000), written first
  {
    const app = new Uint8Array(0x9000).map((_, i) => (i * 7) & 255), hdr = new Uint8Array(mem.subarray(0, 0x1000));
    hdr.set([0x13, 0, 0, 0], 8); hdr[0x10] = 0; hdr[0x11] = 0x10; hdr[0x12] = 0; hdr[0x13] = 0x60; hdr.set([0, 0, 0x4F, 0x4B], 0x80);
    mem.set(hdr, 0);
    const rb = FL.rescueBlock(app, hdr), u = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0, t = rb.subarray(0xE000);
    ok(Buffer.from(t.subarray(0, 8)).toString() === 'SONIXDEV' && u(t, 8) === 0x12 && u(t, 0x10) === 0x60FF0000 && u(t, 0x14) === 0xE000 && u(t, 0x24) === FL.crc32(rb, 0, 0xE000) && u(t, 0x80) === 0 && rb[0x9000] === 0xFF, 'rescue: second table points at the flash app, CRC over 0xE000');
    const img2 = new Uint8Array(mem); img2[0x200002] = 0x44;
    r = await dev.write(img2, { onlyChanged: true, keep: null, rescueApp: app }, null);
    ok(r.written === 12 && mem[0x200002] === 0x44 && FL.crc32(mem, 0xFF0000, 0x10000) === FL.crc32(rb) && !r.notes.length, 'rescue: written along with the image');
    r = await dev.write(img2, { onlyChanged: true, keep: null, rescueApp: app }, null);
    ok(r.written === 0, 'rescue: nothing to write the second time');
    { // test18: an image read from a device with the rescue start of an earlier Studio (other flash app): renewed
      const app2 = new Uint8Array(0x9100).map((_, i) => (i * 5 + 1) & 255), rb2 = FL.rescueBlock(app2, hdr), rd = new Uint8Array(mem);
      r = await dev.write(rd, { onlyChanged: true, keep: null, rescueApp: app2 }, null);
      ok(r.written > 0 && FL.crc32(mem, 0xFF0000, 0x10000) === FL.crc32(rb2), 'rescue: older rescue start in the image is renewed (' + r.written + ')');
      r = await dev.write(new Uint8Array(mem), { onlyChanged: true, keep: null, rescueApp: app }, null);
      ok(FL.crc32(mem, 0xFF0000, 0x10000) === FL.crc32(rb), 'rescue: and back');
    }
    const busy = new Uint8Array(img2); busy[0xFF8000] = 1;
    const crcB = FL.crc32(mem); let e3 = ''; try { await dev.write(busy, { onlyChanged: true, keep: null, rescueApp: app }, null); } catch (e) { e3 = e.code; }
    ok(e3 === 'noRescueRoom' && FL.crc32(mem) === crcB, 'rescue: 0xFF0000 in use, nothing written');
    r = await dev.write(busy, { onlyChanged: true, keep: null, rescueApp: app, rescueNeeded: false }, null);
    ok(r.notes.some((n) => n.code === 'noRescue') && mem[0xFF8000] === 1, 'rescue: not needed, left out with a note');
    mem.set(rb, 0xFF0000);
    const kept = await dev.rescueTest(app, null);
    ok(mem[0] === 0xFF && Buffer.compare(Buffer.from(kept), Buffer.from(hdr)) === 0, 'rescue test: header cleared and returned');
    await dev.rescueRestore(kept, null);
    ok(Buffer.from(mem.subarray(0, 8)).toString() === 'SONIXDEV' && FL.crc32(mem, 0, 0x1000) === FL.crc32(hdr), 'rescue test: header written back');
    // test15: a T18Emu with its hot window at 0xFF0000 gives the block up; its save (stored map, spares) stays
    {
      const m3 = new Uint8Array(mem); m3.fill(0xFF, 0xF00000, 0x1000000); m3.fill(0xFF, 0xA0000, 0xB0000);
      const c = 0xA0140, put16 = (b, o, v) => { b[o] = v & 255; b[o + 1] = v >> 8; }, put32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = v >>> 8 & 255; b[o + 2] = v >>> 16 & 255; b[o + 3] = v >>> 24; };
      put32(m3, c, 0x38584D50); put32(m3, c + 4, 1); put32(m3, c + 8, 0xC0000); put32(m3, c + 12, 3); put32(m3, c + 400, 4);
      for (let i = 0; i < 128; i++) put16(m3, c + 16 + 2 * i, 0xFFFF);
      put16(m3, c + 16 + 2 * 0x12, 0xFF); put16(m3, c + 16 + 2 * 0x40, 0xF0); put16(m3, c + 16 + 2 * 0x05, 0xF1); put16(m3, c + 16 + 2 * 0x06, 0xE0);
      for (let i = 0; i < 64; i++) put16(m3, c + 272 + 2 * i, 0xFFFF);
      put16(m3, c + 272, 0xE1); put16(m3, c + 274, 0xE2); put16(m3, c + 276, 0xE3);
      m3.fill(0x12, 0xFF0000, 0x1000000); m3.fill(0x40, 0xF00000, 0xF10000); m3.fill(0x05, 0xF10000, 0xF20000); m3.fill(0x06, 0xE00000, 0xE10000);
      // stored map on the device: guest 6 written into spare 0 (0xE1)
      put32(m3, 0xC0000, 0x504D3854); for (let i = 0; i < 128; i++) put16(m3, 0xC0004 + 2 * i, (m3[c + 16 + 2 * i] | m3[c + 17 + 2 * i] << 8)); put16(m3, 0xC0004 + 2 * 6, 0xE1); m3.fill(0, 0xC0004 + 256, 0xC0004 + 320); m3[0xC0004 + 256] = 1;
      m3.fill(0x66, 0xE10000, 0xE20000); m3[0xC1000] = 0x77;
      const io3 = fakeDevice(m3), d3 = (await FL.connect(io3, new Uint8Array(16), {})).dev;
      const rom3 = new Uint8Array(m3); rom3.fill(0xFF, 0xC0000, 0xE4000); rom3.fill(0xFF, 0xE10000, 0xE20000);   // the ROM as the Studio has it: no save
      const T18keep = FL.keepPlan(F, E, null, {});
      const rr = await d3.write(rom3, { onlyChanged: true, keep: T18keep, rescueApp: app, t18Bases: [0xA0000] }, null);
      const g = (i) => m3[c + 16 + 2 * i] | m3[c + 17 + 2 * i] << 8, sm = (i) => m3[0xC0004 + 2 * i] | m3[0xC0005 + 2 * i] << 8;
      ok(rr.rescue && FL.crc32(m3, 0xFF0000, 0x10000) === FL.crc32(FL.rescueBlock(app, m3.subarray(0, 0x1000))) && g(0x12) === 0xF0 && g(0x40) === 0xE3 && sm(0x12) === 0xF0 && sm(0x40) === 0xE3 && sm(6) === 0xE1
        && m3[0xF00000] === 0x12 && m3[0xE30000] === 0x40 && m3[0xE10000] === 0x66 && m3[0xC1000] === 0x77 && (m3[c + 12] === 2) && m3[c + 276] === 0xFF, 'rescue: T18Emu block at 0xFF0000 moved, save kept');
      const rr2 = await d3.write(rom3, { onlyChanged: true, keep: T18keep, rescueApp: app, t18Bases: [0xA0000] }, null);
      ok(rr2.written === 0 && m3[0xE10000] === 0x66, 'rescue: second write with the old ROM changes nothing');
    }
    // test16: a flash app that checks the buffer first: a spoilt packet means the sector is sent again, nothing wrong written
    { mem.precheck = true; mem.spoil = 3; const img5 = new Uint8Array(mem); img5[0x300000] = 0x99; img5[0x300800] = 0x98;
      const r5 = await dev.write(img5, { onlyChanged: true, keep: null, rescueApp: app }, null);
      ok(mem.prechecked === 1 && mem[0x300000] === 0x99 && mem[0x300800] === 0x98 && r5.written >= 1, 'flash: buffer checked before erasing, sector sent again');
      mem.precheck = false; }
    // 1.7.7 FAST_UART: a flash app that says so gets one exchange per sector and one compare per differing 64 KB block;
    // header and rescue start keep the two steps
    { const mf = new Uint8Array(mem); mf.fast = true; const iof = fakeDevice(mf), df = (await FL.connect(iof, new Uint8Array(16), {})).dev;
      ok(df.info.fastWrite && !dev.info.fastWrite, 'fast: only with the flash app that says so');
      const img6 = new Uint8Array(mf); for (let k = 0; k < 40; k++) img6[0x400000 + k * 0x1000 + 7] = k + 1; img6[0x5F0000] = 0x31; img6[0x10] = 0x3C;
      mf.types = {};
      const r6 = await df.write(img6, { onlyChanged: true, keep: null, rescueApp: app }, null);
      const same = Buffer.compare(Buffer.from(mf.subarray(0, 0xFF0000)), Buffer.from(img6.subarray(0, 0xFF0000))) === 0;
      ok(same && r6.written === 42 && mf.types[18] === 41 && mf.types[19] === 5 && (mf.types[11] || 0) === 2, 'fast: 41 sectors in one step each, 5 blocks compared at once, header in two steps (' + JSON.stringify(mf.types) + ')');
      const o6 = new Uint8Array(mem), io7 = fakeDevice(o6), d7 = (await FL.connect(io7, new Uint8Array(16), {})).dev; o6.types = {};
      await d7.write(img6, { onlyChanged: true, keep: null, rescueApp: app }, null);
      ok(Buffer.compare(Buffer.from(o6.subarray(0, 0xFF0000)), Buffer.from(img6.subarray(0, 0xFF0000))) === 0 && !o6.types[18] && !o6.types[19] && o6.types[11] === 43, 'fast: an older flash app gets the same result the old way');
    }
    // 1.7.7 CLOCK_CHECK: a counter that did not take the value (here 100 below it) is no success
    { mem.clk = 1000; ok(await dev.clockSet(5000) && mem.clk === 5000, 'clock: set');
      mem.clkStuck = true; mem.clk = 4900; ok(!(await dev.clockSet(5000)), 'clock: a counter below the value is no success'); mem.clkStuck = false; }
    // 1.7.7 FAST_BAUD / FAST_READ: 921600 when device and adapter can, back to 460800 when the adapter cannot; reading skips empty sectors
    { const mb = new Uint8Array(mem); mb.fast = true; mb.baudOk = true; const iob = fakeDevice(mb), rb = await FL.connect(iob, new Uint8Array(16), {});
      ok(rb.fast && iob.baud === 921600 && mb.devBaud === 921600, 'baud: 921600 when both can');
      mb.types = {}; const dmp = await rb.dev.dump(null, null);
      const nff = (() => { let n = 0; for (let i = 0; i < 0x1000000; i += 0x1000) if (mb.subarray(i, i + 0x1000).some((x) => x !== 0xFF)) n++; return n; })();
      ok(Buffer.compare(Buffer.from(dmp), Buffer.from(mb)) === 0 && mb.types[5] === nff && mb.types[19] === 256, 'read: same image, only the ' + nff + ' sectors with data read (' + mb.types[5] + ')');
      // 1.7.7 FW_BATCH: full 64 KB blocks in one request, a lost frame falls back to single reads
      { const mc = new Uint8Array(mb); mc.fast = true; mc.batch = true; for (let i = 0x300000; i < 0x320000; i++) mc[i] = (i * 7) & 255;
        const rc = await FL.connect(fakeDevice(mc), new Uint8Array(16), {}); mc.types = {};
        const dc = await rc.dev.dump(null, null);
        ok(Buffer.compare(Buffer.from(dc), Buffer.from(mc)) === 0 && mc.types[26] >= 2 && mc.types[5] < nff, 'batch read: same image, ' + mc.types[26] + ' blocks in one request each, ' + (mc.types[5] || 0) + ' single reads');
        mc.types = {}; mc.batchDrop = 5; const rd2 = await rc.dev.read(0x300000, 0x20000);
        ok(Buffer.compare(Buffer.from(rd2), Buffer.from(mc.subarray(0x300000, 0x320000))) === 0 && mc.types[5] === 16 && mc.types[26] === 2, 'batch read: a lost frame, that block read again in single reads'); }
      iob.baud = 460800; const r2 = await FL.connect(iob, new Uint8Array(16), {});   // a new page while the device is still fast
      ok(r2.dev.info && iob.baud === 921600, 'baud: a device still fast is found again');
      const ms = new Uint8Array(mem); ms.fast = true; ms.baudOk = true; ms.adapterSlow = true; const ios = fakeDevice(ms), rs = await FL.connect(ios, new Uint8Array(16), {});
      ok(!rs.fast && ios.baud === 460800 && ms.devBaud === 460800 && rs.dev.info, 'baud: back to 460800 when the adapter cannot');
      const mo = new Uint8Array(mem); mo.baudOk = true; const ioo = fakeDevice(mo), ro = await FL.connect(ioo, new Uint8Array(16), {});
      ok(!ro.fast && ioo.baud === 460800 && !(mo.setBauds || []).length, 'baud: an older flash app stays at 460800'); }
    // RESCUE_FIRST: the header is cleared once the rescue start is checked, the rest follows, the header comes back last
    const seen = []; const w0 = io.write; io.write = async (d) => { await w0(d); seen.push(mem[0], mem[0x200003]); };
    const img3 = new Uint8Array(mem); img3[0x200003] = 0x45;
    r = await dev.write(img3, { onlyChanged: true, keep: null, rescueApp: app, rescueFirst: true }, null);
    io.write = w0;
    let cleared = -1; for (let i = 0; i < seen.length; i += 2) if (seen[i] === 0xFF) { cleared = i; break; }
    ok(r.written === 2 && cleared >= 0 && seen[cleared + 1] !== 0x45 && mem[0] === 0x53 && mem[0x200003] === 0x45, 'rescue first: header off before the write, back at the end');
  }
  // field slots: same layout is kept, another layout gets the stored fields moved over
  {
    const fs4 = require('fs');
    const r = new Uint8Array(0x1000000); r.fill(0xFF); r.set(Buffer.from('SONIXDEV'));
    const put32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
    const xp = (o) => 0x10000000 + o - 0x11000;
    ['PSID_TEST', 'PSID_HOME', 'PSID_MORE'].forEach((n, k) => { const o = 0x200000 + k * 16; for (let i = 0; i < n.length; i++) r[o + i] = n.charCodeAt(i); r[o + n.length] = 0; put32(r, 0x300004 + k * 28, xp(o)); });
    for (let k = 0; k < 3; k++) for (let h = 0; h < 4; h++) put32(r, 0x300000 + k * 28 + 12 + 4 * h, 0x10001001 + k * 0x100 + h * 0x10);
    put32(r, 0x111008, 0x1000); put32(r, 0xD49000, 1);
    const menu = { feld: new Uint8Array(fs4.readFileSync(__dirname + '/../feld/feld.bin')), stub: new Uint8Array(fs4.readFileSync(__dirname + '/../feld/stub_feld_tpl.bin')) };
    const rom = F.feldApply(r, { fields: true, bag: false }, [], menu, E), fi = F.feldFind(rom, menu.stub);
    const m2 = new Uint8Array(rom), slot = fi.slotOff + fi.slotSize;          // device: Water stored in slot 2
    put32(m2, slot, 0x544C5346); put32(m2, slot + 4, 2); put32(m2, slot + 8, 3); put32(m2, slot + 12, 0x2000); m2.fill(0x77, slot + 0x1000, slot + 0x3000);
    const io2 = fakeDevice(m2), d2 = (await FL.connect(io2, new Uint8Array(16), {})).dev;
    const k2 = FL.keepPlan(F, E, menu, {});
    let q = await d2.write(rom, { onlyChanged: true, keep: k2 }, null);
    ok(q.written === 0 && m2[slot + 0x2000] === 0x77, 'flash: stored field kept (same layout)');
    // new ROM with the slots somewhere else
    const moved = new Uint8Array(rom); let ci = -1;
    for (let i = fi.off; i < fi.off + 0x8000; i += 4) if (moved[i] === 0x46 && moved[i + 1] === 0x45 && moved[i + 2] === 0x4C && moved[i + 3] === 0x44) { ci = i; break; }
    put32(moved, ci + 8, 0x900000);
    q = await d2.write(moved, { onlyChanged: true, keep: k2 }, null);
    ok(m2[0x900000 + fi.slotSize + 0x2000] === 0x77 && m2[0x900000 + fi.slotSize + 4] === 2 && q.notes.some((n) => n.code === 'noteMoved'), 'flash: stored field moved to the new layout');
  }
}).then(() => {
  // 12) TamaEmu download content: route, add, list, remove (synthetic record)
  const E = require('../src/emu.js');
  const g = new Uint8Array(0x800000); g.fill(0xFF);
  const rec = new Uint8Array(0x100); rec.set(Buffer.from('TAMAGO'));
  const nm = 'DL_X_cake.jpg'; for (let i = 0; i < nm.length; i++) rec[7 + 2 * i] = nm.charCodeAt(i);
  rec[0x4E] = 0x81; rec[0x50] = 0x02; rec[0x51] = 0x01; rec[0x4B] = 0x00; rec[0x4A] = 0x01;
  let sum = 0; for (let i = 0; i < 0xFE; i++) sum += rec[i]; rec[0xFE] = sum >> 8 & 255; rec[0xFF] = sum & 255;
  const r = E.dlcRecord(rec);
  ok(E.dlcRoute(r).label === 'Meals', 'dlc routed to meals');
  const a = E.dlcAdd(g, r);
  ok(a.slot === 0 && E.dlcStores(a.guest)[0].slots[0].name === 'cake', 'dlc added');
  let dup = ''; try { E.dlcAdd(a.guest, r); } catch (e) { dup = e.message; }
  ok(dup, 'dlc duplicate refused');
  ok(E.dlcStores(E.dlcFree(a.guest, 0, 0))[0].slots[0].name === null, 'dlc removed');
  // 1.6.6: P's (reset vector 0x024FDFE6): its own stores
  const gp = new Uint8Array(0x800000); gp.fill(0xFF); gp[0x400000] = 0xE6; gp[0x400001] = 0xDF; gp[0x400002] = 0x4F; gp[0x400003] = 0x02;
  const rp = E.dlcRecord(rec, 'ps'), ap = E.dlcAdd(gp, rp);
  ok(ap.store.base === 0x5A0000 && E.dlcStores(ap.guest).find((k) => k.kind === 0).slots[0].name === 'cake', 'dlc P\'s: meal into its store at 0x5A0000');
  const rg = new Uint8Array(rec); rg[0x4E] = 0x94; rg[0x50] = 0x5B; rg[0x51] = 0x01; let sg = 0; for (let i = 0; i < 0xFE; i++) sg += rg[i]; rg[0xFE] = sg >> 8 & 255; rg[0xFF] = sg & 255;
  ok(E.dlcRoute(E.dlcRecord(rg, 'ps'), 'ps').base === 0x710000 && E.dlcRoute(rg, '4u').base === 0x710000, 'dlc P\'s and 4U: game store');
}).then(async () => {
  { // 1.6.10 test2: Master System detection and placing (test/sms_test.js)
    const r = require('child_process').spawnSync(process.execPath, [__dirname + '/sms_test.js'], { encoding: 'utf8' });
    ok(r.status === 0, 'Master System (sms_test.js)' + (r.status ? ': ' + r.stdout.split('\n').filter((l) => l.startsWith('FAIL')).join('; ') : '')); }
  // 1.6.10 test1: the Wolf3D pack from made-up files (test/wolf_test.js)
  const r = require('child_process').spawnSync(process.execPath, [__dirname + '/wolf_test.js'], { encoding: 'utf8' });
  ok(r.status === 0, 'Wolf3D pack (wolf_test.js)' + (r.status ? ': ' + r.stdout.split('\n').filter((l) => l.startsWith('FAIL')).join('; ') : ''));
  const E = require('../src/emu.js');
  { // 1.7.1 GB_TRIM: equal end banks once, the whole game back from the image (made-up game)
    const g = new Uint8Array(32 * 0x4000); for (let i = 0; i < 20 * 0x4000; i++) g[i] = (i * 7 + (i >> 14)) & 255;   // banks 20..31: zeros
    const tr = E.gbTrim(g);
    ok(tr.banks === 32 && tr.rom.length === 21 * 0x4000, 'GB_TRIM: 11 equal end banks left out');
    ok(Buffer.from(E.gbUntrim(tr.rom, 32 << 16)).equals(Buffer.from(g)), 'GB_TRIM: the whole game again');
    const g2 = g.slice(); g2[31 * 0x4000 + 5] = 1; ok(E.gbTrim(g2).banks === 0, 'GB_TRIM: different last bank: kept whole');
    ok(E.gbTrim(g.subarray(0, 23 * 0x4000)).banks === 0, 'GB_TRIM: less than 64 KB to save: kept whole');
    ok(E.gbUntrim(g, 0) === g, 'GB_TRIM: old image (no bank count): as it is'); }
  { // 1.7.1 GUEST_SPARSE: almost empty cold blocks of a TamaEmu in the menu as spare pages (made-up iD L)
    const g = new Uint8Array(0x800000).fill(0xFF);
    for (const b of [0x00, 0x0b, 0x0e, 0x40, 0x41]) g.fill(b, b << 16, (b + 1) << 16);
    g.fill(0x11, 0x040000, 0x042000); g.fill(0x22, 0x050000, 0x052000); g.fill(0x23, 0x054000, 0x056000);   // 4: 1 part, 5: 2 parts
    g.fill(0x33, 0x060000, 0x066000);                                                                       // 6: 3 parts (stays)
    g.fill(0x44, 0x0d0000, 0x0d2000);                                                                       // 0x0d: 1 part, but hot
    const p0 = E.packGuest(g, 'idl'), p1 = E.packGuest(g, 'idl', { sparse: true });
    ok(p0.pages.length === 0 && p1.blocks === p0.blocks - 2 && p1.pages.length === 3, 'GUEST_SPARSE: two cold blocks as 3 pages (' + p0.blocks + ' -> ' + p1.blocks + ')');
    ok(p1.map[4] === 0xFF && p1.map[5] === 0xFF && p1.map[6] !== 0xFF && p1.map[0x0d] !== 0xFF, 'GUEST_SPARSE: hot and fuller blocks stay');
    ok(p1.pages.every((x) => Buffer.from(x.data).equals(Buffer.from(g.subarray(x.v << 13, (x.v + 1) << 13)))), 'GUEST_SPARSE: the pages hold the parts'); }
  { // 1.7.2 CLEAN_ROM: a ROM without the Paradise from made-up data (only a load table and an edition word)
    const F = require('../src/feld.js'), FL = require('../src/flash.js'), fs4 = require('fs');
    const src = new Uint8Array(0x1000000).fill(0x5A);
    src.set(Buffer.from('SONIXDEV'), 0); src[8] = 1;
    let pid = 0; const prof = [[0xD49000, 1]]; for (const [o, id] of prof) { src[o] = id; src[o + 1] = src[o + 2] = src[o + 3] = 0;
      // 1.7.3: a real ID page has its footer (k + id = family constant, ~k); a clean ROM finds it at the top only with it
      const k = (0x70169E2C - id) >>> 0; for (let b = 0; b < 4; b++) { src[o + 0xFF8 + b] = (k >>> (8 * b)) & 255; src[o + 0xFFC + b] = (~k >>> (8 * b)) & 255; }
      if (F.edition(src)) { pid = o; break; } }
    const ed = F.edition(src);
    ok(!!ed, 'CLEAN_ROM: made-up edition word found at 0x' + pid.toString(16));
    if (ed) {
      const base = F.cleanBase(src);
      ok(base.subarray(0x1000, 0x10000).every((v) => v === 0xFF) && F.edition(base) && F.edition(base).id === ed.id, 'CLEAN_ROM: empty image with the ID page');
      const fe = { feld: new Uint8Array(fs4.readFileSync(__dirname + '/../feld/feldc.bin')), stub: new Uint8Array(fs4.readFileSync(__dirname + '/../feld/stub_feld_tpl.bin')) };
      const img = F.cleanApply(base, { apps: [], dl: 0 }, fe);
      const u = (o) => (img[o] | img[o + 1] << 8 | img[o + 2] << 16 | img[o + 3] << 24) >>> 0;
      ok(F.isClean(img) && !F.isClean(src) && !F.isClean(base), 'CLEAN_ROM: isClean only for the built image');
      ok(u(0x10) === 0x600B1000 && (u(8) & 1) === 0 && u(0x80) === 0, 'CLEAN_ROM: load table points to the menu, not encrypted');
      ok(u(0x110568) === 0x49024801 && u(0x11056C) === 0xBF004708 && u(0x110570) === 0x100A0000, 'CLEAN_ROM: restart routine in place');
      ok(F.cleanReserved().some(([a, b]) => a <= 0xEFD000 && b > 0xEFD000), 'CLEAN_ROM: ID page reserved');
      const w = FL.withRescue(img, new Uint8Array(fs4.readFileSync(__dirname + '/../flash/flashapp.bin')));
      ok(!!w && F.isClean(w), 'CLEAN_ROM: rescue start with the battery text');
      const bt = FL.batText(); ok(bt && bt.length > 0, 'CLEAN_ROM: battery text picture ' + (bt ? bt.length : 0) + ' bytes');
    } }
  { // 1.7.3 GUEST_LZ: LZ4 parts of 1 KB, packed blocks and back (made-up data)
    const E = require('../src/emu.js');
    const p = new Uint8Array(1024); for (let i = 0; i < 1024; i++) p[i] = (i % 37 < 20) ? (i * 7) & 255 : 0x42;
    const c = E.lzEnc(p); ok(c.length < 1024 && Buffer.from(E.lzDec(c, 1024)).equals(Buffer.from(p)), 'GUEST_LZ: part packed (' + c.length + ' bytes) and back');
    const r = new Uint8Array(1024); let x = 1; for (let i = 0; i < 1024; i++) { x = (x * 1103515245 + 12345) >>> 0; r[i] = x >>> 24; }
    ok(Buffer.from(E.lzDec(E.lzEnc(r), 1024)).equals(Buffer.from(r)), 'GUEST_LZ: random part back');
    const g = new Uint8Array(0x40000).fill(0xFF); g.set(p, 0x10000); g.set(r, 0x10400); g.set(p, 0x30800);
    const z = E.lzPack(g, [1, 3]), h = new Uint8Array(0x40000).fill(0xFF);
    E.lzUnpack((a, n) => z.subarray(a, a + n), h);
    ok(Buffer.from(h).equals(Buffer.from(g)), 'GUEST_LZ: two blocks packed (' + z.length + ' bytes) and back'); }
  // 1.7.2 PROBE_RETRY: a download screen behind an adapter that loses the first 40 bytes after opening (PL2303),
  // answering only a clean "ECHO REQ" line; the loader then gets no ACK (noAck), not "no answer"
  { const FL = require('../src/flash.js'); let lost = 40, line = ''; const io = { onData: null };
    io.write = async (d) => { for (const b of d) { if (lost > 0) { lost--; continue; }
      if (b === 10) { const l = line.replace(/\r$/, ''); line = '';
        if (l === 'ECHO REQ') setTimeout(() => io.onData(new Uint8Array(Buffer.from('ECHO REP\r\n'))), 5);
        else if (l.startsWith('PKT')) setTimeout(() => io.onData(new Uint8Array(Buffer.from('CAN\r\n'))), 5); }
      else if (b >= 32 && b < 127) line += String.fromCharCode(b); else if (b !== 13) line = ''; } };
    let code = ''; try { await FL.connect(io, new Uint8Array(16), { timeScale: 0.2 }); } catch (e) { code = e.code || e.message; }
    ok(code === 'noAck', 'PROBE_RETRY: download screen found behind a lossy adapter (' + code + ')'); }
  console.log(fails ? fails + ' failed' : 'all good');
  process.exit(fails ? 1 : 0);
});
