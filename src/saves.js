/*
 * Paramix Studio: save games in and out of the Paradise.
 *
 * Paradise: the game keeps its progress in the flash after the edition ID page
 * (0xD4A000, Tropical/Glacier 0xD2A000) up to 0xF00000. Exported as a
 * .tamasave (format 3 of the TamaParadise app): every page of that region,
 * the seconds counter of the device and an armed wake alarm, so the app
 * continues instead of starting like a fresh battery. Behind the pages a
 * Paramix trailer ("PMXE", edition, region) that the app ignores and the
 * Studio uses to refuse a save of another edition.
 *
 * TamaEmu: the guest's own save is its flash. Exported as the raw image the
 * TamaEmu app uses (.sav, 4 MB or 8 MB; named after the app's device: plus-color, idl, ps, 4u): packed blocks plus the spare pages
 * the emulator wrote. Importing a .sav works like choosing a firmware.
 *
 * Author: mameise
 */
(function (root) {
'use strict';

const PAGE = 0x1000;
const MAGIC = 'TAMASAVE', VERSION = 3, TRAILER = 0x45584D50;   // "PMXE"
const SET_A = 0xEFE000, SET_B = 0xEFF000, REGION_END = 0xF00000;
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function w32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }

/** Edition 5/6 (Tropical, Glacier) keep their ID page lower. */
function idPage(edition) { return edition === 8 ? 0xD85000 : edition === 5 || edition === 6 || edition === 7 ? 0xD29000 : 0xD49000; }   // 8: Neon Planets (1.7.6)   // 7: Tropical/Glacier with ID 4 (1.7.6)
function region(edition) { return [idPage(edition) + PAGE, REGION_END]; }
const SAVE_FAMILY = true;
function family(edition) { return edition === 8 ? 'neon' : edition === 5 || edition === 6 || edition === 7 ? 'gen3' : edition === 4 ? 'jade' : 'gen1'; }

/* Settings block: CRC-16/ARC over bytes 4..4095 at 0, its inverse at 2. */
function crc16arc(d, from, to) {
  let c = 0;
  for (let i = from; i < to; i++) { c ^= d[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; }
  return c;
}
function settingsOk(p) { const c = crc16arc(p, 4, PAGE); return u16(p, 0) === c && u16(p, 2) === (~c & 0xFFFF); }

// ---------------------------------------------------------------- Paradise
/* 1.7.6 NEON_SAVE: Neon Planets keeps its settings block in a ring of 5 pages behind its ID page (0xD86000..0xD8A000),
 * the newest valid page (highest number at +0xAD0) counts. The other Paradise editions: 0xEFE000 and its copy 0xEFF000. */
const NEON_SAVE = true, RING_N = 5, RING_SEQ = 0xAD0;
function setAddrs(edition) { if (NEON_SAVE && family(edition) === 'neon') { const r = []; for (let i = 0; i < RING_N; i++) r.push(idPage(edition) + PAGE * (i + 1)); return r; } return [SET_A, SET_B]; }
/** The valid settings block of a save: { at, p } (Neon: the newest page of the ring) or null. */
function setOf(pages, edition) {
  let best = null;
  for (const a of setAddrs(edition)) {
    const p = pages.get(a); if (!p || p.length !== PAGE || !settingsOk(p)) continue;
    if (!best) { best = { at: a, p }; if (!(NEON_SAVE && family(edition) === 'neon')) break; continue; }
    if (((u32(p, RING_SEQ) - u32(best.p, RING_SEQ)) | 0) > 0) best = { at: a, p };
  }
  return best;
}
/** Pages of the save region from a 16 MB image (all of them, empty ones too). */
function paraFromImage(img, edition) {
  const [a, b] = region(edition), pages = new Map();
  for (let p = a; p < b; p += PAGE) pages.set(p, img.slice(p, p + PAGE));
  return pages;
}
/**
 * .tamasave from pages (Map address -> 4 KB). clock: { counter, ctrl } of the device or null.
 */
function paraEncode(pages, edition, clock, now = Math.floor(Date.now() / 1000)) {
  const counter = clock ? clock.counter >>> 0 : 0;
  const alarm = counter ? counter - 1 : 0, status = counter ? 0x100 : 0;   // armed, as the app does when it puts the console away
  // the always powered system registers as the app stores them (clock and PLL as the firmware sets them)
  const regs = counter ? [[0x000, 0xC051], [0x004, 0xA55A0000], [0x00C, 4], [0x010, 0], [0x018, 0x21], [0x020, 0x42], [0x050, 0],
    [0x100, 0x157EB7], [0x108, 0], [0x10C, 0x1FFFFD], [0x110, 0], [0x200, clock.ctrl & 0x80 ? clock.ctrl >>> 0 : 0xE0], [0x204, 0],
    [0x210, 0], [0x214, 0], [0x218, 0], [0x230, alarm], [0x234, status], [0x300, 0x10]] : [];
  const list = [...pages.keys()].sort((x, y) => x - y);
  const size = 36 + 8 * regs.length + 4 + list.reduce((n, a) => n + 8 + pages.get(a).length, 0) + 16;
  const out = new Uint8Array(size);
  for (let i = 0; i < 8; i++) out[i] = MAGIC.charCodeAt(i);
  w32(out, 8, VERSION);
  w32(out, 12, counter ? now : 0); w32(out, 16, 0);              // u64 time stamp (seconds since 1970)
  w32(out, 20, counter); w32(out, 24, alarm); w32(out, 28, status); w32(out, 32, regs.length);
  let o = 36;
  for (const [k, v] of regs) { w32(out, o, k); w32(out, o + 4, v); o += 8; }
  w32(out, o, list.length); o += 4;
  for (const a of list) { const d = pages.get(a); w32(out, o, a / PAGE); w32(out, o + 4, d.length); out.set(d, o + 8); o += 8 + d.length; }
  w32(out, o, TRAILER); w32(out, o + 4, edition); w32(out, o + 8, region(edition)[0]); w32(out, o + 12, region(edition)[1]);
  return out;
}
/** Write a decoded save back as it was (time stamp, clock, registers kept). */
function paraWrite(save, edition) {
  const regs = save.regs || [], list = [...save.pages.keys()].sort((x, y) => x - y);
  const size = 36 + 8 * regs.length + 4 + list.reduce((n, a) => n + 8 + save.pages.get(a).length, 0) + 16;
  const out = new Uint8Array(size);
  for (let i = 0; i < 8; i++) out[i] = MAGIC.charCodeAt(i);
  w32(out, 8, VERSION);
  w32(out, 12, save.stamp % 4294967296); w32(out, 16, Math.floor(save.stamp / 4294967296));
  w32(out, 20, save.counter); w32(out, 24, save.alarm); w32(out, 28, save.status); w32(out, 32, regs.length);
  let o = 36;
  for (const [k, v] of regs) { w32(out, o, k); w32(out, o + 4, v); o += 8; }
  w32(out, o, list.length); o += 4;
  for (const a of list) { const d = save.pages.get(a); w32(out, o, a / PAGE); w32(out, o + 4, d.length); out.set(d, o + 8); o += 8 + d.length; }
  const ed = edition || save.edition;
  w32(out, o, TRAILER); w32(out, o + 4, ed); w32(out, o + 8, region(ed)[0]); w32(out, o + 12, region(ed)[1]);
  return out;
}
/** Read a .tamasave (format 3). Throws on anything else. */
function paraDecode(b) {
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 8)) !== MAGIC) throw new Error('not a Paradise save (.tamasave)');
  if (u32(b, 8) !== VERSION) throw new Error('unknown save version ' + u32(b, 8));
  const stamp = u32(b, 12) + u32(b, 16) * 4294967296, counter = u32(b, 20), alarm = u32(b, 24), status = u32(b, 28);
  const nr = u32(b, 32); let o = 36;
  const regs = [];
  for (let i = 0; i < nr; i++) { if (o + 8 > b.length) throw new Error('save is cut off'); regs.push([u32(b, o), u32(b, o + 4)]); o += 8; }
  if (o + 4 > b.length) throw new Error('save is cut off');
  const np = u32(b, o); o += 4;
  const pages = new Map();
  for (let i = 0; i < np; i++) {
    if (o + 8 > b.length) throw new Error('save is cut off');
    const a = u32(b, o) * PAGE, n = u32(b, o + 4); o += 8;
    if (o + n > b.length) throw new Error('save is cut off');
    pages.set(a, b.slice(o, o + n)); o += n;
  }
  let edition = 0;
  if (o + 16 <= b.length && u32(b, o) === TRAILER) edition = u32(b, o + 4);
  return { stamp, counter, alarm, status, regs, pages, edition };
}
/**
 * Can this save go onto a device of this edition? Returns { errors, warnings, pages (only the
 * save region, full 4 KB), complete }.
 */
