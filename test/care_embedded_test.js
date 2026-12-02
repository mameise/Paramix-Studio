// 1.7.7 test17 CARE_EMB: the page builds the menu with only menu and stub (no care hook handed over); the AUTO CARE
// hook must still go in (from the embedded parts). Runs the scripts of dist/ParamixStudio.html (node build.js first).
// node test/care_embedded_test.js <paradise.bin>
const fs = require('fs'), vm = require('vm');
const html = fs.readFileSync(__dirname + '/../dist/ParamixStudio.html', 'utf8');
const ctx = { console, Uint8Array, Uint16Array, Uint32Array, Int32Array, Math, JSON, Array, Object, String, Number, Error, Map, Set, Date, TextDecoder, TextEncoder, atob: (s) => Buffer.from(s, 'base64').toString('binary') };
ctx.globalThis = ctx; ctx.window = ctx; vm.createContext(ctx);
for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) { if (/ParamixFeld =|ParamixEmu =|ParamixCore =/.test(m[1])) vm.runInContext(m[1], ctx); }
const F = ctx.ParamixFeld, E = ctx.ParamixEmu, fe = F.embedded();
let rom = new Uint8Array(fs.readFileSync(process.argv[2]));
rom = F.feldApply(F.feldStrip(rom, { feld: fe.feld, stub: fe.stub }, E), { fields: true, bag: true, tama: true, gplay: true, saves: true, launch: false }, F.feldSlots(rom, fe.stub), { feld: fe.feld, stub: fe.stub }, E);
const f = F.feldFind(rom, fe.stub), u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
let at = -1; for (let a = f.stubOff; a + 0x60 <= f.stubOff + 0x1000; a += 16) if (u32(rom, a + 0x40) === 0x45524143) at = a;
console.log((at >= 0 ? 'ok    ' : 'WRONG ') + 'AUTO CARE hook in the stub page: ' + (at >= 0 ? at.toString(16) : 'missing'));
process.exit(at >= 0 ? 0 : 1);
