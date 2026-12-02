// 1.7.7 FELD_LOOK: host test of the look editor and PROGRESS (no ROM needed)
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paramix-look-'));
try {
  const bin = path.join(tmp, 'look-test');
  execFileSync(process.env.CC || 'cc', ['-w', '-DFELD_MENU7', '-DFELD_LOOK', '-fsanitize=address,undefined', '-g',
    path.join(__dirname, 'feld_look_test.c'), '-o', bin], { stdio: 'inherit' });
  execFileSync(bin, [tmp], { stdio: 'inherit', timeout: 120000 });
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