function paraCheck(save, edition) {
  const errors = [], warnings = [], [a, b] = region(edition), pages = new Map();
  // 1.7.6 SAVE_FAMILY: the field switch changes the ID (Land/Water/Sky, Tropical/Glacier and their Forest/Sky): a save
  // of the same firmware fits, before a save from Tropical was refused on the device once it had switched to Glacier
  if (save.edition && (SAVE_FAMILY ? family(save.edition) !== family(edition) : save.edition !== edition)) errors.push({ code: 'saveOtherEd', p: { s: save.edition, d: edition } });
  let outside = 0;
  for (const [p, d] of save.pages) {
    if (p < a || p >= b || d.length !== PAGE) { outside++; continue; }
    pages.set(p, d);
  }
  if (outside) warnings.push({ code: 'saveOutside', p: { n: outside } });
  const so = setOf(pages, edition), set = so ? so.p : null;
  if (!set) errors.push({ code: 'saveNoSettings' });
  else if ((u16(set, 12) === 0x016D) !== (family(edition) === 'gen3' || family(edition) === 'neon')) errors.push({ code: 'saveFamily' });
  let complete = true;
  for (let p = a; p < b; p += PAGE) if (!pages.has(p)) { complete = false; break; }
  // NEON_SAVE: ring pages the save lacks are erased on the device, so an older page there cannot win over the save
  if (NEON_SAVE && family(edition) === 'neon' && set) for (const r of setAddrs(edition)) if (!pages.has(r)) pages.set(r, new Uint8Array(PAGE).fill(0xFF));
  if (!complete) warnings.push({ code: 'saveIncomplete' });
  return { errors, warnings, pages, complete };
}
/** Seconds counter to set on the device: the saved one plus the time since. */
function paraClock(save, now = Math.floor(Date.now() / 1000)) {
  if (!save.counter || !save.stamp) return null;
  return (save.counter + Math.max(0, now - save.stamp)) >>> 0;
}

