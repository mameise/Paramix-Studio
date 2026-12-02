// 1.7.7 test22 MYLAB_ROM: a My Lab ROM opened like a Paradise ROM: its tabs, a changed character, a changed name and
// two programs; saved as Paradise image (port) that opens again with the same programs and saves the same again.
// node test/ui_mylab_rom_test.js <mylab.bin> <p1.bin> <game.min> <out_dir>
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const C = require('../src/core.js'), M = require('../src/mylab.js');
function png(img) {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (ty, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(ty), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const hd = Buffer.alloc(13); hd.writeUInt32BE(img.w, 0); hd.writeUInt32BE(img.h, 4); hd[8] = 8; hd[9] = 6;
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h); for (let y = 0; y < img.h; y++) { raw[y * (img.w * 4 + 1)] = 0; Buffer.from(img.data.buffer, img.data.byteOffset + y * img.w * 4, img.w * 4).copy(raw, y * (img.w * 4 + 1) + 1); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
(async () => {
  const [mlf, p1, pmg, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await p.addInitScript(() => { try { localStorage.setItem('paramix-lang', 'de'); } catch (e) {} });
  await p.goto('file://' + path.resolve(__dirname, '../dist/ParamixStudio.html'));
  await p.setInputFiles('#fileRom', mlf); await p.waitForSelector('#work.on', { timeout: 60000 }); await p.waitForTimeout(1500);
  ok(/My Lab/.test(await p.textContent('#info')), 'opened as My Lab: ' + (await p.textContent('#info')).replace(/\s+/g, ' '));
  const vis = async (k) => !(await p.isHidden('.tab[data-tab="' + k + '"]'));
  ok(await vis('figs') && await vis('all') && await vis('names') && await vis('emu') && await vis('gb') && await vis('pm'), 'pictures, names and program tabs shown');
  ok(!(await vis('dim')) && !(await vis('doom')) && !(await vis('wolf')) && !(await vis('feld')) && !(await vis('save')), 'Paradise-only tabs hidden');
  const ctx = C.openRom(new Uint8Array(fs.readFileSync(mlf)));
  ok(await p.$$eval('#gridFigs .tile', (l) => l.length) === ctx.groups.length, 'all ' + ctx.groups.length + ' characters in the grid');
  // a character in other colours (red and blue swapped)
  const g = ctx.groups[10], sheet = C.groupSheet([0, 1, 2, 3, 4, 5].map((k) => C.spriteDecode(ctx.entries[g + k]).subs));
  for (let i = 0; i < sheet.data.length; i += 4) { const r = sheet.data[i]; sheet.data[i] = sheet.data[i + 2]; sheet.data[i + 2] = r; }
  await p.setInputFiles('#fileSheets', { name: 'figur_' + String(g).padStart(4, '0') + '.png', mimeType: 'image/png', buffer: png(sheet) });
  await p.waitForTimeout(2500);
  ok(/1/.test(await p.textContent('#info')), 'changed shown: ' + (await p.textContent('#info')).replace(/\s+/g, ' '));
  // a name
  await p.click('.tab[data-tab="names"]');
  const first = p.locator('#namesChars input').first(); const nm0 = await first.inputValue();
  await first.fill('MAMEISE'); await first.dispatchEvent('change');
  ok(nm0 === 'BABYMARUTCHI', 'names of the My Lab: ' + nm0);
  // two programs
  await p.click('.tab[data-tab="emu"]');
  await p.setInputFiles('#fileApp', p1); await p.waitForTimeout(4000);
  await p.click('.tab[data-tab="pm"]');
  await p.setInputFiles('#filePm', pmg); await p.waitForTimeout(4000);
  await p.click('.tab[data-tab="emu"]');
  const st = await p.textContent('#emuStat'); ok(/PROGRAMS/.test(st), 'program hint: ' + st.replace(/\n/g, ' | '));
  ok(!(await p.$('.pstar')), 'no main program star');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 300000 }), p.click('#btnSave')]);
  const f = out + '/ml_paradise.bin'; await dl.saveAs(f);
  ok(/_paradise\.bin$/.test(dl.suggestedFilename()), 'file name ' + dl.suggestedFilename());
  const port = new Uint8Array(fs.readFileSync(f));
  ok(M.isPort(port), 'saved image is a port');
  const c2 = C.openRom(port);
  const same = (a, b2) => a.w === b2.w && a.h === b2.h && a.data.every((v, i) => v === b2.data[i]);
  const want = C.groupFromSheet(sheet);
  ok([0, 1, 2, 3, 4, 5].every((k) => C.spriteDecode(c2.entries[g + k]).subs.every((s, j) => C.sameImage(s, want[k][j]))), 'character ' + g + ' in new colours');
  ok(C.spriteDecode(c2.entries[g + 6]).subs.every((s, j) => same(s, C.spriteDecode(ctx.entries[g + 6]).subs[j])), 'next character unchanged');
  ok(C.textGet(port, 295) === 'MAMEISE', 'name in the image: ' + C.textGet(port, 295));
  const apps = M.apps(port); ok(apps.length === 2, 'program list: ' + apps.map((a) => a.name).join(', '));
  const orig = new Uint8Array(fs.readFileSync(mlf)), u = M.unport(port);
  let outside = -1; for (let i = 0; i < 0x211000 && outside < 0; i++) if (u[i] !== orig[i]) outside = i;
  ok(outside < 0, 'the My Lab firmware itself unchanged (unported)' + (outside >= 0 ? ' at ' + outside.toString(16) : ''));
  // open the port again: same programs, nothing to save
  await p.reload(); await p.setInputFiles('#fileRom', f); await p.waitForSelector('#work.on', { timeout: 60000 }); await p.waitForTimeout(1500);
  await p.click('.tab[data-tab="emu"]'); const st2 = await p.textContent('#emuStat');
  ok(/TAMA|P1/.test(st2), 'programs read back: ' + st2.replace(/\n/g, ' | '));
  await p.click('#btnSave'); await p.waitForFunction(() => /nichts/.test(document.getElementById('toast').textContent), null, { timeout: 300000 });
  ok(true, 'opened again and saved: nothing to do (' + await p.textContent('#toast') + ')');
  // a program out: saved again, the other stays
  await p.locator('#appsList .prow button', { hasText: '×' }).first().click();
  const [dl2] = await Promise.all([p.waitForEvent('download', { timeout: 300000 }), p.click('#btnSave')]);
  const f2 = out + '/ml_less.bin'; await dl2.saveAs(f2);
  ok(M.apps(new Uint8Array(fs.readFileSync(f2))).length === 1, 'one program removed: ' + M.apps(new Uint8Array(fs.readFileSync(f2))).map((a) => a.name).join(', '));
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
  console.log(bad ? bad + ' FAIL' : 'all good'); process.exit(bad ? 1 : 0);
})();
