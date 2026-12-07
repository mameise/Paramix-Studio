/*
 * Paramix Studio: Paramix menu in the ROM (field switch, items, Tamapoints).
 *
 * A small program in the ROM, launched like the emulator and DOOM through the stub
 * (hold A and C on the home screen). It can
 *   - switch the field (Land/Water/Sky or Tropical/Glacier), each field with
 *     its own save, which is packed into a slot when switching,
 *   - put items into the bag and set Tamapoints (as in the TamaParadise app),
 *   - launch an installed program (DOOM, TamaEmu).
 * Anything that depends on the edition lives in the program's settings block and is
 * set here (profiles below, measured on the factory images).
 *
 * Location in flash:
 *   without DOOM: program and catalog from 0x0B1000, slots behind the character data
 *   with DOOM:    program, catalog and slots in the free end of the DOOM program region
 */
(function (root) {
'use strict';

const XIP_DEC = 0x11000;
const xip = (off) => 0x10000000 + off - XIP_DEC;
const APP_OFF = 0xA0000, STUB_OFF = 0xB0000, FELD_OFF = 0xB1000, FELD_END = 0xC0000;
const DOOM_CODE = 0xB1000, DOOM_SAVE = 0x10E000;
const SLOT_BASE = 0x830000, SLOT_SIZE = 0x58000, GUEST_OFF = 0x940000;
const FELD_MAGIC = 0x444C4546, SLOT_MAGIC = 0x544C5346, CAT_MAGIC = 0x54414350, PMXC = 0x43584D50, PDMC = 0x434D4450;
const PH_RING = 0x77777771, PH_APP = 0x1234ABCD, PH_FELD = 0x6789EF01, PH_AUTO = 0x66666661, PH_ORIG = [0x22222221, 0x33333331, 0x44444441, 0x55555551];
const HOOK_OFF = [0x40, 0x46, 0x4C, 0x52];
const F_FIELDS = 1, F_BAG = 2, F_TAMA = 4, F_SAVES = 8, F_LAUNCH = 16;
/* 1.7.7 SIX_PL (ZW Cai): the game's Tama File browses all six regions (six.js sixBookApply, helper in the stub page) */
const F_BOOK6 = 256, SIX_BOOK = true;
/* 1.7.7 CARE_AUTO (by ZW Cai, ParaLab): automatic care. A hook on the game's care tick (feld/src/stub/paradise_care.S,
 * paradise_care_game.c) lies in the stub page (16-byte steps, from the top, magic at +0x40); AUTO CARE in the TAMA
 * menu switches it on in the settings block. Per edition: settings in RAM, save layout, tick (offset, words). */
const CARE_EMB = true;   // 1.7.7 test17
const CARE_AUTO = true, CARE_RECORD = 0x40, CARE_MAGIC = 0x45524143, CARE_OPTIONS_MAGIC = 0x32524143, CARE_AUTOPILOT_PATCH = 1;
const CARE_PROFILES = {
  gen1: { layout: 0, settings: 0x18000B9C, tick: [0x22800, 0xB0D0B580, 0x914E904F, 0xFE7BF067] },
  jade: { layout: 1, settings: 0x18000B9C, tick: [0x229A0, 0xB0D0B580, 0x914E904F, 0xF837F06C] },
  gen3: { layout: 2, settings: 0x18000BE4, tick: [0x244BC, 0xB0CEB580, 0x914C904D, 0xFC5BF07D] },
  neon: { layout: 3, settings: 0x18000290, tick: [0x2533C, 0xB0CEB580, 0x914C904D, 0xF96AF07F] },
};
function careTickMatches(rom, [off, original, ...tail], helper) {
  return tail.every((word, i) => u32(rom, off + 4 * (i + 1)) === word) &&
    (helper === undefined ? u32(rom, off) === original : bw(xip(off), xip(helper)).every((h, i) => u16(rom, off + 2 * i) === h));
}
function careFind(rom, stub) {
  for (let a = stub; a + 0x60 <= stub + 0x1000; a += 16) if (u32(rom, a + CARE_RECORD) === CARE_MAGIC && u32(rom, a + 0x58) === CARE_OPTIONS_MAGIC) return a;
  return -1;
}
/* true when put in. Not where the firmware differs or the page has no room. */
function careInstall(rom, stub, profile, bytes) {
  const P = CARE_PROFILES[profile];
  if (!P || !bytes || u32(bytes, CARE_RECORD) !== CARE_MAGIC || u32(bytes, 0x58) !== CARE_OPTIONS_MAGIC || !careTickMatches(rom, P.tick)) return false;
  let at = -1; for (let a = (stub + 0x1000 - bytes.length) & ~15; a >= stub + 0x300; a -= 16) if (isFF(rom, a, bytes.length)) { at = a; break; }
  if (at < 0) return false;
  const code = new Uint8Array(bytes);
  w32(code, 0x44, P.tick[0]); w32(code, 0x48, P.settings); w32(code, 0x4C, P.layout); w32(code, 0x50, P.tick[1]);
  bw(xip(at + 0x54), xip(P.tick[0] + 4)).forEach((h, i) => w16(code, 0x54 + 2 * i, h));
  w32(code, 0x5C, CARE_AUTOPILOT_PATCH); w32(code, 0x60, 0); w32(code, 0x64, 0);
  rom.set(code, at);
  bw(xip(P.tick[0]), xip(at)).forEach((h, i) => w16(rom, P.tick[0] + 2 * i, h));
  return true;
}
function careStrip(rom, stub) {
  const at = careFind(rom, stub); if (at < 0) return;
  const P = Object.values(CARE_PROFILES).find((q) => q.layout === u32(rom, at + 0x4C) && q.tick[0] === u32(rom, at + 0x44) && q.settings === u32(rom, at + 0x48) && q.tick[1] === u32(rom, at + 0x50));
  if (!P || !careTickMatches(rom, P.tick, at)) throw new Error('the care hook does not fit this ROM');
  w32(rom, P.tick[0], P.tick[1]);
}
const sixMod = () => root.ParamixSix || (typeof require !== 'undefined' ? require('./six.js') : null);
/* GPLAY (1.7.2 test14): play time in DOOM, Wolfenstein, Game Boy and Master System earns Tamapoints (the programs read
 * this flag from the menu's settings block, see emu/src/emu/gplay.h). Only in a ROM with the Paradise. */
const F_GPLAY = 64, GPLAY = true;
/*
 * Launcher ROM (1.6.8): the handlers of every scene after the setup point to the stub's launch entry
 * (+0x20), so the menu comes up instead of the game. The setup scenes below stay. The original handlers
 * are kept in the stub page at +0x400 ("PLNC", count, then per scene: table offset, four handlers).
 */
const LAUNCH_ENTRY = 0x20, LREC_OFF = 0x400, LREC_MAGIC = 0x434E4C50;
// Only the game's own scenes (home, care, events, lab, shop, space); the setup and everything not clearly part of the
// game stay (also SETTING_*: the clock after "continue" may use it). Measured in the Paradise emulator (1.6.8): the four
// handlers 8 bytes behind a scene's name belong to the NEXT scene of the table (the setup runs, in this naming,
// OSEWAGAME_03, STARTUP, CORRECTTIME, LANGUAGE, DATETIME, BIRTHDAY, i.e. really STARTUP, INITIAL_LOGO, LANGUAGE,
// DATETIME, BIRTHDAY, PLANETNAME). So scene N is redirected in the entry of the scene before it.
const LAUNCH_SCENE = /^PSID_(HOME|HOME_\w+|OSEWA_\w+|CELL_STATUS|LABOMENU\w*|LBMENU_\w+|INFO_\w+|SHOP_\w+|BOOK_\w+|HELP_\w+|EVENT_\w+|LABOGAME_\w+|OSEWAGAME_\w+|TAMASPACE_\w+)$/;
const isHandler = (v) => v >= 0x10000000 && v < 0x10100000 && (v & 1) === 1;
/*
 * Per redirected scene a block of 52 bytes in the trampoline pages (behind the menu program): table offset, the four
 * original handlers, then four trampolines "ldr.w r12, <original>; b.w <stub + 0x2C>". The stub starts the menu only
 * once the Paradise has a save, otherwise it jumps to r12 (the original), so a setup after a reset finishes normally.
 * The stub page holds at +0x400: "PLNC", count, offset of the trampoline pages.
 */
const LCHECK_ENTRY = 0x2C, TBLK = 52;
function launchScenes(tab) {
  const ent = Object.entries(tab).sort((x, y) => x[1] - y[1]), r = [];
  for (let i = 1; i < ent.length; i++) if (LAUNCH_SCENE.test(ent[i][0])) r.push(ent[i - 1][1]);
  return r;
}
function launchSize(out, tab) { return page(TBLK * launchScenes(tab).filter((o) => [0, 1, 2, 3].every((k) => isHandler(u32(out, o + 12 + 4 * k)))).length); }
/** Thumb-2 b.w from address `from` to `to` (both in the XIP window): two halfwords */
function bw(from, to) {
  const off = to - (from + 4), S = off < 0 ? 1 : 0, imm = off >>> 1;
  const imm11 = imm & 0x7FF, imm10 = (imm >>> 11) & 0x3FF, I2 = (imm >>> 21) & 1, I1 = (imm >>> 22) & 1;
  const J1 = (~I1 ^ S) & 1, J2 = (~I2 ^ S) & 1;
  return [0xF000 | (S << 10) | imm10, 0x9000 | (J1 << 13) | (J2 << 11) | imm11];
}
function launchRedirect(out, tab, stubOff, tOff) {
  const list = launchScenes(tab).filter((o) => [0, 1, 2, 3].every((k) => isHandler(u32(out, o + 12 + 4 * k))));
  if (list.length > 200) throw new Error('too many scenes');
  out.fill(0xFF, tOff, tOff + page(TBLK * list.length));
  list.forEach((o, i) => {
    const b = tOff + TBLK * i;
    w32(out, b, o);
    for (let k = 0; k < 4; k++) {
      w32(out, b + 4 + 4 * k, u32(out, o + 12 + 4 * k));
      const t = b + 20 + 8 * k, lit = b + 4 + 4 * k, imm = ((t + 4) & ~3) - lit;   // literal behind: ldr.w r12, [pc, #-imm]
      w16(out, t, 0xF85F); w16(out, t + 2, 0xC000 | imm);
      const [h1, h2] = bw(xip(t + 4), xip(stubOff) + LCHECK_ENTRY); w16(out, t + 4, h1); w16(out, t + 6, h2);
      w32(out, o + 12 + 4 * k, xip(t) | 1);
    }
  });
  const at = stubOff + LREC_OFF;
  out.fill(0xFF, at, stubOff + 0x1000);
  w32(out, at, LREC_MAGIC); w32(out, at + 4, list.length); w32(out, at + 8, tOff);
}
/** Undo launchRedirect (the record in the stub page and the trampoline pages). */
function launchRestore(out, stubOff) {
  const at = stubOff + LREC_OFF;
  if (u32(out, at) !== LREC_MAGIC) return false;
  const n = Math.min(u32(out, at + 4), 200), tOff = u32(out, at + 8);
  if (tOff < 0x90000 || tOff + TBLK * n > 0x110000) return false;
  for (let i = 0; i < n; i++) { const b = tOff + TBLK * i, o = u32(out, b); for (let k = 0; k < 4; k++) w32(out, o + 12 + 4 * k, u32(out, b + 4 + 4 * k)); }
  out.fill(0xFF, tOff, tOff + page(TBLK * n));
  out.fill(0xFF, at, at + 12);
  return true;
}
/** Is the ROM a launcher ROM (menu with the launch flag)? */
function isLaunch(rom, tpl) { const f = feldFind(rom, tpl); return !!f && f.version >= 2 && (f.flags & F_LAUNCH) !== 0; }
// Six fields (six.js): helper page at 0x10F000, set byte in the settings block
const SIX_OFF = 0x10F000, SIX_MAGIC = 0x31584953, SIX_FLAG = 0xF04, CODE_END = 0x10F000;
const isSix = (rom) => rom.length > SIX_OFF + 4 && u32(rom, SIX_OFF) === SIX_MAGIC;
/* 1.7.2: lab games per start field (six fields version 7): a fresh field from the menu gets its game family
   in the settings byte 0xF05 (0 Tropical/Glacier, 1 Land/Water/Sky, 2 Forest = Jade Forest). Switching the
   field in the game leaves the byte alone. */
const FELD_GAMES = true, SIX_GAMES_FAM = 0xF05;
const sixGames = (rom) => FELD_GAMES && isSix(rom) && u32(rom, SIX_OFF + 4) >= 7 && (u32(rom, SIX_OFF + 32) & 4) === 4;

const rgb = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
/*
 * Editions. ID page: word 0 = ID, footer u16 h0, u16 h1, C minus ID,
 * inverse. Factory settings (0xEFE000/0xEFF000): zeros and these bytes, plus the
 * checksum, which the program computes itself. Bag and money as in the app.
 */
const GEN3_ID4 = true, ED_GEN3_4 = 7;
const PROFILES = [
  { name: 'gen1', idPage: 0xD49000, edIds: [1, 2, 3], ids: [1, 2, 3], names: ['LAND', 'WATER', 'SKY'], h: [1, 4], c: 0x70169E2C,
    cols: [rgb(80, 200, 60), rgb(40, 120, 255), rgb(120, 210, 255)], fieldByte: 439,
    common: [[8, 0x11], [16, 0xc0], [17, 0xa8], [168, 1], [576, 0x3f], [577, 0x1f], [1856, 1]],
    field: [[[4, 0x0c], [170, 2], [439, 0]], [[4, 4], [170, 1], [439, 1]], [[4, 4], [170, 1], [439, 2]]],
    bag: [0xb4, 0x240, 0x740], tama: 0x104, level: 0x7C },
  // Jade Forest: one ID (4), three fields in the save (byte 443): LAND, WATER, FOREST (texts 14 to 16 in the ROM).
  // 1.6.9: the block has 4 bytes more from about 0xf8 on (the firmware's offsets from 0x114 are 4 higher than Land's):
  // the bag list is at 0x244 and its amounts at 0x744 (count getter LDR [r0,#0x740] from block + 4), the money stays at 0xb4
  { name: 'jade', idPage: 0xD49000, edIds: [4], ids: [0, 0, 0], names: ['LAND', 'WATER', 'FOREST'], h: [2, 0], c: 0x849633DB,
    cols: [rgb(80, 200, 60), rgb(40, 120, 255), rgb(60, 190, 110)], fieldByte: 443,
    common: [[4, 4], [8, 17], [16, 192], [17, 168], [168, 1], [170, 3], [580, 63], [581, 31], [1860, 1]],
    field: [[[443, 0]], [[443, 1]], [[443, 2]]], bag: [0xb4, 0x244, 0x744], tama: 0x108, level: 0x7C },
  // Tropical and Glacier: same firmware, three fields (byte 499): TROPICAL, ICE (Glacier), FOREST
  // 1.7.6 GEN3_ID4 (User: Forest and Sky kept the ID of the save before, the special characters there never came): the
  // Tropical/Glacier firmware takes the ID 4, 5 or 6 and makes the home of it (1/5 first, 2/6 second, 3/4 third), so
  // Forest and Sky get the ID 4. Read back, such a page counts as edition 7 (Tropical/Glacier family, third home).
  { name: 'gen3', idPage: 0xD29000, edIds: [5, 6], ids: GEN3_ID4 ? [5, 6, 4] : [5, 6, 0], names: ['TROPICAL', 'GLACIER', 'FOREST'], h: [3, 1], c: 0x96CB83B8,
    cols: [rgb(255, 150, 60), rgb(150, 220, 255), rgb(60, 190, 110)], fieldByte: 499,
    common: [[4, 4], [8, 17], [12, 109], [13, 1], [16, 192], [17, 168], [180, 1], [182, 1], [624, 62], [625, 31], [1904, 1]],
    field: [[[499, 0]], [[499, 1]], [[499, 2]]], bag: [0xc0, 0x270, 0x770], tama: 0x114, level: 0x88 },
];
/* 1.7.6 NEON_FELD: Neon Planets (ID 7 at 0xD85000 with its own footer, edition 8 in the Studio). Its planets switch in the
 * game itself, so no fields here. The settings block is a ring of 5 pages behind the ID page (menu flag F_RING), its
 * layout is that of Tropical/Glacier with the item list 0x14 further (measured in the emulator: Tamapoints at 0xC0,
 * planet level 0x88, pet 0x114, items 0x284, counts 0x784). */
const NEON_FELD = true, F_RING = 128;
if (NEON_FELD) PROFILES.push({ name: 'neon', idPage: 0xD85000, edIds: [8], ids: [], names: ['COSMIC', 'NEW TAMA', 'TAMA'], h: [0, 0], c: 0x99431749,
  cols: [], fieldByte: 0xFFFF, common: [], field: [], bag: [0xc0, 0x284, 0x784], tama: 0x114, level: 0x88, ring: true, types: [7, 8, 9] });
const NAMES = { 1: 'Land', 2: 'Water', 3: 'Sky', 4: 'Jade Forest', 5: 'Tropical', 6: 'Glacier', 7: 'Tropical/Glacier', 8: 'Neon Planets' };
/* Tropical/Glacier with six fields: the second three are slots 0..2 with the set byte 1. */
function profileOf(rom, p) {
  if (!isSix(rom)) return p;
  const g = PROFILES[0];
  if (p.name === 'gen3') {
    const fam = sixGames(rom) ? [0, 0, 2, 1, 1, 1] : null, field = p.field.concat(p.field.map((f) => f.concat([[SIX_FLAG, 1]])));
    return Object.assign({}, p, {
      ids: p.ids.concat(p.ids), names: p.names.concat(g.names), cols: p.cols.concat(g.cols),
      field: fam ? field.map((f, i) => f.concat([[SIX_GAMES_FAM, fam[i]]])) : field, six: SIX_FLAG, sixMap: [0, 1, 2, 255, 3, 4, 5, 255],
    });
  }
  // Jade Forest: Sky is slot 1 (Water) with the set byte
  if (p.name === 'jade') return Object.assign({}, p, {
    ids: p.ids.concat([0]), names: p.names.concat(['SKY']), cols: p.cols.concat([g.cols[2]]),
    field: p.field.concat([[[p.fieldByte, 1], [SIX_FLAG, 1]]]), six: SIX_FLAG, sixMap: [0, 1, 2, 255, 0, 3, 2, 255],
  });
  return p;
}
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function w16(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; }
function w32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
function isFF(b, a, n) { for (let i = a; i < a + n; i++) if (b[i] !== 0xFF) return false; return true; }
const page = (n) => (n + 0xFFF) & ~0xFFF;
function b64(s) {
  if (typeof atob === 'function') { const t = atob(s); const o = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) o[i] = t.charCodeAt(i); return o; }
  return new Uint8Array(Buffer.from(s, 'base64'));
}
function findWord(b, v, from = 0, to = b.length) { for (let i = from; i + 4 <= to; i += 2) if (u32(b, i) === v) return i; return -1; }

/** Edition of the ROM: { profile, id } or null. */
function edition(rom) {
  // 1.7.3 test11: the ID page with a fitting footer first, Tropical/Glacier before Land (a Glacier was read as Land:
  // at 0xD49000 it has save data whose first word can be 1..6); without a footer the first word as before
  // 1.7.3 test13: a clean ROM keeps its ID page at CLEAN_ID (top, so 0xD49000 does not split the room for programs)
  if (NEON_FELD) { const np = PROFILES.find((q) => q.name === 'neon'), a = np.idPage;
    for (const at of [a, CLEAN_ID]) if (at + 0x1000 <= rom.length && u32(rom, at) === 7) { const k = u32(rom, at + 0xFF8); if (((k + 7) >>> 0) === np.c && u32(rom, at + 0xFFC) === (~k >>> 0)) return { profile: np, id: 8, at }; } }
  for (const at of [null, CLEAN_ID]) for (const p of PROFILES.slice().reverse()) {
    if (p.ring) continue;
    const a = at || p.idPage; if (a + 0x1000 > rom.length) continue;
    const id = u32(rom, a), k = u32(rom, a + 0xFF8);
    if (p.edIds.includes(id) && ((k + id) >>> 0) === p.c && u32(rom, a + 0xFFC) === (~k >>> 0)) return { profile: p, id, at: a };
    if (GEN3_ID4 && p.name === 'gen3' && id === 4 && ((k + id) >>> 0) === p.c && u32(rom, a + 0xFFC) === (~k >>> 0)) return { profile: p, id: ED_GEN3_4, at: a };
  }
  for (const p of PROFILES) {
    if (p.ring) continue;
    const id = u32(rom, p.idPage);
    if (p.edIds.includes(id)) return { profile: p, id, at: p.idPage };
  }
  return null;
}
/** Family of an edition ID (same firmware, only the active field differs): 'gen1' (Land, Water, Sky), 'jade', 'gen3'. */
function familyOf(id) { if (GEN3_ID4 && id === ED_GEN3_4) return 'gen3'; const p = PROFILES.find((q) => q.edIds.includes(id)); return p ? p.name : null; }
/** Edition ID (1 Land ... 6 Glacier) or 0. */
function feldId(rom) { const e = edition(rom); return e ? e.id : 0; }
/** Does this ROM support the field switch? (every recognized edition has three fields) */
function canFields(rom) { const e = edition(rom); return !!e && !e.profile.ring; }   // Neon: its planets switch in the game
/** The fields of this ROM (names). */
function fieldNames(rom) { const e = edition(rom); return e && !e.profile.ring ? profileOf(rom, e.profile).names.map(cap) : []; }
/** Active field (name), read from the save. */
function fieldNow(rom) {
  const e = edition(rom); if (!e) return '';
  if (e.profile.ring) return NAMES[e.id];
  const P = profileOf(rom, e.profile);
  let f = rom[0xEFE000 + P.fieldByte];
  if (P.six && f < 4) f = P.sixMap[(rom[0xEFE000 + P.six] === 1 ? 4 : 0) + f];
  return f < P.names.length ? cap(P.names[f]) : NAMES[e.id];
}

/** Program in the ROM: 0 none, 1 DOOM, 2 emulator (TamaEmu, T7Emu or T18Emu, see emuType). */
function appKind(rom) {
  if (u32(rom, APP_OFF + 0x140) === 0x37584D50) return 2;   // "PMX7": T7Emu
  if (u32(rom, APP_OFF + 0x140) === 0x38584D50) return 2;   // "PMX8": T18Emu
  if (u32(rom, APP_OFF + 0x140) === 0x31584D50) return 2;   // "PMX1": V1Emu (1.6.8)
  if (u32(rom, APP_OFF + 0x140) !== PMXC) return 0;
  for (let i = 0x140; i < 0x400; i += 4) if (u32(rom, APP_OFF + i) === PDMC) return 1;
  return 2;
}

/*
 * Where is the stub? Normally at 0x0B0000 (shared with the emulator and DOOM).
 * In editions whose firmware code still occupies that spot (Tropical, Glacier),
 * right after the code in the first free region below 0x110000.
 */
function freeStubOff(rom) {
  if (isFF(rom, STUB_OFF, 0x2000)) return STUB_OFF;
  let p = 0x10F000;
  while (p > 0x90000 && isFF(rom, p - 0x1000, 0x1000)) p -= 0x1000;
  return p;
}
function feldAt(rom, stubOff, ph) {
  const v = u32(rom, stubOff + ph);
  if (v < 0x10000000 || v >= 0x11000000) return null;
  const off = v - 0x10000000 + XIP_DEC;
  const c = off + 0x140;
  if (off + 0x200 > rom.length || u32(rom, c) !== FELD_MAGIC) return null;
  const version = u32(rom, c + 4);
  const f = { off, stubOff, version, slotOff: u32(rom, c + 8), slotSize: u32(rom, c + 12), nslots: u32(rom, c + 16), flags: F_FIELDS, catOff: 0, catN: 0 };
  if (version >= 2) { f.flags = u32(rom, c + 36); f.catOff = u32(rom, c + 272); f.catN = u32(rom, c + 276); }
  f.slotOff2 = version >= 4 ? u32(rom, c + 364) : 0; f.slotN1 = version >= 4 ? u32(rom, c + 368) : 0;
  return f;
}
/** Flash address of slot i (from menu version 4 the slots can lie in two regions). */
function slotAddr(f, i) { return f.slotOff2 && f.slotN1 && i >= f.slotN1 ? f.slotOff2 + (i - f.slotN1) * f.slotSize : f.slotOff + i * f.slotSize; }
/** Is the menu installed? Returns { off, stubOff, version, slotOff, slotSize, nslots, flags, catOff, catN } or null. */
function feldFind(rom, tpl) {
  const ph0 = findWord(tpl, PH_FELD);
  if (ph0 < 0) return null;
  // older stubs: menu address at 0xF0 (up to 1.2.6), 0x118 (1.2.7) and 0x148 (1.6.0 to 1.6.7)
  for (const ph of [...new Set([ph0, 0xF0, 0x118, 0x148])]) {
    const f = feldAt(rom, STUB_OFF, ph);
    if (f) return f;
    for (let p = 0x90000; p < 0x110000; p += 0x1000) { const g = p !== STUB_OFF && feldAt(rom, p, ph); if (g) return g; }
  }
  return null;
}

/* 1.7.8 FORK_GUARD (GitHub: shops sold items without names after a device with a fork-built ROM got this Studio's ROM
 * with its saves kept): the fork's Neon import keeps its code and item records in the page 0x107000 (header "NGRW",
 * manifests "NZI1"/"NZN1" with their complement) and its menu has own flags (0x200..0x2000). This Studio puts six-field
 * saves there and does not know the imported items, so such a ROM or device save must not be mixed with ours. */
const FORK_GUARD = true, FORK_FLAGS = 0x3E00;
function forkMarks(rom, tpl) {
  if (!FORK_GUARD || !rom || rom.length < 0x108000) return false;
  const v = u32(rom, 0x107004);
  if (u32(rom, 0x107000) === 0x5747524E && (v === 1 || v === 2) && (u32(rom, 0x107008) & ~1) === 16) return true;
  for (const [m, at] of [[0x31495A4E, 0x107FD0], [0x314E5A4E, 0x107FE0]]) if (u32(rom, at) === m && u32(rom, at + 8) === (~u32(rom, at + 4) >>> 0)) return true;
  if (tpl) { const f = feldFind(rom, tpl); if (f && f.version >= 2 && (f.flags & FORK_FLAGS)) return true; }
  return false;
}
/** More programs of the menu (version 5): { name0, apps: [{ src, name }] } (empty without). */
function feldApps(rom, tpl) {
  const f = feldFind(rom, tpl), r = { name0: '', apps: [] };
  if (!f || f.version < 5) return r;
  const c = f.off + 0x140, str = (o) => { let t = ''; for (let k = 0; k < 12 && rom[o + k]; k++) t += String.fromCharCode(rom[o + k]); return t; };
  r.name0 = str(c + 380);
  const n = Math.min(u32(rom, c + 392), f.version >= 8 ? 12 : 6);
  for (let i = 0; i < n; i++) { const o = i < 6 ? c + 396 + 16 * i : c + 504 + 16 * (i - 6); r.apps.push({ src: u32(rom, o), name: str(o + 4) }); }
  // 1.6.9 test13 (version 9): main program of the start device out of the list, start when switched on
  if (f.version >= 9) { r.v9 = true; r.mainSrc = u32(rom, c + 600); r.auto = (u32(rom, c + 604) & 1) === 1; r.noClock = (u32(rom, c + 604) & 2) === 2; }   // 1.7.3 test7: clean ROM, clock not asked at the start
  if (f.version >= 7) r.dl = u32(rom, c + 500);   // test20: the flash app of the start device (DOWNLOAD)
  return r;
}
/** Saved slots (raw bytes) of a ROM with the menu, for moving them over. */
/*
 * Saved fields and the shared pool (1.2.12). The header page of field i sits at the start
 * of its slot. Older menus put the packed data right after it; from 1.2.12 the header says
 * "POOL" (word 5) and lists the pool pages (word 6 = count, u16 list at 2032). The pool is
 * every slot page except the header pages, numbered slot by slot.
 */
const POOL_MAGIC = 0x4C4F4F50, DPG_OFF = 2032, DPG_MAX = 1024;
// 1.7.6 SLOT_TIME (Pull Request 41): a save received over the menu's save link keeps the clock origins of both devices
// at the end of its slot header; the Studio keeps them and rebases the clock of the settings pages like the menu
const FELD_BIG = true, SLOT_TIME = true, SLOT_TIME_MAGIC = 0x43544D50, SLOT_TIME_OFF = 4080;
function poolPages(f) { return f.slotSize / 0x1000 - 1; }
function poolAddr(f, k) { const n = poolPages(f); return slotAddr(f, Math.floor(k / n)) + (k % n + 1) * 0x1000; }
/** Read slot i with read(addr, len) (sync, or async with slotReadAsync). { head, field, bytes, stream } or null. */
function slotParse(f, i, head) {
  if (u32(head, 0) !== SLOT_MAGIC) return null;
  const field = u32(head, 4), bytes = u32(head, 12);
  if (field < 1 || field > 6 || u32(head, 8) > 500) return null;
  const pool = u32(head, 20) === POOL_MAGIC, nd = pool ? u32(head, 24) : 0, np = f.nslots * poolPages(f), list = [];
  if (pool) {
    if (nd > DPG_MAX || bytes > nd * 0x1000) return null;
    for (let k = 0; k < nd; k++) { const x = head[DPG_OFF + 2 * k] | (head[DPG_OFF + 2 * k + 1] << 8); if (x >= np) return null; list.push(poolAddr(f, x)); }
  } else if (bytes > f.slotSize - 0x1000) return null;
  return { head, field, bytes, pool, list, b: slotAddr(f, i) };
}
function slotFill(p, chunk, k) { p.stream.set(chunk.subarray(0, Math.min(chunk.length, p.bytes - k * 0x1000)), k * 0x1000); }
function slotRead(rom, f, i) {
  const p = slotParse(f, i, rom.subarray(slotAddr(f, i), slotAddr(f, i) + 0x1000));
  if (!p) return null;
  p.stream = new Uint8Array(p.bytes);
  if (p.pool) p.list.forEach((a, k) => slotFill(p, rom.subarray(a, a + 0x1000), k));
  else p.stream.set(rom.subarray(p.b + 0x1000, p.b + 0x1000 + p.bytes));
  return p;
}
async function slotReadAsync(read, f, i) {
  const p = slotParse(f, i, new Uint8Array(await read(slotAddr(f, i), 0x1000)));
  if (!p) return null;
  p.stream = new Uint8Array(p.bytes);
  if (p.pool) for (let k = 0; k < p.list.length; k++) slotFill(p, await read(p.list[k], 0x1000), k);
  else p.stream.set((await read(p.b + 0x1000, (p.bytes + 0xFFF) & ~0xFFF)).subarray(0, p.bytes));
  return p;
}
/**
 * Write a saved field into slot i of image out (pool format). used: Set of pool pages taken
 * by fields already placed. Returns the written addresses; throws if the pool is full.
 */
function slotPlace(out, f, i, s, used) {
  const n = f.nslots * poolPages(f), nd = Math.ceil(s.bytes / 0x1000), pages = [], own = i * poolPages(f);
  for (let r = 0; r < n && pages.length < nd; r++) { const x = (own + r) % n; if (!used.has(x)) { used.add(x); pages.push(x); } }
  if (pages.length < nd || nd > DPG_MAX) throw new Error('the stored saves do not fit into the room for the fields');
  const h = new Uint8Array(0x1000).fill(0xFF);
  h.set(s.head.subarray(0, DPG_OFF));
  if (SLOT_TIME) h.set(s.head.subarray(SLOT_TIME_OFF, 0x1000), SLOT_TIME_OFF);   // imported UART saves: clock origins
  w32(h, 4, i + 1); w32(h, 20, POOL_MAGIC); w32(h, 24, nd); w32(h, 28, 0);
  pages.forEach((x, k) => { h[DPG_OFF + 2 * k] = x & 255; h[DPG_OFF + 2 * k + 1] = x >> 8; });
  const b = slotAddr(f, i), written = [b];
  out.set(h, b);
  pages.forEach((x, k) => { const a = poolAddr(f, x), pg = new Uint8Array(0x1000).fill(0xFF);
    pg.set(s.stream.subarray(k * 0x1000, Math.min(s.bytes, (k + 1) * 0x1000))); out.set(pg, a); written.push(a); });
  return written;
}

// ---------------------------------------------------------------- one stored save as pages (1.6.8)
/* The menu packs every page with LZSS: flag byte for 8 entries (bit = reference), reference = 2 bytes
 * ((distance-1)<<4 | (length-3)), length field 15: one more byte added to 18 (up to 273). Same as feld/main.c. */
function lzUnpack(inp, n) {
  const out = new Uint8Array(0x1000); let i = 0, o = 0;
  while (o < 0x1000) {
    if (i >= n) throw new Error('stored save damaged');
    const f = inp[i++];
    for (let b = 0; b < 8 && o < 0x1000; b++) {
      if (f & (1 << b)) {
        if (i + 2 > n) throw new Error('stored save damaged');
        const v = inp[i] | (inp[i + 1] << 8); i += 2;
        const off = (v >> 4) + 1; let len = (v & 15) + 3;
        if ((v & 15) === 15) { if (i >= n) throw new Error('stored save damaged'); len += inp[i++]; }
        if (off > o || o + len > 0x1000) throw new Error('stored save damaged');
        for (let k = 0; k < len; k++, o++) out[o] = out[o - off];
      } else { if (i >= n) throw new Error('stored save damaged'); out[o++] = inp[i++]; }
    }
  }
  if (i !== n) throw new Error('stored save damaged');
  return out;
}
function lzPack(p) {
  const out = [], head = new Int32Array(4096).fill(-1), prev = new Int32Array(4096).fill(-1);
  const h = (i) => ((p[i] * 1089 + p[i + 1] * 33 + p[i + 2]) & 4095);
  let i = 0, fpos = 0, bit = 8;
  while (i < 0x1000) {
    if (bit === 8) { fpos = out.length; out.push(0); bit = 0; }
    let best = 0, boff = 0;
    if (i + 3 <= 0x1000) {
      let j = head[h(i)], tries = 0;
      while (j >= 0 && tries < 48) {
        let l = 0; while (l < 273 && i + l < 0x1000 && p[j + l] === p[i + l]) l++;
        if (l > best) { best = l; boff = i - j; if (l === 273) break; }
        j = prev[j]; tries++;
      }
    }
    const step = best >= 3 ? best : 1;
    if (best >= 3) {
      const ln = best - 3; out[fpos] |= 1 << bit;
      if (ln < 15) { const v = ((boff - 1) << 4) | ln; out.push(v & 255, v >> 8); }
      else { const v = ((boff - 1) << 4) | 15; out.push(v & 255, v >> 8, ln - 15); }
    } else out.push(p[i]);
    bit++;
    for (let k = 0; k < step; k++, i++) if (i + 3 <= 0x1000) { const x = h(i); prev[i] = head[x]; head[x] = i; }
  }
  return Uint8Array.from(out);
}
function slotClock(p, h) {
  if (!SLOT_TIME || u32(h, SLOT_TIME_OFF) !== SLOT_TIME_MAGIC) return p;
  const from = u32(h, SLOT_TIME_OFF + 4), to = u32(h, SLOT_TIME_OFF + 8);
  if (u32(h, SLOT_TIME_OFF + 12) !== ((SLOT_TIME_MAGIC ^ from ^ to) >>> 0)) throw new Error('stored save clock damaged');
  const crc = () => {
    let c = 0;
    for (let i = 4; i < p.length; i++) { c ^= p[i]; for (let b = 0; b < 8; b++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; }
    return c;
  };
  const c = crc(), days = u32(p, 12), sec = u32(p, 16), base = days * 86400 + sec + from - to;
  if (u16(p, 0) !== c || u16(p, 2) !== (~c & 0xFFFF) || days > 40000 || sec >= 86400 || base < 0 || base > 0xFFFFFFFF) throw new Error('stored save clock damaged');
  w32(p, 12, Math.floor(base / 86400)); w32(p, 16, base % 86400);
  const next = crc(); w16(p, 0, next); w16(p, 2, ~next);
  return p;
}
/** Pages of a stored save (from slotRead/slotReadAsync): Map address -> 4 KB. */
function slotPages(s) {
  const np = u32(s.head, 8), pages = new Map(); let pos = 0, sum = 0;
  for (let k = 0; k < s.bytes; k++) sum = (sum + s.stream[k]) >>> 0;
  if (np > 500 || sum !== u32(s.head, 16)) throw new Error('stored save damaged');
  for (let k = 0; k < np; k++) {
    const pg = u16(s.head, 32 + 4 * k), n = u16(s.head, 34 + 4 * k);
    if (pos + n > s.bytes) throw new Error('stored save damaged');
    const addr = pg * 0x1000, p = lzUnpack(s.stream.subarray(pos, pos + n), n);
    pages.set(addr, addr === 0xEFE000 || addr === 0xEFF000 ? slotClock(p, s.head) : p); pos += n;
  }
  return pages;
}
/** A save (Map address -> 4 KB, only pages from..to that are not empty) packed like the menu does, for slotPlace. */
function slotBuild(pages, i, from, to) {
  const head = new Uint8Array(0x1000).fill(0xFF), parts = []; let np = 0, bytes = 0, sum = 0;
  for (const a of [...pages.keys()].sort((x, y) => x - y)) {
    const d = pages.get(a);
    if (a < from || a >= to || d.length !== 0x1000 || d.every((v) => v === 0xFF)) continue;
    if (np >= 500) throw new Error('save too big for a slot');
    const c = lzPack(d); parts.push(c);
    w16(head, 32 + 4 * np, a >>> 12); w16(head, 34 + 4 * np, c.length); np++;
    bytes += c.length; for (const v of c) sum = (sum + v) >>> 0;
  }
  const stream = new Uint8Array(bytes); let o = 0; for (const c of parts) { stream.set(c, o); o += c.length; }
  w32(head, 0, SLOT_MAGIC); w32(head, 4, i + 1); w32(head, 8, np); w32(head, 12, bytes); w32(head, 16, sum);
  return { head, field: i + 1, bytes, stream };
}
/** Pool pages used by the stored saves (heads: slot index -> header page or null), except slot skip. */
function poolUsed(f, heads, skip) {
  const used = new Set();
  heads.forEach((h, j) => {
    if (j === skip || !h) return;
    const p = slotParse(f, j, h); if (!p) return;
    if (p.pool) for (let k = 0; k < u32(h, 24); k++) used.add(h[DPG_OFF + 2 * k] | (h[DPG_OFF + 2 * k + 1] << 8));
    else for (let k = 0; k < Math.ceil(p.bytes / 0x1000); k++) used.add(j * poolPages(f) + k);
  });
  return used;
}
/** Field number a settings block (4 KB) stands for, -1 unknown. */
function fieldOfSettings(rom, p) {
  const e = edition(rom); if (!e || !p) return -1;
  const P = profileOf(rom, e.profile);
  let f = p[P.fieldByte];
  if (P.six && f < 4) f = P.sixMap[(p[P.six] === 1 ? 4 : 0) + f];
  return f < P.names.length ? f : -1;
}
/**
 * The save slots of the menu for the Studio (1.6.8): { f, saves (numbered saves or one per field), live (slot of the
 * save now in use, it is not stored in a slot), list: [{ i, used }] } or null without slots.
 */
function saveSlots(rom, tpl) {
  const f = feldFind(rom, tpl);
  if (!f || !(f.flags & F_FIELDS) || f.nslots < 1) return null;
  const saves = f.version >= 6 && (f.flags & F_SAVES) !== 0 && f.nslots >= 2, list = [];
  for (let i = 0; i < f.nslots; i++) list.push({ i, used: !!slotParse(f, i, rom.subarray(slotAddr(f, i), slotAddr(f, i) + 0x1000)) });
  let live = -1;
  if (saves) {
    const v = rom[0xEFE000 + 0xF06];
    if (v >= 1 && v <= f.nslots) live = v - 1; else { const fr = list.find((x) => !x.used); live = fr ? fr.i : 0; }
  } else live = fieldOfSettings(rom, rom.subarray(0xEFE000, 0xEFF000));
  return { f, saves, live, list };
}
function feldSlots(rom, tpl) {
  const f = feldFind(rom, tpl);
  if (!f || !(f.flags & F_FIELDS)) return [];
  const out = [];
  for (let i = 0; i < f.nslots; i++) {
    const s = slotRead(rom, f, i);
    if (!s) continue;
    // Slot ID: from menu version 3 the field number + 1, before that (v0.9.4/v0.9.5) the edition ID
    out.push(Object.assign(s, { index: f.version >= 3 ? s.field - 1 : i }));
  }
  return out;
}

// ---------------------------------------------------------------- catalog
/*
 * Items from the user's own image, as in the TamaParadise app (Bilder.kt):
 * picture table found by its shape, item table (46-byte records), English
 * text table found by its marker words. Name = text number in the record plus one.
 */
const SATZ = 46, CH_A = 318, ITEM_GAP = true;
const SONDER = { 305: ' ', 317: ' ', 375: '&', 376: "'", 381: '.', 370: '!', 388: '?', 382: '/' };
for (let i = 0; i < 10; i++) SONDER[306 + i] = String(i);   // 1.6.8: digits (names changed in the Studio)
const WORTE = ['FOOD', 'SNACKS', 'OUTSIDE TOY', 'LAB LOG', 'MILK'];
/*
 * The image table of the ROM. Only searched inside the asset archive (from 0x111000 to
 * its end): programs built in by the Studio (DOOM, TamaEmu) contain tables that look
 * alike, and DOOM sits before the archive's image table.
 */
function bildTabelle(d) {
  const end = Math.min(d.length, assetEnd(d));
  for (let o = 0x111000; o + 4 < end; o += 4) {
    const e0 = u32(d, o);
    if (e0 < 0x1000 || e0 > 0x8000 || e0 % 4) continue;
    let prev = e0, ok = true;
    for (let i = 1; i < 60; i++) { const w = u32(d, o + 4 * i); if (w <= prev || w > 0x1000000) { ok = false; break; } prev = w; }
    if (!ok) continue;
    const k = o + e0;
    if (k + 24 >= d.length) continue;
    const g = u32(d, k), p = u32(d, k + 20);
    if (p > 24 && p < g && g >= 1 && g <= 0x20000 && p % 8 === 0 && d[k + 8] > 0 && d[k + 9] > 0) return o;
  }
  return -1;
}
function itemTabelle(d, nb) {
  let best = -1, bn = 0;
  for (let o = 0; o + SATZ < d.length; o += 2) {
    const k0 = u16(d, o);
    if (k0 < 5001 || k0 > 9999) continue;
    const seen = new Set(); let n = 0;
    while (n < 400 && o + n * SATZ + 5 < d.length) {
      const k = u16(d, o + n * SATZ), b = u16(d, o + n * SATZ + 4);
      // 1.7.7 ITEM_GAP: Neon Planets has one blank record (id 5000) in its table, the snacks follow behind it
      if (k < (ITEM_GAP ? 5000 : 5001) || k > 9999 || b >= nb || seen.has(k)) break;
      seen.add(k); n++;
    }
    if (n > bn) { bn = n; best = o; }
    if (n > 8) o += n * SATZ - 2;
  }
  return [best, bn];
}
function zeichenkette(d, t, n) {
  const ab = u16(d, t + 2 * n);
  if (ab <= 0 || ab > 0x8000) return '';
  let o = t + 2 * ab, s = '';
  while (s.length < 40) {
    const c = u16(d, o);
    if (c === 0) break;
    if (c >= CH_A && c < CH_A + 26) s += String.fromCharCode(65 + c - CH_A);
    else if (SONDER[c] !== undefined) s += SONDER[c];
    else return '';
    o += 2;
  }
  return s.trim();
}
function wort3(d, t, n) {
  const ab = u16(d, t + 2 * n);
  if (ab <= 0 || ab > 0x8000) return false;
  for (let k = 0; k < 3; k++) { const c = u16(d, t + 2 * ab + 2 * k); if (c < CH_A || c >= CH_A + 26) return false; }
  return true;
}
function textTabelle(d) {
  let best = -1, bp = 0;
  for (let o = 0; o < d.length - 8; o += 2) {
    const n = u16(d, o);
    if (n < 100 || n > 4000 || !(u16(d, o + 2) > n && u16(d, o + 4) > u16(d, o + 2) && u16(d, o + 6) > u16(d, o + 4)) || !wort3(d, o, 1)) continue;
    let prev = n, ok = true;
    for (let i = 1; i < Math.min(n, 200); i++) { const w = u16(d, o + 2 * i); if (w < prev || w > 0x8000) { ok = false; break; } prev = w; }
    if (!ok) continue;
    let p = 0; for (let k = 1; k < 120; k++) if (WORTE.includes(zeichenkette(d, o, k))) p++;
    if (p > bp) { bp = p; best = o; }
  }
  return bp >= 2 ? best : -1;
}
/*
 * Byte sum of an item picture entry, as the menu computes it after copying the entry
 * to RAM (header, sub-image table, palette, pixel data of all sub-images). 0 = unknown.
 */
function picSum(d, P, pic) { const i = picInfo(d, P, pic); return i ? i.sum : 0; }
/* Where the picture entry lies in flash, its length, byte sum and first word (or null). */
function picInfo(d, P, pic) {
  const n = u32(d, P) / 4; if (pic >= n) return null;
  const e = P + u32(d, P + 4 * pic); if (e & 3) return null;
  const flags = d[e + 4], bpp = d[e + 5], sw = d[e + 8], sh = d[e + 9];
  if (bpp > 3 || !sw || !sh) return null;
  const iw = d[e + 12] || 1, ih = d[e + 13] || 1, cnt = iw * ih, bits = 1 << bpp, mask = (1 << bits) - 1;
  const need = (sw * sh * bits + 7) >> 3, po = u16(d, e + 18), px = u16(d, e + 20);
  let end = px + 8 * cnt;
  for (let c = 0; c < cnt; c++) {
    let x;
    if (flags & 0x60) { const w = u32(d, e + px + 8 * c), off = w & 0x7FFFFFFF, ln = u32(d, e + px + 8 * c + 4); x = px + off + ((w & 0x80000000) ? need : ln); }
    else x = px + (c + 1) * need;
    if (x > end) end = x;
  }
  end = Math.max(end, po + 2 * (mask + 1));
  if (end > 12288 || e + end > d.length) return null;
  let sum = 0; for (let i = 0; i < end; i++) sum += d[e + i];
  return { addr: e, len: end, sum: (sum & 0xFFFF) || 1, head: u32(d, e) };
}
/** Catalog: [{ id, fixed, pic, sum, name }] ascending, only groups 5 to 8. */
function itemCatalog(d) {
  const bt = bildTabelle(d);
  if (bt < 0) return [];
  const [it, n] = itemTabelle(d, u32(d, bt) / 4);
  if (it < 0 || n < 100) return [];
  const tt = textTabelle(d);
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = it + i * SATZ, id = u16(d, o);
    if (id < 5001 || id > 8999) continue;
    const pic = u16(d, o + 4);
    if (ITEM_GAP && !pic && !u16(d, o + 2)) continue;   // blank record (Neon: 5118 without picture and text)
    const pi = picInfo(d, bt, pic);
    out.push({ id, fixed: u16(d, o + 24) === 0xFFFF, pic, sum: pi ? pi.sum : 0, at: pi, text: u16(d, o + 2) + 1, name: tt >= 0 ? zeichenkette(d, tt, u16(d, o + 2) + 1) : '' });
  }
  out.sort((a, b) => a.id - b.id);
  out.pack = bt;
  return out;
}
/*
 * Characters for the TAMA menu (1.6.8): kid, young and adult of the character table with their
 * English names. fixed 2, stage, field = index + 1 in the menu's field list (P.names), 0 = none.
 */
const FIELD_DEFAULT = new Set(['LAND', 'WATER', 'SKY', 'FOREST', 'TROPICAL', 'ICE', 'GLACIER']);
/** Text numbers of the field names (1.6.8): the three fields at 14..16, the further ones of six fields at 64..66 */
const FIELD_TEXT = [14, 15, 16, 64, 65, 66];
const TYPE_NAMES = { 1: 'LAND', 2: 'WATER', 3: 'SKY', 4: 'FOREST', 5: 'TROPICAL', 6: 'GLACIER', 7: 'COSMIC', 8: 'NEW TAMA', 9: 'TAMA' };   // 7..9: Neon Planets
function charCatalog(d, P) {
  const C = typeof ParamixCore !== 'undefined' ? ParamixCore : (typeof require !== 'undefined' ? require('./core.js') : null);
  if (!C) return [];
  let ctx; try { ctx = C.openRom(d); } catch (e) { return []; }
  const tt = textTabelle(d), out = [];
  for (const c of C.charTable(ctx.files[0])) {
    if (c.id < 2000 || c.id > 4999 || c.stage < 3 || c.stage > 5 || !TYPE_NAMES[c.field]) continue;
    const nm = (tt >= 0 ? zeichenkette(d, tt, c.name) : '') || ('NO. ' + c.id);
    const fi = P.names.indexOf(TYPE_NAMES[c.field]);
    out.push({ id: c.id, fixed: 2, pic: 0, sum: (c.stage & 255) | ((fi + 1) << 8), at: null, name: nm.replace(/\s+/g, ' ') });
  }
  return out;
}
/** Characters the TAMA menu offers (for the Studio's save editor too): [{ id, stage, field, name }] */
function characters(d) {
  const e = edition(d); if (!e) return [];
  const P = profileOf(d, e.profile);
  return charCatalog(d, P).map((c) => ({ id: c.id, stage: c.sum & 255, field: (c.sum >> 8) - 1, name: c.name }));
}
/*
 * Catalog: 8 byte header, 28 bytes per entry, then "PEXT" and 12 bytes per entry:
 * flash address of the picture entry, its length, byte sum, first word. The menu
 * reads the picture straight from there (no lookup in the ROM's image table).
 */
const EXT_MAGIC = 0x54584550;
function catalogBlob(cat) {
  const x = 8 + 28 * cat.length;
  const b = new Uint8Array(x + 4 + 12 * cat.length);
  w32(b, x, EXT_MAGIC);
  cat.forEach((c, i) => { const o = x + 4 + 12 * i; if (c.at) { w32(b, o, c.at.addr); w16(b, o + 4, c.at.len); w16(b, o + 6, c.at.sum); w32(b, o + 8, c.at.head); } });
  w32(b, 0, CAT_MAGIC); w32(b, 4, cat.length);
  cat.forEach((c, i) => {
    const o = 8 + 28 * i, nm = c.name.slice(0, 20);
    w16(b, o, c.id); b[o + 2] = c.fixed === 2 ? 2 : c.fixed ? 1 : 0; b[o + 3] = nm.length; w16(b, o + 4, c.pic); w16(b, o + 6, c.sum || 0);
    for (let k = 0; k < nm.length; k++) b[o + 8 + k] = nm.charCodeAt(k);
  });
  return b;
}

/*
 * 1.7.7 LOOK_ED: look editor and PROGRESS in the TAMA menu (ideas by ZW Cai). Behind the catalog's PEXT table lies a
 * look block ("PLK1"), read by the menu:
 *  +0 magic, +4 length, +8 u16 looks, u16 file pairs, u16 missions, u16 flags (1 rebuild patch, 2 planets, 4 colours)
 *  +16 flash address of the active Tama's picture record (its length at +0x10C invalid = the game builds it again)
 *  +20 image table, +24 patched place in the firmware, +28 its 6 original bytes, +36 u16 planet byte, u8 mask
 *  +40 16 colour palettes (slots 2..7), +232 the patch's code (54 bytes), +296 looks (16 bytes: id, picture group,
 *  body sub picture, eyes x/y and mouth x/y from the body's centre, byte sums of the three sub pictures), then the
 *  Tama file pairs (u16 bit open, u16 bit seen) and the missions (u16 offset, s8 width (negative: bytes of a bit set),
 *  u8 0, u32 target, three u16 flag bits, u16 0).
 * The patch: the game's rebuild of the active Tama copies body to eyes and sets generation 1 and the default colour.
 * The menu gives the picture record an invalid length (0xFF000000); the game builds the picture again and the patch
 * keeps eyes and colour while it sees that length (an ordinary rebuild, e.g. when the Tama grows, stays as it was).
 */
const FELD_TIGHT = true;   // 1.7.7: catalog right behind the menu program where whole pages do not fit
const LOOK_ED = true, LOOK_MAGIC = 0x314B4C50, LOOK_HEAD = 296, LOOK_CAVE = 232;
const NEON_ROSTER = 0xB0A28;
const MISSIONS = [[0xB8, 2, 500], [0xBA, 2, 500], [0xBC, 2, 100], [0xBE, 2, 100], [0xC0, 2, 100], [0xC2, 2, 1000], [0xC4, 2, 10],
  [0xC6, 2, 7], [0xC8, 2, 50], [0xCA, 2, 50], [0xCC, 2, 100], [0xCE, 2, 50], [0xD0, 2, 100], [0xD4, 4, 99999], [0xD8, 2, 50],
  [0xDA, 2, 50], [0xDC, -3, 18], [0xDF, -2, 12], [0xE1, -2, 16], [0xE3, -2, 16], [0xE5, -2, 16], [0xE7, -2, 16]];
const MISSIONS_NEON = [[0xC4, 2], [0xC6, 2], [0xC8, 2], [0xCA, 2], [0xCC, 2], [0xCE, 2], [0xD0, 2], [0xD2, -1], [0xD4, 2], [0xD6, 2],
  [0xD8, 2], [0xDA, 2], [0xDC, 2], [0xE0, 4], [0xE4, 2], [0xE6, 2], [0xE8, -3], [0xEB, -2], [0xED, -2], [0xEF, -2], [0xF1, -2], [0xF3, -2]];
/* the game's rebuild of the active Tama: movw/movt r1, then body -> eyes, generation 1, colour | 0x1F, then bl */
function lookSite(d) {
  const hits = [];
  for (let o = 0x11000; o + 40 < Math.min(d.length, 0xB0000); o += 2) {
    if ((d[o + 1] & 0xFB) !== 0xF2 || (d[o + 3] & 0x0F) !== 0x01 || (d[o] & 0xF0) !== 0x40) continue;
    if (d[o + 4] !== 0xC1 || d[o + 5] !== 0xF6 || d[o + 6] !== 0x00 || d[o + 7] !== 0x01) continue;
    const q = o + 8, im = (k) => u16(d, q + k) & 0xFFF;
    if (u16(d, q) !== 0xF8B1 || u16(d, q + 4) !== 0xF8A1 || u16(d, q + 8) !== 0x2001 || u16(d, q + 10) !== 0xF8A1 || u16(d, q + 14) !== 0xF891 ||
      u32(d, q + 18) !== 0x001FF040 || u16(d, q + 22) !== 0xF881 || (d[q + 3] >> 4) || (d[q + 7] >> 4) || (d[q + 13] >> 4)) continue;
    const body = im(2);
    if (im(6) !== body + 2 || im(12) !== body + 10 || im(16) !== body + 21 || im(24) !== body + 21) continue;
    if ((u16(d, q + 26) & 0xF800) !== 0xF000 || (u16(d, q + 28) & 0xD000) !== 0xD000) continue;   // bl
    hits.push({ at: o, gen: body + 10 });
  }
  return hits.length === 1 ? hits[0] : null;
}
/* 1.7.7 NEON_TRAVEL (from ParaLab 0.2.79 by ZW Cai): Neon Planets, young and adult Tamas may travel between unlocked
 * planets when the menu's TAMA, PLANET TRAVEL is on (settings 0xFC4 = 0xB6, as ParaLab). The firmware locks travel for
 * stages above 3 at 0x29CD0 (cmp r0, #3; it gt; movs r2, #1); a bl to a small helper in the stub page replays that,
 * but lets stages 4 and 5 through with the option on. The helper sits right under the top part (care hook). */
const NEON_TRAVEL = true, F_NEON_TRAVEL = 0x20000, NT_SITE = 0x29CD0, NT_CHECK = 0xBFC82803, NT_MAGIC = 0x3156544E, NT_OPT = 0x18000290 + 0xFC4;
function blTarget(rom, at) {
  const h1 = u16(rom, at), h2 = u16(rom, at + 2), S = (h1 >> 10) & 1, J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1;
  const I1 = (~(J1 ^ S)) & 1, I2 = (~(J2 ^ S)) & 1;
  let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3FF) << 12) | ((h2 & 0x7FF) << 1);
  if (S) off -= 1 << 25;
  return at + 4 + off;
}
function neonTravelPatch(rom, stub, restore = false) {
  const s = NT_SITE;
  if (!NEON_TRAVEL || rom.length < s + 16 || u32(rom, s - 4) !== 0x0082F3C0 || u32(rom, s + 6) !== 0x1068F643) return false;
  const isBl = () => (u16(rom, s + 2) & 0xD000) === 0xD000 && (u16(rom, s) & 0xF800) === 0xF000 && u16(rom, s + 4) === 0xBF00;
  if (restore) {
    if (!isBl()) return false;
    const at = blTarget(rom, s);
    const mine = at >= stub && at + 0x20 <= stub + 0x1000 && u32(rom, at + 0x14) === NT_OPT && u32(rom, at + 0x18) === NT_MAGIC;
    if (!mine && !TOY_FOREIGN) return false;   // 1.7.8 TOY_FOREIGN: also the travel patch of another tool goes back
    w32(rom, s, NT_CHECK); w16(rom, s + 4, 0x2201); if (mine) rom.fill(0xFF, at, at + 0x20);
    return true;
  }
  if (TOY_FOREIGN && isBl()) { w32(rom, s, NT_CHECK); w16(rom, s + 4, 0x2201); }
  if (u32(rom, s) !== NT_CHECK || u16(rom, s + 4) !== 0x2201) return false;
  let top = stub + 0x1000; while (top > stub + 0x300 && !isFF(rom, top - 16, 16)) top -= 16;
  const at = top - 0x20;
  if (at < stub + 0x300 || !isFF(rom, at, 0x20)) return false;
  // r0 = stage, r2 = 0: stage <= 3 free as before, above 5 locked, 4 and 5 free only with the option
  [0x2803, 0xDD06, 0x2805, 0xDC03, 0x4802, 0x7800, 0x28B6, 0xD000, 0x2201, 0x4770].forEach((w, i) => w16(rom, at + 2 * i, w));
  w32(rom, at + 0x14, NT_OPT); w32(rom, at + 0x18, NT_MAGIC);
  const [h1, h2] = thumbBl(s, at); w16(rom, s, h1); w16(rom, s + 2, h2); w16(rom, s + 4, 0xBF00);
  return true;
}
/* 1.7.7 TOY_ONE (from ParaLab 0.2.103 by ZW Cai): outdoor toys may take one slot (TAMA, TOYS: 1 SLOT on the device,
 * off at first). In the game's placement scene "ldrh r0,[r0,#22]; cmp r0,#3" becomes a bl to a helper in the stub page
 * that turns size 4 into 3 while the option is on (settings 0xFE4 = 0xD3; ParaLab uses 0xFCC, our AUTO CARE schedule).
 * Rendering and scripts use the item as it is. Same places as ParaLab per edition. */
