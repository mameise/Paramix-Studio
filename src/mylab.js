/*
 * Paramix Studio: the My Lab firmware on the Tamagotchi Paradise.
 *
 * The user opens the dump of their own My Lab (v1.0.00). Nothing of it is shipped:
 * the Studio only changes places of that dump so it runs on the Paradise board:
 *   - panel: our own init (Paradise panel, turned by 90 degrees) instead of the
 *     My Lab one; the frame push goes through the adapter: wheel button opens our
 *     settings (picture CROP or FIT, battery, sound, flash screen),
 *   - frame signal (TE) on P1.10 instead of P1.12,
 *   - buttons: A = +, B = OK, C = minus (P0.9, P0.11, P0.10), also for wake up,
 *   - pins: SPI0 on the Paradise pin group, wheel button and P2.3 as inputs,
 *     pulls as on the Paradise,
 *   - start check: C held for a second at switching on starts our flash app from
 *     the rescue block (0xFF0000), so the device can always be written again.
 * The encrypted game core (PRAM image, AES-CTR) is changed without its key: a
 * change of known bytes is XORed into the ciphertext.
 * The adapter code (source in mylab/src) goes twice into free gaps: 0x40000 for the
 * loader and 0x1F0000 for the game (each XIP window shows 1 MB of flash).
 *
 * Author: mameise. License: GPL-3.0-or-later.
 */
(function (root) {
'use strict';

const MYLAB_PORT = true;                 // 1.7.7 test15: switch of the whole feature
const SIZE = 0x1000000;
const PDX_OFF = 0x1F0000, PDX_BOOT = 0x40000, PDX_MAX = 0x10000, PDX_VERSION = 2;
const MAIN_PRAM = 0x101000;
const SAVE_FROM = 0xCA0000, SAVE_TO = 0xE01000;   // My Lab progress and our settings (0xE00000), kept when a port is written over a port
const X = (a) => 0x111000 + a - 0x10000000;         // game XIP -> flash
const B = (a) => 0x11000 + a - 0x10000000;          // loader XIP -> flash
const XIP_MAIN = (f) => 0x10000000 + f - 0x111000;
const XIP_BOOT = (f) => 0x10000000 + f - 0x11000;

const PDX_B64 = '__MYLAB_PDX_B64__';
function b64(s) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const t = atob(s), o = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) o[i] = t.charCodeAt(i); return o;
}
function embedded() { return PDX_B64.startsWith('__') ? null : b64(PDX_B64); }

const CRC_TAB = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(d, a = 0, n = d.length - a) { let c = 0xFFFFFFFF; for (let i = a; i < a + n; i++) c = (c >>> 8) ^ CRC_TAB[(c ^ d[i]) & 255]; return (c ^ 0xFFFFFFFF) >>> 0; }
const ascii = (d, o, n) => String.fromCharCode(...d.subarray(o, o + n));
const hex = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));

/* The firmware this works for: My Lab v1.0.00 (code parts of the dump, not its saves) */
const KNOWN = [[0x1000, 0x11000, 0xF63519E1], [0x11000, 0x35DE4, 0x79C6C8D5], [MAIN_PRAM, 0x110000, 0xFDD503FA], [0x111000, 0x1BC854, 0x5FD23E02]];

/* Thumb-2 b.w / bl from site to target */
function branch(from, to, link) {
  const off = to - (from + 4);
  const s = off < 0 ? 1 : 0, i1 = (off >> 23) & 1, i2 = (off >> 22) & 1;
  const j1 = (~i1 ^ s) & 1, j2 = (~i2 ^ s) & 1;
  const h1 = 0xF000 | (s << 10) | ((off >> 12) & 0x3FF), h2 = (link ? 0xD000 : 0x9000) | (j1 << 13) | (j2 << 11) | ((off >> 1) & 0x7FF);
  return Uint8Array.of(h1 & 255, h1 >> 8, h2 & 255, h2 >> 8);
}