// ---------------------------------------------------------------- change a Paradise save (1.6.8)
// The pet in the settings block: +4/+6 character, +0x10 sickness, +0x18 bits 2..4 stage, +0x1C hunger 0..6,
// +0x1D happiness 0..20. Planet level: low nibble = level, high nibble = level already celebrated.
const PET = { gen1: { tama: 0x104, level: 0x7C }, jade: { tama: 0x108, level: 0x7C }, gen3: { tama: 0x114, level: 0x88 }, neon: { tama: 0x114, level: 0x88 } };
function paraSettings(save, edition) { const so = setOf(save.pages, edition || save.edition); return so ? so.p : null; }
/** What the save says about the pet: { level, id, stage, hunger, happy, sick } or null. */
function paraPet(save, edition) {
  const p = paraSettings(save, edition), o = PET[family(edition)]; if (!p || !o) return null;
  const t = o.tama;
  return { level: p[o.level] & 15, id: u16(p, t + 4), stage: (p[t + 0x18] >> 2) & 7, hunger: p[t + 0x1C], happy: p[t + 0x1D], sick: p[t + 0x10] };
}
/**
 * Changed copy of the save. ch: { level, id, stage, care } (each optional). A new character goes
 * into the settings block and into the pet's own file (pages with the old character in the header).
 */