const TOY_ONE = true, TOY_FOREIGN = true, F_TOY_ONE = 0x40000, TOY_ONE_SAVE = 0xFE4, TOY_ONE_MAGIC = 0x31594F54, TOY_ONE_ORIG = 0x28038AC0;
const TOY_ONE_SITES = { gen1: [0x4D85C, 0x0540F8D0, 0x00C0F244], jade: [0x4F804, 0x0540F8D0, 0x00C0F244],
  gen3: [0x54FCC, 0x0544F8D0, 0x1084F244], neon: [0x55692, 0x0544F8D0, 0x009CF643] };
function toyOnePatch(rom, stub, profile, restore = false) {
  const e = TOY_ONE && TOY_ONE_SITES[profile], P = CARE_PROFILES[profile];
  if (!e || !P) return false;
  const [s, before, after] = e;
  if (u32(rom, s - 4) !== before || u32(rom, s + 4) !== 0xE7FFD110 || u32(rom, s + 8) !== after) return false;
  const opt = P.settings + TOY_ONE_SAVE;
  const isBl = () => (u16(rom, s + 2) & 0xD000) === 0xD000 && (u16(rom, s) & 0xF800) === 0xF000;
  if (restore) {
    if (!isBl()) return false;
    const at = blTarget(rom, s);
    const mine = at >= stub + 0x2E0 && at + 0x20 <= stub + 0x1000 && u32(rom, at + 0x18) === opt && u32(rom, at + 0x1C) === TOY_ONE_MAGIC;
    // 1.7.8 TOY_FOREIGN (GitHub: TOYS missing in the TAMA menu): a bl from another tool (ParaLab's 1-slot toys, a helper
    // elsewhere) also goes back to the original check; the words around it pin the place, the helper is not ours to clear
    if (!mine && !TOY_FOREIGN) return false;
    w32(rom, s, TOY_ONE_ORIG); if (mine) rom.fill(0xFF, at, at + 0x20);
    return true;
  }
  if (TOY_FOREIGN && isBl()) w32(rom, s, TOY_ONE_ORIG);
  if (u32(rom, s) !== TOY_ONE_ORIG) return false;
  let top = stub + 0x1000; while (top > stub + 0x300 && !isFF(rom, top - 16, 16)) top -= 16;
  let at = top - 0x20;
  // Jade with the look block: the page is full above 0x300; then the last 32 bytes under the Tama File (0x300)
  if (at < stub + 0x300 || !isFF(rom, at, 0x20)) at = stub + 0x2E0;
  if (!isFF(rom, at, 0x20)) return false;
  // ldrh r0,[r0,#22]; cmp r0,#4; bne 1f; ldr r1,opt; ldrb r1,[r1]; cmp r1,#0xd3; it eq; moveq r0,#3; 1: cmp r0,#3; bx lr
  [0x8AC0, 0x2804, 0xD104, 0x4904, 0x7809, 0x29D3, 0xBF08, 0x2003, 0x2803, 0x4770].forEach((w, i) => w16(rom, at + 2 * i, w));
  w32(rom, at + 0x18, opt); w32(rom, at + 0x1C, TOY_ONE_MAGIC);
  const [h1, h2] = thumbBl(s, at); w16(rom, s, h1); w16(rom, s + 2, h2);
  return true;
}
function thumbBl(from, to) {
  const off = to - (from + 4), s = off < 0 ? 1 : 0, i1 = (off >> 23) & 1, i2 = (off >> 22) & 1;
  const j1 = (i1 ^ 1) ^ s, j2 = (i2 ^ 1) ^ s;
  return [0xF000 | (s << 10) | ((off >> 12) & 0x3FF), 0xD000 | (j1 << 13) | (j2 << 11) | ((off >> 1) & 0x7FF)];
}
/* the code the patched place calls: keeps eyes and colour while the picture record's length is the menu's mark */
function thumbMov(top, rd, v) { const i = (v >> 11) & 1, i4 = (v >> 12) & 15, i3 = (v >> 8) & 7; return [(top ? 0xF2C0 : 0xF240) | (i << 10) | i4, (i3 << 12) | (rd << 8) | (v & 255)]; }
function lookCave(d, site, record) {
  const c = new Uint8Array(56), s = site.at, a = 0x60000000 + record + 0x10C;
  const h = (o, v) => w16(c, o, v);
  c.set(d.subarray(s, s + 8), 0);                                  // movw/movt r1
  const lo = thumbMov(false, 0, a & 0xFFFF), hi = thumbMov(true, 0, a >>> 16);
  h(8, lo[0]); h(10, lo[1]); h(12, hi[0]); h(14, hi[1]);            // r0 = the record's length in the flash window
  h(16, 0x6800);                                                     // ldr r0, [r0]
  h(18, 0xF1B0); h(20, 0x4F7F);                                      // cmp.w r0, #0xFF000000
  h(22, 0xD100);                                                     // bne reset
  h(24, 0x4770);                                                     // bx lr (keep eyes and colour)
  c.set(d.subarray(s + 8, s + 34), 26);                              // reset: the game's own lines
  h(52, 0x4770);
  return c;
}
/* where the active Tama's picture record lies (table of the game's picture records, checked) */
function lookRecord(d, P) {
  const L = [[0x104, false, 0x94214, 0xDEE000], [0x108, false, 0x9954C, 0xDEE000], [0x114, false, 0xACBB8, 0xDCE000]];
  if (P.ring) return u32(d, 0xAE954) === 0x60E4E000 && u32(d, 0xAE958) === 0x60D8F000 && u32(d, 0xAE95C) === 0x60E52000 ? 0xE4E000 : 0;
  for (const [t, , tab, rec] of L) if (P.tama === t && u32(d, tab) === 0x60000000 + rec && u32(d, tab + 4) === 0x60004000 + rec && u32(d, tab + 8) === 0x60008000 + rec) return rec;
  return 0;
}
function lookSum(d, a, n) { let s = 0; for (let i = 0; i < n; i++) s += d[a + i]; return (s & 0xFFFF) || 1; }
/* sub picture k of image entry idx: { at, len, sum } or null (only up to 64x64, 4 bit, byte packed with the 0x53 mask) */
function lookSub(d, bt, idx, k) {
  if (idx >= u32(d, bt) / 4) return null;
  const e = bt + u32(d, bt + 4 * idx);
  if (e & 3 || d[e + 4] !== 0xA7 || d[e + 5] !== 2 || !d[e + 8] || d[e + 8] > 64 || (d[e + 8] & 1) || !d[e + 9] || d[e + 9] > 64 || k >= u16(d, e + 6) || u16(d, e + 16) !== 0) return null;
  const po = u16(d, e + 18), px = u16(d, e + 20);
  if (po + 32 > px || px & 3) return null;
  const w = u32(d, e + px + 8 * k), ln = u32(d, e + px + 8 * k + 4);
  if (w & 0x80000000 || !ln || ln > 4096) return null;
  const at = e + px + w;
  return { at, len: ln, sum: lookSum(d, at, ln) };
}
function lookBlob(d, P, catList, at, noSky) {
  const C = typeof ParamixCore !== 'undefined' ? ParamixCore : (typeof require !== 'undefined' ? require('./core.js') : null);
  if (!C) return null;
  let ctx; try { ctx = C.openRom(d); } catch (e) { return null; }
  const bt = bildTabelle(d); if (bt < 0) return null;
  const site = lookSite(d), record = lookRecord(d, P), L = C.paraLayers(ctx.files[0]);
  const groups = new Map(); for (const c of C.charGroups(ctx)) if (!groups.has(c.id)) groups.set(c.id, c.group);
  const chars = catList.filter((c) => c.fixed === 2);
  const pose = (g) => { let best = null; for (const f of L ? L.frames : []) { const b = f.find((l) => l.img === g), e = f.find((l) => l.img === g + 1), m = f.find((l) => l.img === g + 2); if (!b || !e || !m) continue; const neu = e.sub === 0 && m.sub === 0; if (!best || (neu && !best.neu)) best = { b, e, m, neu }; if (neu) break; } return best; };
  const s8 = (v) => v >= -128 && v <= 127;
  const looks = [];
  for (const c of chars) {
    const g = groups.get(c.id), p = g !== undefined ? pose(g) : null;
    if (!p || !p.neu) continue;
    const b = lookSub(d, bt, g, p.b.sub), e = lookSub(d, bt, g + 1, 0), m = lookSub(d, bt, g + 2, 0);
    const ex = p.e.x - p.b.x, ey = p.e.y - p.b.y, mx = p.m.x - p.b.x, my = p.m.y - p.b.y;
    if (!b || !e || !m || !s8(ex) || !s8(ey) || !s8(mx) || !s8(my) || p.b.sub > 255) continue;
    looks.push({ id: c.id, g, bsub: p.b.sub, ex, ey, mx, my, sums: [b.sum, e.sum, m.sum] });
  }
  // colour palettes: the 64x64 picture with 16 palettes that all start 0x07E0, 12
  let variants = null;
  ctx.entries.forEach((e) => { if (variants) return; const h = C.spriteHeader(e); if (h.numPal !== 16 || h.bpp !== 2 || h.sw !== 64 || h.sh !== 64 || h.numSprites !== 1) return; const pals = []; for (let p = 0; p < 16; p++) { const o = h.palOffset + 32 * p; pals.push([0, 1, 2, 3, 4, 5, 6, 7].map((k) => u16(e, o + 2 * k))); } if (pals.every((q) => q[0] === 0x07E0 && q[1] === 12)) variants = pals; });
  // Tama files: per field the 22 (Neon 22/21/21) entries of the game's list
  const pairs = [], st = (c) => c.sum & 255, fld = (c) => (c.sum >> 8) - 1;
  if (P.ring) {
    for (let f = 0; f < 3; f++) {
      const ptr = u32(d, NEON_ROSTER + 8 * f), n = u32(d, NEON_ROSTER + 8 * f + 4), r = ptr - 0x10000000 + XIP_DEC;
      if (ptr < 0x10000000 || n < 1 || n > 32 || r < XIP_DEC || r + 2 * n > d.length) { pairs.length = 0; break; }
      for (let i = 0; i < n; i++) { const id = u16(d, r + 2 * i); if (!chars.some((c) => c.id === id)) { pairs.length = 0; f = 3; break; } pairs.push([(0x94 + 4 * f) * 8 + i, (0xA4 + 4 * f) * 8 + i]); }
    }
  } else {
    for (let f = 0; f < 3; f++) {
      const list = chars.filter((c) => fld(c) === f && st(c) >= 3).sort((a, b) => a.id - b.id);
      if (list.length !== 22) continue;
      list.forEach((c, i) => {
        const open = P.tama === 0x104 ? 0x88 * 8 + c.id % 1000 : ((P.tama === 0x114 ? 0x94 : 0x88) + 4 * f) * 8 + i;
        pairs.push([open, open + 128]);
      });
    }
    // SIX_PL: six fields with the game's Tama File (book.s): Land, Water, Sky in its added regions (opened 0xF80,
    // seen 0xF8C, 4 bytes each, bit = place in the list sorted by number, as sixBookApply lists them)
    if (SIX_BOOK && P.name === 'gen3' && pairs.length === 66 && isSix(d)) {
      let tab = null; try { tab = C.charTable(C.arc2Files(d, C.ASSET_BASE)[0]); } catch (e) { tab = null; }
      const add = tab ? [1, 2, 3].map((f) => tab.filter((c) => c.field === f && c.stage >= 3 && c.stage <= 5).map((c) => c.id).sort((a, b) => a - b)) : [];
      if (add.length === 3 && add.every((l) => l.length === 22) && add.flat().every((id) => chars.some((c) => c.id === id)))
        add.forEach((l, k) => l.forEach((id, i) => pairs.push([(0xF80 + 4 * k) * 8 + i, (0xF8C + 4 * k) * 8 + i])));
    }
    // 1.7.7 BOOK_JADE_SKY: Jade Forest with Sky, the Sky page of its Tama File (opened 0xF80, seen 0xF8C)
    { const Six = sixMod();
      if (SIX_BOOK && Six && Six.BOOK_JADE_SKY && !noSky && P.name === 'jade' && pairs.length === 66 && isSix(d)) {
        let tab = null; try { tab = C.charTable(C.arc2Files(d, C.ASSET_BASE)[0]); } catch (e) { tab = null; }
        const sky = tab ? tab.filter((c) => c.field === 3 && c.stage >= 3 && c.stage <= 5 && c.id < 9000).map((c) => c.id).sort((a, b) => a - b) : [];
        if (sky.length === 22 && sky.every((id) => chars.some((c) => c.id === id))) sky.forEach((id, i) => pairs.push([0xF80 * 8 + i, 0xF8C * 8 + i]));
      } }
  }
  // missions (Neon in its own order and place; Tropical/Glacier 12 bytes further than Land and Jade)
  const mis = [];
  if (P.ring) MISSIONS_NEON.forEach(([o, w], i) => mis.push([o, w, MISSIONS[i][2], [0xF8 * 8 + i, 0xFC * 8 + i, 0x100 * 8 + i]]));
  else {
    const sh = P.tama === 0x114 ? 12 : 0;
    if (P.bag[0] === 0xB4 + sh) MISSIONS.forEach(([o, w, t], i) => { const b = (0xF4 + sh) * 8 + i; mis.push([o + sh, w, t, [b, b - 32, b - 64]]); });
  }
  const patch = !!(site && record && looks.length);
  const n = LOOK_HEAD + 16 * looks.length + 4 * pairs.length + 16 * mis.length, b = new Uint8Array(n);
  w32(b, 0, LOOK_MAGIC); w32(b, 4, n); w16(b, 8, looks.length); w16(b, 10, pairs.length); w16(b, 12, mis.length);
  w16(b, 14, (patch ? 1 : 0) | (P.ring ? 2 : 0) | (variants ? 4 : 0));
  w32(b, 16, patch ? record : 0); w32(b, 20, bt);
  if (patch) { w32(b, 24, site.at); b.set(d.subarray(site.at, site.at + 6), 28); b.set(lookCave(d, site, record), LOOK_CAVE); }
  if (P.ring) { w16(b, 36, 0x89); b[38] = 7; }
  if (variants) variants.forEach((p, k) => { for (let j = 0; j < 6; j++) w16(b, 40 + 12 * k + 2 * j, p[2 + j]); });
  let o = LOOK_HEAD;
  for (const l of looks) { w16(b, o, l.id); w16(b, o + 2, l.g); b[o + 4] = l.bsub; b[o + 5] = l.ex & 255; b[o + 6] = l.ey & 255; b[o + 7] = l.mx & 255; b[o + 8] = l.my & 255; w16(b, o + 10, l.sums[0]); w16(b, o + 12, l.sums[1]); w16(b, o + 14, l.sums[2]); o += 16; }
  for (const [a, s] of pairs) { w16(b, o, a); w16(b, o + 2, s); o += 4; }
  for (const [mo, w, t, fl] of mis) { w16(b, o, mo); b[o + 2] = w & 255; w32(b, o + 4, t); w16(b, o + 8, fl[0]); w16(b, o + 10, fl[1]); w16(b, o + 12, fl[2]); o += 16; }
  return { blob: b, patch: patch ? { site: site.at, bytes: [...thumbBl(site.at, at + LOOK_CAVE), 0xE00D] } : null, looks: looks.length, pairs: pairs.length, mis: mis.length };
}
/* the menu's look block (flash address: behind the catalog or in the stub page) or -1 */
function lookAt(rom, f) {
  if (f.stubOff && u32(rom, f.stubOff + LREC_OFF) === LOOK_MAGIC) return f.stubOff + LREC_OFF;
  const catOff = f.catOff, catN = f.catN;
  if (!catOff || u32(rom, catOff) !== CAT_MAGIC) return -1;
  let e = catOff + 8 + 28 * catN; if (u32(rom, e) !== EXT_MAGIC) return -1;
  e += 4 + 12 * catN;
  return u32(rom, e) === LOOK_MAGIC ? e : -1;
}
/* the firmware's rebuild back to the original (before the menu goes) */
function lookUnpatch(out, at) {
  if (at < 0) return;
  const s = u32(out, at + 24);
  if (!s || s + 6 > 0xB0000) return;
  if (u16(out, s + 4) === 0xE00D && (u16(out, s) & 0xF800) === 0xF000) out.set(out.subarray(at + 28, at + 34), s);
}

