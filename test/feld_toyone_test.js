// 1.7.7 TOY_ONE: host test of the TOYS row in the TAMA menu (no ROM needed). KEEP=dir keeps the screens
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paramix-toy-'));
try {
  const bin = path.join(tmp, 'toy-test');
  execFileSync(process.env.CC || 'cc', ['-w', '-DFELD_MENU7', '-DFELD_LOOK', '-DNEON_TRAVEL', '-DTOY_ONE', '-fsanitize=address,undefined', '-g',
    path.join(__dirname, 'feld_toyone_test.c'), '-o', bin], { stdio: 'inherit' });
  execFileSync(bin, [tmp], { stdio: 'inherit', timeout: 120000 });
} finally { if (process.env.KEEP) for (const f of fs.readdirSync(tmp)) if (f.endsWith('.ppm')) fs.copyFileSync(path.join(tmp, f), path.join(process.env.KEEP, f)); fs.rmSync(tmp, { recursive: true, force: true }); }