const TAMA_ANY = true;
function paraPetSet(save, edition, ch) {
  const so = setOf(save.pages, edition), p0 = so ? so.p : null, o = PET[family(edition)], sets = setAddrs(edition);
  if (!p0 || !o) throw new Error('the save has no settings block');
  const t = o.tama, p = p0.slice(), pages = new Map(save.pages);
  const old = u16(p, t + 4);
  if (ch.level !== undefined) { const v = Math.max(0, Math.min(10, ch.level | 0)), now = p[o.level] & 15; p[o.level] = v > now ? (p[o.level] & 0xF0) | v : (v << 4) | v; }
  if (ch.id) {
    p[t + 4] = ch.id & 255; p[t + 5] = ch.id >> 8; p[t + 6] = ch.id & 255; p[t + 7] = ch.id >> 8;
    if (ch.stage) p[t + 0x18] = (p[t + 0x18] & ~0x1C) | ((ch.stage & 7) << 2);
    let found = 0;
    if (old && old !== ch.id) for (const [a, d] of save.pages) {
      if (sets.includes(a) || d.length !== PAGE) continue;
      // 1.7.2 TAMA_ANY: a bred Tama's file was not found (GitHub): small number at +8, character at +0x0C or +0x0E
      if (TAMA_ANY ? (u32(d, 8) === 0 || u32(d, 8) > 255 || (u16(d, 14) !== old && u16(d, 12) !== old)) : (u32(d, 8) !== 1 || u16(d, 14) !== old)) continue;
      const n = d.slice(); found++;
      if (!TAMA_ANY || u16(n, 14) === old) { n[14] = ch.id & 255; n[15] = ch.id >> 8; }
      if (u16(n, 12) === old) { n[12] = ch.id & 255; n[13] = ch.id >> 8; }
      if (u16(n, 0x10A) === old) { n[0x10A] = ch.id & 255; n[0x10B] = ch.id >> 8; }
      pages.set(a, n);
    }
    if (TAMA_ANY && old && old !== ch.id && !found) throw new Error('the Tama\'s own file is not in the save, the Tama would not change');
  }
  if (ch.care) { p[t + 0x1C] = 6; p[t + 0x1D] = 20; p[t + 0x10] = 0; }
  const c = crc16arc(p, 4, PAGE); p[0] = c & 255; p[1] = c >> 8; p[2] = ~c & 255; p[3] = (~c >> 8) & 255;
  if (NEON_SAVE && family(edition) === 'neon') pages.set(so.at, p);   // the newest page of the ring, in place
  else { pages.set(SET_A, p); pages.set(SET_B, p.slice()); }
  return Object.assign({}, save, { pages });
}

// ---------------------------------------------------------------- game clock (1.7.7 DEV_CLOCK, as ParaLab 0.2.58)
/* The settings block holds the clock base (+0x0C days since 2025-01-01, +0x10 seconds of the day) and the calendar
 * of the last save (+0x1C six u16: year, month, day, hour, minute, second). Time now = base + RTC seconds counter. */