// ---------------------------------------------------------------- install and remove
function doomCodeEnd(rom) {
  let e = DOOM_SAVE;
  while (e > DOOM_CODE && rom[e - 1] === 0xFF) e--;
  return page(e);
}
function assetEnd(rom) { return 0x111000 + 16 + u32(rom, 0x111000 + 8); }

/** Remove the menu (program, catalog, slots, stub). Call feldSlots() first if the saves should be kept. */
function feldStrip(rom, emb, E) {
  const out = new Uint8Array(rom);
  const f = feldFind(out, emb.stub);
  if (!f) return out;
  const tab = E.sceneTable(out);
  if (LOOK_ED && u32(out, f.stubOff + LREC_OFF) === LOOK_MAGIC) lookUnpatch(out, f.stubOff + LREC_OFF);   // 1.7.7: look block in the stub page
  { const Six = SIX_BOOK ? sixMod() : null; if (Six && Six.sixBookStrip) Six.sixBookStrip(out, f.stubOff); }   // SIX_PL: the Tama File back
  if (NEON_TRAVEL) neonTravelPatch(out, f.stubOff, true);   // NEON_TRAVEL: the firmware check back
  if (TOY_ONE) for (const k of Object.keys(TOY_ONE_SITES)) toyOnePatch(out, f.stubOff, k, true);   // TOY_ONE: the placement check back
  if (CARE_AUTO) careStrip(out, f.stubOff);   // CARE_AUTO: the care tick back
  launchRestore(out, f.stubOff);   // start device: scene handlers back, trampolines gone (before the menu area is erased)
  const prev = f.stubOff === STUB_OFF ? E.installedOrigs(out, tab) : [0, 1, 2, 3].map((k) => u32(out, f.stubOff + 0x94 + 4 * k));
  // Program and catalog
  let end = f.off + (f.version >= 2 ? 0x8000 : 0x4000);
  // 1.7.6 FELD_MENU7: the menu with Pull Request 41 is over 32 KB: erase to its last used page (at most 64 KB)
  if (FELD_BIG) { let e = f.off + 0x1000; while (e < f.off + 0x10000 && !isFF(out, e, 0x1000)) e += 0x1000; end = Math.max(end, e); }
  if (f.catOff > f.off && u32(rom, f.catOff) === CAT_MAGIC) {
    let ce = f.catOff + 8 + (f.version >= 3 ? 28 : 24) * f.catN;
    if (u32(rom, ce) === EXT_MAGIC) ce += 4 + 12 * f.catN;
    if (LOOK_ED && u32(rom, ce) === LOOK_MAGIC) { lookUnpatch(out, ce); ce += u32(rom, ce + 4); }   // 1.7.7: the game's rebuild back first
    end = Math.max(end, page(ce));
  }
  if (f.slotOff > f.off && f.slotOff < end) end = f.slotOff;
  end = Math.min(end, f.stubOff === STUB_OFF && f.off < FELD_END ? FELD_END : (isSix(out) ? CODE_END : 0x110000));
  out.fill(0xFF, f.off, end);
  // Slots: never erase into the character data
  if (f.nslots && f.slotSize) {
    if (f.slotOff2 && f.slotN1) {
      for (let i = 0; i < f.nslots; i++) { const b = slotAddr(f, i); if (b >= page(assetEnd(out)) || b < 0x111000) out.fill(0xFF, b, b + f.slotSize); }
    } else {
      const from = f.slotOff < 0x800000 ? f.slotOff : Math.max(f.slotOff, page(assetEnd(out)));
      out.fill(0xFF, from, f.slotOff + f.nslots * f.slotSize);
    }
  }
  // the flash app of the start device (version 7)
  if (f.version >= 7) { const d = u32(out, f.off + 0x140 + 500); if (d >= 0x10000000 && d < 0x11000000) { const o = d - 0x10000000 + XIP_DEC; if (o >= 0x111000 && o + 0x10000 <= out.length) out.fill(0xFF, o, o + 0x10000); } }
  if (prev) {
    if (f.stubOff === STUB_OFF && appKind(out) && emb.oldStub) return E.installApp(out, out.slice(APP_OFF, APP_OFF + 0x10000), emb.oldStub, { keep: true });   // 1.6.8: before, this freed the blocks of T18Emu
    prev.forEach((v, k) => w32(out, tab.PSID_HOME + 12 + 4 * k, v));
    out.fill(0xFF, f.stubOff, f.stubOff + 0x1000);
  }
  return out;
}

