// 1.7.7 SPARE_FIX + MAIN_FAR: an older main TamaEmu whose spare pages are all used (the game lost its writes, e.g. the
// TamaTomo book of P's) is placed anew on saving. The save grew too big for the unpacked area beside the Paradise
// firmware: the last blocks go behind the Paradise's save, nothing is packed, no question. The save stays byte for byte.
// node test/ui_sparefix_test.js <rom with a full old TamaEmu> <out>
const { chromium } = require('playwright');
const fs = require('fs');
const E = require(__dirname + '/../src/emu.js'), SV = require(__dirname + '/../src/saves.js');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const guest = async (r) => { const c = SV.emuCfg(r.subarray(0xA0000, 0xA1000)); return SV.emuGuestAsync((x, n) => r.subarray(x, x + n), c); };
(async () => {
  const [rom, out] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
  const a = new Uint8Array(fs.readFileSync(rom)); const s0 = E.mainSpareOf(a);
  ok(s0 && E.mainSpareFew(a), 'the old TamaEmu has few spare pages (' + (s0 && s0.used) + ' of ' + (s0 && s0.n) + ' used)');
  const b = await chromium.launch(); const p = await b.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 1400 } });
  const errs = [], dialogs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await p.goto('file://' + __dirname + '/../dist/ParamixStudio.html');
  await p.setInputFiles('#fileRom', rom); await p.waitForSelector('#work.on', { timeout: 60000 }); await p.waitForTimeout(2000);
  const fixed = out + '/sparefix.bin'; if (fs.existsSync(fixed)) fs.unlinkSync(fixed);
  p.on('download', async (dl) => { await dl.saveAs(fixed); });
  await p.click('#btnSave'); for (let i = 0; i < 40 && !fs.existsSync(fixed); i++) await p.waitForTimeout(3000);
  await p.waitForTimeout(3000); await b.close();
  ok(fs.existsSync(fixed), 'saved without "Pack the firmware"');
  ok(!dialogs.length, 'no question ' + dialogs.join(' | '));
  if (fs.existsSync(fixed)) {
    const f = new Uint8Array(fs.readFileSync(fixed)), s1 = E.mainSpareOf(f), c = E.extraCfg(f, 0xA0000, f.length);
    ok(s1 && !E.mainSpareFew(f) && s1.used === 0, 'TamaEmu has its spare pages again (' + (s1 && s1.n) + ')');
    ok(c && !c.lzOff && (!E.MAIN_FAR || c.farK), 'unpacked' + (c && c.farK ? ', last blocks at 0x' + c.farOff.toString(16) : ''));
    const g0 = await guest(a), g1 = await guest(f); let d = 0; for (let i = 0; i < g0.length; i++) if (g0[i] !== g1[i]) d++;
    ok(d === 0, 'the save stays byte for byte');
    let pd = 0; for (let i = 0; i < 0xA0000; i++) if (a[i] !== f[i]) pd++; ok(pd === 0, 'the Paradise part is unchanged');
  }
  ok(!errs.length, 'no page errors ' + errs.join('; '));
  console.log(bad ? bad + ' FAIL' : 'all ok'); process.exit(bad ? 1 : 0);
})();