const DEV_CLOCK = true;
const CLOCK_EPOCH = Date.UTC(2025, 0, 1) / 1000, CLOCK_LIMIT = Date.UTC(2100, 0, 1) / 1000, DAY_S = 86400;
function calFields(d) { return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]; }
function savedCal(p) {
  const f = []; for (let i = 0; i < 6; i++) f.push(u16(p, 0x1C + 2 * i));
  const d = new Date(Date.UTC(f[0], f[1] - 1, f[2], f[3], f[4], f[5]));
  return calFields(d).every((v, i) => v === f[i]) ? d.getTime() / 1000 : NaN;
}
/** { now, saved, counter } in seconds (local time as UTC) or null. rtc: { counter, ctrl } of the device. */
function gameClock(p, rtc) {
  if (!DEV_CLOCK || !p || !rtc || (rtc.ctrl & 0x87) !== 0x80) return null;
  const days = u32(p, 0x0C), sec = u32(p, 0x10), base = CLOCK_EPOCH + days * DAY_S + sec, now = base + rtc.counter, saved = savedCal(p);
  if (!Number.isFinite(saved) || sec >= DAY_S || base >= CLOCK_LIMIT || now >= CLOCK_LIMIT || saved < CLOCK_EPOCH || saved > now + DAY_S || now - saved > 366 * DAY_S) return null;
  return { now, saved, counter: rtc.counter };
}
/** Settings block with the clock moved to target (seconds, local time as UTC), sealed; null when out of range. */
function changeGameClock(p, clock, target) {
  const base = target - clock.counter - CLOCK_EPOCH, saved = target - (clock.now - clock.saved);
  if (!Number.isInteger(target) || base < 0 || target >= CLOCK_LIMIT || saved < CLOCK_EPOCH || saved >= CLOCK_LIMIT) return null;
  const o = Uint8Array.from(p);
  w32(o, 0x0C, Math.floor(base / DAY_S)); w32(o, 0x10, base % DAY_S);
  calFields(new Date(saved * 1000)).forEach((v, i) => { o[0x1C + 2 * i] = v & 255; o[0x1D + 2 * i] = v >>> 8; });
  const c = crc16arc(o, 4, PAGE); w32(o, 0, c | ((~c & 0xFFFF) << 16));
  return o;
}
/** Pages to write for a changed settings block (copy first, then the main page; Neon: its page of the ring). */
function clockPlan(edition, at, p) {
  if (NEON_SAVE && family(edition) === 'neon') return new Map([[at, p]]);
  return new Map([[SET_B, p.slice()], [SET_A, p]]);
}

// ---------------------------------------------------------------- TamaEmu
const APP_CFG = 0xA0140, PMXC = 0x43584D50, PG_MAGIC = 0x50584D50, PG_MAX = 64;
const PG_BIG = true, PG_CAP = PG_BIG ? 200 : 64;   // 1.7.7 test31: as emu.js and state.c
const KINDS = { 0: { dev: 'pc', size: 0x400000, app: 'plus-color' }, 1: { dev: 'idl', size: 0x800000, app: 'idl' },
  2: { dev: 'ps', size: 0x800000, app: 'ps' }, 3: { dev: '4u', size: 0x800000, app: '4u' }, 4: { dev: '4u-plain', size: 0x800000, app: '4u-plain' } };
/* 1.7.7 MAIN_FAR (as emu.js): version 6, blocks k >= farK lie at farOff */
function farCfg(sec, c, v) {
  if (v < 6) return {};
  const fo = u32(sec, c + 164), fk = u32(sec, c + 168);
  return fk >= 16 && fk < 128 && fo >= 0xF00000 && fo < 0xFF0000 ? { farOff: fo, farK: fk } : {};
}
/** Settings block of the emulator in an image (or the 4 KB sector at 0xA0000). */
function emuCfg(sec, base = 0xA0000) {
  const c = APP_CFG - base;
  if (u32(sec, c) !== PMXC) return null;
  const v = u32(sec, c + 4), kind = u32(sec, c + 20);
  if (!KINDS[kind]) return null;
  return { version: v, guestOff: u32(sec, c + 8), guestSize: u32(sec, c + 12), saveOff: u32(sec, c + 16), kind, map: sec.slice(c + 24, c + 152), spareEnd: v >= 3 ? u32(sec, c + 152) : 0, lzOff: v >= 5 ? u32(sec, c + 160) : 0, ...farCfg(sec, c, v), ...KINDS[kind] };
}
/**
 * Guest flash (the .sav of the TamaEmu app) from the packed firmware and the spare pages.
 * read(addr, len) gives bytes of the Paradise flash (sync or async).
 */
