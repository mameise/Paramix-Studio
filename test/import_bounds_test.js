// 1.7.7 IMPORT_BOUNDS (as ParaLab 0.2.166): broken archives, sprite packs and ZIP files give an error.
// node test/import_bounds_test.js [rom.bin...]   (the ROMs must still open as before)
const fs = require('fs');
const C = require('../src/core.js');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re.test(e.message); } };
const inflateRaw = async (b, max) => { const out = require('zlib').inflateRawSync(b); if (max !== undefined && out.length > max) throw new Error('ZIP entry bigger than stated'); return new Uint8Array(out); };
(async () => {
  const a = Uint8Array.of(1, 2, 3, 4), arc = C.arc2Build([a]);
  ok(C.arc2Parse(arc, 0).ents.length === 1, 'archive reads');
  const cnt = arc.slice(); new DataView(cnt.buffer).setUint32(12, 10, true);
  ok(throws(() => C.arc2Parse(cnt, 0), /directory/), 'too many entries refused');
  ok(throws(() => C.arc2Parse(arc.subarray(0, arc.length - 1), 0), /directory/), 'cut archive refused');
  const two = C.arc2Build([a, a]); new DataView(two.buffer).setUint32(28, 8, true);
  ok(throws(() => C.arc2Parse(two, 0), /entry bounds/), 'entry inside the directory refused');
  ok(throws(() => C.arc2Parse(arc, arc.length - 8), /no ARC2/), 'archive past the end refused');
  const pack = C.packJoin([a, a]);
  ok(C.packSplit(pack).length === 2, 'sprite pack reads');
  const ix = pack.slice(); new DataView(ix.buffer).setUint32(4, 4, true);
  ok(throws(() => C.packSplit(ix), /entry bounds/), 'sprite pack with a wrong index refused');
  const zero = pack.slice(); new DataView(zero.buffer).setUint32(0, 0, true);
  ok(throws(() => C.packSplit(zero), /sprite index/), 'empty sprite index refused');
  // ZIP: stored files (zipBuild) and a deflated one (by hand)
  const want = { name: 'sprite.png', data: Uint8Array.of(1, 2, 3, 4) }, extra = { name: 'x.dat', data: Uint8Array.of(5, 6, 7, 8) };
  const zip = C.zipBuild([want, extra]);
  const back = await C.zipRead(zip, inflateRaw);
  ok(back.length === 2 && back[0].name === want.name && Buffer.compare(Buffer.from(back[1].data), Buffer.from(extra.data)) === 0, 'ZIP reads');
  ok(await rejects(C.zipRead(zip, inflateRaw, { bytes: zip.length, entries: 2, memberBytes: 3 }), /too big/), 'ZIP entry over the limit refused');
  ok(await rejects(C.zipRead(zip, inflateRaw, { bytes: zip.length, entries: 1, memberBytes: 99 }), /too many/), 'ZIP with too many entries refused');
  const cor = zip.slice(); cor[30 + want.name.length] ^= 1;
  ok(await rejects(C.zipRead(cor, inflateRaw), /invalid ZIP entry/), 'ZIP with a wrong CRC refused');
  ok(await rejects(C.zipRead(zip.subarray(0, zip.length - 1), inflateRaw), /not a ZIP/), 'cut ZIP refused');
  // a real ZIP made by zip(1) with deflate, when the tool is there
  try {
    const d = fs.mkdtempSync('/tmp/zb-'); fs.writeFileSync(d + '/a.txt', 'hello '.repeat(1000)); require('child_process').execFileSync('zip', ['-q', '-j', d + '/a.zip', d + '/a.txt']);
    const z = await C.zipRead(new Uint8Array(fs.readFileSync(d + '/a.zip')), inflateRaw);
    ok(z.length === 1 && z[0].data.length === 6000, 'deflated ZIP of zip(1) reads');
    fs.rmSync(d, { recursive: true, force: true });
  } catch (e) { console.log('(zip(1) not there: ' + e.message.split('\n')[0] + ')'); }
  for (const p of process.argv.slice(2)) {
    try { const r = new Uint8Array(fs.readFileSync(p)), c = C.openRom(r); C.verifyRom(r, []); C.textTablesOf(r, C.assetBase ? C.assetBase(r) : undefined);
      ok(c.entries.length > 100, p.split('/').pop() + ': opens (' + c.entries.length + ' pictures)'); }
    catch (e) { ok(false, p.split('/').pop() + ': ' + e.message); }
  }
  console.log(bad ? bad + ' WRONG' : 'all good'); process.exit(bad ? 1 : 0);
})();