/* [flash offset, stock bytes, new bytes]; PRAM entries [offset, xor] go into the ciphertext */
function patchList() {
  const lcdMain = XIP_MAIN(PDX_OFF), lcdBoot = XIP_BOOT(PDX_BOOT);
  const p = [
    // frame signal (TE) P1.12 -> P1.10
    [X(0x100537C4), '1c20', '1a20'], [X(0x100537D2), '1c20', '1a20'], [X(0x1003F6BA), '1c20', '1a20'], [X(0x10053798), '1c20', '1a20'],
    [B(0x10015CD0), '1c20', '1a20'], [B(0x10015CFC), '1c20', '1a20'], [B(0x10015D0A), '1c20', '1a20'],
    // buttons read directly (sleep, wake): minus -> C, OK -> B, plus -> A
    [X(0x10067D6E), '1d20', '0a20'], [X(0x10067D7E), '1e20', '0b20'], [X(0x10067D8E), '1f20', '0920'],
    [X(0x10067DB4), '1d20', '0a20'], [X(0x10067DC0), '1e20', '0b20'], [X(0x10067DC8), '1f20', '0920'],
    [X(0x1001C426), '1d20', '0a20'], [X(0x1001C43A), '1e20', '0b20'], [X(0x1001C446), '1f20', '0920'],
    // frame push -> adapter (wheel button: settings; CROP or FIT; battery), PWM start -> adapter (sound off)
    [X(0x100537A4), '80b582b0', branch(XIP_MAIN(X(0x100537A4)), lcdMain + 20, false)],
    [X(0x1001A75C), '80b582b0', branch(XIP_MAIN(X(0x1001A75C)), lcdMain + 24, false)],
    // panel init -> adapter (game and loader)
    [X(0x10012400), 'b0b582b0', branch(XIP_MAIN(X(0x10012400)), lcdMain, false)],
    [B(0x100097A8), 'b0b582b0', branch(XIP_BOOT(B(0x100097A8)), lcdBoot, false)],
    // loader main -> start check first
    [B(0x10016AA4), '80b5faf7', branch(XIP_BOOT(B(0x10016AA4)), lcdBoot + 4, false)],
    // loader UART setup -> then the Paradise pulls
    [B(0x1001110A), '08f09bff', branch(XIP_BOOT(B(0x1001110A)), lcdBoot + 8, true)],
    // board pins (game): wheel button P0.8 input, A/B/C mode 0, P2.3 input mode 1
    [X(0x10044CF0), '069a0799', '089a0899'], [X(0x10044CFC), '069a', '089a'], [X(0x10044D08), '069a', '089a'], [X(0x10044D14), '069a', '089a'],
    [X(0x10044E04), '0799', '0899'], [X(0x10044E0A), '1a46', '079a'],
    // board pins (loader), same
    [B(0x10010F7E), '019a0299', '039a0399'], [B(0x10010F8A), '019a', '039a'], [B(0x10010F96), '019a', '039a'], [B(0x10010FA2), '019a', '039a'],
    [B(0x10011092), '0299', '0399'], [B(0x10011098), '1a46', '029a'],
    // pulls (game): P0 buttons up, P1 as on the Paradise
    [X(0x10044F12), 'c1f21050', 'c1f25550'], [X(0x10044F20), '45f20040c5f25550', '40f24010c5f25450'],
    // SPI0 pin group of the Paradise (clock module 1 stays on)
    [X(0x100536D4), '0021', '0121'],
  ];
  // only the XOR of stock and new bytes (no plaintext of the core here)
  const pram = [
    [0x2540, '8001'],                     // TE interrupt: bit 12 -> 10
    [0x2560, '00000030'],                 // acknowledge 0x1000 -> 0x400
    [0xE385, '161517'],                   // key table (packed data): plus, OK, minus -> A, B, C
  ];
  return { p, pram };
}

function isMyLab(rom) {
  return !!rom && rom.length === SIZE && ascii(rom, 0, 8) === 'SONIXDEV' && ascii(rom, 0x100000, 7) === 'SN_FWIN' && ascii(rom, 0x1000B0, 7) === 'UBFWEXT';
}
function isPort(rom) { return isMyLab(rom) && ascii(rom, PDX_OFF + 12, 4) === 'PXML'; }
function portVersion(rom) { return isPort(rom) ? (rom[PDX_OFF + 16] | rom[PDX_OFF + 17] << 8) : 0; }
function version(rom) { return isMyLab(rom) ? ascii(rom, 0x100008, 7) : ''; }
/* 'ok', 'port' (already ours), 'version' (other My Lab firmware), 'no' */
function check(rom) {
  if (!isMyLab(rom)) return 'no';
  if (isPort(rom)) return 'port';
  return KNOWN.every(([a, b, c]) => crc32(rom, a, b - a) === c) ? 'ok' : 'version';
}

/** The Paradise image of a My Lab dump. Throws with .code on anything unexpected. */
function build(rom, pdx = embedded()) {
  const st = check(rom);
  if (st !== 'ok') { const e = new Error('mylab ' + st); e.code = st; throw e; }
  if (!pdx || pdx.length > PDX_MAX || ascii(pdx, 12, 4) !== 'PXML') { const e = new Error('mylab adapter'); e.code = 'adapter'; throw e; }
  const img = new Uint8Array(rom);
  for (const g of [PDX_OFF, PDX_BOOT]) for (let i = g; i < g + PDX_MAX; i++) if (img[i] !== 0xFF) { const e = new Error('mylab gap'); e.code = 'version'; throw e; }
  for (let i = 0xFF0000; i < SIZE; i++) if (img[i] !== 0xFF) { const e = new Error('mylab rescue'); e.code = 'version'; throw e; }
  const { p, pram } = patchList();
  for (const [at, o, n] of p) {
    const old = hex(o), nu = typeof n === 'string' ? hex(n) : n;
    if (nu.length > old.length) throw new Error('mylab patch length ' + at.toString(16));
    for (let i = 0; i < old.length; i++) if (img[at + i] !== old[i]) { const e = new Error('mylab site ' + at.toString(16)); e.code = 'version'; throw e; }
    img.set(nu, at);
  }
  // PRAM: the ciphertext of the stock dump is known (CRC above), so the plaintext there is too
  for (const [off, x] of pram) { const d = hex(x); for (let i = 0; i < d.length; i++) img[MAIN_PRAM + off + i] ^= d[i]; }
  img.set(pdx, PDX_OFF);
  img.set(pdx, PDX_BOOT);
  return img;
}