function lzDec(s, n) {   // LZ4 block (as emu.js)
  const d = new Uint8Array(n).fill(0xFF); let ip = 0, op = 0;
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
/* 1.7.3 test21 LZ_GONE: TamaEmu notes behind its page table which packed blocks the pet erased (four words, then
 * their xor with 0x454E4F47). Those blocks read empty, apart from the parts in spare pages (written after this). */
function lzGoneApply(t, o, g, size) {
  if (t.length < o + 20) return;
  let x = 0x454E4F47; for (let i = 0; i < 4; i++) x = (x ^ u32(t, o + 4 * i)) >>> 0;
  if (x !== u32(t, o + 16)) return;
  for (let b = 0; b < 128 && (b << 16) < size; b++) if ((u32(t, o + 4 * (b >> 5)) >>> (b & 31)) & 1) g.fill(0xFF, b << 16, (b + 1) << 16);
}
async function emuGuestAsync(read, cfg, progress) {
  const out = new Uint8Array(cfg.size).fill(0xFF), nb = cfg.size >> 16;
  let done = 0; const todo = [...cfg.map.subarray(0, nb)].filter((k) => k !== 0xFF).length;
  for (let b = 0; b < nb; b++) {
    let k = cfg.map[b];
    if (k === 0xFF) continue;
    if (k === 0xFE) k = b;
    out.set(new Uint8Array(await read(cfg.farK && k >= cfg.farK ? cfg.farOff + ((k - cfg.farK) << 16) : cfg.guestOff + (k << 16), 0x10000)), b << 16);
    if (progress) progress('read', ++done, todo);
  }
  // 1.7.3 GUEST_LZ: the packed cold blocks (LZ4 parts of 1 KB, see emu.js lzPack)
  if (cfg.lzOff) {
    const t = new Uint8Array(await read(cfg.lzOff, 512));
    for (let b = 0; b < nb; b++) {
      const lp = u32(t, 4 * b); if (!lp || cfg.map[b] !== 0xFF) continue;
      const l = new Uint8Array(await read(cfg.lzOff + lp, 65 * 4)), a0 = u32(l, 0), z0 = u32(l, 256);
      const raw = z0 > a0 ? new Uint8Array(await read(cfg.lzOff + a0, z0 - a0)) : new Uint8Array(0);
      for (let k = 0; k < 64; k++) {
        const a = u32(l, 4 * k) - a0, z = u32(l, 4 * k + 4) - a0, at = (b << 16) + k * 0x400;
        if (z === a) continue;
        out.set(z - a >= 0x400 ? raw.subarray(a, a + 0x400) : lzDec(raw.subarray(a, z), 0x400), at);
      }
    }
  }
  // spare pages (8 KB parts the guest wrote into blocks that are empty in the firmware)
  if (cfg.spareEnd) {
    const lo = (cfg.guestOff + cfg.guestSize + 0x1FFF) & ~0x1FFF, hi = cfg.spareEnd & ~0x1FFF;
    if (hi >= lo + 0x4000) {
      const data = lo + 0x2000; let n = (hi - data) >> 13; if (n > PG_MAX) n = PG_MAX;
      // 1.7.7 test31 PG_BIG: the program takes up to PG_CAP pages where the room holds them (entries 64.. behind the
      // LZ_GONE words); a table of 64 is as before
      const room = (hi - data) >> 13, ent = (i) => i < PG_MAX ? 16 + 2 * i : 16 + 2 * PG_MAX + 20 + 2 * (i - PG_MAX);
      const t = new Uint8Array(await read(lo, PG_BIG ? ent(PG_CAP) : 16 + 2 * PG_MAX + 20));
      if (PG_BIG && u32(t, 4) > PG_MAX && u32(t, 4) === Math.min(PG_CAP, room)) n = u32(t, 4);
      let x = (PG_MAGIC ^ Math.imul(n, 0x9E3779B1)) >>> 0;
      for (let i = 0; i < Math.max(n, PG_MAX); i++) x = (((x << 5) | (x >>> 27)) ^ u16(t, ent(i))) >>> 0;
      if (u32(t, 0) === PG_MAGIC && u32(t, 4) === n && u32(t, 8) === x) {
        lzGoneApply(t, 16 + 2 * PG_MAX, out, cfg.size);   // 1.7.3 test21 LZ_GONE: packed blocks the pet erased
        for (let i = 0; i < n; i++) {
          const v = u16(t, ent(i));
          if (v === 0xFFFF || (v << 13) >= cfg.size) continue;
          if (cfg.map[(v << 13) >> 16] !== 0xFF) continue;          // only blocks that are empty in the firmware
          out.set(new Uint8Array(await read(data + (i << 13), 0x2000)), v << 13);
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- T7Emu
/*
 * The pet's EEPROM (4 KB) in the ROM: two slots of 8 KB from 0x0C1000 (header sector:
 * "T7EE", sequence, page mask, checksum; then the pages). The T7Emu app keeps it as
 * save.bin: page mask (2 bytes) and the 16 pages, 4098 bytes. Same content, so it can go back and forth.
 */
const T7_EE = 0xC1000, T7_EE_MAGIC = 0x45453754, T7_SAVE_LEN = 4098;
function t7Sum(b, o) { let s = 0x7E7E; for (let i = 0; i < 4096; i++) s = (Math.imul(s, 31) + b[o + i]) >>> 0; return s; }
// test27: up to test26 the T7Emu could write its pages 2 bytes off (the flash DMA takes words, its buffer lay at ...2):
// 2 other bytes first, the pages without their last 2. The header sum is over the right pages, so such a slot is found.
function t7Sum2(b, o) { let s = 0x7E7E; for (let i = 2; i < 4096; i++) s = (Math.imul(s, 31) + b[o + i]) >>> 0; return Math.imul(Math.imul(s, 31) >>> 0, 31) >>> 0; }
function t7Slot(img, at) {
  if (u32(img, at) !== T7_EE_MAGIC) return null;
  const sum = u32(img, at + 12), sh = sum === t7Sum(img, at + 0x1000) ? 0 : sum === t7Sum2(img, at + 0x1000) ? 2 : -1;
  if (sh < 0) return null;
  return { seq: u32(img, at + 4), have: u32(img, at + 8) & 0xFFFF, at, sh };
}
function t7Newest(img, ee = T7_EE) { const a = t7Slot(img, ee), b = t7Slot(img, ee + 0x2000); if (a && b) return ((a.seq - b.seq) | 0) > 0 ? a : b; return a || b; }
/** save.bin of the T7Emu app from a 16 MB image (null: the pet has no save yet). base: save area of
 * the T7Emu (0x0C0000, a further one from 1.6.0 its own). */
function t7SaveOut(img, base = 0xC0000) {
  const s = t7Newest(img, base + 0x1000); if (!s) return null;
  const out = new Uint8Array(T7_SAVE_LEN); out[0] = s.have & 255; out[1] = s.have >> 8;
  out.set(img.subarray(s.at + 0x1000 + s.sh, s.at + 0x2000), 2);   // shifted slot: the last 2 bytes stay 0
  return out;
}
function t7SaveCheck(b) { return b && b.length === T7_SAVE_LEN; }
/** save.bin into the image: into the older slot, as the device does. Returns a new image. */
function t7SaveIn(img, save, base = 0xC0000) {
  if (!t7SaveCheck(save)) throw new Error('not a T7Emu save (save.bin, 4098 bytes)');
  const ee = base + 0x1000, out = new Uint8Array(img), cur = t7Newest(img, ee);
  const at = cur && cur.at === ee ? ee + 0x2000 : ee;
  out.fill(0xFF, at, at + 0x2000);
  out.set(save.subarray(2), at + 0x1000);
  w32(out, at, T7_EE_MAGIC); w32(out, at + 4, cur ? (cur.seq + 1) >>> 0 : 1); w32(out, at + 8, save[0] | (save[1] << 8)); w32(out, at + 12, t7Sum(out, at + 0x1000));
  out.fill(0xFF, base, base + 0x1000);          // the running session belongs to the old pet
  return out;
}

root.ParamixSaves = { DEV_CLOCK, gameClock, changeGameClock, clockPlan, setOf, setAddrs, paraSettings, paraPet, paraPetSet, paraWrite, t7SaveOut, t7SaveIn, t7SaveCheck, T7_EE, idPage, region, family, settingsOk, crc16arc, paraFromImage, paraEncode, paraDecode, paraCheck, paraClock, emuCfg, emuGuestAsync, lzGoneApply, KINDS };
if (typeof module !== 'undefined') module.exports = root.ParamixSaves;
})(typeof window !== 'undefined' ? window : globalThis);
