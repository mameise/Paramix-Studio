// Device clock (1.7.7 DEV_CLOCK) against the emulated Paradise (UART bridge, see ui_device_test.js).
// node test/ui_clock_device_test.js <bridge-binary> <firmware.bin> <out-dir>
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const SV = require('../src/saves.js');
(async () => {
  const [bridge, fw, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const br = spawn(bridge, [fw, out + '/device_flash.bin'], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((r) => setTimeout(r, 15000));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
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
  await page.click('#btnDevice');
  await page.evaluate(() => { const c = window.ParamixFlash.connect; window.ParamixFlash.connect = (io, img, o, s) => c(io, img, { timeScale: 20 }, s); });
  await page.click('#btnConn');
  await page.waitForFunction(() => !document.getElementById('btnClkRead').disabled, null, { timeout: 400000 });
  page.on('dialog', (dl) => { console.log('dialog:', dl.message()); dl.accept(); });
  let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'WRONG ') + m); if (!c) bad++; };
  await page.click('#btnClkRead');
  await page.waitForFunction(() => /Device clock|cannot be read|Error/.test(document.getElementById('devStat').textContent), null, { timeout: 300000 });
  const r1 = await page.textContent('#devStat'); console.log('read:', r1, '| input', await page.inputValue('#clkIn'));
  ok(/Device clock/.test(r1) && !(await page.isDisabled('#btnClkSet')), 'clock read, set enabled');
  await page.fill('#clkIn', '2027-03-14T15:09');
  await page.click('#btnClkSet');
  await page.waitForFunction(() => /Clock set|Error|not possible|cannot/.test(document.getElementById('devStat').textContent), null, { timeout: 300000 });
  const r2 = await page.textContent('#devStat'); console.log('set:', r2);
  ok(/Clock set/.test(r2) && /2027/.test(r2) && /15:09|15:1/.test(r2), 'clock set to 14 Mar 2027 15:09');
  await page.click('#btnClkRead');
  await page.waitForFunction(() => /Device clock|cannot be read|Error/.test(document.getElementById('devStat').textContent), null, { timeout: 300000 });
  const r3 = await page.textContent('#devStat'); console.log('again:', r3); ok(/2027/.test(r3), 'read back');
  await page.screenshot({ path: out + '/clock_dev.png' });
  br.stdin.end(); await new Promise((r) => br.on('exit', r));
  const fl = new Uint8Array(fs.readFileSync(out + '/device_flash.bin'));
  const a = SV.settingsOk(fl.subarray(0xEFE000, 0xEFF000)), b = SV.settingsOk(fl.subarray(0xEFF000, 0xF00000));
  ok(a && b, 'both settings pages valid'); ok(errors.length === 0, 'errors: ' + errors.join(' | '));
  console.log(bad ? bad + ' WRONG' : 'all good');
  await browser.close(); process.exit(bad ? 1 : 0);
})();
