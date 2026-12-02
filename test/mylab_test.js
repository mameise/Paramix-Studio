// My Lab on the Paradise (src/mylab.js): branches, patch list, detection, keep rules.
// With a private My Lab v1.0.00 dump in MYLAB_ROM the whole image is built and checked too.
// node test/mylab_test.js
const fs = require('fs');
const ML = require('../src/mylab.js'), FL = require('../src/flash.js'), F = require('../src/feld.js'), E = require('../src/emu.js');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'WRONG ') + m); if (!c) bad++; };
const hx = (b) => Buffer.from(b).toString('hex');

// Thumb-2 branches, known from the firmware's own bl
ok(hx(ML.branch(0x100537B6, 0x10014D50, true)) === 'c1f7cbfa', 'bl backwards');
ok(hx(ML.branch(0x1001110A, 0x1001A044, true)) === '08f09bff', 'bl forwards');
ok(hx(ML.branch(0x10016AA4, 0x1002F004, false)).length === 8, 'b.w');

// patch list: no change is longer than the stock bytes it replaces, no two changes overlap
{
  const { p, pram } = ML.patchList(); const used = new Map(); let fine = true, over = false;
  for (const [at, o, n] of p) {
    const nl = typeof n === 'string' ? n.length / 2 : n.length;
    if (nl > o.length / 2) fine = false;
    for (let i = 0; i < o.length / 2; i++) { if (used.has(at + i)) over = true; used.set(at + i, 1); }
  }
  ok(fine && !over, 'patch list: ' + p.length + ' places, lengths fit, no overlap');
  ok(pram.every(([off, x]) => x.length % 2 === 0 && off + x.length / 2 <= 0xF000), 'game core changes: ' + pram.length);
}

// detection on a made up image (no My Lab code shipped)
{
  const img = new Uint8Array(0x1000000).fill(0xFF);
  img.set(Buffer.from('SONIXDEV'), 0); img.set(Buffer.from('SN_FWIN\0v1.0.00'), 0x100000); img.set(Buffer.from('UBFWEXT'), 0x1000B0);
  ok(ML.isMyLab(img) && ML.check(img) === 'version' && !ML.isPort(img), 'other My Lab build: not changed');
  let code = ''; try { ML.build(img, new Uint8Array(64)); } catch (e) { code = e.code; }
  ok(code === 'version', 'build refuses an unknown build');
  const port = new Uint8Array(img); port.set(Buffer.from('PXML'), ML.PDX_OFF + 12); port[ML.PDX_OFF + 16] = 1; port[ML.PDX_OFF + 17] = 0;
  ok(ML.check(port) === 'port' && ML.portVersion(port) === 1, 'port detected');
  ok(ML.keepRanges(port, port).length === 1 && ML.keepRanges(img, port).length === 0, 'keep ranges only port over port');
  ok(!ML.isMyLab(new Uint8Array(0x1000000)), 'empty image is no My Lab');
}

// keepPlan: a Paradise ROM over a device with the My Lab firmware keeps nothing
(async () => {
  const dev = new Uint8Array(0x1000000).fill(0xFF); dev.set(Buffer.from('SN_FWIN'), 0x100000);
  const rom = new Uint8Array(0x1000000).fill(0x11); rom.set(Buffer.from('SONIXDEV'), 0);
  const r = await FL.keepPlan(F, E, null, {})({ info: { edition: 1, name: 'Land' }, read: async (a, n) => dev.slice(a, a + n) }, rom, new Set([0xEFF000]));
  ok(r.kept === 0 && r.protectedSectors.length === 0 && r.notes[0].code === 'noteMyLab', 'Paradise ROM over My Lab: nothing kept');

  // MYLAB_GUARD: a real My Lab (own firmware, no port marker, no rescue start of ours) is never written
  {
    const mk = (port, rescue) => { const d = new Uint8Array(0x1000000).fill(0xFF); d.set(Buffer.from('SN_FWIN'), 0x100000); if (port) d.set(Buffer.from('PXML'), ML.PDX_OFF + 12);
      if (rescue) { d.set(Buffer.from('SONIXDEV'), 0xFFE000); d.set([0, 0, 0xFF, 0x60], 0xFFE010); } return d; };
    const probe = (d) => FL.Paradise.prototype.realMyLab.call({ read: async (a, n) => d.slice(a, a + n) });
    ok(await probe(mk(false, false)) === true, 'real My Lab recognised');
    ok(await probe(mk(true, true)) === false && await probe(mk(false, true)) === false, 'port and a cut write of ours are not');
    const para = new Uint8Array(0x1000000).fill(0xFF); ok(await probe(para) === false, 'Paradise is not');
    let code = ''; try { await FL.Paradise.prototype.guard.call({ realMyLab: () => probe(mk(false, false)) }); } catch (e) { code = e.code; }
    ok(code === 'realMyLab', 'writing refused');
  }
  // with the private dump: build and check every place
  const f = process.env.MYLAB_ROM;
  if (f && fs.existsSync(f)) {
    const rom = new Uint8Array(fs.readFileSync(f)), pdx = new Uint8Array(fs.readFileSync(__dirname + '/../mylab/pdx.bin'));
    ok(ML.check(rom) === 'ok', 'private dump: v1.0.00');
    const img = ML.build(rom, pdx);
    ok(ML.check(img) === 'port' && img.length === rom.length, 'image built');
    let diff = 0; for (let i = 0; i < img.length; i++) if (img[i] !== rom[i]) diff++;
    ok(diff > 0 && diff < 20000, 'changed bytes: ' + diff);
    ok(hx(img.subarray(ML.PDX_BOOT, ML.PDX_BOOT + pdx.length)) === hx(pdx) && hx(img.subarray(ML.PDX_OFF, ML.PDX_OFF + pdx.length)) === hx(pdx), 'adapter in both gaps');
    const w = FL.withRescue(img, new Uint8Array(fs.readFileSync(__dirname + '/../flash/flashapp.bin')));
    ok(!!w, 'rescue start fits (0xFF0000 free)');
  } else console.log('skip  private dump (MYLAB_ROM)');
  console.log(bad ? bad + ' WRONG' : 'all ok');
  process.exit(bad ? 1 : 0);
})();
