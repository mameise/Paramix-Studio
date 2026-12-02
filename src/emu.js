/*
 * Paramix Studio: install a color Tama emulator into the Paradise ROM.
 * The emulator program (emu.bin, GPL-3.0, core derived from tamaemu) and
 * the stub are embedded as Base64 at build time. The user supplies the
 * color Tama firmware; it never leaves the computer.
 *
 * Layout in the Paradise flash:
 *   0x0A0000  emulator program (copied to PRAM at startup)
 *   0x0B0000  stub and home screen hook (hold A+C)
 *   0x0C0000  saved run state (written by the emulator itself)
 *   0x940000  color Tama firmware, packed in 64 KB blocks; behind it, up to
 *             0xD40000, spare pages for blocks the guest writes (item stores)
 *   0x840000  instead, for firmware that does not fit there (P's, 4U+): up to 0xD48000.
 *             The menu's field saves then have no room.
 *
 * Author: mameise
 */
(function (root) {
'use strict';

const XIP_DEC = 0x11000;
const xip = (off) => 0x10000000 + off - XIP_DEC;
const APP_OFF = 0xA0000, STUB_OFF = 0xB0000, SAVE_OFF = 0xC0000, SAVE_END = 0x110000;
const GUEST_OFF = 0x940000, GUEST_END = 0xD40000;
const BIG_OFF = 0x840000, BIG_END = 0xD48000, SPARE_MIN = 0x4000;   // big firmware (1.3.2); 256 KB aligned like 0x940000
const APP_MAX = 0x10000;
const PMXC = 0x43584D50;
// Placeholders in the prebuilt stub (stub_tpl.bin)
const PH_APP = 0x1234ABCD, PH_AUTO = 0x66666661, PH_ORIG = [0x22222221, 0x33333331, 0x44444441, 0x55555551];
const HOOK_OFF = [0x40, 0x46, 0x4C, 0x52];
const DEVICES = {
  pc:  { kind: 0, size: 0x400000, label: '4 MB', par: 0x3F },
  idl: { kind: 1, size: 0x800000, label: '8 MB', par: 0x00 },
  ps:  { kind: 2, size: 0x800000, label: "P's", par: 0x00 },
  '4u': { kind: 3, size: 0x800000, label: '4U+', par: 0x00 },
  '4u-plain': { kind: 4, size: 0x800000, label: '4U', par: 0x00 },
  t7:  { kind: 99, size: 0, label: 'T7Emu', par: 0x00 },   // V7 (T7Emu), not packed like the others
  t18: { kind: 98, size: 0, label: 'T18Emu', par: 0x00 },  // TG18 (T18Emu), own block map
};
// 8 MB firmware by its reset vector (file offset 0x400000), as tamaemu's dlc tool tells them apart
const RESET_VEC = { 0x024FDFE6: 'ps', 0x024F6256: '4u', 0x024C680A: '4u-plain' };
// Blocks with many data accesses first: they sit in the cached 1 MB window
const HOT = {
  pc:  [0x25, 0x21, 0x04, 0x02, 0x01, 0x03, 0x05, 0x20, 0x22, 0x23, 0x24, 0x26, 0x27, 0x28, 0x29, 0x2a],
  idl: [0x0b, 0x0e, 0x0d, 0x19, 0x08, 0x09, 0x16, 0x18, 0x0c, 0x17, 0x4f, 0x50, 0x40, 0x15, 0x4c, 0x4d],   // v0.8.17 after measuring (0x08/0x09 added)
  // 1.6.13 test10: the blocks P's, 4U+ and 4U read most (measured in the device simulation: menus, status, letter
  // and room scenes); before, these took the first blocks in order and their hottest code was read uncached
  ps: [0x14, 0x1d, 0x40, 0x1a, 0x1e, 0x53, 0x16, 0x20, 0x1b, 0x15, 0x50, 0x26, 0x51, 0x55, 0x41, 0x52],
  '4u': [0x0d, 0x10, 0x40, 0x53, 0x14, 0x23, 0x0e, 0x50, 0x51, 0x0f, 0x4f, 0x41, 0x55, 0x52, 0x4d, 0x19],
  '4u-plain': [0x0f, 0x13, 0x4f, 0x40, 0x0d, 0x10, 0x4c, 0x4d, 0x4e, 0x52, 0x41, 0x50, 0x18, 0x51],
};

const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function w32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
/* 1.7.2: placing into a ROM without the Paradise (appsPlace opts.clean): no pictures, no Paradise save, the whole flash */
let CLEAN = false;
function assetEnd(b) { return CLEAN ? 0x10000 : 0x111000 + 16 + u32(b, 0x111000 + 8); }
function isFF(b, a, n) { for (let i = a; i < a + n; i++) if (b[i] !== 0xFF) return false; return true; }
function b64(s) {
  if (typeof atob === 'function') { const t = atob(s); const o = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) o[i] = t.charCodeAt(i); return o; }
  return new Uint8Array(Buffer.from(s, 'base64'));
}

// 1.7.4 test2: ID_STRAP_ON: the Tamagotchi iD firmwares (also Lovely Melody) read the debug pin the other way round than the
// Plus Color; flags bit 13 tells TamaEmu to leave the pin on "no debug"
const ID_STRAP_ON = true, ID_STRAP = 0x2000;
// 1.7.7 test34 HEXA_STRAP: Hexagontchi (a Plus Color firmware, reset vector 0x00C4215E) reads the debug pin like the iD
// (as maragotchi/tamaemu, profile plus-color-hexa); before it started in debug mode
const HEXA_STRAP = true, HEXA_VEC = 0x00C4215E;
const hexaFirmware = (g) => HEXA_STRAP && !!g && g.length >= 4 && g.length <= 0x400000 && u32(g, 0) === HEXA_VEC;
const strapFirmware = (g) => idFirmware(g) || hexaFirmware(g);
function idFirmware(g) {
  if (!ID_STRAP_ON || !g || g.length > 0x400000) return false;
  const t = [0x54, 0x41, 0x4D, 0x41, 0x47, 0x4F, 0x00];   // "TAMAGO\0", only in the iD firmwares
  outer: for (let i = 0; i + t.length <= g.length; i++) { for (let j = 0; j < t.length; j++) if (g[i + j] !== t[j]) continue outer; return true; }
  return false;
}
/* 1.7.6 DETECT_TAG (User: a Japanese P's showed as iD L): another version of a firmware has another reset vector. Its
 * download names tell the family: "DL_iDN" P's, "DL_T4U" 4U, "DL_iDL" iD L (UTF-16, a few hundred
 * times; P's and 4U+ hold one iD L name too). Only when the vector is not known. */
const DETECT_TAG = true, tagCache = new WeakMap();
function tagDev(g) { if (!tagCache.has(g)) tagCache.set(g, tagDev0(g)); return tagCache.get(g); }
function tagDev0(g) {
  const cnt = (s) => { const t = []; for (const c of s) t.push(c.charCodeAt(0), 0); t.pop(); let n = 0;
    outer: for (let i = 0; i + t.length <= g.length; i++) { if (g[i] !== t[0]) continue; for (let j = 1; j < t.length; j++) if (g[i + j] !== t[j]) continue outer; n++; } return n; };
  const ps = cnt('DL_iDN'), u4 = cnt('DL_T4U'), idl = cnt('DL_iDL');
  if (ps > 8 && ps > idl && ps >= u4) return 'ps';
  if (u4 > 8 && u4 > idl) return '4u';
  return null;
}
/** Which firmware is this? Returns 'pc' or 'idl', or throws an error. */
function emuDetect(g) {
  if (g.length >= 0x100 && g.length <= 0x400000) {
    const v = u32(g, 0);
    if (v >= 0xC00000 && v < 0x1000000) return 'pc';
  }
  if (g.length > 0x400000 && g.length <= 0x800000) {
    const v = u32(g, 0x400000);
    if (v >= 0x2000000 && v < 0x2800000) return RESET_VEC[v] || (DETECT_TAG && tagDev(g)) || 'idl';
  }
  throw new Error('firmware not recognised (expected a 4 MB or 8 MB image of a colour Tamagotchi)');
}

/** Paradise scene table: name -> flash offset of the 28-byte entry. */
function sceneTable(d) {
  const names = new Map();
  const pat = [0x50, 0x53, 0x49, 0x44, 0x5F];   // "PSID_"
  for (let i = 0; i + 5 < d.length; i++) {
    if (d[i] !== 0x50 || d[i + 1] !== 0x53 || d[i + 2] !== 0x49 || d[i + 3] !== 0x44 || d[i + 4] !== 0x5F) continue;
    let j = i + 5; while (j < d.length && ((d[j] >= 0x41 && d[j] <= 0x5A) || (d[j] >= 0x30 && d[j] <= 0x39) || d[j] === 0x5F)) j++;
    if (d[j] !== 0) continue;
    let s = ''; for (let k = i; k < j; k++) s += String.fromCharCode(d[k]);
    names.set(xip(i), s);
    i = j;
  }
  void pat;
  const ptrs = [];
  for (let o = 0; o + 4 <= d.length; o += 4) { const w = u32(d, o); if (names.has(w)) ptrs.push([o, w]); }
  if (!ptrs.length) throw new Error('scene table not found');
  let best = [], run = [ptrs[0]];
  for (let k = 1; k < ptrs.length; k++) {
    if (ptrs[k][0] - ptrs[k - 1][0] === 28) run.push(ptrs[k]);
    else { if (run.length > best.length) best = run; run = [ptrs[k]]; }
  }
  if (run.length > best.length) best = run;
  const base = best[0][0] - 4, tab = {};
  best.forEach(([o, w], i) => { tab[names.get(w)] = base + i * 28; });
  return tab;
}

/** Pack the firmware into 64 KB blocks. Returns { map, blob, blocks }. */
/* 1.7.1 GUEST_SPARSE: a TamaEmu in the menu (opts.sparse) keeps the almost empty firmware blocks (at most two 8 KB
 * parts with data, never read in the device simulation: menus, games, status, shop) as spare pages instead of whole
 * 64 KB blocks. The device reads them over its spare page table as it does since 1.6.6 for written blocks; the hot
 * blocks stay as they are, so the speed is the same. iD L 4 blocks (about 250 KB less), P's 7 (up to about 450 KB). */
const GUEST_SPARSE = true, SPARSE_MAX = 2, SPARSE_PG = 16;
const LZ_GONE = true;   // 1.7.3 test21: see guestPagesIn and emu/src/emu/state.c
const SPARSE_SKIP = { idl: [0x5b], '4u': [0x56] };   // read now and then in the simulation (170 s of play): stays a whole block
/* a block that may go into spare pages: not the parameter block, not hot, not read in the simulation, no download item
 * store (the Studio writes items there, the device keeps its spare pages) */
function sparseOk(dev, b) {
  const D = DEVICES[dev]; if (!D || b === D.par || (HOT[dev] || []).includes(b) || (SPARSE_SKIP[dev] || []).includes(b)) return false;
  return !(DLC_DEV[dev] || []).some((k) => b >= k.base >> 16 && b <= (k.base + k.n * k.size - 1) >> 16);
}
/* 1.7.7 test31 PG_BIG: the program keeps up to PG_CAP spare pages where the room behind the firmware holds them (iD L:
 * about 2 pages per item bought; 64 were full after some 20 items, then the game's writes were lost: items without text,
 * doubled, all the same). Pages 64.. sit behind the LZ_GONE words; a table of up to 64 pages is as before. */
const PG_BIG = true, PG_OLD = 64, PG_CAP = PG_BIG ? 200 : 64, PG_WANT = 120, PG_FIX = 64;
const pgRoom = (lo, hi) => Math.min(PG_CAP, (hi - (lo + 0x2000)) >> 13);
const pgEnt = (i) => i < PG_OLD ? 16 + 2 * i : 16 + 2 * PG_OLD + 20 + 2 * (i - PG_OLD);
/* the spare table at lo (room up to hi): { n, vp } or null (none or not valid) */
function pgTable(rom, lo, hi) {
  const room = (hi - (lo + 0x2000)) >> 13; if (room <= 0 || u32(rom, lo) !== 0x50584D50) return null;
  const n = u32(rom, lo + 4);
  if (n !== Math.min(PG_OLD, room) && !(PG_BIG && n > PG_OLD && n === Math.min(PG_CAP, room))) return null;
  let x = (0x50584D50 ^ Math.imul(n, 0x9E3779B1)) >>> 0; const vp = [];
  for (let i = 0; i < Math.max(n, PG_OLD); i++) { const v = rom[lo + pgEnt(i)] | (rom[lo + pgEnt(i) + 1] << 8); vp.push(v); x = (((x << 5) | (x >>> 27)) ^ v) >>> 0; }
  return u32(rom, lo + 8) === x ? { n, vp } : null;
}
/* GUEST_SPARSE: the firmware parts a TamaEmu in the menu keeps as spare pages, back into its guest (as SV.emuGuestAsync
 * reads them; only blocks that can be paged and at most SPARSE_MAX parts, so the pet's own writes elsewhere stay on the
 * device as before) */
function guestPagesIn(rom, c, g) {
  if (!GUEST_SPARSE || !c.spareEnd) return;
  const lo = (c.guestOff + c.guestSize + 0x1FFF) & ~0x1FFF, hi = c.spareEnd & ~0x1FFF;
  if (hi < lo + 0x4000 || hi > rom.length) return;
  const data = lo + 0x2000;
  let n, vp;
  if (PG_BIG) { const t = pgTable(rom, lo, hi); if (!t) return; n = t.n; vp = t.vp; }
  else {
    n = Math.min(64, (hi - data) >> 13);
    let x = (0x50584D50 ^ Math.imul(n, 0x9E3779B1)) >>> 0;
    vp = []; for (let i = 0; i < 64; i++) { const v = rom[lo + 16 + 2 * i] | (rom[lo + 17 + 2 * i] << 8); vp.push(v); x = (((x << 5) | (x >>> 27)) ^ v) >>> 0; }
    if (u32(rom, lo) !== 0x50584D50 || u32(rom, lo + 4) !== n || u32(rom, lo + 8) !== x) return;
  }
  const per = new Map();
  // 1.7.3 test21 LZ_GONE: packed blocks the pet erased read empty, with all their written parts (as on the device)
  const gone = new Set(); { const t = rom.subarray(lo, lo + 164), o = 144; let gx = 0x454E4F47; for (let i = 0; i < 4; i++) gx = (gx ^ u32(t, o + 4 * i)) >>> 0;
    if (LZ_GONE && c.lzOff && gx === u32(t, o + 16)) for (let b = 0; b < 128; b++) if ((u32(t, o + 4 * (b >> 5)) >>> (b & 31)) & 1) { gone.add(b); if ((b << 16) < g.length) g.fill(0xFF, b << 16, (b + 1) << 16); } }
  for (let i = 0; i < n; i++) { const v = vp[i]; if (v === 0xFFFF || (v << 13) >= g.length) continue; const b = v >> 3; if (gone.has(b)) { g.set(rom.subarray(data + (i << 13), data + ((i + 1) << 13)), v << 13); continue; } if (c.map[b] !== 0xFF || !sparseOk(c.dev, b)) continue; if (!per.has(b)) per.set(b, []); per.get(b).push([v, i]); }
  for (const [, l] of per) if (l.length <= SPARSE_MAX) for (const [v, i] of l) g.set(rom.subarray(data + (i << 13), data + ((i + 1) << 13)), v << 13);
}
/* 1.7.3 GUEST_LZ: a TamaEmu in the menu keeps its cold firmware blocks packed (LZ4 blocks of 1 KB). Cold: not the
 * parameter block, not hot, no download item store and not read in the device simulation (170 s of play: menus, games,
 * status, shop, letters). The device unpacks a 1 KB part when the guest reads it (two parts kept in RAM); the hot and
 * warm blocks stay as they are, so the speed stays the same. Layout behind the packed blocks: 128 u32 (offset of the
 * block's part list from the table, 0 = not packed), per packed block 65 u32 (part k from [k] to [k+1]: same = erased,
 * 1024 bytes = stored, else LZ4), then the data. */
const GUEST_LZ = true, LZ_PART = 0x400;
/* 1.7.4 BIG_LZ: a save that ran for a long time fills more blocks than fit (User: P's and 4U, "firmware too big: 92
 * blocks"). Then the cold blocks are packed, also when "Pack the firmware" is off (packing was only for room before). */
const BIG_LZ = true;
/* 1.7.5 PACK_ASK: a firmware that only fits packed (long save) is no longer packed by itself: the Studio says so and the
 * user switches on "Pack the firmware" (Bernd: packing only by choice) */
const PACK_ASK = true;
/** BIG_LZ: does this firmware only fit packed? */
/* 1.7.6 MENU_ROOM: a TamaEmu in the menu (start device, Clean ROM) is placed anywhere in the flash and the emulator reads
 * every block through the uncached window: the 5 MB of the main program's fixed area (BIG_OFF..BIG_END, beside the
 * Paradise firmware) do not apply there. Up to the whole 8 MB plus spare pages, as long as the flash has room. */
const MENU_ROOM = true, MENU_ROOM_LEN = 0x800000 + SPARE_MIN + 0x80000;
function tamaNeedsLz(g, dev, room) { if (!BIG_LZ) return false; try { packGuest(g, dev, { sparse: true, room }); return false; } catch (e) { try { packGuest(g, dev, { lz: true, room }); return true; } catch (e2) { return false; } } }
const MAIN_LZ = true;   // 1.7.2 test13: also for the main TamaEmu (emuPatch)
const LZ_WARM = {   // read in the device simulation (besides HOT): stay whole
  idl: [0x00, 0x08, 0x09, 0x0b, 0x0c, 0x0d, 0x0e, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x25, 0x40, 0x41, 0x44, 0x4c, 0x4d, 0x4e, 0x4f, 0x50, 0x5b],
  ps: [0x00, 0x0b, 0x14, 0x15, 0x16, 0x1a, 0x1b, 0x1d, 0x1e, 0x20, 0x21, 0x26, 0x2a, 0x40, 0x41, 0x43, 0x4f, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55],
  '4u': [0x00, 0x08, 0x0d, 0x0e, 0x0f, 0x10, 0x12, 0x13, 0x14, 0x19, 0x23, 0x26, 0x35, 0x37, 0x38, 0x39, 0x40, 0x41, 0x4d, 0x4f, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x6e],
  '4u-plain': [0x00, 0x08, 0x0d, 0x0f, 0x10, 0x12, 0x13, 0x18, 0x39, 0x3b, 0x3c, 0x40, 0x41, 0x4c, 0x4d, 0x4e, 0x4f, 0x50, 0x51, 0x52],
  pc: [0x00, 0x02, 0x03, 0x04, 0x21, 0x25, 0x3f],   // 1.7.3: 123 s simulation
};
function lzOk(dev, b) {
  const D = DEVICES[dev]; if (!D || !LZ_WARM[dev] || b === D.par || (HOT[dev] || []).includes(b) || LZ_WARM[dev].includes(b)) return false;
  return !(DLC_DEV[dev] || []).some((k) => b >= k.base >> 16 && b <= (k.base + k.n * k.size - 1) >> 16);
}
/* LZ4 block (sequences: token, literals, offset, match; the last one only literals), hash chains */
function lzEnc(src) {
  const n = src.length, out = [], head = new Int32Array(4096).fill(-1), prev = new Int32Array(n).fill(-1);
  const h4 = (i) => ((src[i] | src[i + 1] << 8 | src[i + 2] << 16 | src[i + 3] << 24) * 2654435761 >>> 20) & 4095;
  const put = (v) => { while (v >= 255) { out.push(255); v -= 255; } out.push(v); };
  let i = 0, lit = 0;
  const emit = (ml, off) => {
    const ll = i - lit, t = out.length; out.push(((ll >= 15 ? 15 : ll) << 4) | (ml ? (ml - 4 >= 15 ? 15 : ml - 4) : 0));
    if (ll >= 15) put(ll - 15);
    for (let k = lit; k < i; k++) out.push(src[k]);
    if (ml) { out.push(off & 255, off >> 8); if (ml - 4 >= 15) put(ml - 19); }
    void t;
  };
  const ins = (p) => { if (p + 4 <= n) { const h = h4(p); prev[p] = head[h]; head[h] = p; } };
  while (i + 4 <= n) {
    let best = 0, bo = 0;
    for (let c = head[h4(i)], d = 0; c >= 0 && d < 256; c = prev[c], d++) {
      let l = 0; while (i + l < n && src[c + l] === src[i + l]) l++;
      if (l > best) { best = l; bo = i - c; if (i + l === n) break; }
    }
    if (best >= 4) { emit(best, bo); for (let k = 0; k < best; k++) ins(i + k); i += best; lit = i; }
    else { ins(i); i++; }
  }
  i = n; emit(0, 0);
  return new Uint8Array(out);
}
function lzDec(s, n) {
  const d = new Uint8Array(n); let ip = 0, op = 0;
  for (;;) {
    const t = s[ip++]; let l = t >> 4;
    if (l === 15) { let x; do { x = s[ip++]; l += x; } while (x === 255); }
    while (l-- > 0 && op < n) d[op++] = s[ip++];
    if (op >= n || ip >= s.length) return d;
    const o = s[ip] | (s[ip + 1] << 8); ip += 2; let m = (t & 15) + 4;
    if ((t & 15) === 15) { let x; do { x = s[ip++]; m += x; } while (x === 255); }
    while (m-- > 0 && op < n) { d[op] = d[op - o]; op++; }
  }
}
/* the packed blocks as stored behind the firmware blocks (b: list of block numbers) */
function lzPack(g, blocks) {
  const tab = new Uint8Array(512), parts = [], lists = new Map();
  let pos = 512 + blocks.length * 65 * 4;
  for (const b of blocks) {
    const l = [];
    for (let k = 0; k < 64; k++) {
      l.push(pos);
      const p = g.subarray((b << 16) + k * LZ_PART, (b << 16) + (k + 1) * LZ_PART);
      if (p.every((v) => v === 0xFF)) continue;
      let c = lzEnc(p); if (c.length >= LZ_PART) c = p;
      parts.push(c); pos += c.length;
    }
    l.push(pos); lists.set(b, l);
  }
  const out = new Uint8Array(pos);
  let lp = 512;
  for (const b of blocks) { w32(tab, 4 * b, lp); lists.get(b).forEach((v, k) => w32(out, lp + 4 * k, v)); lp += 65 * 4; }
  out.set(tab, 0);
  let dp = 512 + blocks.length * 65 * 4; for (const c of parts) { out.set(c, dp); dp += c.length; }
  return out;
}
/* back into the guest image g (rd(off, len) reads the flash at the table) */
/* 1.7.5 PACK_WARN: how many 64 KB blocks a TamaEmu keeps packed (table of 128 u32 at lzOff, absolute in the ROM). The
 * main TamaEmu always packs 2 or 3 cold blocks for its spare pages (MAIN_FEW): that does not count as packed. */
const PACK_FEW = 8;
function lzCount(rom, lzOff) { if (!lzOff || lzOff + 512 > rom.length) return 0; let n = 0; for (let b = 0; b < 128; b++) if (u32(rom, lzOff + 4 * b)) n++; return n; }
/** PACK_WARN: names of the TamaEmus in the menu that are packed */
function appsPacked(rom, apps) {
  const out = [];
  for (const e of apps || []) {
    const off = e.src - 0x10000000 + XIP_DEC; if (off < 0 || off + 0x10000 > rom.length) continue;
    const c = extraCfg(rom, off); if (c && c.kind === 'tama' && lzCount(rom, c.lzOff) > PACK_FEW) out.push(e.name || TX_NAMES[c.dev] || 'TAMAEMU');
  }
  return out;
}
function lzUnpack(rd, g) {
  const t = rd(0, 512);
  for (let b = 0; b < 128 && (b << 16) < g.length; b++) {
    const lp = u32(t, 4 * b); if (!lp) continue;
    const l = rd(lp, 65 * 4);
    for (let k = 0; k < 64; k++) {
      const a = u32(l, 4 * k), z = u32(l, 4 * k + 4), at = (b << 16) + k * LZ_PART;
      if (z === a) g.fill(0xFF, at, at + LZ_PART);
      else if (z - a >= LZ_PART) g.set(rd(a, LZ_PART), at);
      else g.set(lzDec(rd(a, z - a), LZ_PART), at);
    }
  }
}
/* GUEST_LZ: the TamaEmu program knows packed blocks (its settings block says version 5 in the template) */
function tamaLzCan(app) { if (!app) return false; for (let i = 0; i + 8 <= Math.min(app.length, 0x400); i += 4) if (u32(app, i) === PMXC) return u32(app, i + 4) >= 5; return false; }
function packGuest(fw, dev, opts = {}) {
  const D = DEVICES[dev];
  const g = new Uint8Array(D.size); g.fill(0xFF); g.set(fw.subarray(0, Math.min(fw.length, D.size)));
  const n = D.size >> 16;
  let used = [];
  for (let i = 0; i < n; i++) if (i === D.par || !isFF(g, i << 16, 0x10000)) used.push(i);
  // 1.6.6: a save of another emulator (P's with download content) can hold more blocks than fit. The sparsest
  // blocks then go into spare pages (8 KB parts behind the packed firmware, as the device keeps written empty
  // blocks); the device reads them from there.
  const parts = (b) => { const r = []; for (let k = 0; k < 8; k++) if (!isFF(g, (b << 16) + (k << 13), 0x2000)) r.push((b << 3) + k); return r; };
  const room = (MENU_ROOM && opts.room) || BIG_END - BIG_OFF, PG_RES = 4;
  const need = (nb, np) => np ? ((((nb << 16) + 0x1FFF) & ~0x1FFF) + 0x2000 + ((np + PG_RES) << 13)) : (nb << 16) + SPARE_MIN;
  let paged = [], lzb = [];
  const lzBig = BIG_LZ && GUEST_LZ && opts.lz && !opts.lzOnly && !!LZ_WARM[dev] && need(used.length, 0) > room;
  if (need(used.length, 0) > room && !lzBig && !(SPARE_FEW && opts.lzOnly)) {   // SPARE_FEW: lzOnly packs, it does not page
    const cand = used.filter((b) => b !== D.par).map((b) => ({ b, p: parts(b) })).sort((x, y) => x.p.length - y.p.length);
    let nb = used.length, np = 0;
    for (const c of cand) {
      if (need(nb, np) <= room) break;
      if (c.p.length >= 8 || np + c.p.length + PG_RES > 64) break;
      paged.push(c); nb--; np += c.p.length;
    }
    if (need(nb, np) > room) throw new Error('firmware too big: ' + used.length + ' blocks');
    used = used.filter((b) => !paged.some((c) => c.b === b));
  } else if (GUEST_LZ && opts.lz && (LZ_WARM[dev] || opts.lzAll)) {
    lzb = opts.lzOnly ? used.filter((b) => opts.lzOnly.includes(b))   // MAIN_FEW: only these
      : used.filter((b) => opts.lzAll ? b !== DEVICES[dev].par : lzOk(dev, b) || (opts.lzExtra || []).includes(b));   // lzAll, lzExtra: tests only
    used = used.filter((b) => !lzb.includes(b));
  } else if (GUEST_SPARSE && opts.sparse) {
    let np = 0;
    for (const b of used) {
      if (!sparseOk(dev, b)) continue;
      const p = parts(b); if (p.length > SPARSE_MAX || np + p.length > SPARSE_PG) continue;
      paged.push({ b, p }); np += p.length;
    }
    used = used.filter((b) => !paged.some((c) => c.b === b));
  }
  const order = HOT[dev].filter((b) => used.includes(b)).concat(used.filter((b) => !HOT[dev].includes(b)));
  const map = new Uint8Array(128); map.fill(0xFF);
  const blob = new Uint8Array(order.length << 16);
  order.forEach((b, idx) => { map[b] = idx; blob.set(g.subarray(b << 16, (b + 1) << 16), idx << 16); });
  const pages = [].concat(...paged.map((c) => c.p.map((v) => ({ v, data: g.subarray(v << 13, (v + 1) << 13) }))));
  if (blob.length + SPARE_MIN > room) throw new Error('firmware too big: ' + order.length + ' blocks');
  if (lzb.length) {   // GUEST_LZ: the packed cold blocks behind the others
    const z = lzPack(g, lzb), all = new Uint8Array(blob.length + z.length); all.set(blob); all.set(z, blob.length);
    if (all.length + SPARE_MIN > room) throw new Error('firmware too big: ' + (order.length + lzb.length) + ' blocks');
    return { map, blob: all, lzOff: blob.length, lzBlocks: lzb.length, blocks: order.length, big: !!opts.lzOnly && GUEST_OFF + all.length + SPARE_MIN > GUEST_END, pages };
  }
  return { map, blob, blocks: order.length, big: pages.length > 0 || GUEST_OFF + blob.length + SPARE_MIN > GUEST_END, pages };
}
/** Spare pages of the guest behind the packed firmware: table (as state.c of the device) and 8 KB parts. */
function putPages(out, gOff, gEnd, blobLen, pages) {
  const lo = (gOff + blobLen + 0x1FFF) & ~0x1FFF, hi = gEnd & ~0x1FFF, data = lo + 0x2000;
  // PG_BIG: up to 64 pages the table as before (the program takes the rest of the room itself), more: the long table
  const n = PG_BIG && pages.length > PG_OLD ? pgRoom(lo, hi) : Math.min(64, (hi - data) >> 13);
  if (pages.length > n) throw new Error('no room for the spare pages');
  const vp = new Array(Math.max(n, 64)).fill(0xFFFF);
  pages.forEach((p, i) => { vp[i] = p.v; out.set(p.data, data + (i << 13)); });
  let x = (0x50584D50 ^ Math.imul(n, 0x9E3779B1)) >>> 0;
  for (let i = 0; i < vp.length; i++) x = (((x << 5) | (x >>> 27)) ^ vp[i]) >>> 0;
  out.fill(0xFF, lo, lo + 0x1000);
  w32(out, lo, 0x50584D50); w32(out, lo + 4, n); w32(out, lo + 8, x); w32(out, lo + 12, 0);
  vp.forEach((v, i) => { out[lo + pgEnt(i)] = v & 255; out[lo + pgEnt(i) + 1] = v >> 8; });
}

/** Is an emulator already installed? Returns the original handlers or null. */
function installedOrigs(rom, tab) {
  const o = tab.PSID_HOME;
  const cur = [0, 1, 2, 3].map((k) => u32(rom, o + 12 + 4 * k));
  const lo = xip(STUB_OFF), hi = lo + 0x1000;
  if (!cur.some((v) => v >= lo && v < hi)) return null;
  return PH_ORIG.map((_, k) => u32(rom, STUB_OFF + 0x94 + 4 * k));
}

/** Install the stub with its home screen hook (shared by the emulator and DOOM). */
function installStub(out, tab, prev, stubTpl) {
  const origs = prev || [0, 1, 2, 3].map((k) => u32(out, tab.PSID_HOME + 12 + 4 * k));
  const st = new Uint8Array(stubTpl);
  const put = (ph, v) => { let n = 0; for (let i = 0; i + 4 <= st.length; i += 2) if (u32(st, i) === ph) { w32(st, i, v); n++; } if (n !== 1) throw new Error('launcher template does not fit'); };
  put(PH_APP, xip(APP_OFF));
  PH_ORIG.forEach((ph, k) => put(ph, origs[k]));
  for (let i = 0; i + 4 <= st.length; i += 2) if (u32(st, i) === PH_AUTO) w32(st, i, 0);   // autostart off, see autoSet
  out.fill(0xFF, STUB_OFF, STUB_OFF + 0x1000);
  out.set(st, STUB_OFF);
  HOOK_OFF.forEach((h, k) => w32(out, tab.PSID_HOME + 12 + 4 * k, (xip(STUB_OFF) + h) | 1));
}
/** Install only the program and stub (for DOOM). Returns a new image. */
function installApp(rom, app, stubTpl, opts = {}) {
  if (rom.length !== 0x1000000) throw new Error('the Paradise image must be 16 MB');
  const out = new Uint8Array(rom);
  const tab = sceneTable(out);
  if (!tab.PSID_HOME) throw new Error('home screen not found');
  const prev = installedOrigs(out, tab);
  if (!prev && !isFF(out, APP_OFF, 0x11000)) throw new Error('area 0x0A0000 is in use');
  if (app.length > APP_MAX) throw new Error('program too big');
  if (!opts.keep) freeT18(out);   // opts.keep (1.6.8): the same program again (stub swap), T18Emu keeps its blocks
  out.fill(0x00, APP_OFF, APP_OFF + APP_MAX);
  out.set(app, APP_OFF);
  installStub(out, tab, prev, stubTpl);
  return out;
}

/**
 * Install the emulator. rom: 16 MB Paradise image, guest: color Tama
 * firmware, app/stub: embedded binaries. Returns a new image.
 */
function emuPatch(rom, guest, app, stubTpl, opts = {}) {
  if (rom.length !== 0x1000000) throw new Error('the Paradise image must be 16 MB');
  const dev = opts.device || emuDetect(guest);
  const out = new Uint8Array(rom);
  const tab = sceneTable(out);
  if (!tab.PSID_HOME) throw new Error('home screen not found');
  const prev = installedOrigs(out, tab);
  freeT18(out);
  // Regions must be free (or already used by us)
  // MAIN_LZ (1.7.2 test13): the main TamaEmu packs its cold blocks as well (as in the menu). Before, a P's with a VDP set
  // kept only 3 spare pages for its own writes; installing the VDP writes about 35, the rest was lost and the game hung.
  const fr0 = farRom; farRom = rom; let pk0; try { pk0 = mainPick(guest, dev, app, opts.pack, opts.avoid); } finally { farRom = fr0; }
  const pk = pk0, lzMain = pk.lzOff !== undefined || (MAIN_LZ && tamaLzCan(app) && !pk.raw), { map, blob, blocks, pages } = pk;
  const big = pk.big || GUEST_OFF + blob.length + SPARE_MIN > GUEST_END;
  const gOff = big ? BIG_OFF : GUEST_OFF, gEnd = big ? BIG_END : GUEST_END;
  if (big && assetEnd(out) > 0x830000) throw Object.assign(new Error('the character data reaches 0x' + assetEnd(out).toString(16) + ', the emulator needs 0x830000 onwards'), { needPack: !!pk.raw && MAIN_LZ && tamaLzCan(app) });
  if (!prev) {
    if (!isFF(out, APP_OFF, 0x11000)) throw new Error('area 0x0A0000 is in use');
    if (!isFF(out, gOff, gEnd - gOff)) throw new Error('area 0x' + gOff.toString(16) + ' is in use');
  }
  if (!isFF(out, SAVE_OFF, SAVE_END - SAVE_OFF) && !prev) throw new Error('area 0x0C0000 is in use');
  // Store the packed guest (an earlier one may sit in the other layout)
  if (prev && u32(out, APP_OFF + 0x140) === PMXC) { const o = u32(out, APP_OFF + 0x148); if (o === BIG_OFF) out.fill(0xFF, BIG_OFF, BIG_END); else if (o === GUEST_OFF) out.fill(0xFF, GUEST_OFF, GUEST_END); }
  if (prev && u32(out, APP_OFF + 0x140) === PMXC) { const f = farOf(out, APP_OFF); if (f.farK) out.fill(0xFF, f.farOff, f.farEnd); }   // MAIN_FAR: the earlier far blocks
  out.fill(0xFF, gOff, gEnd);
  out.set(blob, gOff);
  if (pk.far) out.set(pk.far.data, pk.far.at);
  if (pages.length) putPages(out, gOff, gEnd, blob.length, pages);
  // Program with settings
  if (app.length > APP_MAX) throw new Error('emulator program too big');
  const a = new Uint8Array(app);
  let ci = -1; for (let i = 0; i + 4 <= a.length; i += 4) if (u32(a, i) === PMXC) { ci = i; break; }
  if (ci < 0) throw new Error('settings block missing in the program');
  // version 3: the room behind the packed firmware up to GUEST_END holds the guest's spare pages
  // version 4 (1.5.1): flags at +156, bit 1 = clock from the Paradise at every start (on unless opts.clock === false)
  const v4 = a.length >= ci + 160 && u32(a, ci + 156) === 0;
  w32(a, ci + 4, v4 ? 4 : 3); w32(a, ci + 8, gOff); w32(a, ci + 12, blob.length); w32(a, ci + 16, SAVE_OFF); w32(a, ci + 20, DEVICES[dev].kind);
  a.set(map, ci + 24);
  w32(a, ci + 152, gEnd);
  if (v4) w32(a, ci + 156, (opts.clock === false ? 0 : 2) | (opts.lang === 'en' ? 1 : 0) | (dev === 'pc' && strapFirmware(guest) ? ID_STRAP : 0));   // bit 0 (1.6.6): English texts
  if (lzMain && v4) { w32(a, ci + 4, 5); w32(a, ci + 160, pk.lzOff !== undefined ? gOff + pk.lzOff : 0); }   // MAIN_LZ: version 5, table of the packed blocks
  if (farFits(app)) { w32(a, ci + 164, 0); w32(a, ci + 168, 0); }
  if (pk.far) { w32(a, ci + 4, 6); w32(a, ci + 164, pk.far.at); w32(a, ci + 168, pk.far.k); }   // MAIN_FAR
  out.fill(0x00, APP_OFF, APP_OFF + APP_MAX);
  out.set(a, APP_OFF);
  installStub(out, tab, prev, stubTpl);
  // erase the old save (it may belong to a different firmware)
  out.fill(0xFF, SAVE_OFF, SAVE_END);
  return { rom: out, device: dev, blocks, big };
}

/**
 * Newer emulator program into a ROM that already has the emulator (v1.2.6).
 * Only the program at 0x0A0000 changes: settings (firmware layout) are taken over,
 * the packed firmware, the spare pages and the saved session stay. Returns null if
 * the program is already the same.
 */
function emuUpgrade(rom, app) {
  const ci0 = 0x140;
  if (u32(rom, APP_OFF + ci0) !== PMXC) return null;
  const a = new Uint8Array(app);
  let ci = -1; for (let i = 0; i + 4 <= a.length; i += 4) if (u32(a, i) === PMXC) { ci = i; break; }
  if (ci !== ci0) return null;
  const ver = u32(rom, APP_OFF + ci + 4);
  if (ver < 2) return null;
  for (let i = 8; i < 152; i++) a[ci + i] = rom[APP_OFF + ci + i];
  w32(a, ci + 4, 4);
  if (ver >= 5) { if (!tamaLzCan(app)) return null; w32(a, ci + 4, 5); w32(a, ci + 160, u32(rom, APP_OFF + ci + 160)); }   // MAIN_LZ: the packed layout stays
  if (ver >= 6) { if (!farFits(app)) return null; w32(a, ci + 4, 6); w32(a, ci + 164, u32(rom, APP_OFF + ci + 164)); w32(a, ci + 168, u32(rom, APP_OFF + ci + 168)); }   // MAIN_FAR
  else if (farFits(app)) { w32(a, ci + 164, 0); w32(a, ci + 168, 0); }
  w32(a, ci + 152, ver >= 3 ? u32(rom, APP_OFF + ci + 152) : GUEST_END);
  w32(a, ci + 156, ver >= 4 ? u32(rom, APP_OFF + ci + 156) : 2);   // 1.5.1: the clock switch, on for older ROMs
  if (HEXA_STRAP && u32(rom, APP_OFF + ci + 20) === 0) {   // test34: a Hexagontchi already in the ROM gets the debug pin right
    const k0 = rom[APP_OFF + ci + 24], g0 = u32(rom, APP_OFF + ci + 8) + (k0 << 16);
    if (k0 !== 0xFF && g0 + 4 <= rom.length && u32(rom, g0) === HEXA_VEC) w32(a, ci + 156, u32(a, ci + 156) | ID_STRAP);
  }
  const go = u32(a, ci + 8);
  if (!(go === GUEST_OFF && u32(a, ci + 152) <= GUEST_END) && !(go === BIG_OFF && u32(a, ci + 152) <= BIG_END)) return null;
  let same = true;
  for (let i = 0; i < APP_MAX && same; i++) if ((i < 0x13C || i > 0x13F) && rom[APP_OFF + i] !== (i < a.length ? a[i] : 0)) same = false;   // test24: 0x13C the way back (Studio)
  if (same) return null;
  const out = new Uint8Array(rom);
  out.fill(0x00, APP_OFF, APP_OFF + APP_MAX);
  out.set(a, APP_OFF);
  return out;
}

/*
 * Autostart (v1.2.7): the stub holds a word (0/1, placeholder PH_AUTO in the template).
 * stubs = [[offset in the ROM, template], ...]. The ROM's stub must match the template
 * everywhere except the placeholder words.
 */
const PH_ALL = [PH_APP, 0x6789EF01, PH_AUTO, ...PH_ORIG];
function autoAt(rom, stubs) {
  for (const [off, tpl] of stubs) {
    if (off < 0 || off + tpl.length > rom.length) continue;
    let at = -1, ok = true;
    const skip = new Set();
    for (let i = 0; i + 4 <= tpl.length; i += 2) { const w = u32(tpl, i); if (PH_ALL.includes(w)) { for (let k = 0; k < 4; k++) skip.add(i + k); if (w === PH_AUTO) at = i; } }
    if (at < 0) continue;
    for (let i = 0; i < tpl.length && ok; i++) if (!skip.has(i) && rom[off + i] !== tpl[i]) ok = false;
    if (ok && u32(rom, off + at) <= 1) return off + at;
  }
  return -1;
}
// Stubs of 1.2.7 (autostart once per power-on): only read, the Studio puts in the current one
const STUB_127 = ['crYA8IW4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QFEgBaBRKUrEUShNoFEiDQgXQEGAR9ABvAdD/952/DUgQShNoEfTAbw/RGAxO8qFxiEID0EDyAAPO8qFzATMTYJiyWii/9IivAeAAIxNgvegPUGBHAIABQGFmZmb8DwAgQVJQQfgPACBytk/wikNI8kECGmAEItpgT/SAAdpoRCoB0AE5+tENSAAhT/SAMlD4BDtB+AQ7BDr50b/zT4+/82+PB0gAIQFgBkgBaAH04GEFShFDAWC/80+P/ufNqzQSCO0A4AztAOAEAPoF', 'crYBTADwirjNqzQSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QFkgBaBZKUrEWShNoFkiDQgXQEGAR9ABvAdD/952/D0gSShNoEfTAbxPRGAxO8qFxiEID0EDyAAPO8qFzATMTYJiyWigH0wpMACw/9IWvcrYQ4AAjE2C96A9QYEcAgAFAYWZmZvwPACBBUlBB+A8AIAHviWdytk/wikNI8kECGmAEItpgT/SAAdpoRCoB0AE5+tEgRgAhT/SAMlD4BDtB+AQ7BDr50b/zT4+/82+PBkgAIQFgBUgBaAH04GEEShFDAWC/80+P/ucI7QDgDO0A4AQA+gU='];
// Menu stub of 1.6.0 to 1.6.7 (menu address at 0x148, before the launcher entry of 1.6.8)
const STUB_FELD_167 = 'crYBTADworjNqzQScrYERgTxoEQE9Yg0APCYuAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QH0gBaB9K2rEfSpN4w7n/I5Nwk3ijsR1KE2gdSINCDdAcSINCA9AcSABoHigG0hlIEGAR9ABvA9D/946/FUgQYA9IFkoTaBH0wG8T0RgMTvKhcYhCA9BA8gADzvKhcwEzE2CYslooB9MNTAAsP/R0r3K2F+AAIxNgvegPUGBHAAAAgAFAYWZmZhjtAOD8DwAgUE1YTFBNWFIEAwBF+A8AIAHviWdytk/wikNI8kECGmAEItpgT/SAAdpoRCoB0AE5+tEgRgAhT/SAMlD4BDtB+AQ7BDr50b/zT4+/82+PBkgAIQFgBUgBaAH04GEEShFDAWC/80+P/ucI7QDgDO0A4AQA+gU=';
// Stubs up to 1.7.2 test18 (before the B fallback to the flash app): only read
const STUB_172 = ['crYA8J24AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QHUgBaB1K2rEdSpN4w7n/I5Nwk3ijsRtKE2gbSINCDdAaSINCA9AaSABoHigG0hdIEGAR9ABvA9D/946/E0gQYA1IFEoTaBH0wG8P0RgMTvKhcYhCA9BA8gADzvKhcwEzE2CYsloov/R3rwHgACMTYL3oD1BgRwAAAIABQGFmZmYY7QDg/A8AIFBNWExQTVhSBAMARfgPACBytk/wikNI8kECGmAEItpgT/SAAdpoRCoB0AE5+tENSAAhT/SAMlD4BDtB+AQ7BDr50b/zT4+/82+PB0gAIQFgBkgBaAH04GEFShFDAWC/80+P/ufNqzQSCO0A4AztAOAEAPoF', 'crYBTADwwLjNqzQScrYERgTxoEQE9Yg0APC2uAAAAABytgFMAPCwuAHviWcA8Iy4AAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QH0gBaB9K2rEfSpN4w7n/I5Nwk3ijsR1KE2gdSINCDdAcSINCA9AcSABoHigG0hlIEGAR9ABvA9D/946/FUgQYA9IFkoTaBH0wG8U0RgMTvKhcYhCA9BA8gADzvKhcwEzE2CYslooCNNf+OxAACw/9HOvcrY04AAjE2C96A9QYEcAgAFAYWZmZhjtAOD8DwAgUE1YTFBNWFIEAwBF+A8AIC3pD1ANSAGIQojSQ5KykUIQ0YGLQPLkcpFCC9NA9jMCkUIH2MGLATkMKQPScrZf+FBBBeC96A9QYEcAAADg72Bytk/wikNI8kECGmAEItpgT/SAAdpoRCoB0AE5+tEgRgAhT/SAMlD4BDtB+AQ7BDr50b/zT4+/82+PBkgAIQFgBUgBaAH04GEEShFDAWC/80+P/ucI7QDgDO0A4AQA+gU='];
// Stubs of 1.7.2 test19 to 1.7.3 test28 (before BFALL_NOA: A+C at the first home call could start the flash app): only read
const STUB_173 = ['crYBTADwzLjNqzQSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QMEgBaDBKE3gLu/8jE3ATeOuxEfSAbxrRLEoSaCxIgkIV0CxIAGgeKAXTK0iCQgLQKkiCQgvRKkgCaCpLmkIG0QJpKUuaQgLRcrYcRlTgHUgBaCZK2rEmSpN4w7n/I5Nwk3ijsRlKE2gZSINCDdAaSINCA9AXSABoHigG0hZIEGAR9ABvA9D/92e/E0gQYA1IGEoTaBH0wG8P0RgMTvKhcYhCA9BA8gADzvKhcwEzE2CYsloov/RQrwHgACMTYL3oD1BgRwCAAUAZ7QDg/A8AIFBNWEwEAwBFUE1YUlBNWE0A4P9gU09OSQAA/2BhZmZmGO0A4PgPACBytk/wikNI8kECGmAEItpgT/SAAdpoRCoB0AE5+tEgRgAhT/SAMlD4BDtB+AQ7BDr50b/zT4+/82+PBkgAIQFgBUgBaAH04GEEShFDAWC/80+P/ucI7QDgDO0A4AQA+gU=', 'crYBTADw8rjNqzQScrYERgTxoEQE9Yg0APDouAAAAABytgFMAPDiuAHviWcA8L64AAAAAAAAAAAAAAAAAAAAAN/4UMAu4N/4UMAr4N/4TMAo4N/4TMAl4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEiIiIxMzMzQURERFFVVVUt6Q9QM0gBaDNKE3gLu/8jE3ATeOuxEfSAbxrRL0oSaC9IgkIV0C9IAGgeKAXTLkiCQgLQLUiCQgvRLUgCaC1LmkIG0QJpLEuaQgLRcrYcRnrgIEgBaClK2rEpSpN4w7n/I5Nwk3ijsRxKE2gcSINCDdAdSINCA9AaSABoHigG0hlIEGAR9ABvA9D/92e/FkgQYBBIG0oTaBH0wG8U0RgMTvKhcYhCA9BA8gADzvKhcwEzE2CYslooCNNf+DhBACw/9EyvcrY/4AAjE2C96A9QYEcAAACAAUAZ7QDg/A8AIFBNWEwEAwBFUE1YUlBNWE0A4P9gU09OSQAA/2BhZmZmGO0A4PgPACAt6Q9QDUgBiEKI0kOSspFCENGBi0Dy5HKRQgvTQPYzApFCB9jBiwE5DCkD0nK2X/i0QQXgvegPUGBHAAAA4O9gcrZP8IpDSPJBAhpgBCLaYE/0gAHaaEQqAdABOfrRIEYAIU/0gDJQ+AQ7QfgEOwQ6+dG/80+Pv/NvjwZIACEBYAVIAWgB9OBhBEoRQwFgv/NPj/7nCO0A4AztAOAEAPoF'];
function legacyStubs(stubs) {
  const out = [];
  for (const [off] of stubs) for (const t of STUB_127.concat([STUB_FELD_167], STUB_172, STUB_173)) out.push([off, b64(t)]);
  return out;
}
/** Autostart setting of the ROM: true, false, or null (stub without the switch). */
function autoGet(rom, stubs) { const a = autoAt(rom, stubs); return a < 0 ? null : u32(rom, a) === 1; }
/** Was the autostart on in a stub of 1.2.7? */
function autoGetOld(rom, stubs) { const a = autoAt(rom, legacyStubs(stubs)); return a >= 0 && u32(rom, a) === 1; }
/** Set the autostart word. Returns a new image, or null if the stub has no such word. */
function autoSet(rom, stubs, on) {
  const a = autoAt(rom, stubs);
  if (a < 0) return null;
  const out = new Uint8Array(rom); w32(out, a, on ? 1 : 0); return out;
}

/** Remove the emulator again (home screen back to the original handlers). */
function emuRemove(rom) {
  const out = new Uint8Array(rom);
  const tab = sceneTable(out);
  const prev = installedOrigs(out, tab);
  if (!prev) throw new Error('no emulator built in');
  const c18 = t18Cfg(rom);
  if (c18) for (const b of c18.map.concat(c18.spare)) if (b !== 0xFFFF) out.fill(0xFF, b << 16, (b + 1) << 16);
  prev.forEach((v, k) => w32(out, tab.PSID_HOME + 12 + 4 * k, v));
  out.fill(0xFF, APP_OFF, APP_OFF + 0x11000);
  out.fill(0xFF, SAVE_OFF, SAVE_END);
  out.fill(0xFF, GUEST_OFF, GUEST_END);
  if (u32(rom, APP_OFF + 0x140) === PMXC && u32(rom, APP_OFF + 0x148) === BIG_OFF) out.fill(0xFF, BIG_OFF, BIG_END);
  if (MAIN_FAR && u32(rom, APP_OFF + 0x140) === PMXC) { const f = farOf(rom, APP_OFF); if (f.farK) out.fill(0xFF, f.farOff, f.farEnd); }   // test31: the far blocks too
  // DOOM: program part in the flash window and WAD (only behind the character data)
  out.fill(0xFF, STUB_OFF + 0x1000, SAVE_OFF);
  const assetEnd = (0x111000 + 16 + u32(out, 0x111000 + 8) + 0xFFF) & ~0xFFF;
  out.fill(0xFF, Math.max(0x830000, assetEnd), 0xD48000);
  return out;
}

// ------------------------------------------------------------ download content
/*
 * Download content (DLC) for the 8 MB firmware (iD L). Store geometry and routing
 * come from tamaemu (tools/dlc.c, GPL-3.0, maragotchi): a record is a TAMAGO
 * block, routed by (type [0x4E], category [0x50], flag [0x51]) into a store;
 * it goes into the first fully erased slot, existing slots are never overwritten.
 */
/* 1.7.6 PS_DL2: all P's downloads of tamaplanet (letters, stamp cards, recipes, iD L and 4U items for the P's).
 * The P's firmware takes only records made for it: byte 0xFF = 2 (P's) or 3 (iD L for P's); iD L files (1) it refuses. */
var PS_DL2 = true;
const PS_STAMP = [0xE000, 0xE4E4], PS_STAMP_AT = 0x4B, PS_STAMP_ON = 0x0C;   // the two copies of the P's save in its flash
/* The one-record stores whose save byte the firmware sets when it receives one (measured the same way): P's stamp card,
 * iD L happy mail (one save copy at 0xE000, byte +0x4A = 3). */
const SAVE_FLAG = { ps: { kind: 11, at: PS_STAMP, off: PS_STAMP_AT, on: PS_STAMP_ON, len: 0x4E4 }, idl: { kind: 12, at: [0xE000], off: 0x4A, on: 0x03, len: 0x400 } };
const IDL_STORES = [
  { kind: 0, base: 0x590000, size: 0x0800, n: 20, label: 'Meals' },
  { kind: 1, base: 0x5A0000, size: 0x0800, n: 20, label: 'Snacks' },
  { kind: 2, base: 0x600000, size: 0x4000, n: 5, label: 'Clothing' },
  { kind: 3, base: 0x650000, size: 0x2000, n: 10, label: 'Accessories' },
  { kind: 4, base: 0x6A0000, size: 0x2000, n: 10, label: 'Items' },
  { kind: 5, base: 0x740000, size: 0x8000, n: 5, label: 'Daily items' },
  { kind: 6, base: 0x780000, size: 0x2000, n: 10, label: 'Wallpapers' },
  { kind: 7, base: 0x7A0000, size: 0x8000, n: 2, label: 'Games' },
  { kind: 8, base: 0x7B0000, size: 0x8000, n: 2, label: 'Destinations' },
].concat(PS_DL2 ? [
  // 1.7.6 PS_DL2: measured on the iD L firmware like on the P's: letters 20 slots of 0x800, happy mail one record
  { kind: 9, base: 0x7C0000, size: 0x0800, n: 20, label: 'Letters' },
  { kind: 12, base: 0x7D0000, size: 0x10000, n: 1, label: 'Happy mail', one: true },
] : []);
const IDL_ROUTE = [
  [0x81, 0x02, 0x01, 0], [0x81, 0x0C, 0x02, 1], [0x81, 0x0D, 0x02, 1], [0x81, 0x1F, 0x00, 6],
  [0x81, 0x29, 0x00, 5], [0x81, 0x29, 0x02, 5], [0x81, 0x2A, 0x01, 4], [0x81, 0x33, 0x00, 2],
  [0x81, 0x34, 0x00, 3], [0x81, 0x35, 0x00, 3], [0x94, 0x47, 0x02, 8], [0x94, 0x5B, 0x01, 7],
];
// 1.6.6: P's, 4U+ and 4U, stores and routing likewise from tamaemu's tools/dlc.c
const PS_STORES = [
  { kind: 0, base: 0x5A0000, size: 0x0800, n: 20, label: 'Meals' },
  { kind: 1, base: 0x5B0000, size: 0x0800, n: 15, label: 'Snacks' },
  { kind: 2, base: 0x610000, size: 0x4000, n: 5, label: 'Clothing' },
  { kind: 3, base: 0x660000, size: 0x2000, n: 10, label: 'Accessories' },
  { kind: 4, base: 0x6B0000, size: 0x2000, n: 10, label: 'Items' },
  { kind: 6, base: 0x6F0000, size: 0x2000, n: 10, label: 'Wallpapers' },
  { kind: 7, base: 0x710000, size: 0x8000, n: 2, label: 'Games' },
  { kind: 8, base: 0x720000, size: 0x8000, n: 2, label: 'Destinations' },
  { kind: 10, base: 0x750000, size: 0x8000, n: 4, label: 'VDP recipes' },
].concat(typeof PS_DL2 === 'undefined' || PS_DL2 ? [
  // 1.7.6 PS_DL2: measured by sending the tamaplanet files to the P's firmware over emulated IR (DOWNLOAD):
  // letters 20 slots of 0x800, the stamp card one record (a new one replaces it, the save then gets +0x4B = 0x0C)
  { kind: 9, base: 0x730000, size: 0x0800, n: 20, label: 'Letters' },
  { kind: 11, base: 0x740000, size: 0x10000, n: 1, label: 'Stamp card', one: true },
] : []);
const PS_ROUTE = [[0x81, 0x02, 0], [0x81, 0x0D, 1], [0x81, 0x33, 2], [0x81, 0x34, 3], [0x81, 0x35, 3], [0x81, 0x2A, 4], [0x81, 0x1F, 6], [0x81, 0x29, 10], [0x94, 0x47, 8]];
const FOURU_STORES = [
  { kind: 15, base: 0x5A0000, size: 0x2000, n: 4, label: 'Decorations' },
  { kind: 0, base: 0x5B0000, size: 0x0800, n: 20, label: 'Meals' },
  { kind: 1, base: 0x5C0000, size: 0x0800, n: 20, label: 'Snacks' },
  { kind: 2, base: 0x610000, size: 0x4000, n: 5, label: 'Clothing' },
  { kind: 3, base: 0x660000, size: 0x2000, n: 10, label: 'Accessories' },
  { kind: 4, base: 0x6C0000, size: 0x2000, n: 15, label: 'Items' },
  { kind: 6, base: 0x6F0000, size: 0x2000, n: 10, label: 'Wallpapers' },
  { kind: 7, base: 0x710000, size: 0x8000, n: 2, label: 'Games' },
  { kind: 8, base: 0x720000, size: 0x8000, n: 4, label: 'Destinations' },
  { kind: 16, base: 0x740000, size: 0x2000, n: 1, label: 'Coupon' },
  { kind: 17, base: 0x750000, size: 0x8000, n: 1, label: 'Bingo' },
  { kind: 18, base: 0x760000, size: 0x8000, n: 1, label: 'Gashapon' },
  { kind: 19, base: 0x780000, size: 0x8000, n: 8, label: 'Characters' },
];
const FOURU_ROUTE = [
  [0x81, 0x01, 0x01, 0], [0x81, 0x02, 0x01, 0], [0x81, 0x01, 0x02, 1], [0x81, 0x0D, 0x02, 1], [0x81, 0x1F, 0x00, 6],
  [0x81, 0x33, 0x00, 2], [0x81, 0x34, 0x00, 3], [0x81, 0x35, 0x00, 3], [0x94, 0x5B, 0x01, 7], [0x94, 0x5B, 0x02, 8],
  [0x94, 0x48, 0x03, 19], [0x94, 0x47, 0x02, 8],
];
const DLC_DEV = { idl: IDL_STORES, ps: PS_STORES, '4u': FOURU_STORES, '4u-plain': FOURU_STORES };
const dlcDev = (g) => { let d = null; try { d = emuDetect(g); } catch (e) { /* unknown: as before */ } return DLC_DEV[d] ? d : g.length >= 0x7B0000 && !d ? 'idl' : null; };
const dlcAscii = (r) => { let s = ''; for (let i = 0x34; i < 0x48 && i < r.length && r[i]; i++) s += String.fromCharCode(r[i]); return s; };
function fouruId(s) { const m = /[0-9]{2,}/.exec(s); return m ? Number(m[0]) : -1; }
// kept for older callers: the game store
const GAME_BASE = 0x7A0000, GAME_SIZE = 0x8000, GAME_SLOTS = 2;
const isTamago = (g, o) => o + 6 <= g.length && g[o] === 0x54 && g[o + 1] === 0x41 && g[o + 2] === 0x4D && g[o + 3] === 0x41 && g[o + 4] === 0x47 && g[o + 5] === 0x4F;
function dlcName(r) {
  let s = ''; for (let i = 6; i + 1 < 0x34; i += 2) { const c = (r[i] << 8) | r[i + 1]; if (!c) break; s += String.fromCharCode(c); }
  return s.replace(/^DL_[A-Za-z]+_/, '').replace(/\.(jpg|JPG)$/, '').trim();
}
/** All stores with their slots: [{ kind, label, slots: [{ slot, name|null }] }] (8 MB firmware: iD L, P's, 4U+, 4U). */
function dlcStores(g) {
  const dev = dlcDev(g); if (!dev) return [];
  return DLC_DEV[dev].map((k) => ({ kind: k.kind, label: k.label, slots: Array.from({ length: k.n }, (_, i) => {
    const o = k.base + i * k.size;
    return { slot: i, name: isTamago(g, o) ? dlcName(g.subarray(o, o + 0x34)) : null };
  }) }));
}
/** Game slots (compatibility with the old single-store view). */
function dlcSlots(g) {
  const st = dlcStores(g).find((k) => k.kind === 7);
  return st ? st.slots : [];
}
/** Store for a record: { kind, label } or null. dev: 'idl' (default), 'ps', '4u', '4u-plain'. */
function dlcRoute(r, dev = 'idl') {
  const t = r[0x4E], c = r[0x50], f = r[0x51], stores = DLC_DEV[dev] || IDL_STORES;
  let kind = -1;
  if (dev === 'ps' && PS_DL2) {
    if (r.length > 0x200 && r[0xFF] !== 2 && r[0xFF] !== 3) kind = -1;   // not made for the P's: its firmware refuses it
    else if (t === 0x94 && c === 0x5B) kind = f === 0x01 ? 7 : 8;
    else if (t === 0x81 && c === 0x01) kind = f === 0x01 ? 0 : 1;   // 4U for P's: meal / snack
    else if (t === 0x81 && c === 0x0C) kind = 1;                     // iD L for P's bakery: snack
    else if (t === 0x81 && c === 0x51) kind = 9;                     // letter
    else if (t === 0x81 && c === 0x52) kind = f === 0x03 ? 11 : -1;  // stamp card (the happy mail 0x02 is refused)
    else { const m = PS_ROUTE.find((x) => x[0] === t && x[1] === c); if (m) kind = m[2]; }   // recipes share the store of the VDP recipes
  } else if (dev === 'ps') {
    if (t === 0x94 && c === 0x5B) kind = f === 0x01 ? 7 : 8;
    else if (t === 0x81 && c === 0x29 && dlcAscii(r).startsWith('idn_rec')) kind = -1;   // recipe: store not known
    else { const m = PS_ROUTE.find((x) => x[0] === t && x[1] === c); if (m) kind = m[2]; }
  } else if (dev === '4u' || dev === '4u-plain') {
    const id = fouruId(dlcAscii(r)), m1 = id % 1000;
    if (t === 0x81 && c === 0x2A && f === 0x01) kind = id < 0 ? -1 : m1 >= 601 && m1 <= 749 ? 16 : m1 >= 801 && m1 <= 949 ? 15 : 4;
    else if (t === 0x81 && c === 0x29 && f === 0x00) kind = id >= 0 && m1 >= 301 && m1 <= 449 ? 17 : id >= 0 && m1 >= 601 && m1 <= 749 ? 18 : -1;
    else { const m = FOURU_ROUTE.find((x) => x[0] === t && x[1] === c && x[2] === f); if (m) kind = m[3]; }
  } else {
    const m = IDL_ROUTE.find((x) => x[0] === t && x[1] === c && x[2] === f); if (m) kind = m[3];
    if (PS_DL2 && dev === 'idl') {
      if (t === 0x81 && c === 0x51) kind = 9;                      // letter
      else if (t === 0x81 && c === 0x52 && f === 0x02) kind = 12;  // happy mail
      if (r.length > 0x200 && r[0xFF] !== 1 && r[0xFF] !== 3) kind = -1;   // the iD L takes its own and the iD L for P's, not the P's
    }
  }
  return kind < 0 ? null : stores.find((k) => k.kind === kind) || null;
}
/** Extract and check the TAMAGO record of a download file (.jpg or raw). dev: firmware it goes into. */
function dlcRecord(d, dev = 'idl') {
  let m = -1;
  if (isTamago(d, 0)) m = 0;
  else {
    let e = -1; for (let i = 0; i + 1 < d.length; i++) if (d[i] === 0xFF && d[i + 1] === 0xD9) { e = i + 2; break; }
    for (let i = Math.max(0, e); i + 6 <= d.length; i++) if (isTamago(d, i)) { m = i; break; }
  }
  if (m < 0) throw new Error('no download content in the file');
  const b = d.subarray(m);
  const ok = (n) => { if (n < 3) return false; let s = 0; for (let i = 0; i < n - 2; i++) s += b[i]; return (s & 0xFFFF) === ((b[n - 2] << 8) | b[n - 1]); };
  const decl = b.length >= 0x4C ? ((b[0x48] << 24) | (b[0x49] << 16) | (b[0x4A] << 8) | b[0x4B]) >>> 0 : 0;
  let len = 0;
  if (decl >= 0x60 && decl <= b.length && ok(decl)) len = decl;
  else for (let s = 0; s <= 16; s++) { const n = b.length - s; if (n >= Math.max(0x60, decl) && ok(n)) { len = n; break; } }
  if (!len) throw new Error('content checksum does not match');
  let r = b.slice(0, len);
  // 1.7.6 PS_DL2: the P's stores everything it received from TAMAGO on (some files have 1 or 2 bytes behind the record),
  // written in halfwords: an odd end gets a 0 byte. The same here, so the store holds what the device itself would hold.
  if (PS_DL2 && dev === 'ps' && b.length > len && b.length - len <= 16) { r = new Uint8Array(b.length + (b.length & 1)); r.set(b); }
  const st = dlcRoute(r, dev);
  if (!st && PS_DL2 && dev === 'ps' && r.length > 0x200 && r[0xFF] === 1) throw new Error('made for the iD L, the P\'s does not take it');
  if (!st && PS_DL2 && dev === 'ps' && r[0x4E] === 0x81 && r[0x50] === 0x52) throw new Error('the P\'s does not take this letter');
  if (!st && PS_DL2 && dev === 'idl' && r.length > 0x200 && r[0xFF] === 2) throw new Error('made for the P\'s, the iD L does not take it');
  if (!st) throw new Error('this content fits no store of this firmware');
  if (r.length > st.size) throw new Error('content too big for its store');
  return r;
}
function grow(g) { const out = new Uint8Array(Math.max(g.length, 0x800000)); out.fill(0xFF); out.set(g); return out; }
/** Add a record to the first free slot of its store. Returns { guest, store, slot }. */
function dlcAdd(g, rec) {
  const dev = dlcDev(g); if (!dev) throw new Error('only for the 8 MB firmware');
  const st = dlcRoute(rec, dev); if (!st) throw new Error('no matching store');
  const out = grow(g);
  for (let i = 0; i < st.n; i++) { const o = st.base + i * st.size; if (isTamago(out, o) && out.subarray(o, o + rec.length).every((v, k) => v === rec[k])) throw new Error('already added'); }
  if (st.one) {   // 1.7.6 PS_DL2: the stamp card: a new one replaces the old one, the save marks it
    out.fill(0xFF, st.base, st.base + st.size); out.set(rec, st.base);
    if (SAVE_FLAG[dev] && SAVE_FLAG[dev].kind === st.kind) saveFlag(out, dev, SAVE_FLAG[dev].on);
    return { guest: out, store: st, slot: 0, stamp: true };
  }
  for (let i = 0; i < st.n; i++) {
    const o = st.base + i * st.size;
    if (isTamago(out, o)) continue;
    if (!out.subarray(o, o + st.size).every((v) => v === 0xFF)) continue;
    out.set(rec, o);
    return { guest: out, store: st, slot: i };
  }
  throw new Error(st.label + ': all slots used, remove one first');
}
/** 1.7.6 DLC_KEEP: the item stores of a firmware as [start, end) ranges of the guest flash. */
function dlcAreas(dev) { return (DLC_DEV[dev] || []).map((k) => [k.base, k.base + k.n * k.size]); }
/** Empty one slot. Returns the new firmware. */
function dlcFree(g, kind, slot) {
  const dev = dlcDev(g) || 'idl';
  const st = DLC_DEV[dev].find((k) => k.kind === kind); if (!st || slot < 0 || slot >= st.n) throw new Error('no such slot');
  const out = grow(g); const o = st.base + slot * st.size;
  out.fill(0xFF, o, o + st.size);
  if (PS_DL2 && SAVE_FLAG[dev] && SAVE_FLAG[dev].kind === kind) saveFlag(out, dev, 0);   // no card (mail) any more
  return out;
}
/** 1.7.6 PS_DL2: the P's save (both copies in its flash) says whether a stamp card is there. Only with a save. */
function saveFlag(g, dev, v) {
  const F = SAVE_FLAG[dev]; if (!F) return;
  for (const a of F.at) if (g.length > a + 0x60 && !(g[a] === 0xFF && g[a + 1] === 0xFF)) g[a + F.off] = v;
}
function saveFlagGet(g, dev) { const F = SAVE_FLAG[dev]; if (!F) return -1; const a = F.at[0]; return g.length > a + 0x60 && !(g[a] === 0xFF && g[a + 1] === 0xFF) ? g[a + F.off] : -1; }
const psStamp = (g, v) => saveFlag(g, 'ps', v), psStampGet = (g) => saveFlagGet(g, 'ps');
/** 1.7.6 PS_DL2: the TamaEmu run state (emu/src/emu/state.c: header at saveOff, PackBits of Emu and the screen from
 * saveOff + 0x1000) keeps the P's save in its RAM and writes it back over the flash. The stamp byte goes in there too:
 * the RAM copy is found as the place that matches the flash save best. Returns false if there is no run state. */
function psSessStamp(img, saveOff, save, v, dev = 'ps') {
  const FL_ = SAVE_FLAG[dev]; if (!FL_) return false;
  const u = (o) => (img[o] | (img[o + 1] << 8) | (img[o + 2] << 16) | (img[o + 3] << 24)) >>> 0;
  if (u(saveOff) !== 0x53584D50 || u(saveOff + 4) !== 3) return false;
  const bytes = u(saveOff + 16), secs = u(saveOff + 20); if (bytes > 0x4F000) return false;
  const src = img.subarray(saveOff + 0x1000, saveOff + 0x1000 + bytes), raw = [];
  for (let i = 0; i < src.length;) { const c = src[i++]; if (c & 0x80) { const n = c - 0x80 + 3, b = src[i++]; for (let k = 0; k < n; k++) raw.push(b); } else { for (let k = 0; k <= c; k++) raw.push(src[i++]); } }
  const GRAM = 128 * 128 * 2, el = raw.length - GRAM; if (el < 0x2000) return false;
  const emu = Uint8Array.from(raw.slice(0, el)), L = Math.min(FL_.len, save.length);
  let best = -1, bs = 0;
  for (let o = 0; o + L <= emu.length; o += 4) { if (emu[o] !== save[0]) continue; let n = 0; for (let k = 0; k < L; k += 2) if (emu[o + k] === save[k]) n++; if (n > bs) { bs = n; best = o; } }
  if (best < 0 || bs < (L >> 1) * 0.8) return false;
  if (emu[best + FL_.off] === v) return true;
  emu[best + FL_.off] = v;
  const enc = (p, out) => { let i = 0; while (i < p.length) { let r = 1; while (i + r < p.length && r < 130 && p[i + r] === p[i]) r++; if (r >= 3) { out.push(0x80 + r - 3, p[i]); i += r; continue; } const s0 = i; let l = 0; while (i < p.length && l < 128) { let q = 1; while (i + q < p.length && q < 3 && p[i + q] === p[i]) q++; if (q >= 3) break; i++; l++; } out.push(l - 1); for (let k = 0; k < l; k++) out.push(p[s0 + k]); } };
  const out = []; enc(emu, out); enc(raw.slice(el), out);
  const ns = Math.ceil(out.length / 0x1000); if (ns > 0x4F) return false;
  img.fill(0xFF, saveOff + 0x1000, saveOff + 0x1000 + Math.max(secs, ns) * 0x1000); img.set(out, saveOff + 0x1000);
  const w = (o, x) => { img[o] = x & 255; img[o + 1] = (x >>> 8) & 255; img[o + 2] = (x >>> 16) & 255; img[o + 3] = (x >>> 24) & 255; };
  w(saveOff + 16, out.length); w(saveOff + 20, ns); w(saveOff + 24, (u(saveOff) ^ u(saveOff + 4) ^ u(saveOff + 8) ^ u(saveOff + 12) ^ out.length ^ ns) >>> 0);
  return true;
}
/** Put a game into a given slot (replaces what is there). Returns the new firmware. */
function dlcPut(g, rec, slot) {
  if (g.length < 0x7B0000) throw new Error('only for the 8 MB firmware');
  const out = grow(g);
  const o = GAME_BASE + slot * GAME_SIZE;
  out.fill(0xFF, o, o + GAME_SIZE); out.set(rec, o);
  return out;
}


// ------------------------------------------------------------ T7Emu (V7, 6502)
/*
 * T7Emu (1.4.0): the V7 core of the T7Emu app (after asterick/tamago, BSD) as a second
 * emulator. Same launcher and program place as TamaEmu (only one of them), settings block
 * "PMX7" at 0x140 of the program. Layout: the ROM (Tama-Go 640 KB, Friends 768 KB) at 0x940000, the figures right
 * behind it (trailing zero bytes cut off, the core reads them as zero anyway), up to
 * 0xD40000. Save area at 0x0C0000: session (4 KB), the pet's EEPROM in two slots from 0x0C1000, settings at 0x0C5000.
 */
const T7_MAGIC = 0x37584D50, T7_ROM_SIZE = 0xA0000, T7_FIG_MAX = 16, T7_EE = 0xC1000, T7_EE_END = 0xC6000;   // EEPROM slots, then the settings sector
const T7_APP_B64 = '__T7_APP_B64__';
/* V1Emu (1.6.8): the first Tamagotchis and the Digital Monster (E0C6S46/48, TamaLIB core). Program 64 KB, session 4 KB, ROM. */
const V1_APP_B64 = '__V1_APP_B64__';
const V1_MAGIC = 0x31584D50;   // "PMX1"
function v1Embedded() { return V1_APP_B64.startsWith('__') ? null : b64(V1_APP_B64); }
/* 1.6.9: V3Emu, the Tamagotchi Connection V3 (Sunplus SPLB32, core from BrickEmuPy by azya52, CC0). It has the settings
 * block of V1Emu (same magic and layout), so the Studio handles it as a V1Emu; the program is picked by the ROM. */
const GB_APP_B64 = '__GB_APP_B64__';
function gbEmbedded() { return GB_APP_B64.startsWith('__') ? null : b64(GB_APP_B64); }
/* 1.6.9 test36: GBEmu (Game Boy, DMG). Settings block "PMXG" at 0x140: magic, version, ROM, its length, save (4 KB settings,
 * then the cartridge RAM up to 32 KB), flags (bit 0 English, bit 1 wheel the other way round), name (16), keys (12 bytes). */
const GB_MAGIC = 0x47584D50;   // "PMXG"
/** keys[i] = Game Boy buttons (1 A, 2 B, 4 SELECT, 8 START, 16 RIGHT, 32 LEFT, 64 UP, 128 DOWN) for the Paradise input i:
 * 0 A, 1 B, 2 C, 3 wheel press, 4 wheel up, 5 wheel down, 6 A+C, 7 B+C, 8 A+B */
const GB_KEYS_DEFAULT = [32, 2, 16, 1, 64, 128, 8, 0, 0];   // test37: A left, C right; B+C free (run to the right), SELECT in the device's settings
/** A Game Boy ROM: 32 KB to 2 MB, size code at 0x148 matching, header checksum at 0x14D right. Colour-only games are refused. */
function gbDetect(r) {
  if (!r || r.length < 0x8000 || r.length > 0x200000 || (r.length & 0x7FFF)) return false;
  if (r[0x148] > 6 || (0x8000 << r[0x148]) !== r.length) return false;
  let x = 0; for (let i = 0x134; i <= 0x14C; i++) x = (x - r[i] - 1) & 255;
  return x === r[0x14D];
}
function gbColorOnly(r) { return r[0x143] === 0xC0; }
/* 1.7.2 GBCEmu: games with the colour flag (0x80 or 0xC0) get the Game Boy Color program (gbc/gbc.bin, flags bit 3); its
 * save area is 96 KB (the whole Game Boy Color does not fit the 28 KB of a Game Boy state). Over 1 MB (the cached window)
 * the game is stored in pages of 1 MB, each bank 0 and 63 switchable banks (flags bit 2). */
const GBC_ON = true;
const GBC_APP_B64 = '__GBC_APP_B64__';
function gbcEmbedded() { return GBC_APP_B64.startsWith('__') ? null : b64(GBC_APP_B64); }
const gbIsColor = (r) => GBC_ON && !!(r[0x143] & 0x80);
const gbSaveLen = (color) => (color ? 0x18000 : 0x10000);
const GB_PAGE_BANKS = 63;
function gbPage(rom) {
  const n = rom.length / GB_BANK; if (rom.length <= 0x100000 || n !== Math.floor(n)) return null;
  const pages = Math.ceil((n - 1) / GB_PAGE_BANKS), out = new Uint8Array(pages * 0x100000).fill(0xFF);
  for (let p = 0; p < pages; p++) {
    out.set(rom.subarray(0, GB_BANK), p * 0x100000);
    for (let k = 0; k < GB_PAGE_BANKS; k++) { const b = 1 + p * GB_PAGE_BANKS + k; if (b >= n) break; out.set(rom.subarray(b * GB_BANK, (b + 1) * GB_BANK), p * 0x100000 + (k + 1) * GB_BANK); }
  }
  return out;
}
function gbUnpage(st, banks) {
  const out = new Uint8Array(banks * GB_BANK); out.set(st.subarray(0, GB_BANK));
  for (let b = 1; b < banks; b++) { const p = Math.floor((b - 1) / GB_PAGE_BANKS), k = (b - 1) % GB_PAGE_BANKS; out.set(st.subarray(p * 0x100000 + (k + 1) * GB_BANK, p * 0x100000 + (k + 2) * GB_BANK), b * GB_BANK); }
  return out;
}
/* what goes to the flash: { rom, banks (flags bits 16..31), paged } */
function gbStore(rom) {
  if (gbIsColor(rom) && rom.length > 0x100000) return { rom: gbPage(rom), banks: rom.length / GB_BANK, paged: true };
  const tr = gbTrim(rom); return { rom: tr.rom, banks: tr.banks, paged: false };
}
function gbTitle(r) { let s = ''; for (let i = 0x134; i < 0x144; i++) { const c = r[i]; if (!c || c > 0x7E) break; if (c >= 0x20) s += String.fromCharCode(c); } return s.trim().toUpperCase() || 'GAME BOY'; }
/* 1.7.1 GB_TRIM: banks at the end of a game that are all the same (Pokémon Red/Blue: 18 banks of zeros, 288 KB) are
 * stored once; the program reads every bank behind it from that one (flags bits 16..31: the game's bank count). The
 * switchable bank is looked up when the game switches it, not on every read, so the game runs as fast as before. */
const GB_TRIM = true, GB_BANK = 0x4000;
function gbTrim(rom) {
  const n = rom.length / GB_BANK;
  if (!GB_TRIM || n < 8 || n !== Math.floor(n) || n > 0xFFFF) return { rom, banks: 0 };
  const same = (i, j) => { for (let k = 0; k < GB_BANK; k++) if (rom[i * GB_BANK + k] !== rom[j * GB_BANK + k]) return false; return true; };
  let l = n - 1; while (l > 1 && same(l - 1, n - 1)) l--;
  if (n - 1 - l < 4) return { rom, banks: 0 };     // less than 64 KB: kept whole
  return { rom: rom.subarray(0, (l + 1) * GB_BANK), banks: n };
}
/* the whole game again from a stored one (flags bits 16..31) */
function gbUntrim(rom, flags) {
  const n = flags >>> 16, have = rom.length / GB_BANK;
  if (!n || n <= have || have !== Math.floor(have) || !have) return rom;
  const out = new Uint8Array(n * GB_BANK); out.set(rom);
  const last = rom.subarray(rom.length - GB_BANK);
  for (let i = have; i < n; i++) out.set(last, i * GB_BANK);
  return out;
}
function gbCfgWrite(a, c, x, romOff, saveOff, flags, tr) {
  w32(a, c + 4, 1); w32(a, c + 8, romOff); w32(a, c + 12, tr ? tr.rom.length : x.rom.length); w32(a, c + 16, saveOff); w32(a, c + 20, (flags & (1 | NOSESS)) | (x.inv ? 2 : 0) | (tr && tr.paged ? 4 : 0) | (gbIsColor(x.rom) ? 8 : 0) | (tr && tr.banks ? tr.banks << 16 : 0));
  const nm = gbTitle(x.rom); a.fill(0, c + 24, c + 40); for (let i = 0; i < nm.length && i < 15; i++) a[c + 24 + i] = nm.charCodeAt(i);
  const k = (x.keys && x.keys.length === 9) ? x.keys : GB_KEYS_DEFAULT; a.fill(0, c + 40, c + 52); k.forEach((v, i) => { a[c + 40 + i] = v & 255; });
}
/* 1.6.10 test2 SMSEmu (Sega Master System). Settings block "PMXS" at 0x140, laid out as GBEmu's: magic, version, ROM, its
 * length, save (4 KB settings, then the cartridge RAM, 32 KB), flags (bit 0 English, bit 1 wheel the other way round),
 * name (16, from the file name), keys (12 bytes). */
const SMS_APP_B64 = '__SMS_APP_B64__';
function smsEmbedded() { return SMS_APP_B64.startsWith('__') ? null : b64(SMS_APP_B64); }
const SMS_MAGIC = 0x53584D50;   // "PMXS"
/** keys[i] = Master System buttons (1 up, 2 down, 4 left, 8 right, 16 button 1, 32 button 2, 64 pause) for the Paradise
 * input i: 0 A, 1 B, 2 C, 3 wheel press, 4 wheel up, 5 wheel down, 6 A+C, 7 B+C, 8 A+B */
const SMS_KEYS_DEFAULT = [4, 16, 8, 32, 1, 2, 64, 0, 0];
/** "TMR SEGA" header at 0x7FF0, 0x3FF0 or 0x1FF0 (a 512 byte copier header in front is allowed) */
function smsHead(r) {
  const o0 = (r.length & 0x3FFF) === 512 ? 512 : 0;
  for (const h of [0x7FF0, 0x3FF0, 0x1FF0]) {
    const o = o0 + h; if (o + 16 > r.length) continue;
    if (String.fromCharCode(...r.subarray(o, o + 8)) === 'TMR SEGA') return { off: o, region: r[o + 15] >> 4 };
  }
  return null;
}
/** A Master System or Game Gear ROM: 8 KB to 1 MB; by its header, or (some games have none) by the file name ending
 * .sms or .gg */
function smsDetect(r, name) {
  if (!r) return false;
  const n = (r.length & 0x3FFF) === 512 ? r.length - 512 : r.length;
  if (n < 0x2000 || n > 0x100000 || (n & 0x1FFF)) return false;
  const h = smsHead(r);
  if (h) return h.region >= 3 && h.region <= 7;   // 3 SMS Japan, 4 SMS export, 5..7 Game Gear
  return /\.(sms|gg)$/i.test(name || '');
}
/** 1.6.11 test2: Game Gear (header region 5..7, or a file ending .gg) */
function smsGameGear(r, name) { const h = smsHead(r); return h ? h.region >= 5 && h.region <= 7 : /\.gg$/i.test(name || ''); }
/** a short name from the file name: without brackets and the ending, upper case, at most 15 letters */
function smsTitle(fname) {
  let s = String(fname || '').replace(/\.[^.]*$/, '').replace(/[([].*$/, '').replace(/[^A-Za-z0-9 !'&.-]/g, ' ').toUpperCase();
  s = s.split(/\s+/).filter((w) => w && !['IN', 'OF', 'THE', 'AND', 'STARRING'].includes(w)).join(' ');
  return s.slice(0, 15).trim() || 'MASTER SYSTEM';
}
function smsCfgWrite(a, c, x, romOff, saveOff, flags) {
  w32(a, c + 4, 1); w32(a, c + 8, romOff); w32(a, c + 12, x.rom.length); w32(a, c + 16, saveOff); w32(a, c + 20, (flags & (1 | NOSESS)) | (x.inv ? 2 : 0) | (x.gg ? 4 : 0));
  const nm = x.title || 'MASTER SYSTEM'; a.fill(0, c + 24, c + 40); for (let i = 0; i < nm.length && i < 15; i++) a[c + 24 + i] = nm.charCodeAt(i);
  const k = (x.keys && x.keys.length === 9) ? x.keys : SMS_KEYS_DEFAULT; a.fill(0, c + 40, c + 52); k.forEach((v, i) => { a[c + 40 + i] = v & 255; });
}
/* 1.7.3 PokeMiniEmu (Pokemon mini, core PokeMini by JustBurn, GPL). Settings block "PMXP" at 0x140: magic, version, the
 * game, its length, save (64 KB: 4 KB settings, 8 KB EEPROM, the state up to 36 KB, an own BIOS at +0xC000), flags
 * (bit 0 English, bit 1 wheel the other way round, bit 2 own BIOS), name (16), keys (12 x u16), place of the BIOS.
 * Without an own BIOS the program takes PokeMini's free one. */
const PM_APP_B64 = '__PM_APP_B64__';
function pmEmbedded() { return PM_APP_B64.startsWith('__') ? null : b64(PM_APP_B64); }
const PM_MAGIC = 0x50584D50;   // "PMXP"
/** keys[i] = Pokemon mini buttons (1 A, 2 B, 4 C, 8 up, 16 down, 32 left, 64 right, 128 power, 256 shake) for the
 * Paradise input i: 0 A, 1 B, 2 C, 3 wheel press, 4 wheel up, 5 wheel down, 6 A+C, 7 B+C, 8 A+B */
const PM_KEYS_DEFAULT = [32, 2, 64, 1, 8, 16, 4, 0, 256];
/** a Pokemon mini game (.min): "MN" at 0x2100, up to 1 MB (the cached window of the Paradise) */
function pmDetect(r) { return !!r && r.length >= 0x2200 && r.length <= 0x100000 && r[0x2100] === 0x4D && r[0x2101] === 0x4E; }
function pmTooBig(r) { return !!r && r.length > 0x100000 && r.length <= 0x200000 && r[0x2100] === 0x4D && r[0x2101] === 0x4E; }
/** the Pokemon mini's BIOS (4 KB, starts with its jump table) */
function pmBiosDetect(r) { return !!r && r.length === 0x1000 && r[0] === 0x9A && r[1] === 0x00; }
/** a short name from the file name: without brackets, "Pokemon" and the ending, upper case, at most 15 letters */
function pmTitle(fname) {
  let s = String(fname || '').replace(/\.[^.]*$/, '').replace(/[([].*$/, '').replace(/[^A-Za-z0-9 !'&.-]/g, ' ').toUpperCase();
  s = s.split(/\s+/).filter((w) => w && !['POKEMON', 'THE', 'OF'].includes(w)).join(' ');
  return s.slice(0, 15).trim() || 'POKEMON MINI';
}
const PM_SAVE = 0x10000, PM_BIOS_AT = 0xC000;
function pmCfgWrite(a, c, x, romOff, saveOff, flags) {
  const own = !!(x.bios && pmBiosDetect(x.bios));
  w32(a, c + 4, 1); w32(a, c + 8, romOff); w32(a, c + 12, x.rom.length); w32(a, c + 16, saveOff); w32(a, c + 20, (flags & (1 | NOSESS)) | (x.inv ? 2 : 0) | (own ? 4 : 0));
  const nm = x.title || 'POKEMON MINI'; a.fill(0, c + 24, c + 40); for (let i = 0; i < nm.length && i < 15; i++) a[c + 24 + i] = nm.charCodeAt(i);
  const k = (x.keys && x.keys.length === 9) ? x.keys : PM_KEYS_DEFAULT; a.fill(0, c + 40, c + 64); k.forEach((v, i) => { a[c + 40 + 2 * i] = v & 255; a[c + 41 + 2 * i] = (v >> 8) & 255; });
  w32(a, c + 64, own ? saveOff + PM_BIOS_AT : 0);
}
/* 1.7.3 ArduboyEmu (own ATmega32U4 emulation). Settings block "ABXP" at 0x140: magic, version, the game, its length,
 * save, flags (bit 0 English, bit 1 wheel the other way round), name (16), keys (12 bytes). The game lies at the start
 * of its own 64 KB block (the base of the cached window), the save (16 KB: 4 KB settings, 4 KB EEPROM (1 KB used),
 * 8 KB state) at +0x8000 in the same block; the program has a 64 KB block of its own. */
const AB_APP_B64 = '__AB_APP_B64__';
function abEmbedded() { return AB_APP_B64.startsWith('__') ? null : b64(AB_APP_B64); }
const AB_MAGIC = 0x50584241;   // "ABXP"
/** keys[i] = Arduboy buttons (1 up, 2 down, 4 left, 8 right, 16 A, 32 B) for the Paradise input i: 0 A, 1 B, 2 C,
 * 3 wheel press, 4 wheel up, 5 wheel down, 6 A+C, 7 B+C, 8 A+B */
const AB_KEYS_DEFAULT = [4, 32, 8, 16, 1, 2, 0, 0, 0];
const AB_SAVE = 0x4000, AB_SAVE_AT = 0x8000, AB_MAX = 0x8000;
/** an Arduboy game from its .hex (Intel HEX text): the program (up to 32 KB) or null */
function abHex(data) {
  const txt = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data);
  if (!/^\s*:[0-9A-Fa-f]{10}/.test(txt)) return null;
  const b = new Uint8Array(AB_MAX).fill(0xFF); let top = 0, hi = 0, any = false;
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim(); if (!l) continue;
    if (l[0] !== ':' || l.length < 11) return null;
    const n = parseInt(l.slice(1, 3), 16), ad = parseInt(l.slice(3, 7), 16), ty = parseInt(l.slice(7, 9), 16);
    if (l.length < 11 + 2 * n) return null;
    let sum = 0; for (let i = 1; i < 11 + 2 * n; i += 2) sum += parseInt(l.slice(i, i + 2), 16);
    if (sum & 255) return null;
    if (ty === 0) {
      for (let i = 0; i < n; i++) { const a = hi + ad + i; if (a >= AB_MAX) return null; b[a] = parseInt(l.slice(9 + 2 * i, 11 + 2 * i), 16); top = Math.max(top, a + 1); any = true; }
    } else if (ty === 1) break;
    else if (ty === 2) hi = parseInt(l.slice(9, 13), 16) << 4;
    else if (ty === 4) hi = parseInt(l.slice(9, 13), 16) << 16;
  }
  if (!any) return null;
  return b.slice(0, (top + 1) & ~1);
}
/** a short name from the file name: upper case, at most 15 letters */
function abTitle(fname) {
  const s = String(fname || '').replace(/\.[^.]*$/, '').replace(/[([].*$/, '').replace(/[^A-Za-z0-9 !'&.-]/g, ' ').replace(/\s+/g, ' ').toUpperCase();
  return s.slice(0, 15).trim() || 'ARDUBOY';
}
function abCfgWrite(a, c, x, romOff, saveOff, flags) {
  w32(a, c + 4, 1); w32(a, c + 8, romOff); w32(a, c + 12, x.rom.length); w32(a, c + 16, saveOff); w32(a, c + 20, (flags & (1 | NOSESS)) | (x.inv ? 2 : 0));
  const nm = x.title || 'ARDUBOY'; a.fill(0, c + 24, c + 40); for (let i = 0; i < nm.length && i < 15; i++) a[c + 24 + i] = nm.charCodeAt(i);
  const k = (x.keys && x.keys.length === 9) ? x.keys : AB_KEYS_DEFAULT; a.fill(0, c + 40, c + 52); k.forEach((v, i) => { a[c + 40 + i] = v & 255; });
}
function cfgName(rom, c) { let s = ''; for (let i = 0; i < 15; i++) { const v = rom[c + 24 + i]; if (!v) break; s += String.fromCharCode(v); } return s; }
/* 1.6.10 test1 Wolfenstein 3D (Wolf4SDL, GPL): the data pack (wolf.js, built in the browser from the user's game
 * files) first, then the program (128 KB: the PRAM part and the part it copies to RAM itself), then the save (64 KB:
 * 4 KB settings, the saved game). Settings block "PMXW" at 0x140: magic, version, pack, its length, save, flags
 * (bit 0 English, bit 1 wheel the other way round), name (16), keys fire, forward, back, use, hold key (masks A 1,
 * B 2, C 4, wheel press 8), run with forward twice, degrees per wheel step, 0, then the program's own place. */
const WOLF_APP_B64 = '__WOLF_APP_B64__';
function wolfEmbedded() { return WOLF_APP_B64.startsWith('__') ? null : b64(WOLF_APP_B64); }
// 1.6.11 test2: Spear of Destiny, the same program built for SOD (wolf/src, SOD=1); its pack has flags bit 1
const WOLFSOD_APP_B64 = '__WOLFSOD_APP_B64__';
function wolfSodEmbedded() { return WOLFSOD_APP_B64.startsWith('__') ? null : b64(WOLFSOD_APP_B64); }
function wolfSod(p) { return !!p && p.length > 64 && !!(u32(p, 8) & 2); }
const WOLF_MAGIC = 0x57584D50;   // "PMXW"
const WOLF_KEYS_DEFAULT = { fire: 1, fwd: 2, back: 4, use: 8, mod: 4, run: true, invert: true, turn: 15 };   // 1.6.10 test1: wheel reversed by default
function wolfPackOk(p) { return !!p && p.length > 64 && p[0] === 0x57 && p[1] === 0x33 && p[2] === 0x44 && p[3] === 0x50; }
function wolfInfo(p) { return wolfPackOk(p) ? { shareware: !!(u32(p, 8) & 1), sod: !!(u32(p, 8) & 2), episodes: u32(p, 60), maps: u32(p, 28) } : null; }
function wolfCfgWrite(a, c, x, packOff, saveOff, progOff, flags) {
  const k = Object.assign({}, WOLF_KEYS_DEFAULT, x.keys || {});
  w32(a, c + 4, 1); w32(a, c + 8, packOff); w32(a, c + 12, x.pack.length); w32(a, c + 16, saveOff); w32(a, c + 20, (flags & 1) | (k.invert ? 2 : 0));
  const nm = wolfSod(x.pack) ? 'SPEAR OF DESTINY' : 'WOLFENSTEIN 3D'; a.fill(0, c + 24, c + 40); for (let i = 0; i < nm.length; i++) a[c + 24 + i] = nm.charCodeAt(i);
  a[c + 40] = k.fire; a[c + 41] = k.fwd; a[c + 42] = k.back; a[c + 43] = k.use; a[c + 44] = k.mod; a[c + 45] = k.run ? 1 : 0; a[c + 46] = k.turn; a[c + 47] = 0;
  w32(a, c + 48, progOff);
}
function wolfKeysRead(rom, c) {
  return { fire: rom[c + 40], fwd: rom[c + 41], back: rom[c + 42], use: rom[c + 43], mod: rom[c + 44], run: !!rom[c + 45], invert: !!(u32(rom, c + 20) & 2), turn: rom[c + 46] || 15 };
}
const V3_APP_B64 = '__V3_APP_B64__';
function v3Embedded() { return V3_APP_B64.startsWith('__') ? null : b64(V3_APP_B64); }
/** ROM of the Connection V3: 512 KB, the 6502 vectors (NMI, reset, IRQ) at 0x7FFA in the top half of the address space */
function v3Detect(r) {
  if (!r || r.length !== 0x80000) return false;
  const v = (o) => r[o] | (r[o + 1] << 8);
  return v(0x7FFA) >= 0xC000 && v(0x7FFC) >= 0xC000 && v(0x7FFE) >= 0xC000;
}
/** the program for this V1Emu ROM: V3Emu for a V3 ROM */
function v1App(r, app) { return v3Detect(r) ? (app && app.v3) || v3Embedded() : app; }   // tests hang v3.bin on the V1 program as .v3
/** ROM of an E0C6S4x toy: 12 KB or 16 KB of 12-bit words (two bytes each, high byte first, top nibble 0) */
function v1Detect(r) {
  if (v3Detect(r)) return true;
  if (!r || (r.length !== 0x3000 && r.length !== 0x4000)) return false;
  for (let i = 0; i < r.length; i += 2) if (r[i] > 0x0F) return false;
  return true;
}
const V1_NAMES = { 0x1A03E02A: 'TAMA P1', 0xF0A58E57: 'TAMA P2', 0xD1BF093B: 'ANGEL', 0x02E0C792: 'GENJIN', 0x4E0B9922: 'MORINO',
  0x5E1091E3: 'TAMAOTCH', 0x0809B7FA: 'UMINO', 0xDFEA1952: 'YASASHII', 0x58200E73: 'DIGIMON V1', 0x55DF2A89: 'DIGIMON V2', 0xD32D442C: 'DIGIMON V3',
  0xEF932FA1: 'TAMA P1 EN' };   // test31: the English P1 (tama.bin), same program as the Japanese one apart from its texts   // 1.6.9 test24: Digimon V3
/* 1.7.6 V1_MOTHRA: Mosuratchi (Mothra). Lights one segment per menu icon like Umino (found on the PC: pressing A
 * through the menu lights 8, 17, 18, 19, 39, 38, 37, then 28 = call). With the P1 table only the first icon and the
 * call showed. Its keys come by interrupt (V1Emu V1_KMASK_ALL), its clock is set from the Paradise (V1_CLK12). */
const V1_MOTHRA = true;
if (V1_MOTHRA) V1_NAMES[0x9EBAAAF8] = 'MOTHRA';
/* V1Emu settings block (at 0x140 of its image): ROM, save (session 4 KB, device settings 4 KB), flags, name, icons */
/* 1.6.8: toys whose LCD sits the other way round (checked on the host with every known ROM: Digimon V1/V2 and Yasashii) */
/* 1.7.2 test28: these light each menu icon with one segment (V1Emu flag bit 8, core hw.c thw_iconseg) */
const V1_ICONSEG = ['UMINO', 'GENJIN', 'TAMAOTCH'].concat(V1_MOTHRA ? ['MOTHRA'] : []);
function v1Turned(rom) { const n = v1Name(rom); return n.startsWith('DIGIMON') || n === 'YASASHII'; }
function v1CfgWrite(a, c, rom, romOff, saveOff, flags) {
  w32(a, c + 4, 1); w32(a, c + 8, romOff); w32(a, c + 12, rom.length); w32(a, c + 16, saveOff);
  w32(a, c + 20, (flags & (3 | NOSESS)) | (v1Clock(rom) ? 8 : 0) | 16 | (v1Turned(rom) ? 32 : 0) | (v1Name(rom).startsWith('DIGIMON') ? 64 : 0) | (v1Name(rom) === 'YASASHII' ? 128 : 0) | (V1_ICONSEG.includes(v1Name(rom)) ? 256 : 0) | (V1_MOTHRA && v1Name(rom) === 'MOTHRA' ? 512 : 0));   // 1.7.6 bit 9: Mothra's clock (12 h at 0x1A, set with B, A, C)   // bit 7 (test31): Yasashii, segment n is column n   // bit 6: Digimon (clock at RAM 0x1A, 12 h, set with B and C; own icon segments, keys by interrupt, one-shot beeps)   // bit 1 clock, bit 3: V1Emu knows the toy's clock, bit 4: bit 1 is meant, bit 5: LCD turned (Digimon)
  const nm = v1Name(rom); a.fill(0, c + 24, c + 40); for (let i = 0; i < nm.length && i < 15; i++) a[c + 24 + i] = nm.charCodeAt(i);
  // a turned LCD lights place 7 - i for the toy's icon i: the P set goes in reversed then (Yasashii)
  v1IconsWrite(a, c, rom);
}
function v1IconsWrite(a, c, rom) {
  const nm = v1Name(rom), set = V1_ICONS[nm] || (nm.startsWith('DIGIMON') ? V1_ICONS.DIGIMON : v1Turned(rom) ? V1_ICONS.P.slice().reverse() : V1_ICONS.P); w32(a, c + 40, 1);
  set.forEach((rows, i) => rows.forEach((v, r) => { a[c + 44 + i * 32 + r * 2] = v & 255; a[c + 45 + i * 32 + r * 2] = v >> 8; }));
}
/** 1.6.8: V1Emu as the main program (A and C, start when switched on): image at 0x0A0000, ROM at 0x940000,
 * session and settings at 0x0C0000. The session stays when the same ROM was in before. */
function v1Patch(rom, v1rom, app, stubTpl, opts = {}) {
  if (!v1Detect(v1rom)) throw new Error('not a V1 ROM');
  app = v1App(v1rom, app); if (!app) throw new Error('V3Emu missing');
  if (assetEnd(rom) > 0x830000) throw new Error('the character data reaches 0x' + assetEnd(rom).toString(16) + ', the emulator needs 0x830000 onwards');
  const old = v1FromRom(rom), same = !!old && old.length === v1rom.length && old.every((v, i) => v === v1rom[i]);
  const oldTama = u32(rom, APP_OFF + 0x140) === PMXC, bigOld = oldTama && u32(rom, APP_OFF + 0x148) === BIG_OFF;
  const out = installApp(rom, app, stubTpl);
  if (bigOld) out.fill(0xFF, BIG_OFF, BIG_END);
  out.fill(0xFF, GUEST_OFF, GUEST_END); out.set(v1rom, GUEST_OFF);
  const c = APP_OFF + 0x140;
  if (u32(out, c) !== V1_MAGIC) throw new Error('settings block missing in the program');
  v1CfgWrite(out, c, v1rom, GUEST_OFF, SAVE_OFF, (opts.lang === 'en' ? 1 : 0) | (opts.clock === false ? 0 : 2));
  if (!same) out.fill(0xFF, SAVE_OFF, SAVE_OFF + 0x1000);   // the settings of the device (second 4 KB) stay
  out.fill(0xFF, SAVE_OFF + 0x2000, SAVE_END);
  return out;
}
/** The V1 ROM of V1Emu as the main program, or null. */
function v1FromRom(rom, base = APP_OFF) {
  if (u32(rom, base + 0x140) !== V1_MAGIC) return null;
  const o = u32(rom, base + 0x148), n = u32(rom, base + 0x14C);
  return o + n <= rom.length && (n === 0x3000 || n === 0x4000 || n === 0x80000) ? rom.slice(o, o + n) : null;
}
/** Newer V1Emu program as the main program: the settings block stays. null if nothing to do. */
function v1Upgrade(rom, app) {
  if (u32(rom, APP_OFF + 0x140) !== V1_MAGIC) return null;
  app = v1App(v1FromRom(rom), app); if (!app) return null;
  const a = new Uint8Array(app); if (u32(a, 0x140) !== V1_MAGIC) return null;
  a.set(rom.subarray(APP_OFF + 0x140, APP_OFF + 0x140 + 300), 0x140);
  const f = u32(a, 0x140 + 20); if (!(f & 16)) w32(a, 0x140 + 20, f | 2 | 16);
  { const r = v1FromRom(rom); if (r && v1Name(r).startsWith('DIGIMON')) w32(a, 0x140 + 20, u32(a, 0x140 + 20) | 32 | 64 | 8);   // LCD turned
    else if (r && v1Turned(r)) w32(a, 0x140 + 20, u32(a, 0x140 + 20) | 32);
    if (r) v1IconsWrite(a, 0x140, r);
    if (r && v1Name(r) === 'YASASHII') w32(a, 0x140 + 20, u32(a, 0x140 + 20) | 128);   // test31: segment = column
    if (r && V1_ICONSEG.includes(v1Name(r))) w32(a, 0x140 + 20, u32(a, 0x140 + 20) | 256);   // 1.7.2 test28: one segment per menu icon
    if (r && V1_MOTHRA && v1Name(r) === 'MOTHRA') w32(a, 0x140 + 20, u32(a, 0x140 + 20) | 512);   // 1.7.6: Mothra's clock
    if (r) { const nm = v1Name(r); a.fill(0, 0x140 + 24, 0x140 + 40); for (let i = 0; i < nm.length && i < 15; i++) a[0x140 + 24 + i] = nm.charCodeAt(i); if (v1Clock(r)) w32(a, 0x140 + 20, u32(a, 0x140 + 20) | 8); } }   // test31: a newly known ROM (tama.bin) gets its name and clock
  let same = true; for (let i = 0; i < APP_MAX && same; i++) if ((i < 0x13C || i > 0x13F) && rom[APP_OFF + i] !== (i < a.length ? a[i] : 0)) same = false;   // test24: 0x13C the way back (Studio)
  if (same) return null;
  const out = new Uint8Array(rom); out.fill(0x00, APP_OFF, APP_OFF + APP_MAX); out.set(a, APP_OFF);
  return out;
}
/* 1.6.8: the eight LCD icons (16x16, bit 15 left; 0..3 above, 4..7 below), drawn by mameise. The P1/P2 set
 * for all toys without their own set. */
const V1_ICONS = { ANGEL: [[0x0000,0x0000,0x0000,0x1C38,0x2244,0x4182,0x4422,0x500A,0x4202,0x2204,0x1108,0x0910,0x0420,0x0240,0x0180,0x0000],[0x0000,0x0000,0x0038,0x002C,0x0024,0x003C,0x0040,0x0080,0x0100,0x1A00,0x2400,0x4A00,0x5A00,0x4400,0x3800,0x0000],[0x0000,0x0100,0x0820,0x0000,0x2108,0x0280,0x1C70,0x0820,0x2548,0x06C0,0x0440,0x1010,0x0000,0x0440,0x0000,0x0000],[0x0000,0x0000,0x1FF8,0x2404,0x4202,0x5A03,0x5A03,0x5B57,0x5AAA,0x5A02,0x4202,0x2404,0x1FF8,0x0000,0x0000,0x0000],[0x0000,0x0004,0x000C,0x0008,0x01E0,0x0210,0x0788,0x0848,0x1030,0x2F20,0x30C0,0x2640,0x1080,0x0F00,0x0000,0x0000],[0x0000,0x0000,0x0000,0x1C3C,0x1C44,0x1C84,0x0304,0x0304,0x0484,0x0844,0x1024,0x1014,0x100C,0x1FFC,0x0000,0x0000],[0x0000,0x0000,0x0180,0x0420,0x0000,0x1048,0x00C0,0x01C0,0x1248,0x0240,0x0810,0x03C0,0x03C0,0x0180,0x0180,0x0000],[0x0000,0x0000,0x0700,0x0918,0x112E,0x2226,0x242C,0x3870,0x0088,0x0124,0x0F4C,0x1114,0x1AA8,0x0E70,0x0C00,0x0000]],
  DIGIMON: [[0x0000,0x07E0,0x1818,0x2084,0x4892,0x8CB1,0xA425,0xB00D,0x500A,0x4402,0x4202,0x2104,0x2004,0x13C8,0x0C30,0x0000],[0x0000,0x1800,0x29C0,0x4660,0x6430,0x1A50,0x1188,0x1148,0x2A38,0x2628,0x2546,0x18E2,0x0494,0x0318,0x0000,0x0000],[0x0800,0x0800,0x1C00,0x1C08,0x1C1C,0x1C08,0x1C08,0x1CFC,0x1C1C,0x1C1C,0x1C1C,0x1C08,0x1C14,0x0824,0x0022,0x0000],[0x0000,0x0000,0x0408,0x0E1C,0x0408,0x0808,0x1CFC,0x1C1C,0x1F9C,0x1C1C,0x1C1C,0x0808,0x1414,0x1224,0x2222,0x0000],[0x0000,0x0000,0x0000,0x0000,0x0300,0x0380,0x07C0,0x0FE0,0x07C0,0x0000,0x1FF0,0x0FE0,0x0000,0x3FF8,0x1FF0,0x0000],[0x0000,0x0240,0x0810,0x03C0,0x25A4,0x0810,0x1008,0x542A,0x1428,0x1668,0x53CA,0x0990,0x0420,0x23C4,0x07E0,0x0000],[0x0000,0x0420,0x0A50,0x1188,0x2104,0x4202,0x2404,0x1808,0x1018,0x2024,0x4042,0x2084,0x1188,0x0A50,0x0420,0x0000],[0x0000,0x0000,0x0100,0x01F0,0x03F8,0x07DC,0x0FFE,0x0FFE,0x007E,0x70FC,0x01F8,0x0BF0,0x1000,0x2000,0x0000,0x0000]],
  P: [[0x0000,0x2A0C,0x2A1C,0x2A3C,0x3E3C,0x1C3C,0x083C,0x1C3C,0x1C3C,0x1C0C,0x1C0C,0x1C0C,0x1C0C,0x1C0C,0x0000,0x0000],[0x0000,0x0000,0x0000,0x0240,0x0000,0x13C8,0x0420,0x2814,0x0A50,0x0A50,0x2994,0x0420,0x13C8,0x0000,0x03C0,0x0000],[0x0000,0x3800,0x4400,0x441C,0x443C,0x387C,0x00F8,0x01F0,0x03E0,0x07C0,0x1F80,0x1F00,0x0E00,0x0600,0x0000,0x0000],[0x0000,0x0020,0x0010,0x0128,0x0094,0x014A,0x0220,0x0410,0x0828,0x1840,0x1C80,0x1F00,0x1E00,0x2000,0x0000,0x0000],[0x0000,0x0000,0x0000,0x1C00,0x2200,0x2200,0x5218,0x2224,0x35E4,0x1224,0x1BE4,0x0808,0x0E38,0x03E0,0x0000,0x0000],[0x0000,0x0000,0x07E0,0x1818,0x2244,0x6816,0x6006,0x2204,0x2304,0x310C,0x1008,0x1008,0x0FF0,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0000,0x0F80,0x1FC0,0x3FC2,0x7F85,0x7F25,0x7E55,0x7F15,0x7F89,0x3FC1,0x1FC0,0x0F80,0x0000,0x0000],[0x0000,0x0E00,0x3180,0x2080,0x4A40,0x4040,0x5170,0x2E0C,0x3004,0x0E82,0x02FA,0x0252,0x0104,0x018C,0x0070,0x0000]] };
/* 1.7.3 test28: menu icons for Genjintchi, Morino and Umino (16x16, made by mameise after the toys' icons).
 * Morino lights its icons like the P1 (its picture i is the icon the P1 table gives); Genjintchi and Umino light one
 * segment per icon (V1_ICONSEG), in menu order. Switch: V1_ICONS_MORE. */
const V1_ICONS_MORE = true;
if (V1_ICONS_MORE) Object.assign(V1_ICONS, {
  GENJIN: [[0x0000,0x0000,0x2000,0x7800,0x4F80,0x0CFE,0x1214,0x3210,0x2330,0x3F30,0x3F30,0x0030,0x0078,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0000,0x3000,0x3300,0x77F0,0x07F0,0x0FF0,0x1FC6,0x1FDE,0x01CC,0x0008,0x0000,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0000,0x0220,0x3260,0x3840,0x3808,0x7F00,0x27E4,0x00FE,0x2018,0x041C,0x0080,0x0000,0x0000,0x0000],[0x0000,0x0100,0x0300,0x0700,0x07E0,0x07F0,0x01F0,0x0FF0,0x1FC0,0x1F80,0x0FFC,0x03FE,0x7FFE,0x7FFE,0x183C,0x0000],[0x0000,0x0000,0x0200,0x0218,0x0000,0x73C0,0x0462,0x0526,0x0520,0x2560,0x60C8,0x000C,0x0440,0x0440,0x0000,0x0000],[0x0000,0x0000,0x1930,0x3FFC,0x15A8,0x1C38,0x1C38,0x0000,0x6006,0x07E0,0x4FF6,0x0C30,0x07E0,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0098,0x3FE4,0x2180,0x1C3C,0x1400,0x0000,0x4E76,0x0FF8,0x4E7A,0x0C30,0x07E0,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0038,0x0D70,0x0DE0,0x07C0,0x0388,0x19BE,0x3DBE,0x7CE2,0x0CC2,0x06C0,0x0080,0x0000,0x0000,0x0000]],
  MORINO: [[0x0000,0x0000,0x0000,0x07E0,0x1818,0x6184,0x4182,0x4002,0x54A6,0x34B4,0x2004,0x33C8,0x1C38,0x0000,0x0000,0x0000],[0x0000,0x0338,0x0370,0x01F0,0x0100,0x1FFC,0x3FCC,0x7F98,0x7FC8,0x7FC8,0x7F90,0x7F90,0x3FF8,0x1FF8,0x0E70,0x0000],[0x0000,0x0000,0x0000,0x03C0,0x0660,0x0C20,0x0820,0x7870,0x0FFC,0x3FC2,0x600C,0x6078,0x3FC0,0x0000,0x0000,0x0000],[0x0000,0x001C,0x0032,0x0062,0x0042,0x1FC4,0x303C,0x6F98,0x7A30,0x6FA0,0x3060,0x3060,0x6060,0x3FC0,0x0000,0x0000],[0x0000,0x0380,0x1CE0,0x781C,0x7F0E,0x41F6,0x4E64,0x4264,0x6644,0x604C,0x6448,0x70D8,0x3EE0,0x03C0,0x0000,0x0000],[0x0000,0x0000,0x01FC,0x07FE,0x0E7C,0x1E78,0x1818,0x3818,0x3E30,0x3E70,0x3FE0,0x7FC0,0x6600,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0400,0x2E00,0x1300,0x2190,0x60D4,0x2192,0x1312,0x2E12,0x0432,0x00E2,0x008C,0x0078,0x0000,0x0000],[0x0000,0x0000,0x0700,0x7400,0x6F00,0x3F82,0x3FDA,0x7F8E,0x7F7E,0x7F7E,0x3F8A,0x3F82,0x0F00,0x0000,0x0000,0x0000]],
  UMINO: [[0x0000,0x07E0,0x0FF0,0x1818,0x324C,0x6016,0x6806,0x6606,0x6206,0x63E6,0x67E6,0x33CC,0x1818,0x0FF0,0x07E0,0x0000],[0x0000,0x0000,0x3C00,0x6E00,0x4700,0x651C,0x39B6,0x0FB6,0x0536,0x0512,0x07BE,0x04CC,0x065C,0x03F0,0x0000,0x0000],[0x0000,0x0000,0x0F00,0x31E0,0x233C,0x6636,0x6E42,0x7ACE,0x6BF2,0x6BC2,0x2ED2,0x24C4,0x1EF8,0x03E0,0x0000,0x0000],[0x0000,0x001C,0x0032,0x0062,0x0042,0x1FC4,0x303C,0x6F98,0x7A30,0x6FB0,0x3060,0x3060,0x6060,0x3FC0,0x0000,0x0000],[0x0000,0x1100,0x3FC0,0x2C64,0x6064,0x4332,0x5DA2,0x29C0,0x20E4,0x6060,0x6020,0x2060,0x3180,0x0F00,0x0000,0x0000],[0x0000,0x07C0,0x0C60,0x0FE0,0x0820,0x0FC0,0x0D60,0x1910,0x1110,0x17D0,0x1390,0x1110,0x1830,0x1FF0,0x07C0,0x0000],[0x0000,0x0000,0x0400,0x2E00,0x1300,0x2190,0x60DC,0x2192,0x1112,0x2E12,0x0432,0x00E2,0x0084,0x0078,0x0000,0x0000],[0x0000,0x0000,0x0018,0x0390,0x07C6,0x0F80,0x0F80,0x7F86,0x7FF0,0x3FF0,0x3FE0,0x3380,0x1000,0x0000,0x0000,0x0000]] });
if (V1_ICONS_MORE && V1_MOTHRA) V1_ICONS.MOTHRA = [[0x0000,0x07E0,0x0C38,0x110C,0x2124,0x6526,0x5602,0x5812,0x4902,0x6106,0x2184,0x3188,0x1830,0x07E0,0x0000,0x0000],[0x0000,0x0000,0x0F00,0x1986,0x108E,0x129C,0x1E98,0x0C80,0x00B0,0x79F8,0x7DD8,0x3EC0,0x1EC0,0x0660,0x0000,0x0000],[0x0000,0x0000,0x0000,0x381C,0x4836,0x0000,0x03E0,0x0180,0x0E70,0x1E78,0x1E78,0x0E70,0x0000,0x0000,0x0000,0x0000],[0x0000,0x0080,0x0180,0x0300,0x07C0,0x07E0,0x0780,0x0E00,0x07E0,0x0070,0x0E18,0x3F18,0x3038,0x3DF0,0x1FC0,0x0000],[0x0000,0x0000,0x0004,0x0006,0x0012,0x3F1A,0x7E7E,0x7CF6,0x7856,0x7C56,0x7F86,0x3F84,0x1F00,0x0000,0x0000,0x0000],[0x0000,0x0000,0x0810,0x1C38,0x1E78,0x1C38,0x1818,0x3E7C,0x3A5C,0x7C3E,0x3E7C,0x1428,0x1428,0x1428,0x0000,0x0000],[0x0000,0x0100,0x0520,0x17E8,0x1FF0,0x3C34,0x181C,0x1818,0x781E,0x1838,0x3E78,0x07F4,0x0BD0,0x0240,0x0240,0x0000],[0x0000,0x0000,0x1110,0x1924,0x6D6C,0x3118,0x0100,0x3FFC,0x0380,0x1198,0x358C,0x6DA2,0x0DB0,0x0910,0x0000,0x0000]];   // 1.7.6: after the device's icons (BrickEmuPy), in menu order
/* 1.6.8: toys whose clock V1Emu sets (RAM nibble 0x10, see v1/src/app/main.c) */
const V1_CLOCK = ['TAMA P1', 'TAMA P1 EN', 'TAMA P2', 'ANGEL', 'MORINO', 'DIGIMON V1', 'DIGIMON V2', 'DIGIMON V3', 'TAMA V3'];   // 1.6.9: V3Emu (V3_CLOCK)
if (V1_MOTHRA) V1_CLOCK.push('MOTHRA');   // 1.7.6: clock from the Paradise (main.c V1_CLK12)
function v1Clock(r) { return V1_CLOCK.includes(v1Name(r)); }
function v1Name(r) { if (v3Detect(r)) return 'TAMA V3'; let h = 2166136261; for (const x of r) h = Math.imul(h ^ x, 16777619) >>> 0; return V1_NAMES[h] || (r.length === 0x3000 ? 'TAMA 46' : 'TAMA 48'); }
function t7Embedded() { if (T7_APP_B64.startsWith('__')) return null; const a = b64(T7_APP_B64); if (!T7X_APP_B64.startsWith('__')) a.x = b64(T7X_APP_B64); return a; }
/* 1.6.12 test2: second part of T7Emu (t7x.bin, the translator for the JIT) in the save area at +0x8000; the program runs without it */
const T7X_APP_B64 = '__T7X_APP_B64__', T7X_OFF = 0x8000, T7X_MAX = 0x8000;
function t7XWrite(out, saveOff, app) {
  if (!app || !app.x || app.x.length > T7X_MAX) return;
  out.fill(0xFF, saveOff + T7X_OFF, saveOff + T7X_OFF + T7X_MAX); out.set(app.x, saveOff + T7X_OFF);
}
function t7XSame(rom, saveOff, app) { if (!app || !app.x) return true; for (let i = 0; i < app.x.length; i++) if (rom[saveOff + T7X_OFF + i] !== app.x[i]) return false; return true; }
/** V7 ROM: Tama-Go (640 KB, reset vector in the static part at 0x3FFC) or Tamagotchi Friends
 * (768 KB, 16 KB more in front: reset vector at 0x7FFC, nothing at 0x3FFC). 'go', 'friends' or null. */
const T7_FRIENDS_SIZE = 0xC0000;
function t7Kind(b) {
  if (!b) return null;
  const v = (o) => b[o] | (b[o + 1] << 8);
  if (b.length === T7_ROM_SIZE && v(0x3FFC) >= 0xC000) return 'go';
  if (b.length === T7_FRIENDS_SIZE && v(0x3FFC) === 0 && v(0x7FFC) >= 0xC000) return 'friends';
  return null;
}
function t7Detect(b) { return !!t7Kind(b); }
/** Figure: "AA 55" at 1 and at 0x11. */
function t7FigDetect(b) { return !!b && b.length >= 0x40 && b[1] === 0xAA && b[2] === 0x55 && b[0x11] === 0xAA && b[0x12] === 0x55; }
/* Figure data as stored: dumps of the whole chip (the "full" figures, 4 MB) hold the 1 MB of the figure
 * four times (the address wraps) and a few bytes of text from the dump tool behind; one copy is enough.
 * Then the zeros at the end are cut. */
function t7FigData(b) {
  let n = b.length, p = 1; while (p * 2 <= n) p *= 2;
  if (n - p <= 64 && p >= 0x40000) n = p;                         // dump tool text behind the chip
  const same = (h) => { for (let i = 1; i < h; i++) if (b[i] !== b[h + i]) return false; return true; };
  while (n >= 0x80000 && (n & (n - 1)) === 0 && same(n / 2)) n /= 2;
  let e = n; while (e > 0 && b[e - 1] === 0) e--;
  return b.slice(0, Math.max(e, 0x40));
}
function t7Trim(b) { return t7FigData(b); }
/** Name for the menu on the device from the file name: "(03)_Tama-Go_Mametchi.bin" -> "Mametchi". */
function t7FigName(file) {
  let n = String(file || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
  n = n.replace(/^\(\d+\)[_ -]*/, '').replace(/^tama[-_ ]?go[_ -]*/i, '').replace(/[_ -]*figure$/i, ' Full').replace(/_/g, ' ');
  n = n.replace(/[^\x20-\x7E]/g, '').trim();
  return (n || 'Figur').slice(0, 15);
}
function t7Cfg(rom, base = APP_OFF) {
  if (u32(rom, base + 0x140) !== T7_MAGIC) return null;
  const c = base + 0x140, n = Math.min(u32(rom, c + 20), T7_FIG_MAX), figs = [];
  for (let i = 0; i < n; i++) {
    const f = c + 24 + i * 24; let name = '';
    for (let k = 0; k < 16 && rom[f + 8 + k]; k++) name += String.fromCharCode(rom[f + 8 + k]);
    figs.push({ off: u32(rom, f), len: u32(rom, f + 4), name });
  }
  return { version: u32(rom, c + 4), romOff: u32(rom, c + 8), romLen: u32(rom, c + 12), saveOff: u32(rom, c + 16), figs, flags: u32(rom, c + 24 + T7_FIG_MAX * 24) };
}
/* 1.6.11 test2: T7Emu builds up to 1.6.8 (and early 1.6.9 tests) could write the pet's save 2 bytes off; their own
 * check then failed and after a battery change the game started anew. Known builds by length and FNV-1a over the
 * program from 0x800 (the settings block in front differs per install); also a save slot already written off. */
const T7_SHIFT_BUILDS = [[45856, 0xdfbdc8e8], [48612, 0xc123d5d6], [48612, 0x7880cbf2], [49792, 0xe8560e2d], [49532, 0x71dd1b4a], [51760, 0x91ab1388], [52976, 0xac37ab35], [53056, 0x74031b17], [54440, 0x16007a7e], [57404, 0xc8392ba4], [57984, 0xc27ec6ad], [58244, 0x6c7b9978], [58300, 0x51abf5c5], [58580, 0x53c0e0bd], [59008, 0xad615a75], [59856, 0xd768658e], [59680, 0xa74ff62c]];
function fnv1a(b, a, e) { let h = 0x811c9dc5; for (let i = a; i < e; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0; return h; }
function t7EeShifted(rom, ee) {
  for (const at of [ee, ee + 0x2000]) {
    if (at + 0x2000 > rom.length || u32(rom, at) !== 0x45453754) continue;
    let s = 0x7E7E; for (let i = 0; i < 4096; i++) s = (Math.imul(s, 31) + rom[at + 0x1000 + i]) >>> 0;
    if (s === u32(rom, at + 12)) continue;
    let s2 = 0x7E7E; for (let i = 2; i < 4096; i++) s2 = (Math.imul(s2, 31) + rom[at + 0x1000 + i]) >>> 0;
    if (Math.imul(Math.imul(s2, 31) >>> 0, 31) >>> 0 === u32(rom, at + 12)) return true;
  }
  return false;
}
/** Is the T7Emu at base one that can lose the pet's save (old build, or a save already written off)? */
function t7Outdated(rom, base = APP_OFF) {
  const c = t7Cfg(rom, base); if (!c) return false;
  for (const [len, h] of T7_SHIFT_BUILDS) if (base + len <= rom.length && fnv1a(rom, base + 0x800, base + len) === h) return true;
  // a save written off counts only while the program is not the current one (the current one reads and rewrites it)
  const cur = t7Embedded(); if (cur && fnv1a(rom, base + 0x800, base + cur.length) === fnv1a(cur, 0x800, cur.length)) return false;
  return t7EeShifted(rom, c.saveOff + 0x1000);
}
/** What is installed, as input for t7Patch again (to add or remove figures). */
function t7FromRom(rom) {
  const c = t7Cfg(rom); if (!c) return null;
  return { rom: rom.slice(c.romOff, c.romOff + c.romLen), figs: c.figs.map((f) => ({ name: f.name, data: rom.slice(f.off, f.off + f.len) })) };
}
/** Room the figures may still use (bytes), for the Studio's display. */
function t7Room(figs, romLen = T7_ROM_SIZE) { let a = GUEST_OFF + romLen; for (const f of figs) a = (a + f.data.length + 0xFFF) & ~0xFFF; return GUEST_END - a; }
/**
 * Install T7Emu. rom: 16 MB Paradise image, t7rom: 640 KB V7 ROM, figs: [{name, data}],
 * app: t7.bin, stubTpl: launcher. opts.lang 'en' for English texts on the device. Returns a new image.
 */
function t7Patch(rom, t7rom, figs, app, stubTpl, opts = {}) {
  if (!t7Detect(t7rom)) throw new Error('not a V7 ROM (Tama-Go 640 KB or Tamagotchi Friends 768 KB)');
  if (t7Kind(t7rom) === 'friends') figs = [];                     // Friends has no figure port
  if (figs.length > T7_FIG_MAX) throw new Error('at most ' + T7_FIG_MAX + ' figures');
  if (assetEnd(rom) > 0x830000) throw new Error('the character data reaches 0x' + assetEnd(rom).toString(16) + ', the emulator needs 0x830000 onwards');
  const oldT7 = t7Cfg(rom), oldTama = u32(rom, APP_OFF + 0x140) === PMXC;
  const sameRom = !!oldT7 && oldT7.romLen === t7rom.length && rom.subarray(oldT7.romOff, oldT7.romOff + oldT7.romLen).every((v, i) => v === t7rom[i]);
  const bigOld = oldTama && u32(rom, APP_OFF + 0x148) === BIG_OFF;
  const out = installApp(rom, app, stubTpl);
  if (!installedOrigs(rom, sceneTable(rom)) && !isFF(rom, GUEST_OFF, GUEST_END - GUEST_OFF)) throw new Error('area 0x940000 is in use');
  if (bigOld) out.fill(0xFF, BIG_OFF, BIG_END);
  out.fill(0xFF, GUEST_OFF, GUEST_END);
  out.set(t7rom, GUEST_OFF);
  let at = GUEST_OFF + t7rom.length;
  const list = [];
  for (const f of figs) {
    const d = t7Trim(f.data);
    if (at + d.length > GUEST_END) throw new Error('no room for figure ' + f.name);
    out.set(d, at); list.push({ off: at, len: d.length, name: t7FigName(f.name) });
    at = (at + d.length + 0xFFF) & ~0xFFF;
  }
  const c = APP_OFF + 0x140;
  if (u32(out, c) !== T7_MAGIC) throw new Error('settings block missing in the program');
  w32(out, c + 4, 1); w32(out, c + 8, GUEST_OFF); w32(out, c + 12, t7rom.length); w32(out, c + 16, SAVE_OFF); w32(out, c + 20, list.length);
  out.fill(0, c + 24, c + 24 + T7_FIG_MAX * 24);
  list.forEach((f, i) => { const o = c + 24 + i * 24; w32(out, o, f.off); w32(out, o + 4, f.len); for (let k = 0; k < f.name.length; k++) out[o + 8 + k] = f.name.charCodeAt(k); });
  w32(out, c + 24 + T7_FIG_MAX * 24, (opts.lang === 'en' ? 1 : 0) | (opts.clock === false ? 0 : 2));
  // save area: the pet's EEPROM stays when the same ROM was in before, the session only with the same figures
  const sameFigs = sameRom && oldT7.figs.length === list.length && oldT7.figs.every((f, i) => f.len === list[i].len && f.off === list[i].off);
  if (!sameRom) out.fill(0xFF, SAVE_OFF, SAVE_END);
  else { out.fill(0xFF, T7_EE_END, SAVE_END); if (!sameFigs) out.fill(0xFF, SAVE_OFF, T7_EE); }
  t7XWrite(out, SAVE_OFF, app);
  return out;
}
/**
 * Local time when writing to the device, for the first time setting in the game (T7Emu fills
 * it in). counter: the device's seconds counter, date: now. Returns a new image.
 */
function t7Wall(rom, counter, date) {
  if (u32(rom, APP_OFF + 0x140) !== T7_MAGIC) return rom;
  const out = new Uint8Array(rom), c = APP_OFF + 0x140 + 24 + T7_FIG_MAX * 24 + 4;
  w32(out, c, counter >>> 0);
  w32(out, c + 4, date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds());
  w32(out, c + 8, (date.getFullYear() << 16) | ((date.getMonth() + 1) << 8) | date.getDate());
  return out;
}
/** Newer T7 program into a ROM that already has T7Emu: settings stay. null if nothing to do. */
function t7Upgrade(rom, app) {
  if (u32(rom, APP_OFF + 0x140) !== T7_MAGIC) return null;
  const a = new Uint8Array(app);
  if (u32(a, 0x140) !== T7_MAGIC) return null;
  const n = 24 + T7_FIG_MAX * 24 + 4;
  a.set(rom.subarray(APP_OFF + 0x140, APP_OFF + 0x140 + n), 0x140);
  let same = true;
  for (let i = 0; i < APP_MAX && same; i++) if ((i < 0x13C || i > 0x13F) && rom[APP_OFF + i] !== (i < a.length ? a[i] : 0)) same = false;   // test24: 0x13C the way back (Studio)
  const so = u32(rom, APP_OFF + 0x150);
  if (same && t7XSame(rom, so, app)) return null;
  const out = new Uint8Array(rom);
  out.fill(0x00, APP_OFF, APP_OFF + APP_MAX);
  out.set(a, APP_OFF);
  t7XWrite(out, so, app);
  return out;
}

// ------------------------------------------------------------ T18Emu (Meets/On, TG18, ARM7)
/*
 * T18Emu (1.5.0): the TG18 core (from T18Emu) with a translator from ARM/Thumb to Cortex-M3 code.
 * Same launcher and program place as TamaEmu and T7Emu (only one of them). Settings block "PMX8"
 * at 0x140 of the program. Since 1.5.1 the program has two parts: t18.bin (PRAM, copied by the
 * launcher from 0x0A0000) and t18x.bin (code run from the flash window, at T18_XIP_OFF).
 * The 8 MB firmware is stored in 64 KB blocks in free blocks of the Paradise flash, from the top
 * down (from 0xF00000, then from 0xD40000 downwards), so the bottom (from 0x830000) stays free for
 * the field saves of the menu. Empty blocks are left out. Behind them up to T18_SPARE_WANT spares
 * for the blocks the firmware writes (its save data: 6 blocks after the first start).
 * Save area at 0x0C0000: block map, clock note, session (see t18/src/app/t18app.h).
 */
const T18_MAGIC = 0x38584D50, T18_SPARE_MAX = 64, T18_SPARE_MIN = 6, T18_SPARE_WANT = 10, T18_SPARE_GROW = 15, T18_SAVE_LEN = 0x24000;   // GROW (test29): spares added in a start device, at most 15 (the sector pool counts to 254)
/* 1.7.2 SPARE_NO_RESCUE: more spares for T18Emu never take the rescue start's block (0xFF0000), also when it is still empty */
const SPARE_NO_RESCUE = true;
const T18_XIP_OFF = 0xF0000, T18_XIP_MAX = 0x10000, T18_XIP_MAGIC = 0x58383154;
/* Hot window (1.6.6): the device's cached flash window shows 1 MB. With 0xF00000..0xFFFFFF free the
 * program moves it there (flag 4) and needs its flash part a second time at T18_XIP_HOT; the blocks
 * with the firmware's code (the same in all known TG18 firmwares) and two busy picture blocks go into
 * the rest of that MB. */
const T18_HOT_BASE = 0xF00000, T18_XIP_HOT = 0xFDF000, T18F_HOTWIN = 4;
// 1.6.6 test11 (T18_HOT_V2): the blocks the TG18 firmware reads most (measured over please wait, egg and pet with
// its calls): code 0x12..0x16, 0x1A, 0x00 and the picture data 0x3F, 0x4A, 0x32, 0x40 (pet), 0x18, 0x19, 0x3B (egg).
// The first list had 0x01, 0x1B, 0x17 (hardly read) and 0x5E, 0x63 (empty in the firmware: never placed) instead.
const T18_HOT_V2 = true, T18F_HOT2 = 16;   // 8 was the list of test10
const T18_HOT_GUEST = T18_HOT_V2 ? [0x12, 0x14, 0x15, 0x13, 0x1A, 0x00, 0x16, 0x3F, 0x4A, 0x32, 0x18, 0x19, 0x3B, 0x40]
  : [0x12, 0x14, 0x15, 0x13, 0x1A, 0x00, 0x16, 0x18, 0x19, 0x01, 0x1B, 0x17, 0x5E, 0x63];
const T18_HOT_SLOTS = [0xFF, 0xFC, 0xFB, 0xFA, 0xF9, 0xF8, 0xF7, 0xF6, 0xF5, 0xF4, 0xF3, 0xF2, 0xF1, 0xF0];
const T18_AREAS = [[0x830000, 0xD40000], [0xF00000, 0x1000000]];
/* 1.6.13 test13 (RESCUE_RES): the top 64 KB (0xFF0000) stay free for the rescue start (flash.js); an installation that
 * already has a block there keeps it (its save belongs to that layout) */
const RESCUE_RES = true, RESCUE_BLK = 0xFF;
const T18_APP_B64 = '__T18_APP_B64__', T18_XIP_B64 = '__T18_XIP_B64__';
/** The program: PRAM part, with the flash part as .xip */
function t18Embedded() {
  if (T18_APP_B64.startsWith('__') || T18_XIP_B64.startsWith('__')) return null;
  const a = b64(T18_APP_B64); a.xip = b64(T18_XIP_B64); return a;
}
function t18XipOk(app) { return !!app && !!app.xip && app.xip.length >= 8 && app.xip.length <= T18_XIP_MAX && u32(app.xip, 0) === T18_XIP_MAGIC; }
/** TG18 firmware: 8 MB, "SPII" header, entry 0x2000000C. */
function t18Detect(b) {
  return !!b && b.length === 0x800000 && b[0] === 0x53 && b[1] === 0x50 && b[2] === 0x49 && b[3] === 0x49 && u32(b, 4) === 0x2000000C;
}
/** Addresses the core needs (same searches as tg18_init in t18soc.c): idle counter, soft RTC, DMA table. */
function t18Addrs(fw) {
  const n = fw.length >>> 2, w = (i) => u32(fw, i * 4);
  const cnt = new Map(); let best = 0, bestc = 0;
  for (let i = 0; i + 8 < n; i++) {
    const v = w(i);
    if (v < 0xF8000000 || v >= 0xF8020000) continue;
    let h1 = false, h2 = false;
    for (let k = 1; k < 8; k++) { const x = w(i + k); if (x === v + 1) h1 = true; if (x === v + 2) h2 = true; }
    if (!h1 || !h2) continue;
    if (!cnt.has(v)) { if (cnt.size === 64) continue; cnt.set(v, 0); }
    const c = cnt.get(v) + 1; cnt.set(v, c);
    if (c > bestc) { bestc = c; best = v; }
  }
  const idle = bestc >= 40 ? (best - 0x0F) >>> 0 : 0;
  let soft = 0;
  for (let i = 0; i + 8 <= fw.length && i < 0x20000; i += 4) {
    const a1 = u32(fw, i + 4);
    if (u32(fw, i) === 0xC0040000 && a1 >= 0xF8008000 && a1 < 0xF8010000 && a1 !== 0xF800128C && (a1 & 3) === 0) { soft = a1; break; }
  }
  let dma = 0;
  for (let i = 0; i + 12 <= fw.length && i < 0x400000; i += 4) {
    const a2 = u32(fw, i + 8);
    if (u32(fw, i) === 0xD0300000 && u32(fw, i + 4) === 0x3210 && a2 >= 0xF8000000 && a2 < 0xF8020000) { dma = a2; break; }
  }
  return { idle, soft, dma, param: t18Param(fw) };
}
/** 1.6.8 (test47): the game's Param block in the SRAM (grow up). The literal pool of DispYobidashiIconInit holds it right
 * before the address of its debug text (as the Android T18Emu finds it); checked against its table for all 9 firmwares. */
function t18Param(fw) {
  const pat = [...'DispYobidashiIconInit() pYobi'].map((c) => c.charCodeAt(0));
  let s = -1;
  outer: for (let i = 0; i + pat.length <= fw.length; i++) { for (let k = 0; k < pat.length; k++) if (fw[i + k] !== pat[k]) continue outer; s = i; break; }
  if (s < 0) return 0;
  while (s > 0 && fw[s - 1] !== 0) s--;
  const addr = (0x20000000 + s) >>> 0;
  for (let p = 4; p + 4 <= fw.length; p += 1) if (u32(fw, p) === addr) { const v = u32(fw, p - 4); return v >= 0xF800C000 && v <= 0xF800F000 ? v : 0; }
  return 0;
}
function t18ParamSet(out, c, fw) { const pa = t18Param(fw); w32(out, c + 428, pa); w32(out, c + 432, pa === 0xF800D8B4 ? 1 : 0); }   // Sanrio: Flowertchi
function t18Cfg(rom, base = APP_OFF) {
  const c = base + 0x140;
  if (u32(rom, c) !== T18_MAGIC) return null;
  const map = [], spare = [], nspare = Math.min(u32(rom, c + 12), T18_SPARE_MAX);
  for (let i = 0; i < 128; i++) map.push(rom[c + 16 + 2 * i] | (rom[c + 17 + 2 * i] << 8));
  for (let i = 0; i < nspare; i++) spare.push(rom[c + 272 + 2 * i] | (rom[c + 273 + 2 * i] << 8));
  return { version: u32(rom, c + 4), saveOff: u32(rom, c + 8), map, spare, flags: u32(rom, c + 400) };
}
/** An installed T18Emu gives its blocks back (before another emulator or DOOM goes in). */
function freeT18(out) {
  const c = t18Cfg(out); if (!c) return;
  for (const b of c.map.concat(c.spare)) if (b !== 0xFFFF) out.fill(0xFF, b << 16, (b + 1) << 16);
  if (c.flags & T18F_HOTWIN) out.fill(0xFF, 0xFD0000, 0xFF0000);
  out.fill(0xFF, SAVE_OFF, SAVE_END);
}
/** ID page of the edition (0xD49000, Tropical/Glacier 0xD29000): the Paradise's save follows it */
/* 1.7.6 NEON_APPS: Neon Planets (ID page 0xD85000, ID 7 with its own footer): programs in the menu between the end of its
 * pictures and its ID page (up to 0xD80000), not only up to 0xD40000 */
const DOOM_LAUNCH = true, NEON_HI = true, NEON_APPS = true, NEON_ID = 0xD85000, NEON_TOP = 0xD80000;
function neonRom(rom) { if (!NEON_APPS || !rom || rom.length < NEON_ID + 0x1000 || u32(rom, NEON_ID) !== 7) return false; const k = u32(rom, NEON_ID + 0xFF8); return ((k + 7) >>> 0) === 0x99431749 && u32(rom, NEON_ID + 0xFFC) === (~k >>> 0); }
function idPageOf(rom) { if (CLEAN) return 0xFF0000; if (neonRom(rom)) return NEON_ID; const k = u32(rom, 0xD29000), v = u32(rom, 0xD49000); return (k === 5 || k === 6) ? 0xD29000 : v >= 1 && v <= 6 ? 0xD49000 : 0xD29000; }   // 1.7.3 test11: Tropical/Glacier first
/** Free 64 KB blocks for the firmware: empty, behind the character data. */
function t18Free(rom, launch) {
  const from = CLEAN ? 0x10000 : Math.max(launch ? 0x200000 : 0x830000, (assetEnd(rom) + 0xFFFF) & ~0xFFFF), list = [];   // launcher ROM (1.6.8): all room behind the setup pictures
  const areas = CLEAN ? [[from, 0xFF0000]] : launch ? [[from, neonRom(rom) ? NEON_TOP : Math.min(0xD40000, idPageOf(rom))], T18_AREAS[1]] : T18_AREAS;
  for (const [a, e] of areas) for (let o = Math.max(a, a < 0xF00000 ? from : a); o < e; o += 0x10000) if (isFF(rom, o, 0x10000)) list.push(o >>> 16);
  return list.sort((x, y) => y - x);   // from the top down: the bottom stays free for the field saves
}
/** Lowest flash offset T18Emu uses below 0xF00000 (the field saves of the menu end there); 0 = none */
function t18Low(rom) {
  const c = t18Cfg(rom); if (!c) return 0;
  const b = c.map.concat(c.spare).filter((x) => x !== 0xFFFF && x < 0xF0);
  return b.length ? Math.min(...b) << 16 : 0xD40000;
}
/**
 * Install T18Emu. rom: 16 MB Paradise image, fw: 8 MB TG18 firmware, app: t18.bin, stubTpl: launcher.
 * opts.lang 'en'. Returns { rom, blocks, spares }.
 */
function t18Patch(rom, fw, app, stubTpl, opts = {}) {
  if (!t18Detect(fw)) throw new Error('not a TG18 firmware (8 MB)');
  if (rom.length !== 0x1000000) throw new Error('the Paradise image must be 16 MB');
  // opts.extra (1.6.8): placed as an extra program (appsPlace); the program at 0x0A0000 is someone else's
  const old = opts.extra ? null : t18Cfg(rom), oldTama = !opts.extra && u32(rom, APP_OFF + 0x140) === PMXC, oldT7 = !opts.extra && u32(rom, APP_OFF + 0x140) === T7_MAGIC;
  const work = new Uint8Array(rom);
  // what an earlier emulator used becomes free again
  if (old) { for (const b of old.map) if (b !== 0xFFFF) work.fill(0xFF, b << 16, (b + 1) << 16); for (const b of old.spare) work.fill(0xFF, b << 16, (b + 1) << 16); if (old.flags & T18F_HOTWIN) work.fill(0xFF, 0xFD0000, 0xFF0000); }
  if (oldTama || oldT7) { work.fill(0xFF, GUEST_OFF, GUEST_END); if (oldTama && u32(rom, APP_OFF + 0x148) === BIG_OFF) work.fill(0xFF, BIG_OFF, BIG_END); }
  let used = []; for (let i = 0; i < 128; i++) if (!isFF(fw, i << 16, 0x10000)) used.push(i);
  let free = t18Free(work, !!opts.launch);
  const resv = RESCUE_RES && !opts.noResv && !(old && old.map.concat(old.spare).includes(RESCUE_BLK));
  if (resv) free = free.filter((b) => b !== RESCUE_BLK);
  if (free.length < used.length + T18_SPARE_MIN) throw new Error('not enough room: the firmware needs ' + (used.length + T18_SPARE_MIN) + ' blocks of 64 KB, ' + free.length + ' are free');
  // hot window: the whole MB at 0xF00000 free and still room enough without 0xFD/0xFE
  const hot = opts.hotWindow !== false && [...Array(resv ? 15 : 16).keys()].every((i) => free.includes(0xF0 + i)) && free.length - 2 >= used.length + T18_SPARE_MIN;
  if (hot) {
    const rest = free.filter((b) => b < 0xF0);
    free = (resv ? T18_HOT_SLOTS.filter((b) => b !== RESCUE_BLK) : T18_HOT_SLOTS).concat(rest);
    used = T18_HOT_GUEST.filter((g) => used.includes(g)).concat(used.filter((g) => !T18_HOT_GUEST.includes(g)));
  }
  if (opts.holes) {
    // test25: the smallest gaps first; the largest free run stays for a TamaEmu in the menu (it needs one piece)
    const nh = hot ? (resv ? T18_HOT_SLOTS.filter((b) => b !== RESCUE_BLK) : T18_HOT_SLOTS).length : 0, rest = free.slice(nh), set = new Set(rest);
    const run = (b) => { let lo = b, hi = b; while (set.has(lo - 1)) lo--; while (set.has(hi + 1)) hi++; return hi - lo + 1; };
    free = free.slice(0, nh).concat(rest.map((b) => [run(b), b]).sort((x, y) => x[0] - y[0] || y[1] - x[1]).map((x) => x[1]));
  }
  const out = opts.extra ? new Uint8Array(work) : installApp(work, app, stubTpl);
  if (opts.extra) { out.fill(0x00, APP_OFF, APP_OFF + APP_MAX); out.set(app, APP_OFF); }
  const map = new Array(128).fill(0xFFFF);
  used.forEach((g, k) => { const b = free[k]; map[g] = b; out.set(fw.subarray(g << 16, (g + 1) << 16), b << 16); });
  // spares: up to T18_SPARE_WANT, but 4 blocks (256 KB) stay free for the menu's field saves if possible
  const nsp = Math.max(T18_SPARE_MIN, Math.min(opts.spares || T18_SPARE_WANT, free.length - used.length - 4));   // test25: opts.spares (fewer when the rest does not fit)
  const spare = free.slice(used.length, used.length + nsp);
  const c = APP_OFF + 0x140;
  if (u32(out, c) !== T18_MAGIC) throw new Error('settings block missing in the program');
  const ad = t18Addrs(fw);
  w32(out, c + 4, 1); w32(out, c + 8, SAVE_OFF); w32(out, c + 12, spare.length);
  map.forEach((b, i) => { out[c + 16 + 2 * i] = b & 255; out[c + 17 + 2 * i] = b >> 8; });
  out.fill(0xFF, c + 272, c + 272 + 2 * T18_SPARE_MAX);
  spare.forEach((b, i) => { out[c + 272 + 2 * i] = b & 255; out[c + 273 + 2 * i] = b >> 8; });
  w32(out, c + 404, ad.idle); w32(out, c + 408, ad.soft); w32(out, c + 412, ad.dma); w32(out, c + 428, ad.param); w32(out, c + 432, ad.param === 0xF800D8B4 ? 1 : 0);
  w32(out, c + 416, 0); w32(out, c + 420, 0); w32(out, c + 424, 0);
  // save area: block map, clock note and session belong to this firmware
  // (the stored map sector points at the blocks: same places needed, not only the same firmware)
  const same = !!old && old.map.every((b, i) => b === map[i]) && old.spare.length === spare.length && old.spare.every((b, i) => b === spare[i]) && used.every((g) => rom.subarray(old.map[g] << 16, (old.map[g] + 1) << 16).every((v, k) => v === fw[(g << 16) + k]));
  if (!same) out.fill(0xFF, SAVE_OFF, SAVE_END);
  else out.set(rom.subarray(SAVE_OFF, SAVE_OFF + T18_SAVE_LEN), SAVE_OFF);   // (installApp cleared it)
  w32(out, c + 400, optBits(opts.opt) | (opts.lang === 'en' ? 1 : 0) | (opts.clock === false ? 0 : 2) | (opts.nosess ? NOSESS : 0) | (hot ? T18F_HOTWIN | (T18_HOT_V2 ? T18F_HOT2 : 0) : 0));
  t18PutXip(out, app);
  return { rom: out, blocks: used.length, spares: spare.length, hot };
}

/*
 * T18Emu items (1.6.8, test47): MyMeets records ("TAMAGO" files, e.g. tg18_as15003_1.txt) into the TG18 save, as the
 * Android T18Emu does it (Inhalte.kt, TamaSatz.kt; every number there was measured on the device). The save partition
 * starts at guest flash 0x5E0000 (0x220000 bytes). Areas with fixed slot size; a slot shows on the device only with
 * its record AND its counter (92 counters of 2 bits from 0x21E053: at most 3 pieces). The active room: record at
 * 0x0F0000 and the choice byte 0x21E070 = 0 (8 = built-in room). Tamapoints u16 at 0x21E020.
 */
const T18I_PART = 0x5E0000, T18I_CNT = 0x21E053, T18I_PTS = 0x21E020, T18I_WP = 0x0F0000, T18I_WPLEN = 0x4000, T18I_WPSEL = 0x21E070;
/** 1.7.6 T18_DL: games and destinations (MyMeets/WebMeets, e.g. Magic Hut): two slots of 64 KB at 0x130000 and 0x140000
 * (flash 0x710000/0x720000). The firmware lists a slot when its first word is not 0xFFFFFFFF (0x2012EABE) and shows it at
 * the end of TRAVEL TO OTHER TOWN; visiting copies it to 0x7F0000 and runs it (0x2012EC86). Measured on Fairy (ref). */
const T18_DL = true, T18I_DL = [0x130000, 0x140000], T18I_DLLEN = 0x10000;
const T18I_AREAS = [
  { key: 'food', base: 0x050000, step: 0x800, n: 22, idx0: 0, arts: ['meal', 'snack'], basic: [0, 1] },
  { key: 'item', base: 0x0A0000, step: 0x2000, n: 24, idx0: 53, arts: ['item'], basic: [0] },
  { key: 'acc', base: 0x060000, step: 0x2000, n: 16, idx0: 37, arts: ['acc'], basic: [] },
];
function be16(b, o) { return (b[o] << 8) | b[o + 1]; }
function t18iArt(z) {
  switch (z >>> 0) {
    case 0x81010101: return 'meal'; case 0x81010102: return 'snack';
    case 0x81042A01: case 0x81042A03: return 'item';
    case 0x81023400: case 0x81023500: return 'acc';
    case 0x81071F00: return 'room';
  }
  if (T18_DL && (z >>> 24) === 0x94) return ((z >>> 8) & 0xFF) === 0x5B ? 'game' : 'place';   // 1.7.6 T18_DL: downloaded games and destinations
  if ((z >>> 16) === 0x8101) return (z & 0xFF) === 1 ? 'meal' : 'snack';   // derived, not measured (Android T18Emu)
  return '';
}
function t18iPics(b, at) {
  if (b.length < at + 2) return null;
  const cnt = be16(b, at); if (cnt < 1 || cnt > 32) return null;
  const p = at + 2; if (p + 8 > b.length) return null;
  const ln = be16(b, p), w = b[p + 2], h = b[p + 3], nf = b[p + 4];
  if (!w || !h || !nf || p + 2 + ln > b.length) return null;
  const np = (w * h) >> 1, pd = p + 2 + ln - np, te = p + 8 + 2 * nf;
  if (pd < te || pd - te > 4) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const by = b[pd + (i >> 1)], n = i & 1 ? by >> 4 : by & 15;
    if (n >= nf) continue;
    const v = be16(b, p + 8 + 2 * n), bl = (v >> 11) & 31, gr = (v >> 5) & 63, rt = v & 31;   // BGR565
    if (n === 0 && bl === 0 && rt === 0 && gr === 63) continue;                               // pure green: see-through
    rgba[i * 4] = rt * 255 / 31; rgba[i * 4 + 1] = gr * 255 / 63; rgba[i * 4 + 2] = bl * 255 / 31; rgba[i * 4 + 3] = 255;
  }
  return { w, h, rgba };
}
/** A TAMAGO record: name, kind, catalogue number, price, first picture. null if it is none. */
function t18iRecord(b) {
  if (!b || b.length < 0x100 || String.fromCharCode(...b.subarray(0, 6)) !== 'TAMAGO') return null;
  let file = ''; for (let i = 0; i < 20; i++) { const c = b[52 + i]; if (!c) break; if (c >= 32 && c < 127) file += String.fromCharCode(c); }
  let name = '', unk = 0;
  for (let i = 0; i < 12; i++) { const v = be16(b, 94 + 2 * i); if (!v) break; const n = v & 0xFF;
    name += n >= 0xE0 && n <= 0xF9 ? String.fromCharCode(65 + n - 0xE0) : n >= 0xC6 && n <= 0xCF ? String.fromCharCode(48 + n - 0xC6) : n === 0x6C ? ' ' : n === 0x63 && T18_DL ? '\u2605' : (unk++, '?'); }
  name = name.trim();
  const readable = name.length > 0 && unk * 2 <= name.length;
  const z = ((be16(b, 78) << 16) | be16(b, 80)) >>> 0;
  let pic = t18iPics(b, 0x200);
  if (!pic && b.length > 0x202) pic = t18iPics(b, 0x202 + be16(b, 0x200));   // accessories: a block of its own first
  return { bytes: b, file, name: readable ? name : file, readable, art: t18iArt(z), target: z, cat: be16(b, 90), price: be16(b, 118), pic, model: file.split('_')[0].toLowerCase() };
}
/** All TAMAGO records in a file (several can be in one). */
function t18iScan(b) {
  const out = [];
  for (let a = 0; a + 0x60 <= b.length; a++) {
    if (b[a] !== 0x54 || b[a + 1] !== 0x41 || b[a + 2] !== 0x4D || b[a + 3] !== 0x41 || b[a + 4] !== 0x47 || b[a + 5] !== 0x4F || b[a + 6] !== 0) continue;
    const dl = T18_DL && b[a + 0x4E] === 0x94;
    if (b[a + 0x4E] !== 0x81 && !dl) continue;
    let len = (b[a + 0x48] << 24 | b[a + 0x49] << 16 | b[a + 0x4A] << 8 | b[a + 0x4B]) >>> 0;
    if (len < 0x60 || len > 0x1F000 || a + len > b.length) continue;
    let sum = 0; for (let i = a; i < a + len - 2; i++) sum = (sum + b[i]) & 0xFFFF;
    if (sum !== be16(b, a + len - 2)) {
      if (!dl || len > T18I_DLLEN - 2) continue;
      // games and destinations: the sum may sit behind the length (Magic Hut), or not match at all (potion); the code starts at 0xB0
      const e = be16(b, a + 0xB0); if (e < 0x200 || e >= len) continue;
      if (a + len + 2 <= b.length) len += 2;
    }
    const r = t18iRecord(b.slice(a, a + len)); if (r) { out.push(r); a += len - 1; }
  }
  return out;
}
function t18iCount(fw, idx) { const v = fw[T18I_PART + T18I_CNT + (idx >> 2)]; return (v >> ((idx & 3) * 2)) & 3; }
function t18iSetCount(fw, idx, c) { const o = T18I_PART + T18I_CNT + (idx >> 2), s = (idx & 3) * 2; fw[o] = (fw[o] & ~(3 << s)) | ((Math.max(0, Math.min(3, c)) & 3) << s); }
/** The save exists (the game has run once): the Param block at 0x21E000 is filled */
function t18iHasSave(fw) { const o = T18I_PART + 0x21E000; for (let i = 0; i < 0x60; i++) if (fw[o + i] !== 0xFF && fw[o + i] !== 0) return true; return false; }
/** Every area with its slots (a slot counts only with record and counter); the room and the Tamapoints. */
function t18Items(fw) {
  const areas = T18I_AREAS.map((A) => {
    const slots = [];
    for (let n = 0; n < A.n; n++) {
      const o = T18I_PART + A.base + n * A.step, cnt = t18iCount(fw, A.idx0 + n);
      const rec = fw[o] === 0x54 ? t18iRecord(fw.slice(o, o + A.step)) : null;
      const basic = A.basic.includes(n) && rec && rec.cat >= 10000 && rec.cat <= 14999;   // the start items: always there
      slots.push({ n, rec: rec && cnt > 0 && !basic ? rec : null, count: cnt, basic });
    }
    return { key: A.key, slots, free: slots.filter((x) => !x.rec && !x.basic).length };
  });
  if (T18_DL) {
    const slots = T18I_DL.map((b, n) => { const o = T18I_PART + b; const rec = fw[o] === 0x54 ? t18iRecord(fw.slice(o, o + T18I_DLLEN)) : null; return { n, rec, count: 0, basic: false }; });
    areas.push({ key: 'dl', slots, free: slots.filter((x) => !x.rec).length, noCount: true });
  }
  const wo = T18I_PART + T18I_WP;
  const room = fw[wo] === 0x54 && fw[T18I_PART + T18I_WPSEL] === 0 ? t18iRecord(fw.slice(wo, wo + T18I_WPLEN)) : null;
  return { areas, room, points: fw[T18I_PART + T18I_PTS] | (fw[T18I_PART + T18I_PTS + 1] << 8), save: t18iHasSave(fw) };
}
/** Put a record in: the first free slot of its area (count 1..3), a room becomes the active room. Returns { area, slot } or throws. */
function t18ItemAdd(fw, rec, count = 1) {
  if (!t18iHasSave(fw)) throw new Error('no save yet');
  if (rec.art === 'room') {
    if (rec.bytes.length > T18I_WPLEN) throw new Error('record too large');
    const o = T18I_PART + T18I_WP; fw.fill(0xFF, o, o + T18I_WPLEN); fw.set(rec.bytes, o); fw[T18I_PART + T18I_WPSEL] = 0;
    return { area: 'room', slot: 0 };
  }
  if (T18_DL && (rec.art === 'place' || rec.art === 'game')) {
    if (rec.bytes.length > T18I_DLLEN) throw new Error('record too large');
    const cat = (o) => be16(fw, o + 0x5A), at = T18I_DL.map((b) => T18I_PART + b);
    let n = at.findIndex((o) => fw[o] === 0x54 && cat(o) === rec.cat);   // the same one again: replace it
    if (n < 0) n = at.findIndex((o) => fw[o] !== 0x54 && fw[o] === 0xFF);
    if (n < 0) throw new Error('full');
    fw.fill(0xFF, at[n], at[n] + T18I_DLLEN); fw.set(rec.bytes, at[n]);
    return { area: 'dl', slot: n };
  }
  const A = T18I_AREAS.find((x) => x.arts.includes(rec.art)); if (!A) throw new Error('unknown kind');
  if (rec.bytes.length > A.step) throw new Error('record too large');
  const it = t18Items(fw).areas.find((x) => x.key === A.key);
  const s = it.slots.find((x) => !x.rec && !x.basic); if (!s) throw new Error('full');
  const o = T18I_PART + A.base + s.n * A.step; fw.fill(0xFF, o, o + A.step); fw.set(rec.bytes, o); t18iSetCount(fw, A.idx0 + s.n, count || 1);
  return { area: A.key, slot: s.n };
}
function t18ItemDel(fw, key, n) { if (T18_DL && key === 'dl') { const o = T18I_PART + T18I_DL[n]; fw.fill(0xFF, o, o + T18I_DLLEN); return; } const A = T18I_AREAS.find((x) => x.key === key); const o = T18I_PART + A.base + n * A.step; fw.fill(0xFF, o, o + A.step); t18iSetCount(fw, A.idx0 + n, 0); }
function t18ItemCount(fw, key, n, c) { const A = T18I_AREAS.find((x) => x.key === key); if (fw[T18I_PART + A.base + n * A.step] === 0x54) t18iSetCount(fw, A.idx0 + n, c); }
function t18RoomReset(fw) { const o = T18I_PART + T18I_WP; fw.fill(0xFF, o, o + T18I_WPLEN); fw[T18I_PART + T18I_WPSEL] = 8; }
function t18Points(fw, v) { v = Math.max(0, Math.min(65535, v | 0)); fw[T18I_PART + T18I_PTS] = v & 0xFF; fw[T18I_PART + T18I_PTS + 1] = v >> 8; }

/**
 * 1.6.8 (test47): changed sectors of the guest flash (items) into an installed T18Emu, the way the device keeps them:
 * a mapped block (save map "T8MP" or the settings) gets them in place; a sector of an empty block goes to its entry
 * of the sector table ("T8SS", T18_SEC_SPARE) or a new pool sector (spare block k >> 4, sector k & 15; spare blocks
 * used whole are skipped). The layout stays, only the running state (session) is dropped: the game starts from its
 * own save. Throws when there is no room.
 */
function t18RomWriteGuest(rom, fw, base = APP_OFF) {
  const c = t18Cfg(rom, base); if (!c) throw new Error('T18Emu not installed');
  const out = new Uint8Array(rom), so = c.saveOff, SROWS = 19, SOFF = so + 4 + 256 + T18_SPARE_MAX;
  const old = t18FromRom(rom, base); if (!old) throw new Error('T18Emu not complete');
  let map = c.map, used = new Array(T18_SPARE_MAX).fill(0);
  const hasMap = u32(out, so) === 0x504D3854;
  if (hasMap) { map = []; for (let i = 0; i < 128; i++) map.push(out[so + 4 + 2 * i] | (out[so + 5 + 2 * i] << 8)); for (let i = 0; i < T18_SPARE_MAX; i++) used[i] = out[so + 4 + 256 + i]; }
  const idx = new Uint8Array(128), rows = []; for (let r = 0; r < SROWS; r++) rows.push(new Uint8Array(16));
  if (hasMap && u32(out, SOFF) === 0x53533854) { for (let i = 0; i < 128; i++) idx[i] = out[SOFF + 4 + i] <= SROWS ? out[SOFF + 4 + i] : 0; for (let r = 0; r < SROWS; r++) rows[r].set(out.subarray(SOFF + 132 + 16 * r, SOFF + 148 + 16 * r)); }
  const inUse = new Set(); for (let r = 0; r < SROWS; r++) if (idx.includes(r + 1)) for (const k of rows[r]) if (k) inUse.add(k - 1);
  let tables = false;
  for (let sec = 0; sec < 0x800000; sec += 0x1000) {
    let same = true; for (let i = 0; i < 0x1000 && same; i++) if (fw[sec + i] !== old[sec + i]) same = false;
    if (same) continue;
    const b = sec >> 16, s = (sec >> 12) & 15, data = fw.subarray(sec, sec + 0x1000);
    if (map[b] !== 0xFFFF) { out.set(data, (map[b] << 16) | (s << 12)); continue; }
    let i = idx[b];
    if (!i) { let r = 0; while (r < SROWS && idx.includes(r + 1)) r++; if (r >= SROWS) throw new Error('no room for more save data'); idx[b] = i = r + 1; rows[r].fill(0); tables = true; }
    let k = rows[i - 1][s];
    if (!k) {
      let p = -1; for (let q = 0; q < Math.min(c.spare.length * 16, 254); q++) if (!used[q >> 4] && !inUse.has(q)) { p = q; break; }
      if (p < 0) throw new Error('no room for more save data');
      inUse.add(p); rows[i - 1][s] = k = p + 1; tables = true;
    }
    k--; out.set(data, (c.spare[k >> 4] << 16) | ((k & 15) << 12));
  }
  if (tables) {
    if (!hasMap) { out.fill(0xFF, so, so + 0x1000); w32(out, so, 0x504D3854); map.forEach((v, j) => { out[so + 4 + 2 * j] = v & 255; out[so + 5 + 2 * j] = v >> 8; }); for (let j = 0; j < T18_SPARE_MAX; j++) out[so + 4 + 256 + j] = used[j]; }
    w32(out, SOFF, 0x53533854); out.set(idx, SOFF + 4); for (let r = 0; r < SROWS; r++) out.set(rows[r], SOFF + 132 + 16 * r);
  }
  out.fill(0xFF, so + 0x2000, so + 0x3000);   // session header: the game starts from its own save
  return out;
}

/*
 * 1.6.8 (test47): pictures for "grow up" on the device, from the user's own files (the Studio has none). One per adult,
 * 64x64 with up to 256 colours, at 0x0E4000 behind the T18 save area ("T8PI": magic, count, then per picture: id,
 * 3 bytes 0, 256 colours RGB565, 4096 indices). The settings get its place at +436.
 */
const T18_PIC_OFF = 0xE4000, T18_PIC_END = 0xF0000, T18_PIC_SZ = 4 + 512 + 4096;
const T18_ADULTS = [[16, 'Mametchi'], [17, 'Kuchipatchi'], [20, 'Kikitchi'], [25, 'Kuromametchi'], [24, 'Gozarutchi'], [19, 'Lovelitchi'],
  [23, 'Nijifuwatchi'], [35, 'Pompomtchi'], [18, 'Memetchi'], [22, 'Watawatatchi'], [21, 'Flowertchi']];
function t18AdultFind(name) {
  const n = name.toLowerCase().replace(/\.[a-z]+$/, '').replace(/[^a-z0-9]/g, '');
  if (/^\d+$/.test(n)) { const id = +n; return T18_ADULTS.some((a) => a[0] === id) ? id : -1; }
  for (const [id, nm] of T18_ADULTS) if (n.includes(nm.toLowerCase())) return id;
  return -1;
}
/** an image { w, h, rgba } (any size) to 64x64, palette of up to 256 RGB565 colours */
function t18PicMake(img) {
  const px = new Uint16Array(64 * 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const x0 = Math.floor(x * img.w / 64), x1 = Math.max(x0 + 1, Math.floor((x + 1) * img.w / 64)), y0 = Math.floor(y * img.h / 64), y1 = Math.max(y0 + 1, Math.floor((y + 1) * img.h / 64));
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const o = (yy * img.w + xx) * 4; r += img.rgba[o]; g += img.rgba[o + 1]; b += img.rgba[o + 2]; n++; }
    r /= n; g /= n; b /= n;
    px[y * 64 + x] = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
  }
  const reduce = [(v) => v, (v) => v & 0xF79E, (v) => v & 0xE71C, (v) => v & 0xC618];
  for (const f of reduce) {
    const pal = new Map(); let ok = true;
    for (const v of px) { const c = f(v); if (!pal.has(c)) { if (pal.size === 256) { ok = false; break; } pal.set(c, pal.size); } }
    if (!ok) continue;
    const out = new Uint8Array(T18_PIC_SZ - 4);
    for (const [c, i] of pal) { out[2 * i] = c & 255; out[2 * i + 1] = c >> 8; }
    for (let i = 0; i < 4096; i++) out[512 + i] = pal.get(f(px[i]));
    return out;
  }
  throw new Error('too many colours');
}
/** pictures (Map id -> 4608 bytes from t18PicMake) into the ROM of an installed T18Emu (main program) */
function t18PicsWrite(rom, pics) {
  const c = APP_OFF + 0x140; if (u32(rom, c) !== T18_MAGIC) return rom;
  const out = new Uint8Array(rom); out.fill(0xFF, T18_PIC_OFF, T18_PIC_END);
  const sanrio = (u32(rom, c + 432) & 1) !== 0, ids = T18_ADULTS.map((a) => a[0]).filter((id) => pics.has(id) && id !== (sanrio ? 35 : 21)).slice(0, 10);
  if (!ids.length) { w32(out, c + 436, 0); return out; }
  w32(out, T18_PIC_OFF, 0x49503854); w32(out, T18_PIC_OFF + 4, ids.length);
  ids.forEach((id, k) => { const o = T18_PIC_OFF + 16 + k * T18_PIC_SZ; out.fill(0, o, o + 4); out[o] = id; out.set(pics.get(id), o + 4); });
  w32(out, c + 436, T18_PIC_OFF);
  return out;
}
function t18PicsRead(rom) {
  const m = new Map(); if (u32(rom, APP_OFF + 0x140) !== T18_MAGIC || u32(rom, T18_PIC_OFF) !== 0x49503854) return m;
  const n = Math.min(u32(rom, T18_PIC_OFF + 4), 10);
  for (let k = 0; k < n; k++) { const o = T18_PIC_OFF + 16 + k * T18_PIC_SZ; m.set(rom[o], rom.slice(o + 4, o + T18_PIC_SZ)); }
  return m;
}
/** for showing: RGBA of a stored picture */
function t18PicRgba(p) {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < 4096; i++) { const k = p[512 + i], v = p[2 * k] | (p[2 * k + 1] << 8); rgba[4 * i] = (v >> 11) * 255 / 31; rgba[4 * i + 1] = ((v >> 5) & 63) * 255 / 63; rgba[4 * i + 2] = (v & 31) * 255 / 31; rgba[4 * i + 3] = 255; }
  return { w: 64, h: 64, rgba };
}
/** The flash part of the program at T18_XIP_OFF */
function t18PutXip(out, app) {
  if (!t18XipOk(app)) throw new Error('T18Emu program incomplete (flash part missing)');
  out.fill(0xFF, T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX);
  out.set(app.xip, T18_XIP_OFF);
  if (u32(out, APP_OFF + 0x140) === T18_MAGIC && (u32(out, APP_OFF + 0x140 + 400) & T18F_HOTWIN)) {
    out.fill(0xFF, 0xFD0000, 0xFF0000);
    out.set(app.xip, T18_XIP_HOT);
  }
}
/** Newer T18 program into a ROM that already has T18Emu: settings (block map) stay. null if nothing to do.
 * Before 1.5.1 the clock switch did not exist: it is switched on then. */
function t18Upgrade(rom, app, stubTpl) {
  if (u32(rom, APP_OFF + 0x140) !== T18_MAGIC) return null;
  // 1.6.6: a ROM without the hot window gets it when there is room. The firmware comes from the ROM as the
  // device last saw it (the block map in the save area holds the blocks the firmware wrote), so the pet stays;
  // only the running session starts anew.
  // test10: a hot window with the first block list gets the new one (same way, the pet stays)
  const fl0 = u32(rom, APP_OFF + 0x140 + 400);
  if (stubTpl && (!(fl0 & T18F_HOTWIN) || (T18_HOT_V2 && !(fl0 & T18F_HOT2)))) {
    const fw = t18FromRom(rom);
    if (fw) {
      const fl = u32(rom, APP_OFF + 0x140 + 400);
      try { const r = t18Patch(rom, fw, app, stubTpl, { lang: fl & 1 ? 'en' : 'de', clock: (fl & 2) !== 0 }); if (r.hot) return r.rom; } catch (e) { /* stays as it is */ }
    }
  }
  const a = new Uint8Array(app);
  if (u32(a, 0x140) !== T18_MAGIC) return null;
  a.set(rom.subarray(APP_OFF + 0x140, APP_OFF + 0x140 + 428), 0x140);
  { const fw = t18FromRom(rom); if (fw) t18ParamSet(a, 0x140, fw); }   // test47: the Param block (grow up)
  const hotw = (u32(rom, APP_OFF + 0x140 + 400) & T18F_HOTWIN) !== 0;
  const xipSame = t18XipOk(app) && rom.subarray(T18_XIP_OFF, T18_XIP_OFF + app.xip.length).every((v, i) => v === app.xip[i])
    && (!hotw || rom.subarray(T18_XIP_HOT, T18_XIP_HOT + app.xip.length).every((v, i) => v === app.xip[i]));
  if (!xipSame) a[0x140 + 400] |= 2;
  let same = xipSame;
  for (let i = 0; i < APP_MAX && same; i++) if ((i < 0x13C || i > 0x13F) && rom[APP_OFF + i] !== (i < a.length ? a[i] : 0)) same = false;   // test24: 0x13C the way back (Studio)
  if (same) return null;
  const out = new Uint8Array(rom);
  out.fill(0x00, APP_OFF, APP_OFF + APP_MAX);
  out.set(a, APP_OFF);
  t18PutXip(out, app);
  return out;
}
/** The TG18 firmware as the ROM holds it: the block map of the save area (blocks the firmware wrote)
 * or the one of the settings. null if it is not complete. */
function t18FromRom(rom, base = APP_OFF) {
  const c = t18Cfg(rom, base); if (!c) return null;
  let map = c.map;
  const so = c.saveOff;
  if (so + 0x1000 <= rom.length && u32(rom, so) === 0x504D3854) { map = []; for (let i = 0; i < 128; i++) map.push(rom[so + 4 + 2 * i] | (rom[so + 5 + 2 * i] << 8)); }
  const fw = new Uint8Array(0x800000).fill(0xFF);
  map.forEach((b, g) => { if (b !== 0xFFFF && b < 0x100) fw.set(rom.subarray(b << 16, (b + 1) << 16), g << 16); });
  // test45 (T18_SEC_SPARE): single 4 KB sectors of empty guest blocks from the spare blocks ("T8SS" behind the map)
  const o = so + 4 + 256 + T18_SPARE_MAX;
  if (map !== c.map && o + 132 + 16 * 19 <= rom.length && u32(rom, o) === 0x53533854) {
    for (let g = 0; g < 128; g++) {
      const i = rom[o + 4 + g]; if (!i || i > 19 || map[g] !== 0xFFFF) continue;
      for (let sct = 0; sct < 16; sct++) {
        let k = rom[o + 132 + 16 * (i - 1) + sct]; if (!k) continue; k--;
        const b = c.spare[k >> 4]; if (b === undefined || b === 0xFFFF) continue;
        const p = (b << 16) | ((k & 15) << 12); fw.set(rom.subarray(p, p + 0x1000), (g << 16) | (sct << 12));
      }
    }
  }
  return t18Detect(fw) ? fw : null;
}
/*
 * More programs (1.6.0): besides the program at 0x0A0000 (started by A+C or by the menu) the menu can
 * start more programs, each a full 64 KB PRAM image somewhere in the flash (started through the stub
 * entry at +0x0C). For now: T7Emu with its own ROM (Tama-Go or Friends), no figures. Placed from the
 * top of the emulator area (0xD40000) down, each in its own block: image (64 KB), save (24 KB), ROM.
 * The menu lists them (settings block version 5, see feld.js).
 */
const APPX_MAX = 12, T7X_SAVE = 0x6000;   // 1.6.8: 12 (menu version 8)
function t7XName(rom) { return t7Kind(rom) === 'friends' ? 'FRIENDS' : 'TAMA-GO'; }
/** Reserved by the program at 0x0A0000 although empty (spares): [from, to) ranges. */
function appReserved(rom) {
  const r = [], m = u32(rom, APP_OFF + 0x140);
  if (m === T18_MAGIC) { const c = t18Cfg(rom); for (const b of c.map.concat(c.spare)) if (b !== 0xFFFF) r.push([b << 16, (b + 1) << 16]); if (c.flags & T18F_HOTWIN) r.push([0xFD0000, 0xFF0000]); }
  if (m === PMXC && u32(rom, APP_OFF + 0x144) >= 3) { const g = u32(rom, APP_OFF + 0x148); r.push([g, Math.max(g, u32(rom, APP_OFF + 0x140 + 152))]); const f = farOf(rom, APP_OFF); if (f.farK) r.push([f.farOff, f.farEnd]); }
  // 1.6.8: the save areas behind the program (empty until used)
  if (m === PMXC) r.push([SAVE_OFF, SAVE_END]);
  if (m === T7_MAGIC) r.push([SAVE_OFF, SAVE_OFF + 0x6000]);
  if (m === V1_MAGIC) r.push([SAVE_OFF, SAVE_OFF + 0x2000]);
  if (m === T18_MAGIC) r.push([SAVE_OFF, SAVE_OFF + T18_SAVE_LEN], [T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX], [T18_PIC_OFF, T18_PIC_END]);
  return r;
}
/*
 * 1.6.8: besides T7Emu the extra programs can be TamaEmu (a colour Tama firmware) and T18Emu (one only, its
 * flash part has a fixed place at T18_XIP_OFF). An extra is { rom } (T7), { kind: 'tama', guest, dev } or
 * { kind: 't18', fw }. Each brings its own 64 KB image (settings block inside) and its own save area:
 *   T7Emu:   image, save (64 KB, 24 KB used), ROM                      (one piece, as before)
 *   TamaEmu: packed firmware with room for spare pages (256 KB aligned, it is the base of the cached
 *            window), then image and run state (320 KB, like 0x0C0000..0x110000)
 *   T18Emu:  firmware blocks anywhere (block map), image, save (T18_SAVE_LEN)
 */
const TX_STATE = 0x50000, TX_SPARE = 0x90000, T18X_SAVE = (T18_SAVE_LEN + 0xFFFF) & ~0xFFFF;
const TX_NAMES = { pc: 'PLUS COLOR', idl: 'ID L', ps: 'PS', '4u': '4U+', '4u-plain': '4U' };
/* GUEST_SPARSE: the room for spare pages grows by the firmware's own pages (the pool for the guest's writes stays as it
 * was, 64 pages at most) */
function txSpare(pk, txs) { const t = txs || TX_SPARE, np = pk.pages.length; return np ? Math.max(t, Math.min(t + (np << 13), 0x84000)) : t; }
function extraKind(x) { return x.kind || (v1Detect(x.rom) ? 'v1' : 't7'); }
/* DOOM_FREE: room of DOOM in the menu: program with its part and save (64 KB aligned), WAD with the level data behind */
function doomParts(x, xipLen) {
  const page = (n) => (n + 0xFFF) & ~0xFFF, blk = (n) => (n + 0xFFFF) & ~0xFFFF;
  const n = x.mcu ? x.mcu.length : (x.size || 0x300000);
  return { prog: blk(0x10000 + page(xipLen || 0x3A000) + DOOM_SAVE + (DOOM_CMAP ? 0x3000 : 0)), wad: blk(page(4 + n) + doomRegion(x)) };
}
/* 1.6.8: iD L versions by their reset vector (all run as iD L): Japanese 1.0, English, 15th anniversary, Princess Spacy */
const IDL_NAMES = { 0x024CA8FE: 'ID L JP', 0x024CA942: 'ID L JP', 0x024CAA72: 'ID L', 0x024BD18A: 'ID L 15TH', 0x024C14F6: 'ID L SPACY' };
function tamaName(guest, dev) {
  if (dev === 'idl' && guest && guest.length >= 0x400004) { const n = IDL_NAMES[u32(guest, 0x400000)]; if (n) return n; }
  if (dev === 'pc' && idFirmware(guest)) return 'ID';   // 1.7.4 test2
  if (dev === 'pc' && hexaFirmware(guest)) return 'HEXAGONTCHI';   // test34
  return TX_NAMES[dev] || 'TAMAEMU';
}
function extraName(x) { const k = extraKind(x); return k === 'doom' ? (x.title ? x.title : x.ep && x.ep !== 'all' ? 'DOOM E' + x.ep : x.d2 ? 'DOOM II' : x.name && /^[A-Z0-9 .'!-]{1,16}$/.test(x.name) ? x.name : 'DOOM') : k === 'tama' ? tamaName(x.guest, x.dev) : k === 't18' ? 'TAMA MEETS' : k === 'v1' ? v1Name(x.rom) : k === 'gb' ? gbTitle(x.rom) : k === 'sms' ? (x.title || 'MASTER SYSTEM') : k === 'pm' ? (x.title || 'POKEMON MINI') : k === 'ab' ? (x.title || 'ARDUBOY') : k === 'wolf' ? (wolfSod(x.pack) ? 'SPEAR OF DESTINY' : 'WOLFENSTEIN 3D') : t7XName(x.rom); }
/** Rough flash use of an extra (for the overview) */
const SIZE_CACHE = true, sizeCache = new WeakMap();
function extraSize(x, txs) {
  const k = extraKind(x);
  if (k === 'tama') {
    // 1.7.2 SIZE_CACHE: packing takes up to half a second; the firmware arrays are new ones whenever they change
    const ck = (txs || 0) + ':' + x.dev + (x.pack ? ':z' : ''), hit = SIZE_CACHE && sizeCache.get(x.guest); if (hit && hit[ck] !== undefined) return hit[ck];
    // TAMA_RAW (test18): the size as it goes in when there is room (unpacked)
    let n = 0; try { const pk = packGuest(x.guest, x.dev, { sparse: true, lz: GUEST_LZ && (PACK_OPT ? !!x.pack || (!PACK_ASK && tamaNeedsLz(x.guest, x.dev, MENU_ROOM ? MENU_ROOM_LEN : undefined)) : !TAMA_RAW), room: MENU_ROOM ? MENU_ROOM_LEN : undefined }); n = ((pk.blob.length + txSpare(pk, txs) + 0xFFFF) & ~0xFFFF) + 0x10000 + TX_STATE; } catch (e) { n = 0; }
    if (SIZE_CACHE && x.guest) { const m = hit || {}; m[ck] = n; sizeCache.set(x.guest, m); }
    return n;
  }
  if (k === 'v1') return v3Detect(x.rom) ? 0x92000 : 0x12000 + x.rom.length;
  if (k === 'gb') return ((gbStore(x.rom).rom.length + 0xFFFF) & ~0xFFFF) + 0x10000 + gbSaveLen(gbIsColor(x.rom));
  if (k === 'sms') return ((x.rom.length + 0xFFFF) & ~0xFFFF) + 0x20000;
  if (k === 'pm') return ((x.rom.length + 0xFFFF) & ~0xFFFF) + 0x10000 + PM_SAVE;
  if (k === 'ab') return 0x20000;
  if (k === 'wolf') return ((x.pack.length + 0xFFFF) & ~0xFFFF) + 0x30000;
  if (k === 'doom') { const p = doomParts(x); return p.prog + p.wad; }
  if (k === 't18') { let n = 0; for (let i = 0; i < 128; i++) if (!isFF(x.fw, i << 16, 0x10000)) n++; return (n + T18_SPARE_WANT) * 0x10000 + 0x10000 + T18X_SAVE; }
  return 0x20000 + ((x.rom.length + 0xFFFF) & ~0xFFFF) + (x.figs || []).reduce((n, f) => n + ((f.data.length + 0xFFF) & ~0xFFF), 0);
}
/**
 * Put the extra programs into rom. app: t7.bin, or { t7, tama, t18 } (the embedded programs).
 * opts: lang, clock, launch (launcher ROM: anywhere free behind the setup pictures), keep: more [from, to)
 * ranges that must stay free (DOOM's data area). Returns { rom, list: [{ src, name, off }], low }.
 */
/* 1.6.10 test3 APPS_PACK: start device: the biggest programs first, each into the highest gap that fits (before: one
 * after the other below the lowest one, gaps above stayed empty); Game Boy and Master System games apart from their
 * program. The list keeps its order. */
const APPS_PACK = true;
/* test13: the rescue block (0xFF0000) is kept free only when everything fits without it */
/* test15: no longer only when it fits: the block is the write protection, the Studio does not write without it */
/* 1.7.3 test18 TAMA_RAW, test20 PACK_OPT: a TamaEmu goes in unpacked unless its option "pack" (x.pack) is on (Bernd: iD L
 * slow in the restaurant, its pictures sat in packed 1 KB parts that the device unpacks on every read). When the
 * programs do not fit, the error says whether packing a TamaEmu could help (e.packHint). */
const TAMA_RAW = true, PACK_OPT = true, DOOM_TOP = true;
function appsPlace(rom, extras, app, opts = {}) {
  CLEAN = !!opts.clean;
  try {
    try { return appsPlace0(rom, extras, app, opts); }
    catch (e) {   // 1.7.3 test21 DOOM_TOP: the WADs from the top down, one after the other (the 4 MB rule can split the room)
      if (!(DOOM_TOP && e && e.room && opts.clean && !opts.doomTop && extras.filter((x) => extraKind(x) === 'doom').length > 1)) throw e;
      try { return appsPlace0(rom, extras, app, Object.assign({}, opts, { doomTop: true })); } catch (e2) { throw e; }
    }
  }
  catch (e) { if (e && e.room && extras.some((x) => extraKind(x) === 'tama' && !x.pack)) e.packHint = true; throw e; }
  finally { CLEAN = false; }
}
function appsPlace0(rom, extras, app, opts = {}) {
  const apps = app instanceof Uint8Array ? { t7: app } : app;
  const out = new Uint8Array(rom), list = [], res = appReserved(out).concat(opts.keep || []);
  if (extras.length > APPX_MAX) throw new Error('at most ' + APPX_MAX + ' more programs');
  let top = GUEST_END;
  // launcher ROM (1.6.8): anywhere free between the setup pictures and 0xD40000, from the top down
  const floor = opts.clean ? 0x10000 : opts.launch ? Math.max(0x200000, (assetEnd(out) + 0xFFFF) & ~0xFFFF) : GUEST_OFF;
  const neon = !opts.clean && neonRom(out);
  const ceil = opts.clean ? 0xFF0000 : neon ? NEON_TOP : opts.launch ? Math.min(GUEST_END, idPageOf(out)) : GUEST_END;   // never into the Paradise's save (Tropical/Glacier: from 0xD29000)
  if (opts.launch || neon) top = ceil;
  const fits = (at, size) => at >= floor && at + size <= ceil && isFF(out, at, size) && !res.some(([a, b]) => a < at + size && b > at);
  const find = (size, align) => { let at = ((APPS_PACK && opts.launch ? ceil : top) - size) & ~(align - 1); if (opts.launch || (NEON_HI && neon) || align > 0x10000) while (at >= floor && !fits(at, size)) at -= align; return fits(at, size) ? at : -1; };
  // start device (1.6.8): the Paradise never writes behind its save (0xF00000..0xFFFFFF); without T18Emu (it takes that
  // MB itself) programs that fit go there first
  // NEON_HI: Neon Planets has no field saves, the MB behind its save is free for programs also without a start device
  const hiOk = (!!opts.launch || (NEON_HI && neon)) && !opts.clean && !extras.some((x) => extraKind(x) === 't18') && u32(out, APP_OFF + 0x140) !== T18_MAGIC;
  const hiEnd = RESCUE_RES && !opts.noResv ? RESCUE_BLK << 16 : 0x1000000;   // test13: the rescue start's block stays free
  const fitsHi = (at, size) => at >= 0xF00000 && at + size <= hiEnd && isFF(out, at, size) && !res.some(([a, b]) => a < at + size && b > at);
  const findHi = (size, align) => { if (!hiOk) return -1; let at = (hiEnd - size) & ~(align - 1); while (at >= 0xF00000 && !fitsHi(at, size)) at -= align; return fitsHi(at, size) ? at : -1; };
  const place = (size, align) => { const h = findHi(size, align); return h >= 0 ? { at: h, hi: true } : { at: find(size, align), hi: false }; };
  // 1.6.8: no room: how much is missing for this program and the ones after it (not just the name of the one that hit it)
  const freeKB = () => { let n = 0; for (let a = floor; a + 0x10000 <= ceil; a += 0x10000) if (fits(a, 0x10000)) n++; if (hiOk) for (let a = 0xF00000; a < hiEnd; a += 0x10000) if (fitsHi(a, 0x10000)) n++; return n * 64; };
  const noRoom = (i) => {
    let need = opts.dlApp ? 0x10000 : 0; for (let j = 0; j < extras.length; j++) if (left.has(j) && !kept.has(extras[j])) need += extraSize(extras[j], opts.txSpare) - ((typeof dLinks !== 'undefined' && dLinks.get(extras[j])) ? dLinks.get(extras[j]).saved : 0);
    const short = Math.ceil((need / 1024 - freeKB()) / 64) * 64, miss = Math.max(64, short);
    // 1.7.3 test13: frag: the room adds up, but not in pieces big enough (DOOM episodes need up to 8 MB in one window)
    return Object.assign(new Error('no room: about ' + miss + ' KB missing'), { room: true, missing: miss, frag: short <= 0 });
  };
  // test2: an installed T18Emu (keepOff) stays where it is: its save grows while it runs, so placing it anew may no
  // longer fit. Its blocks are taken first; the program, its settings and the items are renewed in place below.
  const kept = new Set();
  for (const x of extras) {
    if (extraKind(x) !== 't18' || x.keepOff === undefined || !t18XipOk(apps.t18)) continue;
    const c = t18Cfg(out, x.keepOff); if (!c) continue;
    kept.add(x);
    for (const b of c.map.concat(c.spare)) if (b !== 0xFFFF) res.push([b << 16, (b + 1) << 16]);
    res.push([T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX]); if (c.flags & T18F_HOTWIN) res.push([0xFD0000, 0xFF0000]);
    res.push([x.keepOff, x.keepOff + 0x10000], [c.saveOff, c.saveOff + T18X_SAVE]);
  }
  const pack = APPS_PACK && !!opts.launch;
  const order = extras.map((x, i) => i);
  if (pack) order.sort((a, b) => (kept.has(extras[b]) - kept.has(extras[a])) || (extraSize(extras[b]) - extraSize(extras[a])) || (a - b));
  // DOOM_LINK: linked DOOM entries after the entries they point into
  const dLinks = DOOM_LINK && opts.clean ? doomLinks(extras) : new Map(), wadAt = new Map();
  if (dLinks.size) { const late = order.filter((i) => dLinks.has(extras[i])); order.splice(0, order.length, ...order.filter((i) => !dLinks.has(extras[i])), ...late); }
  const left = new Set(order);
  for (const xi of order) {
    const x = extras[xi];
    const k = extraKind(x), name = k === 'wolf' && wolfSod(x.pack) ? 'WOLF3D SPEAR' : extraName(x);   // 1.6.11 test2: 12 characters in the menu
    // 1.6.8: clock and NFC per program (x.clock / x.nfc), otherwise the common setting
    // 1.7.3 test7: opts.noClock (clean ROM, clock not set at the start): no program takes the Paradise's clock; x.sess false:
    // no session on leaving (flags bit 12, SESS_FLAG in the programs)
    const clk = !opts.noClock && (x.clock !== undefined ? x.clock !== false : opts.clock !== false), nfc = x.nfc !== undefined ? x.nfc !== false : opts.nfc !== false;
    const flags = (opts.lang === 'en' ? 1 : 0) | (clk ? 2 : 0) | (nfc ? 0 : 4) | optBits(x.opt) | (x.sess === false ? NOSESS : 0) | (k === 'tama' && strapFirmware(x.guest) ? ID_STRAP : 0);
    if (k !== 't7' && k !== 'v1' && k !== 'gb' && k !== 'sms' && k !== 'pm' && k !== 'ab' && k !== 'wolf' && !opts.launch) throw new Error(name + ': only in a start device');
    if (k === 't7') {
      if (!t7Detect(x.rom)) throw new Error('not a V7 ROM');
      if (!apps.t7) throw new Error('T7Emu missing');
      // 1.6.8: figures for the further T7Emus as well (behind the ROM, 4 KB aligned)
      const figs = t7Kind(x.rom) === 'friends' ? [] : (x.figs || []).slice(0, T7_FIG_MAX).map((f) => ({ d: t7Trim(f.data), name: t7FigName(f.name) }));
      let figLen = 0; for (const f of figs) figLen += (f.d.length + 0xFFF) & ~0xFFF;
      const size = 0x20000 + ((x.rom.length + 0xFFF) & ~0xFFF) + figLen;
      const pl = place((size + 0xFFFF) & ~0xFFFF, 0x10000), at = pl.at;
      if (at < 0) throw noRoom(xi);
      const a = new Uint8Array(0x10000); a.set(apps.t7);
      const c = 0x140;
      if (u32(a, c) !== T7_MAGIC) throw new Error('settings block missing in the program');
      w32(a, c + 4, 1); w32(a, c + 8, at + 0x20000); w32(a, c + 12, x.rom.length); w32(a, c + 16, at + 0x10000); w32(a, c + 20, figs.length);
      a.fill(0, c + 24, c + 24 + T7_FIG_MAX * 24);
      out.set(x.rom, at + 0x20000);
      let fo = at + 0x20000 + ((x.rom.length + 0xFFF) & ~0xFFF);
      figs.forEach((f, i) => { const o = c + 24 + i * 24; out.set(f.d, fo); w32(a, o, fo); w32(a, o + 4, f.d.length); for (let q = 0; q < f.name.length && q < 15; q++) a[o + 8 + q] = f.name.charCodeAt(q); fo += (f.d.length + 0xFFF) & ~0xFFF; });
      w32(a, c + 24 + T7_FIG_MAX * 24, flags);
      out.set(a, at);
      t7XWrite(out, at + 0x10000, apps.t7);
      list.push({ src: xip(at), name, off: at });
      res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at);
    } else if (k === 'gb') {
      // 1.6.9 test36 GBEmu: the ROM first (64 KB aligned, the base of the cached window), then program, settings, cartridge RAM
      const color = gbIsColor(x.rom), gb = color ? (apps.gbc || gbcEmbedded()) : (apps.gb || gbEmbedded()); if (!gb) throw new Error(color ? 'GBCEmu missing' : 'GBEmu missing');
      const tr = gbStore(x.rom), ra = (tr.rom.length + 0xFFFF) & ~0xFFFF, sl = gbSaveLen(color), size = ra + 0x10000 + sl;
      let pl, at, po;
      if (pack) {   // test3: the game and the program (with its save) each where there is room
        pl = place(ra, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi);
        res.push([at, at + ra]); if (!pl.hi) top = Math.min(top, at);
        const p2 = place(0x10000 + sl, 0x10000); po = p2.at; if (po < 0) throw noRoom(xi);
        res.push([po, po + 0x10000 + sl]); if (!p2.hi) top = Math.min(top, po);
      } else { pl = place(size, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi); po = at + ra; }
      const a = new Uint8Array(0x10000); a.set(gb);
      const c = 0x140;
      if (u32(a, c) !== GB_MAGIC) throw new Error('settings block missing in the program');
      gbCfgWrite(a, c, x, at, po + 0x10000, flags, tr);
      out.set(tr.rom, at);
      out.set(a, po);
      if (x.save && x.save.length) { const sv = new Uint8Array(sl).fill(0xFF); sv.set(x.save.subarray(0, sl)); out.set(sv, po + 0x10000); }
      else out.fill(0xFF, po + 0x10000, po + 0x10000 + sl);
      list.push({ src: xip(po), name, off: po });
      if (!pack) { res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at); }
    } else if (k === 'sms') {
      // 1.6.10 test2 SMSEmu: as GBEmu (the ROM first, 64 KB aligned, then program, settings, cartridge RAM)
      const sm = apps.sms || smsEmbedded(); if (!sm) throw new Error('SMSEmu missing');
      const ra = (x.rom.length + 0xFFFF) & ~0xFFFF, size = ra + 0x20000;
      let pl, at, po;
      if (pack) {   // test3: the game and the program (with its save) each where there is room
        pl = place(ra, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi);
        res.push([at, at + ra]); if (!pl.hi) top = Math.min(top, at);
        const p2 = place(0x20000, 0x10000); po = p2.at; if (po < 0) throw noRoom(xi);
        res.push([po, po + 0x20000]); if (!p2.hi) top = Math.min(top, po);
      } else { pl = place(size, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi); po = at + ra; }
      const a = new Uint8Array(0x10000); a.set(sm);
      const c = 0x140;
      if (u32(a, c) !== SMS_MAGIC) throw new Error('settings block missing in the program');
      smsCfgWrite(a, c, x, at, po + 0x10000, flags);
      out.set(x.rom, at);
      out.set(a, po);
      if (x.save && x.save.length) { const sv = new Uint8Array(0x10000).fill(0xFF); sv.set(x.save.subarray(0, 0x10000)); out.set(sv, po + 0x10000); }
      else out.fill(0xFF, po + 0x10000, po + 0x20000);
      list.push({ src: xip(po), name, off: po });
      if (!pack) { res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at); }
    } else if (k === 'pm') {
      // 1.7.3 PokeMiniEmu: as SMSEmu (the game first, 64 KB aligned: the base of the cached window; then program and save)
      const pm = apps.pm || pmEmbedded(); if (!pm) throw new Error('PokeMiniEmu missing');
      const ra = (x.rom.length + 0xFFFF) & ~0xFFFF, size = ra + 0x10000 + PM_SAVE;
      let pl, at, po;
      if (pack) {
        pl = place(ra, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi);
        res.push([at, at + ra]); if (!pl.hi) top = Math.min(top, at);
        const p2 = place(0x10000 + PM_SAVE, 0x10000); po = p2.at; if (po < 0) throw noRoom(xi);
        res.push([po, po + 0x10000 + PM_SAVE]); if (!p2.hi) top = Math.min(top, po);
      } else { pl = place(size, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi); po = at + ra; }
      const a = new Uint8Array(0x10000); a.set(pm);
      const c = 0x140;
      if (u32(a, c) !== PM_MAGIC) throw new Error('settings block missing in the program');
      pmCfgWrite(a, c, x, at, po + 0x10000, flags);
      out.set(x.rom, at);
      out.set(a, po);
      const sv = new Uint8Array(PM_SAVE).fill(0xFF);
      if (x.save && x.save.length) sv.set(x.save.subarray(0, PM_BIOS_AT));
      if (x.bios && pmBiosDetect(x.bios)) sv.set(x.bios, PM_BIOS_AT);
      out.set(sv, po + 0x10000);
      list.push({ src: xip(po), name, off: po });
      if (!pack) { res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at); }
    } else if (k === 'ab') {
      // 1.7.3 ArduboyEmu: the game with its save in one 64 KB block (the base of the cached window), the program apart
      const ab = apps.ab || abEmbedded(); if (!ab) throw new Error('ArduboyEmu missing');
      if (!x.rom || x.rom.length > AB_MAX) throw new Error(name + ': too big');
      let pl, at, po;
      if (pack) {
        pl = place(0x10000, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi);
        res.push([at, at + 0x10000]); if (!pl.hi) top = Math.min(top, at);
        const p2 = place(0x10000, 0x10000); po = p2.at; if (po < 0) throw noRoom(xi);
        res.push([po, po + 0x10000]); if (!p2.hi) top = Math.min(top, po);
      } else { pl = place(0x20000, 0x10000); at = pl.at; if (at < 0) throw noRoom(xi); po = at + 0x10000; }
      const a = new Uint8Array(0x10000); a.set(ab);
      const c = 0x140;
      if (u32(a, c) !== AB_MAGIC) throw new Error('settings block missing in the program');
      abCfgWrite(a, c, x, at, at + AB_SAVE_AT, flags);
      out.fill(0xFF, at, at + 0x10000);
      out.set(x.rom, at);
      out.set(a, po);
      const sv = new Uint8Array(AB_SAVE).fill(0xFF);
      if (x.save && x.save.length) sv.set(x.save.subarray(0, AB_SAVE));
      out.set(sv, at + AB_SAVE_AT);
      list.push({ src: xip(po), name, off: po });
      if (!pack) { res.push([at, at + 0x20000]); if (!pl.hi) top = Math.min(top, at); }
    } else if (k === 'doom') {
      // 1.7.2 test3 DOOM_FREE: anywhere. The program part runs at XIP 0x100A0000 (the window follows it: code at 0x0A0000 or
      // above), the packed flash pointers reach two 4 MB windows (WAD and level data inside 8 MB from a 4 MB boundary)
      // 1.7.6 DOOM_LAUNCH: also in a start device whose firmware leaves no room at 0x0A0000 (Tropical/Glacier, Neon Planets)
      if (!opts.clean && !(DOOM_LAUNCH && opts.launch)) throw new Error('DOOM goes into the menu only without the Paradise');
      const dm = apps.doom; if (!dm || !dm.app || !dm.xip) throw new Error('DOOM program missing');
      if (!x.mcu) throw new Error('DOOM: WAD not converted');
      const lk = dLinks.get(x), xm = lk ? Object.assign({}, x, { mcu: lk.mcu }) : x;   // DOOM_LINK
      if (dm.app.length > 0x10000) throw new Error('DOOM program too big');
      const parts = doomParts(xm, dm.xip.length), page = (n) => (n + 0xFFF) & ~0xFFF;
      // 1.7.3 test12 (several episodes): the WAD first, at a 4 MB boundary or ending on one where possible (the 8 MB
      // window then wastes nothing between two WADs), else top down as before; then the program part anywhere
      // test13: the level data (DOOM_REGION) may also lie apart from the WAD, anywhere in the same 8 MB window (the clean
      // ROM keeps 0xEFD000..0xF00000: a big episode then fits below it, its level data above it)
      const wadOnly = DOOM_PKREG ? page(4 + xm.mcu.length) : (page(4 + xm.mcu.length) + 0xFFFF) & ~0xFFFF;   // test15: the WAD on a 4 KB page (DOOM II only just fits)
      let w = -1, rg = -1;
      const RG = doomRegion(x);
      const tryW = (a) => {
        if (a < floor || !fits(a, wadOnly)) return false;
        const B = a & ~0x3FFFFF; if (!DOOM_PKREG && a + wadOnly > B + 0x800000) return false;
        if (fits(a, parts.wad)) { w = a; rg = page(a + 4 + xm.mcu.length); return true; }
        // test15 DOOM_PKREG: the level data anywhere (it only has to stay inside the 8 MB from its own 4 MB boundary)
        const lo = DOOM_PKREG ? floor : Math.max(B, floor), hi = DOOM_PKREG ? ceil : Math.min(ceil, B + 0x800000);
        for (let r = (hi - RG) & ~0xFFF; r >= lo; r -= 0x1000) {
          if (r < a + wadOnly && r + RG > a) continue;
          if (DOOM_PKREG && r + RG > (r & ~0x3FFFFF) + 0x800000) continue;
          if (fits(r, RG)) { w = a; rg = r; return true; }
        }
        return false;
      };
      if (!opts.doomTop) for (let b = 0xC00000; b >= 0 && w < 0; b -= 0x400000) if (!tryW(b)) { const e = (b + 0x400000 - wadOnly) & ~0xFFFF; if (e >= 0) tryW(e); }
      for (let a = (ceil - wadOnly) & ~0xFFFF; w < 0 && a >= floor; a -= 0x10000) tryW(a);
      if (DOOM_PKREG) for (let a = (ceil - wadOnly) & ~0xFFF; w < 0 && a >= floor; a -= 0x1000) tryW(a);
      if (w < 0) throw noRoom(xi);
      const wrs = rg === page(w + 4 + xm.mcu.length) ? [[w, w + parts.wad]] : [[w, w + wadOnly], [rg, rg + RG]];
      res.push(...wrs);
      let at = -1; for (let a = (ceil - parts.prog) & ~0xFFFF; a >= Math.max(floor, 0x90000); a -= 0x10000) if (fits(a, parts.prog)) { at = a; break; }
      if (at < 0) { res.splice(res.length - wrs.length, wrs.length); throw noRoom(xi); }
      res.push([at, at + parts.prog]);
      const a = new Uint8Array(0x10000); a.set(dm.app);
      const c = pdmcAt(a, 0); if (c < 0 || u32(a, c + 4) < 2) throw new Error('settings block missing in DOOM');
      const code = at + 0x10000, save = code + page(dm.xip.length), region = rg, cmo = save + DOOM_SAVE, cmap = DOOM_CMAP && u32(a, c + 4) >= 3 ? doomCmap(x.mcu) : null;
      // 1.7.6 DOOM_CMAP_AT: cmap_off is the 19th word of the settings block (c + 72, after run_dbl at 68); c + 76 lay behind
      // the block, on the first instruction of the program (para_mailbox): DOOM in the menu hung or drew wrongly
      if (cmap) w32(a, c + (DOOM_CMAP_AT ? 72 : 76), cmo);
      w32(a, c + 8, w + 4); w32(a, c + 12, xm.mcu.length); w32(a, c + 16, region); w32(a, c + 20, RG); w32(a, c + 24, save); w32(a, c + 28, code);
      if (x.keys) for (const [kk, o] of Object.entries(DOOM_KEY_AT)) if (x.keys[kk] !== undefined) w32(a, c + o, typeof x.keys[kk] === 'boolean' ? (x.keys[kk] ? 1 : 0) : x.keys[kk]);
      out.fill(0xFF, at, at + parts.prog); out.set(a, at); out.set(dm.xip, code);
      if (x.save && x.save.length) out.set(x.save.subarray(0, DOOM_SAVE), save);
      if (cmap) out.set(cmap, cmo);
      for (const [p0, p1] of wrs) out.fill(0xFF, p0, p1);
      w32(out, w, xm.mcu.length); out.set(xm.mcu, w + 4); wadAt.set(x, w + 4);
      if (lk) {   // DOOM_LINK: the shared lumps point into the WADs placed before; c+12 reaches over them when they lie above
        let hi = w + 4 + xm.mcu.length;
        for (const [d, bx, bp] of lk.refs) { const ba = wadAt.get(bx); if (ba === undefined) throw new Error('DOOM: linked WAD missing'); w32(out, w + 4 + d, (ba + bp - (w + 4)) >>> 0); if (ba > w) hi = Math.max(hi, ba + bx.mcu.length); }
        w32(out, at + c + 12, hi - (w + 4));
      }
      list.push({ src: xip(at), name, off: at });
      top = Math.min(top, at, w, rg);
    } else if (k === 'wolf') {
      // 1.6.10 test1 Wolf3D: the pack first (64 KB aligned, the base of the cached window), then the program (128 KB), the save
      const sod = wolfSod(x.pack), w = sod ? (apps.wolfsod || wolfSodEmbedded()) : (apps.wolf || wolfEmbedded());
      if (!w) throw new Error((sod ? 'Spear of Destiny' : 'Wolf3D') + ' program missing');
      if (!wolfPackOk(x.pack)) throw new Error('Wolf3D data missing');
      if (w.length > 0x20000) throw new Error('Wolf3D program too big');
      const pa = (x.pack.length + 0xFFFF) & ~0xFFFF, size = pa + 0x30000, pl = place(size, 0x10000), at = pl.at;
      if (at < 0) throw noRoom(xi);
      const a = new Uint8Array(0x20000).fill(0xFF); a.set(w);
      const c = 0x140, po = at + pa;
      if (u32(a, c) !== WOLF_MAGIC) throw new Error('settings block missing in the program');
      wolfCfgWrite(a, c, x, at, po + 0x20000, po, flags);
      out.fill(0xFF, at, at + pa); out.set(x.pack, at);
      out.set(a, po);
      if (x.save && x.save.length) { const sv = new Uint8Array(0x10000).fill(0xFF); sv.set(x.save.subarray(0, 0x10000)); out.set(sv, po + 0x20000); }
      else out.fill(0xFF, po + 0x20000, po + 0x30000);
      list.push({ src: xip(po), name, off: po });
      res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at);
    } else if (k === 'v1' && v3Detect(x.rom)) {
      // 1.6.9 V3Emu: the ROM first (64 KB aligned, the base of the cached window), then program, session, settings
      const v3 = apps.v3 || (apps.v1 && apps.v1.v3) || v3Embedded(); if (!v3) throw new Error('V3Emu missing');
      const size = 0x92000, pl = place(size, 0x10000), at = pl.at;
      if (at < 0) throw noRoom(xi);
      const a = new Uint8Array(0x10000); a.set(v3);
      const c = 0x140, po = at + 0x80000;
      if (u32(a, c) !== V1_MAGIC) throw new Error('settings block missing in the program');
      v1CfgWrite(a, c, x.rom, at, po + 0x10000, flags);
      for (let i = 0; i < 16; i++) a[c + 24 + i] = i < name.length ? name.charCodeAt(i) : 0;
      out.set(x.rom, at);
      out.set(a, po);
      out.fill(0xFF, po + 0x10000, po + 0x12000);
      list.push({ src: xip(po), name, off: po });
      res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at);
    } else if (k === 'v1') {
      if (!apps.v1) throw new Error('V1Emu missing');
      const size = 0x12000 + ((x.rom.length + 0xFFF) & ~0xFFF);   // program, session 4 KB, settings 4 KB, ROM
      const pl = place(size, 0x1000), at = pl.at;
      if (at < 0) throw noRoom(xi);
      const a = new Uint8Array(0x10000); a.set(apps.v1);
      const c = 0x140;
      if (u32(a, c) !== V1_MAGIC) throw new Error('settings block missing in the program');
      v1CfgWrite(a, c, x.rom, at + 0x12000, at + 0x10000, flags);
      for (let i = 0; i < 16; i++) a[c + 24 + i] = i < name.length ? name.charCodeAt(i) : 0;
      out.set(a, at);
      out.fill(0xFF, at + 0x10000, at + 0x12000);
      out.set(x.rom, at + 0x12000);
      list.push({ src: xip(at), name, off: at });
      res.push([at, at + size]); if (!pl.hi) top = Math.min(top, at);
    } else if (k === 'tama') {
      if (!apps.tama) throw new Error('TamaEmu missing');
      const mroom = MENU_ROOM ? MENU_ROOM_LEN : undefined;
      if (PACK_ASK && PACK_OPT && !x.pack && GUEST_LZ && tamaLzCan(apps.tama) && tamaNeedsLz(x.guest, x.dev, mroom)) throw Object.assign(new Error(extraName(x) + ' only fits packed'), { needPack: true, prog: extraName(x) });
      const lzCan = GUEST_LZ && tamaLzCan(apps.tama) && (PACK_OPT ? !!x.pack || (!PACK_ASK && tamaNeedsLz(x.guest, x.dev, mroom)) : !opts.tamaRaw);
      const memo = SIZE_CACHE && !x.lzAll && !x.lzExtra ? (sizeCache.get(x.guest) || {}) : null, mk = 'pk:' + x.dev + ':' + lzCan;   // SIZE_CACHE: trial builds pack only once
      const pk = (memo && memo[mk]) || packGuest(x.guest, x.dev, { sparse: true, lz: lzCan, lzAll: !!x.lzAll, lzExtra: x.lzExtra, room: mroom }), { map, blob, pages } = pk;
      if (memo && !memo[mk]) { memo[mk] = pk; sizeCache.set(x.guest, memo); }
      const gLen = (blob.length + txSpare(pk, opts.txSpare) + 0xFFFF) & ~0xFFFF, size = gLen + 0x10000 + TX_STATE;   // test25: opts.txSpare (less room for spare pages when tight, as the main TamaEmu)
      const pl = place(size, 0x40000), gOff = pl.at;
      if (gOff < 0) throw noRoom(xi);
      const gEnd = gOff + gLen, img = gEnd, st = gEnd + 0x10000;
      out.set(blob, gOff);
      if (pages.length) putPages(out, gOff, gEnd, blob.length, pages);
      const a = new Uint8Array(apps.tama.length > 0x10000 ? 0 : 0x10000); a.set(apps.tama);
      let ci = -1; for (let i = 0; i + 4 <= a.length; i += 4) if (u32(a, i) === PMXC) { ci = i; break; }
      if (ci < 0 || u32(a, ci + 156) !== 0) throw new Error('settings block missing in the program');
      w32(a, ci + 4, 4); w32(a, ci + 8, gOff); w32(a, ci + 12, blob.length); w32(a, ci + 16, st); w32(a, ci + 20, DEVICES[x.dev].kind);
      a.set(map, ci + 24); w32(a, ci + 152, gEnd); w32(a, ci + 156, flags);
      if (lzCan) { w32(a, ci + 4, 5); w32(a, ci + 160, pk.lzOff !== undefined ? gOff + pk.lzOff : 0); }   // GUEST_LZ: version 5, the table of the packed blocks
      out.set(a, img);
      list.push({ src: xip(img), name, off: img });
      res.push([gOff, gOff + size]); if (!pl.hi) top = Math.min(top, gOff);
    } else if (k === 't18' && kept.has(x)) {
      const off = x.keepOff, a = new Uint8Array(0x10000); a.set(apps.t18);
      if (u32(a, 0x140) !== T18_MAGIC) throw new Error('settings block missing in the program');
      // its block map, spares and save place stay (up to +400); the addresses come from its firmware again (an older
      // program had code where +428.. is now: test2 copied that and grow up wrote into nowhere)
      a.set(out.subarray(off + 0x140, off + 0x140 + 400), 0x140);
      const hot = u32(out, off + 0x140 + 400) & (T18F_HOTWIN | T18F_HOT2), ad = t18Addrs(x.fw);
      w32(a, 0x140 + 404, ad.idle); w32(a, 0x140 + 408, ad.soft); w32(a, 0x140 + 412, ad.dma);
      w32(a, 0x140 + 416, 0); w32(a, 0x140 + 420, 0); w32(a, 0x140 + 424, 0);
      w32(a, 0x140 + 428, ad.param); w32(a, 0x140 + 432, ad.param === 0xF800D8B4 ? 1 : 0); w32(a, 0x140 + 436, 0);
      w32(a, 0x140 + 400, hot | optBits(x.opt) | (opts.lang === 'en' ? 1 : 0) | (clk ? 2 : 0) | (x.sess === false ? NOSESS : 0));
      out.set(a, off);
      out.fill(0xFF, T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX); out.set(apps.t18.xip, T18_XIP_OFF);
      if (hot & T18F_HOTWIN) { out.fill(0xFF, 0xFD0000, 0xFF0000); out.set(apps.t18.xip, T18_XIP_HOT); }
      if (x.items) out.set(t18RomWriteGuest(out, x.fw, off));
      list.push({ src: xip(off), name, off });
    } else if (k === 't18') {
      if (!t18XipOk(apps.t18)) throw new Error('T18Emu missing');
      if (u32(out, APP_OFF + 0x140) === T18_MAGIC || list.some((l) => u32(out, l.off + 0x140) === T18_MAGIC)) throw new Error('only one T18Emu');
      if (res.some(([a, b]) => a < T18_XIP_OFF + T18_XIP_MAX && b > T18_XIP_OFF) || !isFF(out, T18_XIP_OFF, T18_XIP_MAX)) throw new Error('T18Emu needs the area at 0x0F0000, the main program uses it: choose T18Emu in the Emulator tab');
      // T18Emu's own placement in a scratch copy where everything taken is not empty
      const work = new Uint8Array(out);
      for (const [a, b] of res) work.fill(0, Math.max(0, a), Math.min(work.length, b));
      const img = find(0x10000 + T18X_SAVE, 0x10000);
      if (img < 0) throw noRoom(xi);
      work.fill(0, img, img + 0x10000 + T18X_SAVE);
      const r = t18Patch(work, x.fw, apps.t18, null, { lang: opts.lang, clock: clk, launch: true, extra: true, opt: x.opt, noResv: opts.noResv, nosess: x.sess === false });
      const w2 = r.rom, c = APP_OFF + 0x140;
      const a = w2.slice(APP_OFF, APP_OFF + 0x10000);
      w32(a, 0x140 + 8, img + 0x10000);   // its own save area
      const blocks = [];
      for (let i = 0; i < 128; i++) { const b = w2[c + 16 + 2 * i] | (w2[c + 17 + 2 * i] << 8); if (b !== 0xFFFF) blocks.push(b); }
      const ns = Math.min(u32(w2, c + 12), T18_SPARE_MAX);
      for (let i = 0; i < ns; i++) blocks.push(w2[c + 272 + 2 * i] | (w2[c + 273 + 2 * i] << 8));
      for (const b of blocks) { out.set(w2.subarray(b << 16, (b + 1) << 16), b << 16); res.push([b << 16, (b + 1) << 16]); }
      out.set(w2.subarray(T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX), T18_XIP_OFF); res.push([T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX]);
      if (u32(w2, c + 400) & T18F_HOTWIN) { out.set(w2.subarray(0xFD0000, 0xFF0000), 0xFD0000); res.push([0xFD0000, 0xFF0000]); }
      out.fill(0xFF, img + 0x10000, img + 0x10000 + T18X_SAVE);
      out.set(a, img);
      list.push({ src: xip(img), name, off: img });
      res.push([img, img + 0x10000 + T18X_SAVE]); top = Math.min(top, img);
    } else throw new Error('unknown program');
    list[list.length - 1].xi = xi; left.delete(xi);
  }
  list.sort((a, b) => a.xi - b.xi); for (const l of list) delete l.xi;
  // start device (1.6.8): the flash app as its own 64 KB image (menu entry DOWNLOAD)
  let dl = 0;
  if (opts.dlApp) {
    if (opts.dlApp.length > 0x10000) throw new Error('flash app too big');
    const pl = place(0x10000, 0x10000), at = pl.at;
    if (at < 0) throw noRoom(extras.length);
    out.fill(0x00, at, at + 0x10000); out.set(opts.dlApp, at);
    dl = xip(at); res.push([at, at + 0x10000]); if (!pl.hi) top = Math.min(top, at);
  }
  // test29: T18Emu gets more spares where there is room, also an installed one (they are only added behind its
  // spares, so its save stays valid). With 6 the firmware's save filled them while growing up and its writes got lost.
  if (opts.t18More !== false) for (const l of list) {
    const c = l.off + 0x140; if (u32(out, c) !== T18_MAGIC) continue;
    const ns = Math.min(u32(out, c + 12), T18_SPARE_MAX); if (ns >= T18_SPARE_GROW) continue;
    const taken = (o) => res.some(([a, b]) => o < b && o + 0x10000 > a);
    const cand = t18Free(out, !!opts.launch).filter((b) => !taken(b << 16) && !(SPARE_NO_RESCUE && RESCUE_RES && !opts.noResv && b === RESCUE_BLK));   // 1.7.2: never the rescue start's block
    const add = Math.min(T18_SPARE_GROW - ns, cand.length - 4);
    for (let i = 0; i < add; i++) { const b = cand[i]; out[c + 272 + 2 * (ns + i)] = b & 255; out[c + 273 + 2 * (ns + i)] = b >> 8; res.push([b << 16, (b + 1) << 16]); if (b < 0xF0) top = Math.min(top, b << 16); }
    if (add > 0) w32(out, c + 12, ns + add);
  }
  // test17 ROOM_REAL: the room really left (empty 64 KB blocks a program may use), for the overview
  let free = 0; for (let a = floor; a + 0x10000 <= ceil; a += 0x10000) if (fits(a, 0x10000)) free++;
  if (opts.launch) for (let a = 0xF00000; a < hiEnd; a += 0x10000) if (fitsHi(a, 0x10000)) free++;
  return { rom: out, list, low: top, dl, freeKB: free * 64 };
}
/** Settings of an extra program at off: { kind, ... } or null */
/* 1.7.2 test3 DOOM_FREE: DOOM as a program of the menu in a ROM without the Paradise. Its settings block (PDMC) holds
 * the places of the WAD, the level data, the save and the program part; nothing is fixed any more. */
const PDMC = 0x434D4450, DOOM_REGION = 0xA8000, DOOM_SAVE = 0x2000, DOOM_CMAP_AT = true;
/* 1.7.3 test15 DOOM_PKREG: the DOOM program takes its packed-pointer windows from the level data, not from the WAD: the WAD
 * may be anywhere and bigger than 8 MB (a whole DOOM.WAD as one entry). That needs more level data room: the lists of
 * the whole WAD come first in it (x.region, set by the Studio). */
const DOOM_PKREG = true;
/* 1.7.3 test17 DOOM_CMAP: a copy of the WAD's COLORMAP (8.5 KB) behind the save in the program part: the DOOM program reads it
 * through its cached window instead of keeping it in RAM (that RAM goes to big maps like Sigil and DOOM II MAP29) */
const DOOM_CMAP = true;
function doomCmap(mcu) {
  const n = u32(mcu, 4), dir = u32(mcu, 8);
  for (let i = 0; i < n && dir + 16 * i + 16 <= mcu.length; i++) {
    let nm = ''; for (let k = 0; k < 8; k++) { const ch = mcu[dir + 16 * i + 8 + k]; if (!ch) break; nm += String.fromCharCode(ch); }
    if (nm === 'COLORMAP') { const o = u32(mcu, dir + 16 * i), l = u32(mcu, dir + 16 * i + 4); return l >= 34 * 256 && o + l <= mcu.length ? mcu.subarray(o, o + 34 * 256) : null; }
  }
  return null;
}
function doomRegion(x) { return DOOM_PKREG && x && x.region ? x.region : DOOM_REGION; }
/* 1.7.3 test21 DOOM_LINK: DOOM entries in the menu share identical lumps (pictures, sounds, textures). A linked entry keeps
 * its own directory, but such a lump points into the WAD of another entry (the engine reads a lump at WAD + filepos, any
 * address in the flash works). Sigil then needs about its own size instead of its own copy of DOOM. Read back, a linked
 * WAD is made whole again (doomUnlink) and linked anew when placed. */
const DOOM_LINK = true, LINK_MIN = 0x40000;
function doomDir(m) { const n = u32(m, 4), d = u32(m, 8), r = []; for (let i = 0; i < n && d + 16 * i + 16 <= m.length; i++) { let nm = ''; for (let k = 0; k < 8; k++) { const ch = m[d + 16 * i + 8 + k]; if (!ch) break; nm += String.fromCharCode(ch); } r.push({ i, pos: u32(m, d + 16 * i) | 0, size: u32(m, d + 16 * i + 4), nm, at: d + 16 * i }); } return r; }
function lumpKey(m, pos, size) { let h = 0x811C9DC5; for (let k = 0; k < size; k += 7) h = Math.imul(h ^ m[pos + k], 16777619); return size + ':' + (h >>> 0); }
/** Linked WAD of mcu against bases [{ x, mcu }]: { mcu, refs: [[dirAt, base x, base pos]], saved } or null */
function doomLinkOne(mcu, bases) {
  const idx = new Map();
  for (const b of bases) for (const l of doomDir(b.mcu)) if (l.size >= 256 && l.pos >= 0 && l.pos + l.size <= b.mcu.length) { const k = lumpKey(b.mcu, l.pos, l.size); if (!idx.has(k)) idx.set(k, [b, l.pos]); }
  const dir = doomDir(mcu), refs = [], keep = [];
  let saved = 0;
  for (const l of dir) {
    let hit = null;
    if (l.size >= 256 && l.pos >= 0 && l.pos + l.size <= mcu.length) { const h = idx.get(lumpKey(mcu, l.pos, l.size)); if (h) { const bm = h[0].mcu; let same = true; for (let k = 0; k < l.size && same; k++) same = bm[h[1] + k] === mcu[l.pos + k]; if (same) hit = h; } }
    if (hit) { refs.push([l.i, hit[0].x, hit[1]]); saved += l.size; } else keep.push(l);
  }
  if (saved < LINK_MIN) return null;
  let len = 12; const posOf = new Map();
  for (const l of keep) { if (!l.size) continue; len = (len + 3) & ~3; posOf.set(l.i, len); len += l.size; }
  len = (len + 3) & ~3; const dirAt = len, out = new Uint8Array(dirAt + 16 * dir.length);
  out.set(mcu.subarray(0, 4)); w32(out, 4, dir.length); w32(out, 8, dirAt);
  for (const l of dir) { const o = dirAt + 16 * l.i; out.set(mcu.subarray(l.at, l.at + 16), o); if (posOf.has(l.i)) { out.set(mcu.subarray(l.pos, l.pos + l.size), posOf.get(l.i)); w32(out, o, posOf.get(l.i)); } else if (!l.size) w32(out, o, 0); }
  return { mcu: out, refs: refs.map(([i, x, p]) => [dirAt + 16 * i, x, p]), saved };
}
/** DOOM entries of one build: which ones are linked to which (the biggest ones are bases). Map x -> link */
function doomLinks(extras) {
  const ds = extras.filter((x) => extraKind(x) === 'doom' && x.mcu).sort((a, b) => b.mcu.length - a.mcu.length), bases = [], links = new Map();
  for (const x of ds) { const lk = bases.length ? doomLinkOne(x.mcu, bases) : null; if (lk) links.set(x, lk); else bases.push({ x, mcu: x.mcu }); }
  return links;
}
/** A linked WAD read back from the ROM, whole again (lumps that point outside it are copied in) */
function doomUnlink(rom, wad, mcu) {
  const dir = doomDir(mcu); if (!dir.some((l) => l.size && (l.pos < 0 || l.pos + l.size > mcu.length))) return mcu;
  const parts = []; let len = 12;
  for (const l of dir) { if (!l.size) continue; const a = wad + l.pos; const src = l.pos >= 0 && l.pos + l.size <= mcu.length ? mcu.subarray(l.pos, l.pos + l.size) : a >= 0 && a + l.size <= rom.length ? rom.subarray(a, a + l.size) : new Uint8Array(l.size); len = (len + 3) & ~3; parts.push([l, len, src]); len += l.size; }
  len = (len + 3) & ~3; const out = new Uint8Array(len + 16 * dir.length);
  out.set(mcu.subarray(0, 4)); w32(out, 4, dir.length); w32(out, 8, len);
  for (const l of dir) { out.set(mcu.subarray(l.at, l.at + 16), len + 16 * l.i); if (!l.size) w32(out, len + 16 * l.i, 0); }
  for (const [l, p, src] of parts) { out.set(src, p); w32(out, len + 16 * l.i, p); }
  return out;
}
function pdmcAt(rom, off) { for (let i = 0x140; i < 0x400; i += 4) if (u32(rom, off + i) === PDMC) return off + i; return -1; }
function doomCfg(rom, off) {
  if (u32(rom, off + 0x140) !== PMXC) return null;
  const c = pdmcAt(rom, off); if (c < 0) return null;
  const wad = u32(rom, c + 8); let len = u32(rom, c + 12);
  if (DOOM_LINK && wad >= 4 && wad <= rom.length) { const lw = u32(rom, wad - 4); if (lw && lw < len) len = lw; }   // DOOM_LINK: c+12 may reach over the linked WADs
  if (!len || wad < 4 || wad + len > rom.length) return null;
  return { kind: 'doom', cfg: c, romOff: wad - 4, romLen: len + 4, regionOff: u32(rom, c + 16), regionLen: u32(rom, c + 20), saveOff: u32(rom, c + 24), codeOff: u32(rom, c + 28) };
}
const DOOM_KEY_AT = { invert: 44, fire: 48, fwd: 52, back: 56, use: 60, mod: 64, run: 68 };
function doomKeysOf(rom, c) { const r = {}; for (const [k, o] of Object.entries(DOOM_KEY_AT)) r[k] = k === 'run' || k === 'invert' ? !!u32(rom, c + o) : u32(rom, c + o); return r; }
function extraCfg(rom, off) {
  const m = u32(rom, off + 0x140);
  if (m === PMXC) { const d = doomCfg(rom, off); if (d) return d; }
  if (m === T7_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 't7', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === T18_MAGIC) return Object.assign({ kind: 't18' }, t18Cfg(rom, off));
  if (m === GB_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 'gb', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === SMS_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 'sms', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === AB_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 'ab', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === PM_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 'pm', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === WOLF_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 'wolf', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === V1_MAGIC) { const ro = u32(rom, off + 0x148), rl = u32(rom, off + 0x14C); return ro + rl <= rom.length ? { kind: 'v1', romOff: ro, romLen: rl, saveOff: u32(rom, off + 0x150) } : null; }
  if (m === PMXC && u32(rom, off + 0x144) >= 3) {
    const gOff = u32(rom, off + 0x148), gLen = u32(rom, off + 0x14C), saveOff = u32(rom, off + 0x150), kind = u32(rom, off + 0x154);
    const dev = Object.keys(DEVICES).find((d) => DEVICES[d].kind === kind);
    return dev ? { kind: 'tama', dev, guestOff: gOff, guestSize: gLen, saveOff, map: rom.slice(off + 0x158, off + 0x1D8), spareEnd: u32(rom, off + 0x140 + 152), lzOff: u32(rom, off + 0x144) >= 5 ? u32(rom, off + 0x140 + 160) : 0, ...farOf(rom, off) } : null;
  }
  return null;
}
/* test25 HI_ORPHAN: start device: blocks behind the Paradise's save (0xF00000..0xFEFFFF) that no program uses any more
 * (left there by an earlier removal; they kept T18Emu from its fast window there) become free again. Used: what the
 * program at 0x0A0000 reserves, the programs still listed (keep: their offsets) with all their parts, the menu (menuOff). */
function hiFree(rom, keep, menuOff) {
  const used = new Set(), mark = (a, b) => { for (let o = a & ~0xFFFF; o < b; o += 0x10000) used.add(o >>> 16); };
  for (const [a, b] of appReserved(rom)) mark(a, b);
  mark(APP_OFF, APP_OFF + 0x10000); if (menuOff) mark(menuOff, menuOff + 0x10000);
  const progs = (keep || []).slice(); if (u32(rom, APP_OFF + 0x140) !== 0xFFFFFFFF) progs.push(APP_OFF);   // the program at 0x0A0000 with all its parts too
  for (const off of progs) {
    const c = extraCfg(rom, off); if (!c) { if (off === APP_OFF && !isFF(rom, APP_OFF + 0x140, 4) && u32(rom, APP_OFF + 0x140) !== T18_MAGIC) return rom; continue; }   // unknown: leave everything
    mark(off, off + 0x10000);
    if (c.kind === 't18') { for (const b of c.map.concat(c.spare)) if (b !== 0xFFFF) used.add(b); mark(c.saveOff, c.saveOff + T18X_SAVE); if (c.flags & T18F_HOTWIN) mark(0xFD0000, 0xFF0000); }
    else if (c.kind === 'tama') { mark(c.guestOff, c.spareEnd); mark(off, off + 0x10000 + TX_STATE); if (c.farK) mark(c.farOff, c.farEnd); }
    else if (c.kind === 't7') { mark(c.romOff, c.romOff + c.romLen); mark(c.saveOff, c.saveOff + 0x10000); mark(off, off + 0x20000); const tc = t7Cfg(rom, off); if (tc) for (const f of tc.figs) mark(f.off, f.off + f.len); }
    else { mark(c.romOff, c.romOff + c.romLen); mark(c.saveOff, c.saveOff + 0x10000); mark(off, off + 0x20000); }
  }
  let out = rom;
  for (let b = 0xF0; b < RESCUE_BLK; b++) if (!used.has(b) && !isFF(out, b << 16, 0x10000)) { if (out === rom) out = new Uint8Array(rom); out.fill(0xFF, b << 16, (b + 1) << 16); }
  return out;
}
/** Free what the extra programs listed (from appsRead) use. */
function appsClear(rom, old) {
  const out = new Uint8Array(rom);
  for (const x of old || []) {
    const c = extraCfg(out, x.off); if (!c) continue;
    if (c.kind === 't7') { let e = x.off + 0x20000 + ((c.romLen + 0xFFFF) & ~0xFFFF); const tc = t7Cfg(out, x.off); if (tc) for (const f of tc.figs) e = Math.max(e, (f.off + f.len + 0xFFF) & ~0xFFF); out.fill(0xFF, x.off, e); }
    else if (c.kind === 'v1') { out.fill(0xFF, x.off, x.off + 0x12000); out.fill(0xFF, c.romOff, c.romOff + ((c.romLen + 0xFFF) & ~0xFFF)); }   // 1.6.9: V3Emu has its ROM in front
    else if (c.kind === 'gb' || c.kind === 'sms') { out.fill(0xFF, c.romOff, c.romOff + ((c.romLen + 0xFFFF) & ~0xFFFF)); out.fill(0xFF, x.off, x.off + 0x10000); out.fill(0xFF, c.saveOff, c.saveOff + (c.kind === 'gb' ? gbSaveLen(!!(u32(out, x.off + 0x140 + 20) & 8)) : 0x10000)); }   // test3: may lie apart
    else if (c.kind === 'ab') { out.fill(0xFF, c.romOff, c.romOff + 0x10000); out.fill(0xFF, x.off, x.off + 0x10000); }
    else if (c.kind === 'pm') { out.fill(0xFF, c.romOff, c.romOff + ((c.romLen + 0xFFFF) & ~0xFFFF)); out.fill(0xFF, x.off, x.off + 0x10000); out.fill(0xFF, c.saveOff, c.saveOff + PM_SAVE); }
    else if (c.kind === 'wolf') { out.fill(0xFF, c.romOff, c.saveOff + 0x10000); }
    else if (c.kind === 'tama') { out.fill(0xFF, c.guestOff, c.spareEnd); out.fill(0xFF, x.off, x.off + 0x10000 + TX_STATE); if (c.farK) out.fill(0xFF, c.farOff, c.farEnd); }
    else if (c.kind === 't18') {
      for (const b of c.map.concat(c.spare)) if (b !== 0xFFFF) out.fill(0xFF, b << 16, (b + 1) << 16);
      if (c.flags & T18F_HOTWIN) out.fill(0xFF, 0xFD0000, 0xFF0000);
      out.fill(0xFF, T18_XIP_OFF, T18_XIP_OFF + T18_XIP_MAX);
      out.fill(0xFF, x.off, x.off + 0x10000); if (c.saveOff === x.off + 0x10000) out.fill(0xFF, c.saveOff, c.saveOff + T18X_SAVE);
    }
  }
  return out;
}
/** The extra programs of a ROM, from the menu's list ([{ src, name }]): the sources again, as appsPlace takes them. */
function appsRead(rom, apps) {
  const out = [];
  for (const e of apps || []) {
    const off = e.src - 0x10000000 + XIP_DEC;
    if (off < 0 || off + 0x10000 > rom.length) continue;
    const c = extraCfg(rom, off); if (!c) continue;
    if (c.kind === 'doom') { out.push({ kind: 'doom', mcu: DOOM_LINK ? doomUnlink(rom, c.romOff + 4, rom.slice(c.romOff + 4, c.romOff + c.romLen)) : rom.slice(c.romOff + 4, c.romOff + c.romLen), keys: doomKeysOf(rom, c.cfg), save: rom.slice(c.saveOff, c.saveOff + DOOM_SAVE), name: e.name, off, saveOff: c.saveOff, region: DOOM_PKREG && c.regionLen > DOOM_REGION && c.regionLen <= 0x400000 ? c.regionLen : undefined }); continue; }
    if (c.kind === 't7') { const tc = t7Cfg(rom, off); out.push({ rom: rom.slice(c.romOff, c.romOff + c.romLen), figs: tc ? tc.figs.map((f) => ({ name: f.name, data: rom.slice(f.off, f.off + f.len) })) : [], name: e.name, off, saveOff: c.saveOff, clock: !tc || !!(tc.flags & 2) }); }
    else if (c.kind === 'v1') out.push({ kind: 'v1', rom: rom.slice(c.romOff, c.romOff + c.romLen), name: e.name, off, saveOff: c.saveOff, clock: (u32(rom, off + 0x140 + 20) & 16) ? !!(u32(rom, off + 0x140 + 20) & 2) : true });   // bit 4: the clock bit is meant (test26..28 lost it): else on
    else if (c.kind === 'gb') { const fl = u32(rom, off + 0x140 + 20), st = rom.slice(c.romOff, c.romOff + c.romLen);
      out.push({ kind: 'gb', rom: (fl & 4) ? gbUnpage(st, fl >>> 16) : gbUntrim(st, fl), name: e.name, off, saveOff: c.saveOff, keys: Array.from(rom.subarray(off + 0x140 + 40, off + 0x140 + 49)), inv: !!(fl & 2), save: rom.slice(c.saveOff, c.saveOff + gbSaveLen(!!(fl & 8))) }); }
    else if (c.kind === 'sms') out.push({ kind: 'sms', rom: rom.slice(c.romOff, c.romOff + c.romLen), title: cfgName(rom, off + 0x140) || 'MASTER SYSTEM', gg: !!(u32(rom, off + 0x140 + 20) & 4), name: e.name, off, saveOff: c.saveOff, keys: Array.from(rom.subarray(off + 0x140 + 40, off + 0x140 + 49)), inv: !!(u32(rom, off + 0x140 + 20) & 2), save: rom.slice(c.saveOff, c.saveOff + 0x10000) });
    else if (c.kind === 'ab') out.push({ kind: 'ab', rom: rom.slice(c.romOff, c.romOff + c.romLen), title: cfgName(rom, off + 0x140) || 'ARDUBOY', name: e.name, off, saveOff: c.saveOff, keys: Array.from(rom.subarray(off + 0x140 + 40, off + 0x140 + 49)), inv: !!(u32(rom, off + 0x140 + 20) & 2), save: rom.slice(c.saveOff, c.saveOff + AB_SAVE) });
    else if (c.kind === 'pm') { const fl = u32(rom, off + 0x140 + 20), ks = []; for (let q = 0; q < 9; q++) ks.push(rom[off + 0x140 + 40 + 2 * q] | (rom[off + 0x140 + 41 + 2 * q] << 8)); out.push({ kind: 'pm', rom: rom.slice(c.romOff, c.romOff + c.romLen), title: cfgName(rom, off + 0x140) || 'POKEMON MINI', name: e.name, off, saveOff: c.saveOff, keys: ks, inv: !!(fl & 2), save: rom.slice(c.saveOff, c.saveOff + PM_BIOS_AT), bios: (fl & 4) ? rom.slice(c.saveOff + PM_BIOS_AT, c.saveOff + PM_BIOS_AT + 0x1000) : null }); }
    else if (c.kind === 'wolf') out.push({ kind: 'wolf', pack: rom.slice(c.romOff, c.romOff + c.romLen), name: e.name, off, saveOff: c.saveOff, keys: wolfKeysRead(rom, off + 0x140), save: rom.slice(c.saveOff, c.saveOff + 0x10000) });
    else if (c.kind === 'tama') {
      const g = new Uint8Array(DEVICES[c.dev].size).fill(0xFF);
      for (let b = 0; b < (g.length >> 16); b++) { let k = c.map[b]; if (k === 0xFF) continue; if (k === 0xFE) k = b; const a = tamaAddr(c, k); g.set(rom.subarray(a, a + 0x10000), b << 16); }
      if (c.lzOff && c.lzOff + 512 <= rom.length) lzUnpack((a, n) => rom.subarray(c.lzOff + a, c.lzOff + a + n), g);   // GUEST_LZ
      guestPagesIn(rom, c, g);
      const fl = u32(rom, off + 0x140 + 156);
      out.push({ kind: 'tama', dev: c.dev, guest: g, name: e.name, off, saveOff: c.saveOff, clock: !!(fl & 2), nfc: !(fl & 4), opt: optOf(fl), pack: !!c.lzOff });   // test20 PACK_OPT
    } else if (c.kind === 't18') { const fw = t18FromRom(rom, off); if (fw) out.push({ kind: 't18', fw, name: e.name, off, saveOff: c.saveOff, clock: !!(u32(rom, off + 0x140 + 400) & 2), opt: optOf(u32(rom, off + 0x140 + 400)) }); }
  }
  for (const x of out) { const fo = sessFlagsAt(rom, x.off, extraKind(x)); if (fo) x.sess = !(u32(rom, fo) & NOSESS); }   // 1.7.3 test7
  return out;
}
/** Where a program's flags word lies (for NOSESS), 0: none. */
function sessFlagsAt(rom, off, k) {
  const c = off + 0x140;
  if (k === 'tama') return c + 156;
  if (k === 't18') return c + 400;
  if (k === 't7') return c + 24 + T7_FIG_MAX * 24;
  if (k === 'v1' || k === 'gb' || k === 'sms' || k === 'pm' || k === 'ab') return c + 20;
  return 0;
}
/** Clock switch of all three emulators (1.5.1): at every start the guest clock is set to the Paradise's time,
 * nothing is caught up (true), or the old way (false). null: no emulator, or a TamaEmu program too old. */
function emuClockAt(rom) {
  const m = u32(rom, APP_OFF + 0x140);
  if (m === T18_MAGIC) return APP_OFF + 0x140 + 400;
  if (m === T7_MAGIC) return APP_OFF + 0x140 + 24 + T7_FIG_MAX * 24;
  if (m === PMXC && u32(rom, APP_OFF + 0x144) >= 4) return APP_OFF + 0x140 + 156;
  return -1;
}
/** 1.7.3 test7: "remember where you left off" of the main program at 0x0A0000 (false: flags bit 12). null: none. */
function emuSessAt(rom) { const a = emuClockAt(rom); return a >= 0 ? a : u32(rom, APP_OFF + 0x140) === V1_MAGIC ? APP_OFF + 0x140 + 20 : -1; }
function emuSessGet(rom) { const a = emuSessAt(rom); return a < 0 ? null : !(u32(rom, a) & NOSESS); }
function emuSessSet(rom, on) { const a = emuSessAt(rom); if (a < 0 || !(u32(rom, a) & NOSESS) === !!on) return rom; const out = new Uint8Array(rom); w32(out, a, (u32(out, a) & ~NOSESS) | (on ? 0 : NOSESS)); return out; }
/* 1.6.8: TamaEmu and T18Emu: volume (0 normal, 1 quiet, 2 loud, 3 off), brightness (0 100 %, 1 75, 2 50, 3 25 %),
 * screen off after (0 like the toy, 1..7 = 10 s, 20 s, 30 s, 1, 2, 5, 10 min) in the flags, bits 16-17, 18-19, 20-22 */
const OPT_MASK = 0xF7F0000;
const NOSESS = 0x1000;   // 1.7.3 test7: flags bit 12 of the programs: no session on leaving, only the game's own save
// 1.6.8 (test45): dim = light step 0..10 (OPT_LV: 100, 5, 10, 20 .. 90 %), bits 24-27 = step + 1; 0 there = the old bits 18-19
const OPT_LV = [100, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90], OPT_OLD = [0, 8, 6, 3];
function optBits(o) { return o ? ((o.vol & 3) << 16) | (o.dim ? (((o.dim % 11) + 1) << 24) : 0) | ((o.off & 7) << 20) : 0; }
function optOf(f) { const n = (f >>> 24) & 15; return { vol: (f >> 16) & 3, dim: n && n <= 11 ? n - 1 : OPT_OLD[(f >> 18) & 3], off: (f >> 20) & 7 }; }
function emuOptGet(rom) { const m = u32(rom, APP_OFF + 0x140); if (m !== T18_MAGIC && m !== PMXC) return null; const a = emuClockAt(rom); return a < 0 ? null : optOf(u32(rom, a)); }
function emuOptSet(rom, o) { const m = u32(rom, APP_OFF + 0x140); if (m !== T18_MAGIC && m !== PMXC) return rom; const a = emuClockAt(rom); if (a < 0) return rom; const out = new Uint8Array(rom); w32(out, a, (u32(out, a) & ~OPT_MASK) | optBits(o)); return out; }
function emuClockGet(rom) { const a = emuClockAt(rom); return a < 0 ? null : !!(u32(rom, a) & 2); }
/** 4U/4U+ (1.6.8): NFC chip stand-in on (true, default) or off (flags bit 2). null without a 4U TamaEmu. */
function emuNfcGet(rom) { if (u32(rom, APP_OFF + 0x140) !== PMXC || u32(rom, APP_OFF + 0x144) < 4) return null; const k = u32(rom, APP_OFF + 0x140 + 20); if (k !== 3 && k !== 4) return null; return !(u32(rom, APP_OFF + 0x140 + 156) & 4); }
function emuNfcSet(rom, on) {
  if (emuNfcGet(rom) === null || emuNfcGet(rom) === !!on) return rom;
  const out = new Uint8Array(rom), a = APP_OFF + 0x140 + 156; w32(out, a, (u32(out, a) & ~4) | (on ? 0 : 4)); return out;
}
function emuClockSet(rom, on) {
  const a = emuClockAt(rom); if (a < 0 || !!(u32(rom, a) & 2) === !!on) return rom;
  const out = new Uint8Array(rom); w32(out, a, (u32(out, a) & ~2) | (on ? 2 : 0)); return out;
}
/** Clock switch of T18Emu: at every start the Paradise's time (true) or the game time caught up (false). */
function t18ClockGet(rom) { return u32(rom, APP_OFF + 0x140) === T18_MAGIC ? !!(u32(rom, APP_OFF + 0x140 + 400) & 2) : null; }
function t18ClockSet(rom, on) {
  if (u32(rom, APP_OFF + 0x140) !== T18_MAGIC) return rom;
  const out = new Uint8Array(rom), c = APP_OFF + 0x140 + 400;
  w32(out, c, (u32(out, c) & ~2) | (on ? 2 : 0));
  return out;
}
/** Local time when writing to the device (first start without a clock note). */
function t18Wall(rom, counter, date) {
  if (u32(rom, APP_OFF + 0x140) !== T18_MAGIC) return rom;
  const out = new Uint8Array(rom), c = APP_OFF + 0x140 + 416;
  w32(out, c, counter >>> 0);
  w32(out, c + 4, date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds());
  w32(out, c + 8, (date.getFullYear() << 16) | ((date.getMonth() + 1) << 8) | date.getDate());
  return out;
}

const EMU_APP_B64 = '__EMU_APP_B64__', EMU_STUB_B64 = '__EMU_STUB_B64__';
/* MAIN_LZ: packing of the main TamaEmu as emuPatch does it (for room and hints in the Studio) */
/* 1.7.6 SAVE_PACK_ASK: does this firmware (with its save) fit as the main program only packed? */
function mainNeedsPack(g, dev, app) { try { mainPick(g, dev, app || (embedded() || {}).app, false); return false; } catch (e) { return !!(e && e.needPack); } }
function packMain(g, dev, app, pack, avoid) {
  let pk; try { pk = mainPick(g, dev, app || (embedded() || {}).app, pack, avoid); } catch (e) { pk = packGuest(g, dev, { lz: true }); }
  return Object.assign({}, pk, { big: pk.big || GUEST_OFF + pk.blob.length + SPARE_MIN > GUEST_END });
}
/* 1.7.3 test19 MAIN_RAW, test20: the main TamaEmu goes in unpacked unless "pack" is chosen (as in the menu). Unpacked it
 * needs a few spare pages for the firmware's own writes: with fewer than 6 (a P's with its VDP set: 3) the Studio asks
 * to pack it (e.needPack) instead of building a device that may hang. */
/* 1.7.3 test21 MAIN_FEW: 6 spare pages were too few: items and download content need many more (a VDP set about 35).
 * Unpacked a P's keeps 19, an iD L 31, a 4U+ 27. Below MAIN_FEW_MIN the Studio now packs only as many of the cold
 * blocks as needed (those that pack best first), the rest stays unpacked. */
const MAIN_RAW = true, MAIN_FEW = true, MAIN_RAW_MIN = MAIN_FEW ? 40 : 6;
function mainSpare(r) {
  const big = r.big || GUEST_OFF + r.blob.length + SPARE_MIN > GUEST_END, gEnd = big ? BIG_END : GUEST_END, gOff = big ? BIG_OFF : GUEST_OFF;
  const lo = (gOff + r.blob.length + 0x1FFF) & ~0x1FFF;
  return Math.min(PG_CAP, ((gEnd & ~0x1FFF) - (lo + 0x2000)) >> 13) - r.pages.length;
}
/* 1.7.7 SPARE_FIX: the main TamaEmu's spare pages in a ROM: { n, used } or null. ROMs from before MAIN_FEW (1.7.3) can
 * have only a few (User P's with 79 blocks: 11, all taken: the firmware's further writes were lost, its TamaTomo book
 * kept 2 entries). Upgrading the program kept that layout. */
const SPARE_FIX = true;
/* 1.7.7 SPARE_FEW: a save that grew too big for the unpacked main TamaEmu packs only as many cold blocks as needed
 * (as MAIN_FEW), not the whole firmware: it stays almost as fast. */
const SPARE_FEW = true;
function mainSpareOf(rom) {
  const c = extraCfg(rom, APP_OFF); if (!c || c.kind !== 'tama' || !c.spareEnd) return null;
  const lo = (c.guestOff + c.guestSize + 0x1FFF) & ~0x1FFF, n0 = Math.min(PG_CAP, (((c.spareEnd & ~0x1FFF) - lo) >> 13) - 1);
  if (n0 < 0 || lo + 0x200 > rom.length) return null;
  if (u32(rom, lo) === 0xFFFFFFFF) return { n: n0, used: 0, blocks: [] };   // fresh: the device sets it up (PG_BIG: all the room)
  if (u32(rom, lo) !== 0x50584D50) return null;
  // PG_BIG: a table of 64 where the room holds more grows on the device (the program takes it over)
  const t = PG_BIG ? pgTable(rom, lo, c.spareEnd & ~0x1FFF) : null, n = PG_BIG ? (t ? Math.max(t.n, n0) : n0) : n0;
  let used = 0; const blocks = []; for (let i = 0; i < Math.max(n, 64); i++) { const v = rom[lo + pgEnt(i)] | (rom[lo + pgEnt(i) + 1] << 8); if (v !== 0xFFFF && i < (t ? t.n : n)) { used++; if (!blocks.includes(v >> 3)) blocks.push(v >> 3); } }
  return { n, used, blocks };
}
const mainSpareFew = (rom) => { const s = SPARE_FIX && mainSpareOf(rom); return !!s && s.n < (PG_BIG ? PG_FIX : MAIN_RAW_MIN); };   // PG_BIG: below PG_FIX placed anew if that gives more
/* 1.7.7 MAIN_FAR: a long save that no longer fits unpacked beside the Paradise firmware (with enough spare pages) keeps
 * every block unpacked: the last blocks go behind the Paradise's save (0xF00000..0xFEFFFF, the Paradise never writes
 * there), the program reads them from there (config version 6: far_off, far_k). Only where that room is free. */
const MAIN_FAR = true, FAR_LO = 0xF00000, FAR_HI = 0xFF0000;
let farRom = null;   // the ROM the Studio works on (for the hints); emuPatch uses its own
function farOf(rom, off) {
  if (u32(rom, off + 0x144) < 6) return {};
  const fo = u32(rom, off + 0x140 + 164), fk = u32(rom, off + 0x140 + 168);
  if (!fk || fk < 16 || fk >= 128 || fo < FAR_LO || fo >= FAR_HI) return {};
  let n = 0; for (let b = 0; b < 128; b++) { const k = rom[off + 0x158 + b]; if (k !== 0xFF && k !== 0xFE && k >= fk) n = Math.max(n, k - fk + 1); }
  return { farOff: fo, farK: fk, farEnd: fo + (n << 16) };
}
const tamaAddr = (c, k) => c.farK && k >= c.farK ? c.farOff + ((k - c.farK) << 16) : c.guestOff + (k << 16);
function farFits(app) { if (!MAIN_FAR || !app) return false; let ci = -1; for (let i = 0; i + 4 <= app.length; i += 4) if (u32(app, i) === PMXC) { ci = i; break; } return ci >= 0 && u32(app, ci + 4) >= 6; }
/* where the far blocks can go in rom (its own earlier far blocks count as free), or -1 */
function farAt(rom, len) {
  if (!rom || rom.length !== 0x1000000) return -1;
  const own = u32(rom, APP_OFF + 0x140) === PMXC ? farOf(rom, APP_OFF) : {};
  const res = (own.farK ? [] : appReserved(rom)).filter(([a, b]) => b > FAR_LO);
  const free = (a, n) => { for (let o = a; o < a + n; o += 0x10000) if (!(own.farK && o >= own.farOff && o < own.farEnd) && (!isFF(rom, o, 0x10000) || res.some(([x, y]) => x < o + 0x10000 && y > o))) return false; return true; };
  for (let a = FAR_LO; a + len <= FAR_HI; a += 0x10000) if (free(a, len)) return a;
  return -1;
}
function farPick(g, dev, app, rom, avoid, normal) {
  if (!farFits(app)) return null;
  rom = rom || farRom; if (!rom) return null;
  const big = !normal && !(assetEnd(rom) > 0x830000), gOff = big ? BIG_OFF : GUEST_OFF, gEnd = big ? BIG_END : GUEST_END;
  const spare = (len) => Math.min(PG_CAP, ((gEnd & ~0x1FFF) - ((((gOff + len) + 0x1FFF) & ~0x1FFF) + 0x2000)) >> 13);
  const farMax = (() => { let best = 0; for (let n = 1; n <= (FAR_HI - FAR_LO) >> 16; n++) if (farAt(rom, n << 16) >= 0) best = n; return best; })();
  const one = (only) => {   // raw blocks first, the far ones last; with only: these cold blocks packed behind the first part
    let r; try { r = packGuest(g, dev, only ? { lz: true, lzOnly: only, room: 0x1000000 } : { room: 0x1000000 }); } catch (e) { return null; }
    if (r.pages.length) return null;
    const nRaw = r.blocks, lzLen = only ? r.blob.length - r.lzOff : 0;
    let n1 = nRaw; while (n1 > 16 && spare((n1 << 16) + lzLen) < MAIN_RAW_MIN) n1--;
    if (PG_BIG && n1 > 16 && nRaw - n1 <= farMax) {   // PG_BIG: more far blocks for up to PG_WANT spare pages, as far as the room behind the save goes
      let n2 = n1; while (n2 > 17 && nRaw - (n2 - 1) <= farMax && spare((n2 << 16) + lzLen) < PG_WANT) n2--;
      n1 = n2;
    }
    if (n1 >= nRaw || n1 <= 16 || nRaw - n1 > farMax) return null;
    const at = farAt(rom, (nRaw - n1) << 16); if (at < 0) return null;
    const blob = new Uint8Array((n1 << 16) + lzLen); blob.set(r.blob.subarray(0, n1 << 16));
    if (lzLen) blob.set(r.blob.subarray(r.lzOff), n1 << 16);
    return Object.assign({ map: r.map, blob, blocks: n1, pages: [], raw: !only, big, far: { at, k: n1, data: r.blob.slice(n1 << 16, nRaw << 16) } },
      only ? { lzOff: n1 << 16, lzBlocks: only.length, few: only.length } : {});
  };
  const plain = one(null); if (plain) return plain;
  if (!SPARE_FEW || !LZ_WARM[dev]) return null;   // more than fits there: pack only as many cold blocks as needed
  const G = new Uint8Array(DEVICES[dev].size).fill(0xFF); G.set(g.subarray(0, Math.min(g.length, G.length)));
  const cand = []; for (let b = 0; b < (G.length >> 16); b++) if (!isFF(G, b << 16, 0x10000) && lzOk(dev, b) && !(avoid && avoid.includes(b))) cand.push({ b, z: lzPack(G, [b]).length });
  cand.sort((x, y) => x.z - y.z || x.b - y.b);
  const only = []; for (const c of cand) { only.push(c.b); const q = one(only.slice()); if (q) return q; }
  return null;
}
/* SPARE_FEW: pack only as many cold blocks as needed (those that pack best first). Blocks the game wrote to (avoid: the
 * blocks in the old spare table) stay unpacked, it writes them again. */
function fewPick(g, dev, avoid) {
  if (!MAIN_FEW || !LZ_WARM[dev]) return null;
  const G = new Uint8Array(DEVICES[dev].size).fill(0xFF); G.set(g.subarray(0, Math.min(g.length, G.length)));
  const cand = []; for (let b = 0; b < (G.length >> 16); b++) if (!isFF(G, b << 16, 0x10000) && lzOk(dev, b) && !(avoid && avoid.includes(b))) cand.push({ b, z: lzPack(G, [b]).length });
  cand.sort((x, y) => x.z - y.z || x.b - y.b);
  const only = [];
  for (const c of cand) { only.push(c.b); let q; try { q = packGuest(g, dev, { lz: true, lzOnly: only.slice() }); } catch (e) { continue; } if (mainSpare(q) >= MAIN_RAW_MIN) return Object.assign(q, { few: only.length }); }
  return null;
}
function mainPick(g, dev, app, pack, avoid) {
  const lz = MAIN_LZ && !!app && tamaLzCan(app);
  if (lz && pack) return packGuest(g, dev, { lz: true });
  let r; try { r = packGuest(g, dev, {}); } catch (e) { const fr = MAIN_FAR && lz && farPick(g, dev, app, null, avoid); if (fr) return fr; const f = SPARE_FEW && lz && fewPick(g, dev, avoid); if (f) return f; if (BIG_LZ && lz && PACK_ASK) throw Object.assign(new Error('this firmware only fits packed'), { needPack: true }); if (BIG_LZ && lz) return packGuest(g, dev, { lz: true }); throw e; }   // BIG_LZ: only fits packed
  if (PG_BIG && lz && mainSpare(r) < PG_WANT) {
    // PG_BIG: the layout with the most spare pages (up to PG_WANT the first that reaches it): as it is or with far blocks,
    // in the usual place (0x940000: the room below stays for the menu's field saves)
    const cands = [r];
    const fr = MAIN_FAR && farPick(g, dev, app, null, avoid, !r.big); if (fr) cands.push(fr);
    const best = cands.find((c) => mainSpare(c) >= PG_WANT) || cands.reduce((x, y) => mainSpare(y) > mainSpare(x) ? y : x);
    if (mainSpare(best) >= MAIN_RAW_MIN) return best.far ? best : Object.assign(best, { raw: true });
  }
  if (lz && mainSpare(r) < MAIN_RAW_MIN) {
    const fr = MAIN_FAR && farPick(g, dev, app, null, avoid); if (fr) return fr;
    const f = SPARE_FEW && fewPick(g, dev, avoid); if (f) return f;
    if (MAIN_FEW && LZ_WARM[dev] && !SPARE_FEW) {
      const G = new Uint8Array(DEVICES[dev].size).fill(0xFF); G.set(g.subarray(0, Math.min(g.length, G.length)));
      const cand = []; for (let b = 0; b < (G.length >> 16); b++) if (r.map[b] !== 0xFF && lzOk(dev, b)) cand.push({ b, z: lzPack(G, [b]).length });
      cand.sort((x, y) => x.z - y.z || x.b - y.b);
      const only = [];
      for (const c of cand) { only.push(c.b); const q = packGuest(g, dev, { lz: true, lzOnly: only.slice() }); if (mainSpare(q) >= MAIN_RAW_MIN) return Object.assign(q, { few: only.length }); }
    }
    throw Object.assign(new Error('unpacked this firmware leaves too few spare pages, pack it'), { needPack: true });
  }
  return Object.assign(r, { raw: true });
}
function embedded() {
  if (EMU_APP_B64.startsWith('__')) return null;
  return { app: b64(EMU_APP_B64), stub: b64(EMU_STUB_B64) };
}

root.ParamixEmu = { PG_BIG, PG_CAP, pgTable, mainSpareN: (r) => mainSpare(r), MAIN_FAR, farOf, tamaAddr, setFarRom: (r) => { farRom = r; }, SPARE_FEW, SPARE_FIX, mainSpareOf, mainSpareFew, MENU_ROOM, MENU_ROOM_LEN, PACK_OPT, PACK_ASK, PACK_FEW, DETECT_TAG, tamaNeedsLz, mainNeedsPack, lzCount, appsPacked, doomLinks, doomUnlink, DOOM_LINK, packMain, lzEnc, lzDec, lzPack, lzUnpack, tamaLzCan, GUEST_LZ, doomCfg, doomParts, gbTrim, gbUntrim, hiFree, t7Outdated, wolfSod, wolfSodEmbedded, smsEmbedded, smsDetect, smsGameGear, smsTitle, SMS_MAGIC, SMS_KEYS_DEFAULT, abEmbedded, abHex, abTitle, AB_MAGIC, AB_KEYS_DEFAULT, AB_SAVE, AB_MAX, pmEmbedded, pmDetect, pmTooBig, pmBiosDetect, pmTitle, PM_MAGIC, PM_KEYS_DEFAULT, PM_SAVE, PM_BIOS_AT, wolfEmbedded, wolfInfo, wolfPackOk, WOLF_MAGIC, WOLF_KEYS_DEFAULT, gbEmbedded, gbcEmbedded, gbIsColor, gbDetect, gbColorOnly, gbTitle, GB_MAGIC, GB_KEYS_DEFAULT, emuOptGet, emuOptSet, emuSessGet, emuSessSet, v1Embedded, v3Embedded, v3Detect, v1Detect, v1Name, v1Clock, v1Patch, v1FromRom, v1Upgrade, V1_MAGIC, installApp, dlcStores, dlcAreas, psStamp, psStampGet, psSessStamp, PS_STAMP, saveFlag, saveFlagGet, SAVE_FLAG, dlcRoute, dlcAdd, dlcFree, dlcSlots, dlcRecord, dlcPut, dlcName, emuDetect, sceneTable, packGuest, emuPatch, emuUpgrade, emuRemove, t7Embedded, t7Detect, t7Kind, appsPlace, appsRead, appsClear, appReserved, neonRom, extraKind, extraName, extraSize, extraCfg, t7XName, T7X_SAVE, APPX_MAX, t7FigDetect, t7FigData, t7FigName, t7Cfg, t7FromRom, t7Room, t7Patch, t7Upgrade, t7Wall, T7_MAGIC, t18Embedded, t18Detect, t18FromRom, t18Items, t18ItemAdd, t18ItemDel, t18ItemCount, t18RoomReset, t18Points, t18iScan, t18RomWriteGuest, T18_ADULTS, t18AdultFind, t18PicMake, t18PicsWrite, t18PicsRead, t18PicRgba, t18Addrs, t18Cfg, t18Free, t18Low, t18Patch, t18Upgrade, t18Wall, t18ClockGet, t18ClockSet, emuClockGet, emuClockSet, tamaName, emuNfcGet, emuNfcSet, T18_MAGIC, T18_XIP_OFF, T18_SAVE_LEN, OPT_LV, autoGet, autoGetOld, autoSet, STUB_OFF, installedOrigs, embedded, DEVICES, GUEST_OFF, BIG_OFF };
if (typeof module !== 'undefined') module.exports = root.ParamixEmu;
})(typeof window !== 'undefined' ? window : globalThis);