/*
 * 1.7.7 test22 MYLAB_ROM: a port opened in the Studio (read from the device) is turned back into the My Lab ROM it
 * was made of: patches and PRAM deltas undone, adapter, program list and rescue start out. Its pictures, programs and
 * saves stay in the image (the programs are cleared by the Studio before it places them again). Null when the port
 * was made with other patches (then it is not this Studio's port).
 */
function unport(port) {
  if (!isPort(port)) return null;
  const img = new Uint8Array(port), { p, pram } = patchList();
  for (const [at, o, n] of p) {
    const old = hex(o), nu = typeof n === 'string' ? hex(n) : n;
    for (let i = 0; i < nu.length; i++) if (img[at + i] !== nu[i]) return null;
    img.set(old, at);
  }
  for (const [off, x] of pram) { const d = hex(x); for (let i = 0; i < d.length; i++) img[MAIN_PRAM + off + i] ^= d[i]; }
  img.fill(0xFF, PDX_OFF, PDX_OFF + PDX_MAX); img.fill(0xFF, PDX_BOOT, PDX_BOOT + PDX_MAX); img.fill(0xFF, 0xFF0000, SIZE);
  return check(img) === 'ok' ? img : null;
}

/*
 * 1.7.7 test21 MYLAB_APPS: programs (the Paramix emulators) in the free flash of the port, started from our wheel menu
 * (PROGRAMS). The Studio places them as for a ROM without the Paradise (emu.js appsPlace) and writes their list into
 * the last page of the adapter block: "PXAP", count, per program its 64 KB image (flash offset) and name (12).
 */
const MYLAB_APPS = true;
const APP_TAB = PDX_OFF + 0xF000, APP_MAGIC = 0x50415850, APP_MAX = 12;
/** Areas of a port that programs must not use (all else that is empty is theirs). */
function reserved() { return [[0, 0x10000], [PDX_BOOT, PDX_BOOT + PDX_MAX], [PDX_OFF, PDX_OFF + PDX_MAX], [SAVE_FROM, SAVE_TO], [0xFF0000, SIZE]]; }
/** The program list into a port (list: [{ off, name }] from appsPlace). */
function appTable(img, list) {
  if (!isPort(img)) throw new Error('mylab: not a port');
  if (list.length > APP_MAX) throw new Error('at most ' + APP_MAX + ' programs');
  for (let i = APP_TAB; i < APP_TAB + 0x1000; i++) if (img[i] !== 0xFF) throw new Error('mylab: adapter too big for the program list');
  const t = new Uint8Array(0x1000).fill(0xFF), w = (o, v) => { t[o] = v & 255; t[o + 1] = v >>> 8 & 255; t[o + 2] = v >>> 16 & 255; t[o + 3] = v >>> 24 & 255; };
  if (!list.length) { img.set(t, APP_TAB); return img; }
  w(0, APP_MAGIC); w(4, list.length);
  list.forEach((a, i) => { w(8 + 16 * i, a.off); for (let k = 0; k < 12; k++) t[12 + 16 * i + k] = k < a.name.length ? a.name.charCodeAt(k) : 0; });
  img.set(t, APP_TAB);
  return img;
}
/** The program list of a port: [{ off, name }]. */
function apps(img) {
  if (!isPort(img)) return [];
  const r = (o) => (img[o] | img[o + 1] << 8 | img[o + 2] << 16 | img[o + 3] << 24) >>> 0;
  if (r(APP_TAB) !== APP_MAGIC || r(APP_TAB + 4) > APP_MAX) return [];
  const l = []; for (let i = 0; i < r(APP_TAB + 4); i++) { let n = ''; for (let k = 0; k < 12; k++) { const c = img[APP_TAB + 12 + 16 * i + k]; if (!c) break; n += String.fromCharCode(c); } l.push({ off: r(APP_TAB + 8 + 16 * i), name: n }); }
  return l;
}
/** Same programs at the same places (then their saves on the device stay). */
function sameApps(a, b) { const x = apps(a), y = apps(b); return x.length > 0 && x.length === y.length && x.every((p, i) => p.off === y[i].off && p.name === y[i].name); }

/** Sectors the device keeps when a port is written over a port: the My Lab progress. */
function keepRanges(device, image) {
  if (!isPort(device) || !isPort(image)) return [];
  return [[SAVE_FROM, SAVE_TO]];
}

root.ParamixMyLab = { unport, MYLAB_APPS, APP_TAB, reserved, appTable, apps, sameApps, MYLAB_PORT, PDX_OFF, PDX_BOOT, PDX_VERSION, SAVE_FROM, SAVE_TO, isMyLab, isPort, portVersion, version, check, build, keepRanges, branch, patchList, embedded, crc32 };
if (typeof module !== 'undefined') module.exports = root.ParamixMyLab;
})(typeof window !== 'undefined' ? window : globalThis);