/**
 * Install the menu into an image without a menu (after emulator/DOOM).
 * opts: { fields, bag }, saved: feldSlots() of the source ROM,
 * emb: { feld, stub } (embedded), E: ParamixEmu. Returns a new image.
 */
function feldApply0(rom, opts, saved, emb, E) {
  if (rom.length !== 0x1000000) throw new Error('the Paradise image must be 16 MB');
  const out = new Uint8Array(rom);
  if (feldFind(out, emb.stub)) throw new Error('the menu is already built in');
  const ed = edition(out);
  if (!ed) throw new Error('edition not recognised');
  const P = profileOf(out, ed.profile);
  const v6 = u32(emb.feld, findWord(emb.feld, FELD_MAGIC) + 4) >= 6;
  const launch = !!opts.launch;
  const gplay = GPLAY && !!opts.gplay && !launch && !opts.clean && !P.ring; const fields = !!opts.fields && !launch && !P.ring, bag = !!opts.bag && !launch, tama = !!opts.tama && v6 && !launch, saves = fields && v6 && opts.saves !== false;
  if (!fields && !bag && !tama && !gplay && !launch) throw new Error('nothing chosen');
  if (launch && (u32(emb.stub, LAUNCH_ENTRY) !== 0x4C01B672 || (u32(emb.stub, LCHECK_ENTRY) & 0xF800) !== 0xF000)) throw new Error('launcher template does not fit');   // cpsid i; ldr r4, feld_src / b.w lcheck
  const tab = E.sceneTable(out);
  if (!tab.PSID_HOME) throw new Error('home screen not found');
  const prev = E.installedOrigs(out, tab);
  const kind = appKind(out);
  const stubOff = prev || kind ? STUB_OFF : freeStubOff(out);
  if (!prev && !isFF(out, stubOff, 0x1000)) throw new Error('no room for the launcher');
  const catList = bag ? itemCatalog(out) : [];
  if (tama) { const pack = catList.pack; catList.push(...charCatalog(out, P)); catList.sort((a, b) => a.id - b.id); catList.pack = pack; }
  let cat = bag || tama ? catalogBlob(catList) : new Uint8Array(0);
  // 1.7.7 LOOK_ED: look block behind the catalog (looks, Tama files, missions, the rebuild patch)
  let look = LOOK_ED && tama && opts.look !== false ? lookBlob(out, P, catList, 0) : null;
  if (look) { const c2 = new Uint8Array(cat.length + look.blob.length); c2.set(cat); c2.set(look.blob, cat.length); cat = c2; }
  let fsz = page(emb.feld.length), csz = page(cat.length);
  const doom = kind === 1;
  let prog = doom ? doomCodeEnd(out) : stubOff + 0x1000;
  // DOOM with T18Emu as a further program (start device, 1.6.8): its flash part at 0x0F0000 lies in DOOM's free end
  const tsz = launch ? launchSize(out, E.sceneTable(out)) : 0;   // start device: trampoline pages behind the menu
  if (doom) while (prog + fsz + csz + tsz <= DOOM_SAVE && !isFF(out, prog, fsz + csz + tsz)) prog += 0x1000;
  const lim = stubOff === STUB_OFF ? FELD_END : CODE_END;
  // 1.7.7 FELD_TIGHT: no room with whole pages (Land, Jade: the menu must end at 0x0C0000): the catalog follows the
  // program at the next 256 bytes
  const tight = () => { fsz = (emb.feld.length + 0xFF) & ~0xFF; csz = page(prog + fsz + cat.length) - (prog + fsz); };
  if (FELD_TIGHT && !doom && prog + fsz + csz + tsz > lim) tight();
  // 1.7.7 LOOK_ED: still no room behind the catalog: the look block goes into the stub page
  let lookStub = false;
  if (look && !doom && prog + fsz + csz + tsz > lim && look.blob.length <= 0x1000 - LREC_OFF - 0x100) {
    cat = cat.subarray(0, cat.length - look.blob.length); lookStub = true;
    // 1.7.7: in the stub page the Sky Tama File (book) has no room anyway; without its bits the care hook still fits
    { const l2 = lookBlob(out, P, catList, 0, true); if (l2.blob.length < look.blob.length) look = l2; }
    if (FELD_TIGHT && fsz & 0xFFF) tight(); else csz = page(cat.length);
  }
  const tOff = page(prog + fsz + csz);
  const catOff = cat.length ? prog + fsz : 0;

  const nslots = fields ? P.ids.length : 0;
  let slotOff = 0, slotSize = 0, slotOff2 = 0, slotN1 = 0;
  if (doom) {
    if (prog + fsz + csz + tsz > DOOM_SAVE) throw new Error('no room for the menu next to DOOM');
    if (fields) {
      slotOff = prog + fsz + csz;
      slotSize = Math.floor((DOOM_SAVE - slotOff) / nslots / 0x1000) * 0x1000;
      if (slotSize < 0x8000) throw new Error('no room for the saves next to DOOM');
    }
  } else {
    if (prog + fsz + csz + tsz > (stubOff === STUB_OFF ? FELD_END : CODE_END)) throw new Error('menu program too big');
    if (!isFF(out, prog, fsz + csz + tsz)) throw new Error('the area for the menu is in use');
    if (fields && P.six) {
      // six fields: slots behind the menu (up to the helper page) and behind the character data
      const a1 = page(prog + fsz + csz), r1 = CODE_END - a1, a2 = page(assetEnd(out)), r2 = P.idPage - 0x1000 - a2;
      for (let s = SLOT_SIZE; s >= 0x10000; s -= 0x1000) {
        const n1 = Math.max(0, Math.floor(r1 / s)), n2 = Math.max(0, Math.floor(r2 / s));
        if (n1 + n2 >= nslots) { slotSize = s; slotN1 = Math.min(n1, nslots); slotOff = slotN1 ? a1 : a2; slotOff2 = slotN1 && slotN1 < nslots ? a2 : 0; if (!slotN1) slotN1 = 0; break; }
      }
      if (!slotSize) throw new Error('no room for the saves');
    } else if (fields) {
      slotOff = Math.max(SLOT_BASE, page(assetEnd(out)));
      // the emulator's firmware starts at 0x940000, a big one (P's, 4U+) already at 0x840000 (1.3.2)
      // T18Emu (1.5.1) puts its firmware from the top down: the saves get the room below its lowest block
      const T18 = 0x38584D50, t18low = u32(out, 0xA0140) === T18 && E && E.t18Low ? E.t18Low(out) : 0;
      const limit0 = kind === 2 ? (u32(out, 0xA0140) === PMXC ? Math.min(u32(out, 0xA0148), GUEST_OFF) : t18low ? Math.min(t18low, P.idPage - 0x1000) : GUEST_OFF) : P.idPage - 0x1000;
      const limit = opts.appsLow ? Math.min(limit0, opts.appsLow) : limit0;
      if (limit - slotOff < nslots * 0x10000) throw new Error('no room for the field saves next to this emulator firmware');
      // all the room up to the emulator or the device's save area (1.2.11; before at most 0x58000 each)
      slotSize = Math.floor((limit - slotOff) / nslots / 0x1000) * 0x1000;
      if (slotSize < 0x10000) throw new Error('no room for the saves');
    }
  }
  const fs = { slotOff, slotSize, slotOff2, slotN1 };
  if (fields) for (let i = 0; i < nslots; i++) if (!isFF(out, slotAddr(fs, i), slotSize)) throw new Error('the area for the saves is in use');
  // Program with settings
  const f = new Uint8Array(emb.feld);
  const ci = findWord(f, FELD_MAGIC);
  if (ci < 0 || u32(f, ci + 4) < 3) throw new Error('settings block of the menu missing');
  w32(f, ci + 8, slotOff); w32(f, ci + 12, slotSize); w32(f, ci + 16, nslots);
  w32(f, ci + 20, P.idPage + 0x1000); w32(f, ci + 24, P.six || (NEON_FELD && P.ring) ? 0xF00000 : 0x1000000);   // NEON_HI: Neon's programs may lie behind its save   // six fields: rain pictures from 0xF00000
  w32(f, ci + 28, P.idPage);   // ID page (1.2.2 to 1.2.11 lost this line: Tropical/Glacier wrote the ID to 0xD49000)
  w32(f, ci + 32, stubOff); w32(f, ci + 36, (fields ? F_FIELDS : 0) | (bag ? F_BAG : 0) | (tama ? F_TAMA : 0) | (saves ? F_SAVES : 0) | (launch ? F_LAUNCH : 0) | (gplay ? F_GPLAY : 0) | (P.ring ? F_RING : 0));
  w32(f, ci + 40, P.c); w16(f, ci + 44, P.h[0]); w16(f, ci + 46, P.h[1]);
  // 1.6.8: a field renamed in the Studio (text table) shows its new name in the menu too
  const shownName = (i) => { const x = (opts.fieldNames || [])[i]; return (x && !FIELD_DEFAULT.has(x) ? x.slice(0, 11) : P.names[i]) || ''; };
  w32(f, ci + 48, P.ids.length);
  for (let i = 0; i < 4; i++) {
    w32(f, ci + 52 + 4 * i, P.ids[i] || 0);
    const nm = shownName(i);
    for (let k = 0; k < 12; k++) f[ci + 68 + 12 * i + k] = k < nm.length ? nm.charCodeAt(k) : 0;
    w32(f, ci + 116 + 4 * i, P.cols[i] || 0xFFFF);
  }
  for (let k = 0; k < 16; k++) { const p = P.common[k]; w16(f, ci + 132 + 4 * k, p ? p[0] : 0); f[ci + 134 + 4 * k] = p ? p[1] : 0; f[ci + 135 + 4 * k] = 0; }
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) {
    const p = (P.field[i] || [])[k], o = ci + 196 + 16 * i + 4 * k;
    w16(f, o, p ? p[0] : 0); f[o + 2] = p ? p[1] : 0; f[o + 3] = 0;
  }
  w32(f, ci + 260, P.bag[0]); w32(f, ci + 264, P.bag[1]); w32(f, ci + 268, P.bag[2]);
  w32(f, ci + 272, catOff); w32(f, ci + 276, cat.length ? u32(cat, 4) : 0);
  w32(f, ci + 280, P.fieldByte); w32(f, ci + 284, bag && catList.pack > 0 ? catList.pack : 0);
  if (P.six) {
    if (u32(f, ci + 4) < 4) throw new Error('menu program too old for six fields');
    w32(f, ci + 288, P.six);
    for (let i = 4; i < 6; i++) {
      w32(f, ci + 292 + 4 * (i - 4), P.ids[i] || 0);
      const nm = shownName(i);
      for (let k = 0; k < 12; k++) f[ci + 300 + 12 * (i - 4) + k] = k < nm.length ? nm.charCodeAt(k) : 0;
      w32(f, ci + 324 + 4 * (i - 4), P.cols[i] || 0xFFFF);
      for (let k = 0; k < 4; k++) { const p = (P.field[i] || [])[k], o = ci + 332 + 16 * (i - 4) + 4 * k; w16(f, o, p ? p[0] : 0); f[o + 2] = p ? p[1] : 0; f[o + 3] = 0; }
    }
    w32(f, ci + 364, slotOff2); w32(f, ci + 368, slotOff2 ? slotN1 : 0);
    P.sixMap.forEach((v, k) => { f[ci + 372 + k] = v; });
  }
  // more programs (1.6.0, version 5): name of the stub's program and the list the menu can start
  if (u32(f, ci + 4) >= 5) {
    const nm = (opts.name0 || '').slice(0, 12);
    for (let k = 0; k < 12; k++) f[ci + 380 + k] = k < nm.length ? nm.charCodeAt(k) : 0;
    const max = u32(f, ci + 4) >= 8 ? 12 : 6, apps = (opts.apps || []).slice(0, max);   // 1.6.8 (version 8): 12
    if ((opts.apps || []).length > max) throw new Error('at most ' + max + ' more programs');
    w32(f, ci + 392, apps.length);
    for (let i = 0; i < max; i++) {
      const a = apps[i], o = i < 6 ? ci + 396 + 16 * i : ci + 504 + 16 * (i - 6);
      w32(f, o, a ? a.src : 0);
      for (let k = 0; k < 12; k++) f[o + 4 + k] = a && k < a.name.length ? a.name.charCodeAt(k) : 0;
    }
  } else if (opts.apps && opts.apps.length) throw new Error('menu program too old for more programs');
  // TAMA menu (1.6.8, version 6): where the pet and the planet level lie in the settings block
  if (u32(f, ci + 4) >= 6) { w32(f, ci + 492, tama ? P.tama : 0); w32(f, ci + 496, tama ? P.level : 0); }
  // DOWNLOAD in the start device (1.6.8, version 7): the flash app placed by appsPlace
  if (u32(f, ci + 4) >= 7) w32(f, ci + 500, launch && opts.dl ? opts.dl : 0);
  else if (launch && opts.dl) throw new Error('menu program too old for the start device');
  // 1.6.9 test13 (version 9): the main program of the start device (one of the list, shown first) and its autostart
  if (u32(f, ci + 4) >= 9) { w32(f, ci + 600, launch && opts.mainSrc ? opts.mainSrc : 0); w32(f, ci + 604, launch && opts.auto ? 1 : 0); }
  out.set(f, prog);
  if (cat.length) out.set(cat, catOff);
  const lookAtAddr = look ? (lookStub ? stubOff + LREC_OFF : catOff + cat.length - look.blob.length) : 0;
  // carry over saved slots (the active field lives in the save itself)
  if (fields) { const used = new Set(), g = Object.assign({ nslots }, fs);
    for (const s of saved || []) {
      const i = s.index;
      if (i < 0 || i >= nslots) continue;
      try { slotPlace(out, g, i, s, used); } catch (e) { throw new Error('the stored save of ' + cap(P.names[i]) + ' does not fit here'); }
    } }
  // Stub
  const origs = prev || [0, 1, 2, 3].map((k) => u32(out, tab.PSID_HOME + 12 + 4 * k));
  const st = new Uint8Array(emb.stub);
  const put = (ph, v) => { let n = 0; for (let i = 0; i + 4 <= st.length; i += 2) if (u32(st, i) === ph) { w32(st, i, v); n++; } if (n !== 1) throw new Error('launcher template does not fit'); };
  put(PH_APP, kind ? xip(APP_OFF) : 0);
  put(PH_FELD, xip(prog));
  PH_ORIG.forEach((ph, k) => put(ph, origs[k]));
  { const ia = findWord(st, PH_AUTO); if (ia >= 0) w32(st, ia, 0); }   // autostart off, the Studio sets it at the end
  { const ir = findWord(st, PH_RING); if (ir >= 0) w32(st, ir, P.ring ? 0x60000000 + P.idPage + 0x1000 : 0); }   // 1.7.6 RING_CHECK: start device on Neon, any page of the ring is a save
  out.fill(0xFF, stubOff, stubOff + 0x1000);
  out.set(st, stubOff);
  HOOK_OFF.forEach((h, k) => w32(out, tab.PSID_HOME + 12 + 4 * k, (xip(stubOff) + h) | 1));
  if (launch) launchRedirect(out, tab, stubOff, tOff);
  if (lookStub) out.set(look.blob, lookAtAddr);
  if (look && look.patch) { const [h1, h2] = thumbBl(look.patch.site, lookAtAddr + LOOK_CAVE); w16(out, look.patch.site, h1); w16(out, look.patch.site + 2, h2); w16(out, look.patch.site + 4, 0xE00D); }
  { const Six = SIX_BOOK && !launch ? sixMod() : null; if (Six && Six.sixBookApply && Six.sixBookApply(out, stubOff)) w32(out, prog + ci + 36, u32(out, prog + ci + 36) | F_BOOK6); }
  // 1.7.7 test17 CARE_EMB: the Studio hands over only menu and stub; the care hook comes from the embedded parts then
  // (Bernd: AUTO CARE missing on Glacier, the hook was never put in from the page)
  const careBin = emb.care || (CARE_EMB && embedded() ? embedded().care : null);
  if (CARE_AUTO && !launch && tama && careBin) careInstall(out, stubOff, P.name, careBin);   // CARE_AUTO: hook for AUTO CARE
  if (NEON_TRAVEL && P.name === 'neon' && !launch && tama && neonTravelPatch(out, stubOff)) w32(out, prog + ci + 36, u32(out, prog + ci + 36) | F_NEON_TRAVEL);
  if (TOY_ONE && !launch && tama && toyOnePatch(out, stubOff, P.name)) w32(out, prog + ci + 36, u32(out, prog + ci + 36) | F_TOY_ONE);
  return out;
}

