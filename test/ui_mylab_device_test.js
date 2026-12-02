// My Lab on the Paradise (1.7.7 MYLAB_PORT) in the page, against the emulated device (UART bridge with HOLDC:
// C held at switching on starts the flash app). The device already runs the port; the user's own My Lab dump is
// opened, written with "keep saves", the device keeps its My Lab progress.
// node test/ui_mylab_device_test.js <bridge-binary> <port-image.bin> <my-lab-dump.bin> <out-dir>
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
(async () => {
  const [bridge, fw, dump, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'WRONG ') + m); if (!c) bad++; };
  // a save byte of the device that the new image does not have: it must stay
  const dev = new Uint8Array(fs.readFileSync(fw)); dev[0xCA0010] ^= 0x5A; dev.set([0x50, 0x58, 0x53, 0x31, 1, 0, 0, 0], 0xE00000);   // SAVE_AT: a program save byte (MYLAB_APPS, same programs written again)
  const saveAt = process.env.SAVE_AT ? parseInt(process.env.SAVE_AT, 16) : 0; if (saveAt) dev[saveAt] = 0x42;   // and our settings: FIT
  fs.writeFileSync(out + '/device_in.bin', dev);
  const br = spawn(bridge, [out + '/device_in.bin', out + '/device_flash.bin'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, HOLDC: '1' } });
  await new Promise((r) => setTimeout(r, 15000));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await page.exposeFunction('__tx', (a) => new Promise((r) => br.stdin.write(Buffer.from(a), r)));
  await page.addInitScript(() => {
    const q = [], waiting = [];
    window.__rx = (a) => { const v = new Uint8Array(a); if (waiting.length) waiting.shift()({ value: v, done: false }); else q.push(v); };
    const port = { open: async () => {}, close: async () => {},
      writable: { getWriter: () => ({ write: (d) => window.__tx(Array.from(d)), releaseLock() {} }) },
      readable: { getReader: () => ({ read: () => q.length ? Promise.resolve({ value: q.shift(), done: false }) : new Promise((r) => waiting.push(r)), cancel: async () => {}, releaseLock() {} }) } };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port } });
  });
  br.stdout.on('data', (d) => page.evaluate((a) => window.__rx(a), Array.from(d)).catch(() => {}));
  await page.goto('file://' + path.resolve(__dirname, '../dist/ParamixStudio.html'));
  await page.click('[data-lang="en"]');
  // a My Lab dump dropped on the start page goes to the My Lab row of the device box
  await page.setInputFiles('#fileRom', dump);
  await page.waitForSelector('#work.on', { timeout: 60000 });
  ok(/My Lab/.test(await page.textContent('#info')), 'My Lab opened like a ROM (1.7.7 test22 MYLAB_ROM)');
  // 1.7.7 test21/22 MYLAB_APPS: programs next to the My Lab (PROGS=file,file), in the program tabs
  const progs = (process.env.PROGS || '').split(',').filter(Boolean);
  for (const f of progs) { const pm = /\.min$/i.test(f); if (pm) await page.click('.tab[data-tab="pm"]'); else await page.click('.tab[data-tab="emu"]'); await page.setInputFiles(pm ? '#filePm' : '#fileApp', f); await page.waitForTimeout(4000); }
  if (progs.length) { await page.click('.tab[data-tab="emu"]'); ok(true, 'programs added: ' + (await page.textContent('#emuStat')).split('\n')[0]); }
  await page.evaluate(() => { const c = window.ParamixFlash.connect; window.ParamixFlash.connect = (io, img, o, s) => c(io, img, { timeScale: 20 }, s); });
  if (await page.isHidden('#device')) await page.click('#btnDevice');
  await page.click('#btnConn');
  await page.waitForFunction(() => !document.getElementById('btnWrite').disabled, null, { timeout: 400000 });
  ok(/My Lab/.test(await page.textContent('#devInfo')), 'device shown as My Lab: ' + await page.textContent('#devInfo'));
  await page.click('#btnWrite');
  await page.waitForFunction(() => /Done|Error/.test(document.getElementById('devStat').textContent), null, { timeout: 1500000 });
  const st = await page.textContent('#devStat');
  ok(/^Done/.test(st) && /kept/.test(st), 'written, saves kept: ' + st.replace(/\n/g, ' '));
  await new Promise((r) => { br.on('exit', r); br.stdin.end(); });
  const fl = new Uint8Array(fs.readFileSync(out + '/device_flash.bin'));
  ok(fl[0xCA0010] === dev[0xCA0010], 'the device save byte stayed');
  ok(fl[0xE00004] === 1 && fl[0xE00000] === 0x50, 'the settings (FIT) stayed');
  if (saveAt) ok(fl[saveAt] === 0x42, 'the program save byte stayed');
  if (progs.length) {
    const u = (o) => (fl[o] | fl[o + 1] << 8 | fl[o + 2] << 16 | fl[o + 3] << 24) >>> 0;
    ok(u(0x1FF000) === 0x50415850 && u(0x1FF004) === progs.length, 'program list on the device: ' + u(0x1FF004));
    for (let i = 0; i < u(0x1FF004); i++) ok(u(u(0x1FF008 + 16 * i)) >>> 24 === 0x18, 'program ' + i + ' at ' + u(0x1FF008 + 16 * i).toString(16));
  }
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await browser.close();
  console.log(bad ? bad + ' WRONG' : 'all ok');
  process.exit(bad ? 1 : 0);
})();