/*
 * 1.7.2 CLEAN_ROM: a ROM without the Paradise. The boot ROM of the chip starts our menu straight away: an unencrypted
 * load table at 0 (a copy of the device's own with LOAD_CFG bit 0 off, as the rescue start at 0xFFE000, confirmed on
 * the device) loads the menu (0x0B1000, as in every Paramix ROM) into the PRAM; the menu sets up clock, pins and
 * display itself. Programs go back through the routine at flash 0x110568 (the firmware's restart, the programs call
 * it at 0x100FF568 with the window at 0x60011000): here it starts the menu through the stub. The menu keeps the clock
 * in its own sector (0x0C0000). Kept from the device: only the ID page (its edition and identity, so the Studio and
 * the flasher know the device). Everything else of the 16 MB is free for programs, besides the rescue start.
 */
const CLEAN_ID = 0xEFD000;   // 1.7.3 test13: the ID page of a clean ROM (below the kept Paradise settings pages)
const CLEAN_ROM = true, F_CLEAN = 32, CLOCK_SEC = 0xC0000, CLEAN_SHIM = 0x110568, CLEAN_LO = 0x10000, CLEAN_HI = 0xFF0000;
/** Areas a clean ROM keeps for itself (programs must not go there). */
function cleanReserved() {
  return [[0, CLEAN_LO], [STUB_OFF, CLOCK_SEC + 0x1000], [CLEAN_SHIM & ~0xFFF, (CLEAN_SHIM & ~0xFFF) + 0x1000], [CLEAN_ID, 0xF00000], [CLEAN_HI, 0x1000000]];
}
function crc32z(b, a, n) {
  let c = 0xFFFFFFFF;
  for (let i = a; i < a + n; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
/** Is this a ROM without the Paradise (made by cleanApply)? */
function isClean(rom) { return !!cleanInfo(rom); }
/** Menu place and clock sector of a clean ROM: { feld, clock } or null. */
function cleanInfo(rom) {
  if (!rom || rom.length !== 0x1000000 || String.fromCharCode(...rom.subarray(0, 8)) !== 'SONIXDEV') return null;
  const a = u32(rom, 0x10) - 0x60000000;
  if (a !== FELD_OFF) return null;
  const ci = findWord(rom.subarray(a, a + 0x10000), FELD_MAGIC);
  if (ci < 0 || !(u32(rom, a + ci + 36) & F_CLEAN)) return null;
  return { feld: a, clock: u32(rom, a + ci + 4) >= 10 ? u32(rom, a + ci + 608) : CLOCK_SEC };
}
/** Empty 16 MB with the device's ID page (from its own ROM src); the rest comes from appsPlace and cleanApply. */
function cleanBase(src) {
  const ed = edition(src);
  if (!ed) throw new Error('edition not recognised');
  const out = new Uint8Array(0x1000000).fill(0xFF);
  out.set(src.subarray(ed.at, ed.at + 0x1000), CLEAN_ID);   // 1.7.3 test13: at the top (was its own place 0xD49000/0xD29000)
  out.set(src.subarray(0, 0x1000), 0);   // the load table, made ours in cleanApply
  return out;
}
/** Menu, stub, restart routine and load table into a clean ROM (programs already placed). opts: apps, dl, mainSrc, auto;
 * spot: { feld, clock } (the usual places when left out). */
function cleanApply0(rom, opts, emb) {
  const out = new Uint8Array(rom);
  const sp = opts.spot || { feld: FELD_OFF, clock: CLOCK_SEC }, FO = sp.feld;
  if (String.fromCharCode(...out.subarray(0, 8)) !== 'SONIXDEV') throw new Error('load table missing');
  const ed = edition(out); if (!ed) throw new Error('edition not recognised');
  const f = new Uint8Array(emb.feld), ci = findWord(f, FELD_MAGIC);
  if (ci < 0 || u32(f, ci + 4) < 10) throw new Error('menu program too old for a ROM without the Paradise');
  if (f.length > 0xE000) throw new Error('menu program too big');
  // settings: no fields, items or Tama; the programs, DOWNLOAD, the clock sector
  for (let k = 8; k < 36; k += 4) w32(f, ci + k, 0);
  w32(f, ci + 28, CLEAN_ID); w32(f, ci + 32, STUB_OFF); w32(f, ci + 36, F_LAUNCH | F_CLEAN);
  w32(f, ci + 48, 0); w32(f, ci + 272, 0); w32(f, ci + 276, 0); w32(f, ci + 288, 0); w32(f, ci + 284, 0);
  { const nm = (opts.app && opts.name0 || '').slice(0, 12); for (let k = 0; k < 12; k++) f[ci + 380 + k] = k < nm.length ? nm.charCodeAt(k) : 0; }
  const max = 12, apps = (opts.apps || []).slice(0, max);
  if ((opts.apps || []).length > max) throw new Error('at most ' + max + ' more programs');
  w32(f, ci + 392, apps.length);
  for (let i = 0; i < max; i++) {
    const a = apps[i], o = i < 6 ? ci + 396 + 16 * i : ci + 504 + 16 * (i - 6);
    w32(f, o, a ? a.src : 0);
    for (let k = 0; k < 12; k++) f[o + 4 + k] = a && k < a.name.length ? a.name.charCodeAt(k) : 0;
  }
  w32(f, ci + 492, 0); w32(f, ci + 496, 0);
  w32(f, ci + 500, opts.dl || 0);
  w32(f, ci + 600, opts.mainSrc || 0); w32(f, ci + 604, (opts.auto ? 1 : 0) | (opts.noClock ? 2 : 0));
  w32(f, ci + 608, sp.clock);
  const size = page(f.length);
  out.fill(0xFF, FO, FO + size); out.set(f, FO);
  // stub: only its start entry is used (no home screen hooks)
  const st = new Uint8Array(emb.stub);
  const put = (ph, v) => { let n = 0; for (let i = 0; i + 4 <= st.length; i += 2) if (u32(st, i) === ph) { w32(st, i, v); n++; } if (n !== 1) throw new Error('launcher template does not fit'); };
  put(PH_APP, opts.app || 0); put(PH_FELD, xip(FO)); PH_ORIG.forEach((ph) => put(ph, 0));
  { const ia = findWord(st, PH_AUTO); if (ia >= 0) w32(st, ia, 0); }
  if (u32(st, 0x0C) !== 0x4604B672) throw new Error('launcher template does not fit');   // cpsid i; mov r4, r0 (start_src)
  out.fill(0xFF, STUB_OFF, STUB_OFF + 0x1000); out.set(st, STUB_OFF);
  // the restart routine the programs call: ldr r0, [menu]; ldr r1, [start_src]; bx r1
  const r = CLEAN_SHIM;
  out.fill(0xFF, r & ~0xFFF, (r & ~0xFFF) + 0x1000);
  w16(out, r, 0x4801); w16(out, r + 2, 0x4902); w16(out, r + 4, 0x4708); w16(out, r + 6, 0xBF00);
  w32(out, r + 8, xip(FO)); w32(out, r + 12, (xip(STUB_OFF) + 0x0C) | 1);
  // the load table: the menu, not encrypted
  const t = out.subarray(0, 0x1000);
  w32(t, 0x08, u32(t, 0x08) & ~1);
  w32(t, 0x10, 0x60000000 + FO);
  w32(t, 0x14, size);
  w32(t, 0x24, crc32z(out, FO, size));
  t.fill(0, 0x80, 0x84);
  return out;
}

const FELD_CARE_B64 = '__FELD_CARE_B64__';   // CARE_AUTO
const FELD_B64 = '__FELD_B64__', FELD_STUB_B64 = '__FELD_STUB_B64__', FELDC_B64 = '__FELDC_B64__', FELDS_B64 = '__FELDS_B64__', FELDCS_B64 = '__FELDCS_B64__';
// 1.7.6 FELD_BIG: the menu with Pull Request 41 (batch items, slot copy and clear, save link) is about 10 KB bigger.
// Where it does not fit (DOOM with the Paradise and saves, a big main program), the menu of 1.7.5 goes in instead.
const roomErr = (e) => !!e && /no room|too big|in use|do not fit|not enough room/i.test(String(e.message || e));
function smallMenu(emb, clean) {
  if (emb.feldS) return emb.feldS; const fe = embedded(); if (fe) return clean ? fe.feldcS : fe.feldS;
  try { return new Uint8Array(require('fs').readFileSync(require('path').join(__dirname, '../feld', clean ? 'feldc_s.bin' : 'feld_s.bin'))); } catch (e) { return null; }   // node (tests, tools)
}
function feldApply(rom, opts, saved, emb, E) {
  try { return feldApply0(rom, opts, saved, emb, E); }
  catch (e0) {
    let e = e0;
    // 1.7.7 LOOK_ED: no room with the look block: the menu without look and progress first
    if (LOOK_ED && roomErr(e) && opts.tama && opts.look !== false) { opts = Object.assign({}, opts, { look: false }); try { return feldApply0(rom, opts, saved, emb, E); } catch (e2) { e = e2; } }
    // the 1.7.5 menu has no settings ring: not for Neon
    const ed = edition(rom), s = FELD_BIG && roomErr(e) && !(ed && ed.profile.ring) && smallMenu(emb, false); if (!s) throw e;
    return feldApply0(rom, LOOK_ED ? Object.assign({}, opts, { look: false }) : opts, saved, Object.assign({}, emb, { feld: s }), E);
  }
}
function cleanApply(rom, opts, emb) {
  try { return cleanApply0(rom, opts, emb); }
  catch (e) { const s = FELD_BIG && roomErr(e) && smallMenu(emb, true); if (!s) throw e; return cleanApply0(rom, opts, Object.assign({}, emb, { feld: s })); }
}
function embedded() {
  if (FELD_B64.startsWith('__')) return null;
  if (!embedded.c) embedded.c = { feld: b64(FELD_B64), stub: b64(FELD_STUB_B64), feldc: FELDC_B64.startsWith('__') ? null : b64(FELDC_B64),   // feldc: CLEAN_ROM
    feldS: FELDS_B64.startsWith('__') ? null : b64(FELDS_B64), feldcS: FELDCS_B64.startsWith('__') ? null : b64(FELDCS_B64), care: FELD_CARE_B64.startsWith('__') ? null : b64(FELD_CARE_B64) };   // 1.7.6: menu of 1.7.5
  return embedded.c;
}

function emuType(rom) { const m = u32(rom, APP_OFF + 0x140); return m === 0x37584D50 ? 't7' : m === 0x38584D50 ? 't18' : m === 0x31584D50 ? 'v1' : m === PMXC && appKind(rom) === 2 ? 'tama' : ''; }
root.ParamixFeld = { FORK_GUARD, forkMarks, thumbBl, TOY_ONE, F_TOY_ONE, toyOnePatch, F_NEON_TRAVEL, neonTravelPatch, LOOK_ED, lookBlob, lookAt, lookSite, F_GPLAY, GPLAY, CLEAN_ROM, F_CLEAN, CLOCK_SEC, cleanReserved, cleanInfo, cleanBase, cleanApply, isClean, saveSlots, fieldOfSettings, lzPack, lzUnpack, slotPages, slotBuild, poolUsed, slotParse, FIELD_TEXT, characters, F_TAMA, F_SAVES, F_LAUNCH, isLaunch, launchRestore, emuType, familyOf, isSix, slotAddr, slotReadAsync, slotPlace, poolAddr, textTabelle, zeichenkette, edition, feldId, canFields, fieldNames, fieldNow, feldFind, feldSlots, feldStrip, feldApply, feldApps, appKind, itemCatalog, embedded, NAMES, F_FIELDS, F_BAG };
if (typeof module !== 'undefined') module.exports = root.ParamixFeld;
})(typeof window !== 'undefined' ? window : globalThis);
