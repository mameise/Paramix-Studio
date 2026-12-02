/*
 * Paramix Studio: six fields on Tropical/Glacier.
 *
 * The Tropical/Glacier firmware has three field slots (Tropical, Glacier, Forest;
 * byte 499 of the settings block). It already holds the characters of all six
 * fields, only the field pictures of Land, Water and Sky are missing. This module
 *   - copies those pictures from the user's own Land, Water or Sky ROM into the
 *     archive (8 bit maps, colours reduced to 128 per field, identical tiles shared),
 *   - patches four places of the firmware so that a flag byte in the settings block
 *     (offset 0xF04) switches the three slots to Land, Water, Sky: backgrounds,
 *     child, teen and adult characters,
 *   - writes the helper code and its tables to flash 0x10F000 (source in six/src).
 * The menu (feld.js) then offers six fields; a field of the second three is
 * slot 0..2 plus the flag. Nothing of a Land ROM is shipped: everything comes from
 * the ROM the user opens.
 *
 * Author: mameise
 *
 * 1.7.7 SIX_PL: extended by ZW Cai in ParaLab (GPLv3): adults move to all six fields, outdoor toys and Clean Poop
 * in all six, all ten lab games in the lab menu, Catching Poop backgrounds of Land and Jade, the Land/Water/Sky
 * recipes in the shop, the native Tama File browses all six regions (book.s). Taken over with thanks.
 */
(function (root) {
'use strict';
const C = root.ParamixCore || (typeof require !== 'undefined' ? require('./core.js') : null);

const SIX_OFF = 0x10F000, SIX_XIP = 0x100FE000, SIX_MAGIC = 0x31584953;
const FLAG_OFF = 0xF04;                    // set byte in the settings block
/* 1.7.7 SIX_PL3: six-field fixes from ParaLab 0.2.189/0.2.190 (toys, Shirotamas, leaf hooks of the egg hunt
 * pictures, Matching Meals actors). false = as test29 (parts already in a ROM still come out on strip). */
const SIX_PL3 = true;
const XIP = (off) => 0x10000000 + off - 0x11000;
const SIX_VERSION = 7;
/* DNA per field (1.7.2, switch): the DNA history and the per slot values of the firmware follow the six
 * fields. An add-on of the version 7 page (code from 0xC00), so a ROM with six fields gets it without the
 * Land ROM. Option bit 3 in the header. */
/* 1.7.4 SIX_FOOD (switch): food per field. Land, Water, Sky food counted for the young stage (the
 * firmware took the Land, Water, Sky characters for its own fields). Part of the DNA part. */
const SIX_FOOD = true;
const SIX_JADE_DNA = true;   // 1.7.7: DNA per field and the adult field menu fix also for Jade Forest (ParaLab 0.2.64)
const SIX_DNA = true, P_DNA = 0xC00, P_DNA_FN = 0xC40, DNA_CHILD = 7, DNA_FSET = 9, DNA_END = 0x1000;
// page layout (six/src/six.s)
const P_FM = 0x800, P_FM_FN = 0x830, P_PMAP = 0x1B0, P_BG = 0x1C0, P_CHILD = 0x1CC, P_FN = 0x1E0, T_BG = 0x200, T_CHILD = 0x340, T_CHILD_O = 0x348, T_SITES = 0x380, T_MORE = 0x500;
const FN_TAB = [0, 1, 5], FN_BG = 2, FN_CHILD = 3, FN_PMAP = 4;
// Region B (0xF00000, unused by the firmware): cells of the rain pictures (Tropical/Glacier). Header
// "SIXB", count, per picture: sprite id and 64 offsets into the data (0xFFFFFFFF = cell in the archive).
const B_OFF = 0xF00000, B_END = 0xFF0000, B_MAGIC = 0x42584953;   // 1.6.13 test13: 0xFF0000 stays free for the rescue start (was 0x1000000)
// Tropical maps reduced to 128 colours to make room (look the same)
const TROP_MAPS = [[1118, 7], [1132, 7], [1146, 7]];
const K_COLORS = 128;
/*
 * The firmwares. bg: function that returns the background composites of a field (replaced by a
 * jump), child: code that picks the child from a list in the code, sites: movw/movt pairs that
 * load a per field table (offset in the firmware window, register, table, name of the
 * alternative table). Offsets are relative to flash 0x11000.
 */
const KINDS = {
  gen3: { id: 0, idPage: 0xD29000, ids: [5, 6], flag: 0x18000BE8 + 0xF00, slots: [0, 1, 2],
    bg: { at: 0xAEAC, orig: '81b08df8', table: 0x10092E06, mode: 0 },
    child: { at: 0xFD62, orig: '40f61500adf8', back: 0xFD7C, sp: 0xC4, list: [2091, 2113, 2069] },
    sites: [
      [0xFED2, 1, 0x10091314, 'teen'], [0xFFBC, 1, 0x1009132C, 'adult'],
      [0x3FBBC, 1, 0x100A012C, 'speed'], [0x3FDD2, 1, 0x100A012C, 'speed'], [0x3FEA0, 1, 0x100A012C, 'speed'],
      [0x432AE, 1, 0x10095790, 'egg'], [0x4366C, 0, 0x10095790, 'egg'], [0x435C0, 1, 0x10093382, 'eggPic'],
      [0x4307C, 1, 0x10095778, 'wagon'],
      [0x560B6, 1, 0x1009472C, 'scene'], [0x56316, 1, 0x1009472C, 'scene'], [0x56624, 1, 0x1009472C, 'scene'],
      [0x7FEA4, 0, 0x1009472C, 'scene'], [0x7FED2, 0, 0x1009472C, 'scene'],
      // special adult per field: two halfwords per movw/movt (Tropical/Glacier: 4112, 4134, 4090)
      [0x10060, 0, 0x0FFA0FFA, 'spec2'], [0x1006A, 0, 0x10261010, 'spec1'],
    ],
    // planet: calls of the edition-to-row function, the field byte, row per field slot, and the
    // two planet stage tables (3 rows of 11 stages, and the same rows loaded one by one)
    planet: { calls: [0x7C7A, 0x7C98, 0x7CB4, 0x575FA], fn: 0x1002B314, field: 0x18000BE8 + 0x1EF, rows: [0, 1, 2],
      sites: [[0x7CC4, 2, 0x100A1020, 'plTab'], [0x57636, 1, 0x10094786, 'pl0'], [0x5768E, 1, 0x100947B2, 'pl1'],
        [0x576E6, 1, 0x1009479C, 'pl2'], [0x5773E, 1, 0x10094786, 'pl0']] },
    // the game's field menu: menu object pointer, field byte, planet level, list builder call,
    // preview loader calls, reads of the list (compare with the field, switch the field),
    // immediates that move the index and count (old, new), offsets list/index/count/flag, entries
    fm: { obj: 0x1801417C, field: 0x18000BE8 + 0x1EF, level: 0x18000BE8 + 0x84, build: [0x265E2, 0x100167D8],
      prev: [0x100856D4, 0x414EC, 0x41818, 0x41B38], cmp: [0x41690, 0x41782, 0x4183A, 0x418EA], set: 0x416B8, read: '90f94c00',
      imm: [[0x265EA, 0x50, 0x48], [0x41496, 0x4F, 0x53], [0x41618, 0x4F, 0x53]], off: [0x4C, 0x48, 0x53, 0x68], ent: [0, 1, 2, 0x80, 0x81, 0x82] },
    // DNA per field (1.7.2, helper page DNA part): settings block, offsets of the DNA count and the
    // field byte, stash and marker (RAM offsets, free in the settings block), byte with one bit per
    // slot, regions kept per slot (offset, length), DNA picture per field (Tropical, Glacier, Forest,
    // Land, Water, Sky), and the firmware places: [XIP, original bytes, how, helper number or bytes]
    dna: { base: 0x18000BE8, cnt: 0x131, field: 0x1EF, stash: 0xF0C, mark: 0xF0B, bits: 133, mask: 7, slots: 7,
      regions: [[256, 6], [350, 6], [422, 72], [500, 12]], icons: [1184, 1185, 1180, 1165, 1166, 1167],
      sites: [[0x10081C68, '80b590b0', 'bw', 0], [0x10081CEC, '80b590b0', 'bw', 1], [0x1000AE44, '81b08df8', 'bw', 2],
        [0x1003BFB2, '0328', 'hex', '0628'], [0x1008211C, 'fff7a4fd', 'bl', 3], [0x10082124, '0228', 'hex', '0528'],
        [0x10013BBE, '90f8ef01', 'bl', 4], [0x10072676, '90f8ef01', 'bl', 4], [0x10013C78, '91f8ef01', 'bl', 5],
        [0x10013C3E, '91f9ef11', 'bl', 6], [0x10013F42, '91f9ef11', 'bl', 6], [0x10068B54, '28f018f981790ca830f81100', 'bl', 8]],
      // food per field: history offset, first food kind per field 0..5, check of the kind, young stage branch
      food: { hist: 0x13E, kinds: [12, 15, 9, 0, 3, 6], sites: [[0x1001027E, '0df055fd', 'bl', 10], [0x10081D70, '80b596b0', 'bw', 11]] } } },
  jade: { id: 1, idPage: 0xD49000, ids: [4], flag: 0x18000BA0 + 0xF00, slots: [1],
    bg: { at: 0x966C, orig: '81b08df8', table: 0x1007F98C, mode: 1 },
    child: { at: 0xE1DA, orig: '40f61500adf8', back: 0xE1F4, sp: 0xBC, list: [2002, 2003, 2069] },
    sites: [
      [0xE3F2, 1, 0x1007DFC4, 'teen'], [0xE536, 1, 0x1007DFDC, 'adult'],
      [0x3AA58, 1, 0x1008BCE8, 'speed'], [0x3AC6E, 1, 0x1008BCE8, 'speed'], [0x3AD3C, 1, 0x1008BCE8, 'speed'],
      [0x3DE22, 1, 0x100820E8, 'egg'], [0x3DBF4, 1, 0x100820D0, 'wagon'],
      [0x4F1FE, 1, 0x10081198, 'scene'], [0x4F45E, 1, 0x10081198, 'scene'], [0x4F76C, 1, 0x10081198, 'scene'],
      [0x7164C, 0, 0x10081198, 'scene'], [0x7167A, 0, 0x10081198, 'scene'],
      [0xE5E2, 0, 0x0FE30FE2, 'spec1'],
    ],
    planet: { calls: [0x670A, 0x6728, 0x6744, 0x50742], fn: 0x10026E10, field: 0x18000BA0 + 0x1B7, rows: [0xFF, 1, 0xFF],
      sites: [[0x6754, 2, 0x1008CBD0, 'plTab'], [0x5077E, 1, 0x100811DA, 'pl0'], [0x507D6, 1, 0x10081206, 'pl1'],
        [0x5082E, 1, 0x100811F0, 'pl2'], [0x50886, 1, 0x100811DA, 'pl0']] },
    fm: { obj: 0x180140B8, field: 0x18000BA0 + 0x1B7, level: 0x18000BA0 + 0x78, build: [0x2262C, 0x10014954],
      prev: [0x1007564C, 0x3C2E0, 0x3C5C2], cmp: [0x3C470, 0x3C53E, 0x3C5EA, 0x3C69A], set: 0x3C498, read: '90f94a00',
      imm: [[0x22634, 0x4E, 0x48], [0x3C29E, 0x4D, 0x4F], [0x3C3F8, 0x4D, 0x4F]], off: [0x4A, 0x48, 0x4F, 0x64], ent: [0, 1, 2, 0x81] },
    // 1.7.7 SIX_JADE_DNA (from ParaLab 0.2.64 by ZW Cai): DNA per field, only the Water slot is shared with Sky
    // (history: slot + 3 for Sky). No regions swapped. Food per field comes with it (food below).
    dna: SIX_JADE_DNA ? { base: 0x18000BA0, cnt: 0x125, field: 0x1B7, stash: 0xF0C, mark: 0xF0B, bits: 0, mask: 0, slots: 2,
      regions: [], icons: [862, 863, 877, 862, 1365, 877],
      sites: [[0x10072648, '80b590b0', 'bw', 0], [0x100726CC, '80b590b0', 'bw', 1], [0x10009604, '81b08df8', 'bw', 2],
        [0x10036EA2, '0328', 'hex', '0628'], [0x100729CC, 'fff73cfe', 'bl', 3], [0x100729D4, '0228', 'hex', '0528'],
        [0x100120A6, '90f8b701', 'bl', 4], [0x10066142, '90f8b701', 'bl', 4], [0x10012160, '91f8b701', 'bl', 5],
        [0x1005ECBC, '1ef0b2fe81790ca830f81100', 'bl', 8]] } : undefined,
    // food per field without the DNA part (option bit 64): settings block, field byte, switched slots, history,
    // first food kind per field (Land, Water, Forest, -, Sky in the Water slot, -), check and young stage branch
    food: { ram: 0x18000BA0, field: 0x1B7, slots: 2, hist: 0x132, kinds: [0, 3, 9, 0, 6, 0], sites: [[0x1000E7F6, '0cf035f9', 'bl', 10], [0x10072750, '80b590b0', 'bw', 11]] } },
};
/* 1.7.3 test23 SIX_HUNT: the egg hunt gives 8 entries per field (picture, item, found bit; two groups of 4, one picked at
 * random). It was left on the slot's own row, so Sky in the Forest slot gave Jade Forest ingredients. The rows of Land,
 * Water and Sky as in their firmware (items and found bits), the pictures from this ROM's item table. Jade Forest: Sky in
 * the Water slot keeps the Water slot's found bits. Option bit 4 in the header. */
const SIX_HUNT = true;
const HUNT_ROWS = [
  [[5003, 0], [5004, 1], [5007, 4], [5008, 5], [5005, 2], [5006, 3], [5007, 4], [5008, 5]],          // Land
  [[5009, 6], [5010, 7], [5013, 10], [5014, 11], [5011, 8], [5012, 9], [5013, 10], [5014, 11]],     // Water
  [[5015, 12], [5016, 13], [5017, 14], [5018, 15], [5019, 16], [5020, 17], [5017, 14], [5018, 15]], // Sky
];
const HUNT_SITES = { gen3: [[0x4336E, 1, 0x100A0600, 'hunt'], [0x433AC, 0, 0x100A0600, 'hunt']],
  jade: [[0x3DEE2, 1, 0x1008C1BC, 'hunt'], [0x3DF20, 0, 0x1008C1BC, 'hunt']] };
/* 1.7.3 test24 SIX_COOK: the kitchen's recipe table (12 pairs dish, ingredient; 4 per field, all three fields of the
 * firmware) also follows the set byte: Land, Water and Sky recipes as in their firmware (Jade Forest: Sky in place of
 * Water). Option bit 5 in the header. */
const SIX_COOK = true;
const COOK_ROWS = [[5021, 5004, 5022, 5005, 5023, 5006, 5024, 5008], [5025, 5009, 5026, 5010, 5027, 5012, 5028, 5014], [5029, 5016, 5030, 5018, 5031, 5019, 5032, 5020]];
const COOK_SITES = { gen3: [0x30A72, 0x4B930, 0x4B9A0, 0x4BAB4, 0x4BB7A, 0x6F202].map((o) => [o, 0, 0x10091FBC, 'cook']),
  jade: [0x2C426, 0x45B94, 0x45C04, 0x45D18, 0x45DDE, 0x635CA].map((o) => [o, 0, 0x1007EB5C, 'cook']) };
const T_COOK = 0x740;   // 24 halfwords up to the egg hunt table
/* 1.7.7 SIX_HUNTBG: the egg hunt pictures (4 layers, 2 variants per field) follow the set byte too. They stayed on
 * the slot's own row, so Water in the Glacier slot showed the Glacier hunt. Land, Water and Sky from the Land ROM
 * (the same 24 animations in all three), Jade Forest: its own Sky row in the Water slot. Option bit 0x800. */
const SIX_HUNTBG = true;
const LAND_HUNTBG = 0x1007A358, LAND_HUNTBG_AT = 0x11000 + 0x15756;
const JADE_SKY_HUNTBG = [1557, 1563, 1569, 1573, 1558, 1564, 1570, 1573];
// SIX_PL3 (as ParaLab 0.2.190): both sites lie in leaf routines (no push of LR, they end with bx lr). A plain call
// there overwrote LR and the routine returned into itself: the hook keeps LR in r12 (TAB leaves r12 alone).
const HUNTBG_SITES = { gen3: [[0x1815C, 0, 0x10093920, 'huntBg', true]], jade: [[0x15C98, 0, 0x10080374, 'huntBg', true]] };
/** Land, Water and Sky hunt animations imported into this archive (imp: importer from the Land ROM) */
function landHuntBg(land, imp) {
  if (movPair(land, LAND_HUNTBG_AT) !== LAND_HUNTBG) return null;
  const o = LAND_HUNTBG - 0x10000000 + 0x11000, v = [];
  for (let i = 0; i < 24; i++) v.push(imp.anim(u16(land, o + 2 * i)));
  return v;
}
const SHOP_MEALS = 0x400;
const SHOP_ITEM_SIZE = 46, SHOP_FLAGS_OFF = 44, SHOP_FOR_SALE = 2;
/* the add-on tables of six fields: name, sites, place in the helper page, option bit, table for this ROM */
const EXTRAS = [
  { name: 'hunt', on: () => SIX_HUNT, sites: HUNT_SITES, at: 0x770, bit: 16,
    tab: (rom, kind) => kind === 'jade' ? rows(rom, HUNT_SITES.jade[0][2], 24, 3, { 1: huntRow(rom, 2, 6) }) : [0, 1, 2].flatMap((r) => huntRow(rom, r)) },
  { name: 'cook', on: () => SIX_COOK, sites: COOK_SITES, at: T_COOK, bit: 32,
    tab: (rom, kind) => kind === 'jade' ? rows(rom, COOK_SITES.jade[0][2], 8, 3, { 1: COOK_ROWS[2] }) : [].concat(...COOK_ROWS) },
  { name: 'huntBg', on: () => SIX_HUNTBG, sites: HUNTBG_SITES, at: 0x710, bit: 0x800,
    tab: (rom, kind, ctx) => kind === 'jade' ? rows(rom, HUNTBG_SITES.jade[0][2], 8, 3, { 1: JADE_SKY_HUNTBG }) : (ctx && ctx.huntBg) || null },
];
/** SIX_HUNT, SIX_COOK for a ROM that has six fields already (no Land ROM needed): table, site entries, jumps */
function sixHunt(rom) {
  let out = rom;
  for (const X of EXTRAS) out = extraAdd(out, X);
  return out;
}
function extraAdd(rom, X, ctx) {
  const info = sixInfo(rom);
  if (!X.on() || !info || info.version < 7 || (u32(rom, SIX_OFF + 32) & X.bit) || !extraCan(rom, info.kind, X)) return rom;
  const K = KINDS[info.kind], f = (o) => 0x11000 + o, out = new Uint8Array(rom), P = SIX_OFF, S = X.sites[info.kind], tab = X.tab(rom, info.kind, ctx);
  if (!tab) return rom;
  for (let i = P + X.at; i < P + X.at + 2 * tab.length; i++) if (out[i] !== 0xFF && out[i] !== 0) return rom;   // free (the program leaves its tables empty)
  let n = 0; while (u32(out, P + T_SITES + 12 * n) !== 0) { n++; if (12 * (n + S.length + 1) > T_MORE - T_SITES) return rom; }
  tab.forEach((x, i) => w16(out, P + X.at + 2 * i, x));
  const fn = (k) => u32(out, P + P_FN + 4 * k) & ~1;
  S.forEach(([o, r, t, , leaf], i) => {
    leaf = leaf && SIX_PL3;
    const call = XIP(f(o)) + (leaf ? 2 : 0), e = P + T_SITES + 12 * (n + i);
    w32(out, e, (call + 4) | 1); w32(out, e + 4, t); w32(out, e + 8, SIX_XIP + X.at);
    out.set(leafHook(call, fn(FN_TAB[r]), leaf), f(o));
  });
  w32(out, P + T_SITES + 12 * (n + S.length), 0);
  w32(out, P + 32, u32(out, P + 32) | X.bit);
  return out;
}
/** SIX_HUNTBG for a Tropical/Glacier ROM with six fields already: needs the Land ROM once (its hunt animations) */
function sixHuntBgNeeded(rom) {
  const info = sixInfo(rom), X = EXTRAS.find((x) => x.name === 'huntBg');
  return !!X && X.on() && !!info && info.kind === 'gen3' && info.version === SIX_VERSION && !(u32(rom, SIX_OFF + 32) & X.bit) && extraCan(rom, 'gen3', X);
}
function sixHuntBgLand(rom, land) {
  if (!sixHuntBgNeeded(rom) || !sixSource(land)) return rom;
  const X = EXTRAS.find((x) => x.name === 'huntBg');
  const dst = C.openRom(rom), src = C.openRom(land), entries = dst.entries.slice(), tabs = dpSplit(dst.files[0]);
  const imp = importer({ tabs: dpSplit(src.files[0]), entries: src.entries }, { tabs, entries: dst.entries }, entries);
  const huntBg = landHuntBg(land, imp);
  if (!huntBg) return rom;
  imp.done();
  const built = C.buildRom({ rom: new Uint8Array(rom), entries, files: [null, null, dst.files[2]], limit: dst.limit, assetEnd: dst.assetEnd }, new Map(), dpJoin(tabs)).rom;
  return sixFix(extraAdd(built, X, { huntBg }));
}
/* SIX_PL3: a site in a leaf routine: mov r12,lr; bl helper; mov lr,r12 (else bl helper; nop; nop) */
function leafHook(call, target, leaf) {
  const lookup = branch(call, target, true);
  return Uint8Array.from(leaf ? [0xF4, 0x46, ...lookup, 0xE6, 0x46] : [...lookup, 0x00, 0xBF, 0x00, 0xBF]);
}
/* SIX_PL3: leaf sites a Studio before test30 hooked with a plain call (the egg hunt pictures, huntBg) */
function leafOld(rom) {
  const info = sixInfo(rom);
  if (!SIX_PL3 || !info || info.version < 7) return [];
  const f = (o) => 0x11000 + o, fn = (k) => u32(rom, SIX_OFF + P_FN + 4 * k) & ~1, bad = [];
  for (const X of EXTRAS) if (u32(rom, SIX_OFF + 32) & X.bit) for (const [o, r, , , leaf] of X.sites[info.kind] || []) {
    if (!leaf || hex(rom, f(o), 8) !== hex(leafHook(XIP(f(o)), fn(FN_TAB[r]), false), 0, 8)) continue;
    for (let e = SIX_OFF + T_SITES; e + 12 <= SIX_OFF + T_MORE && u32(rom, e); e += 12)
      if (u32(rom, e) === ((XIP(f(o)) + 4) | 1)) { bad.push([o, r, e]); break; }
  }
  return bad;
}
function leafFix(rom) {
  const bad = leafOld(rom);
  if (!bad.length) return rom;
  const out = new Uint8Array(rom), f = (o) => 0x11000 + o, fn = (k) => u32(rom, SIX_OFF + P_FN + 4 * k) & ~1;
  for (const [o, r, e] of bad) { const call = XIP(f(o)) + 2; w32(out, e, (call + 4) | 1); out.set(leafHook(call, fn(FN_TAB[r]), true), f(o)); }
  return out;
}
function extraCan(rom, kind, X) { const f = (o) => 0x11000 + o; return X.sites[kind].every(([o, r, t]) => hex(rom, f(o), 8) === hex(movPairBytes(r, t), 0, 8)); }
function huntCan(rom, kind) { return extraCan(rom, kind, EXTRAS[0]); }
function huntRow(rom, r, bitBase) {
  const Fd = root.ParamixFeld || (typeof require !== 'undefined' ? require('./feld.js') : null);
  const cat = Fd ? Fd.itemCatalog(rom) : [], pic = new Map(cat.map((x) => [x.id, x.pic]));
  const out = [];
  for (const [id, bit] of HUNT_ROWS[r]) { if (!pic.has(id)) throw new Error('item ' + id + ' missing'); out.push(pic.get(id), id, bitBase === undefined ? bit : bitBase + (bit % 6)); }
  return out;
}

function sixShopMealFlags(rom) {
  const archive = C.arc2Parse(rom, C.ASSET_BASE);
  const data = archive.ents[0];
  if (!data || data.flags || data.ulen < 48 || data.ulen > data.clen || data.offset + data.clen > archive.length + 16) return [];
  const base = C.ASSET_BASE + data.offset;
  const start = u32(rom, base + 40) * 2, end = u32(rom, base + 44) * 2;
  if (start < 48 || end <= start || end > data.ulen || (end - start) % SHOP_ITEM_SIZE) return [];
  const flags = new Map();
  for (let at = base + start; at < base + end; at += SHOP_ITEM_SIZE) {
    const id = u16(rom, at);
    if (id < 5021 || id > 5032) continue;
    if (flags.has(id)) return [];
    flags.set(id, at + SHOP_FLAGS_OFF);
  }
  return flags.size === 12 ? [...flags.values()] : [];
}

function sixShopUpdateNeeded(rom) {
  const info = sixInfo(rom);
  if (SIX_PL2) {   // 1.7.7 SIX_PL2: also older ROMs that sell the meals from level 6 only
    if (info?.kind !== 'gen3' || info.version !== SIX_VERSION || (u32(rom, SIX_OFF + 32) & SHOP_MEALS_LEVEL)) return false;
    const installed = (u32(rom, SIX_OFF + 32) & SHOP_MEALS) !== 0, flags = sixShopMealFlags(rom);
    return flags.length > 0 && flags.every(at => u16(rom, at) === (installed ? SHOP_FOR_SALE : 0) &&
      u16(rom, at - SHOP_FLAGS_OFF + SHOP_LEVEL_OFF) === SHOP_NATIVE_MEAL_LEVEL);
  }
  if (info?.kind !== 'gen3' || info.version !== SIX_VERSION || (u32(rom, SIX_OFF + 32) & SHOP_MEALS)) return false;
  const flags = sixShopMealFlags(rom);
  return flags.length > 0 && flags.every(at => u16(rom, at) === 0);
}

function sixShopUpdate(rom) {
  if (!sixShopUpdateNeeded(rom)) return rom;
  const out = new Uint8Array(rom);
  // Restore the native Land/Water/Sky recipes to the shop, with their original
  // prices and unlock levels. Ingredients keep their egg hunt availability.
  for (const at of sixShopMealFlags(rom)) {
    w16(out, at, SHOP_FOR_SALE);
    if (SIX_PL2) w16(out, at - SHOP_FLAGS_OFF + SHOP_LEVEL_OFF, SHOP_SIX_FIELD_MEAL_LEVEL);   // the donor meals from the base edition's level
  }
  w32(out, SIX_OFF + 32, u32(out, SIX_OFF + 32) | SHOP_MEALS | (SIX_PL2 ? SHOP_MEALS_LEVEL : 0));
  w32(out, C.ASSET_BASE + 4, C.arc2Checksum(out, C.ASSET_BASE, u32(out, C.ASSET_BASE + 8)));
  return out;
}
// v1 and v2 (1.2.0, 1.2.1) of Tropical/Glacier jumped from these places too
const OLD_PATCH = [[0x20ED2, '41f21431c1f20901'], [0x20FBC, '41f22c31c1f20901']];
// Land firmware: background table, adult table and a few code places (to recognise it)
const LAND_BG = 0x1007BAA8, LAND_ADULT = 0x10079AA4, LAND_SPEED = 0x10086918, LAND_PLANET = 0x100877EC;
// planet stages of Sky (Land, Water, Sky ROMs: third row of LAND_PLANET)
const SKY_PLANET = [2, 5, 5, 5, 8, 8, 9, 9, 9, 9, 10];
const LAND_BG_AT = 0x11000 + 0x158F8, LAND_ADULT_AT = 0x11000 + 0xE2D0;
const LAND_FP = [[0x11000 + 0x38AA6, '46f61811c1f20801'], [0x11000 + 0x4D316, '01f65301']];
/*
 * Land, Water, Sky scripts per table column (Land numbers, + field): found through Jade Forest,
 * whose tables have the same layout as Tropical's and whose scripts match Land's one to one.
 * scene: 5 columns, wagon: 2 columns (the other two stay), egg: field eggs.
 */
// 1.7.6 SCENE_LAND (switch): the scene table (0x1009472C) holds a script in column 0 and PICTURES in columns 1..4
// (walk ground and objects 0x56316/0x56624, objects of the scene at 0x7FEA4). Land: script 2131+field, pictures
// 1437+field (table 0x1007AD60), 1443+field (0x1004D860), 1440+field and 1446+field (0x1006D77A/0x1006D79A).
// The old values (scripts 1558..1567) left the WALKING game of the PLAY list black on Land, Water and Sky.
const SCENE_LAND = 0x200;
const LAND_SCENE = [0x853, 1437, 1443, 1440, 1446], LAND_WAGON = [1464, 1467], LAND_EGG = 180;
/* 1.7.7 SIX_PL2: six-field fixes from ParaLab 0.2.186 by ZW Cai (GPLv3): Catching Poop vacuum and special pickup,
 * snow only on Glacier (rain on Water), Cleaning Dust time-out animation, Shirotamas pictures of the field, the three
 * pictures of the egg hunt cutscene, Matching Meals result animations of Land, shop meals from the same level.
 * Our egg hunt pictures (huntBg) lie at 0x710, so the scene helpers moved down to 0x6A0..0x708 (six.s). */
const SIX_PL2 = true;
const SHIRO_TABLE = 0x1009474A, SHIRO_CODE = 0x6C8, SHIRO_ROWS = 0x6F0, SHIRO_END = 0x708;
const SHIRO_SITES = [[0x6BB46, 1], [0x6BD8A, 1], [0x6BFEC, 1], [0x91074, 0]];
const EGG_CUTSCENE = {
  name: 'eggCut', on: () => SIX_PL2, bit: 0x2000, at: 0x6A0,
  sites: { gen3: [[0x435C0, 1, 0x10093382, 'eggPic']] },
  // The three original pictures are already present in Tropical/Glacier.
  tab: () => [135, 136, 137],
};
const SHOP_MEALS_LEVEL = 0x4000;   // ParaLab uses 0x800, that is our huntBg bit
const SHOP_LEVEL_OFF = 32, SHOP_NATIVE_MEAL_LEVEL = 6, SHOP_SIX_FIELD_MEAL_LEVEL = 3;
// Jade Forest keeps the Sky pictures and scripts itself: Sky values in Jade's own numbers
const JADE_SKY = { bg: [773, 774, 775, 775, 776, 777, 777, 778, 779, 779, 780, 781, 781, 780, 781, 781],
  speed: [1371, 1372, 1373], egg: [183], scene: [2273, 1670, 1676, 1673, 1679], wagon: [1576, 1579, 1580, 1581],
  teen: [3013, 3014, 3015, 3016], child: [2002, 2004, 2069],
  adult: [4050, 4051, 4052, 4053, 4060, 4059, 4058, 4061, 4054, 4055, 4056, 4057, 4062, 4063, 4064, 4065] };
// Script ids of op 15 (probably sounds) that moved between the editions (Land -> Tropical)
const OP15 = { 24: 26, 25: 27, 26: 28, 27: 29, 28: 30, 29: 31, 30: 32, 31: 33, 32: 34, 33: 35, 34: 37, 35: 38, 36: 39, 37: 40, 38: 41, 39: 42, 40: 43, 41: 44, 42: 45, 43: 46, 44: 47, 45: 48 };

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function w16(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; }
function w32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
const hex = (b, o, n) => Array.from(b.subarray(o, o + n), (x) => x.toString(16).padStart(2, '0')).join('');
function b64(s) {
  if (typeof atob === 'function') { const t = atob(s); const o = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) o[i] = t.charCodeAt(i); return o; }
  return new Uint8Array(Buffer.from(s, 'base64'));
}
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; }

// ------------------------------------------------------------ Thumb-2
function movwDec(b, o) {
  const h1 = u16(b, o), h2 = u16(b, o + 2);
  if ((h1 & 0xFBF0) !== 0xF240 && (h1 & 0xFBF0) !== 0xF2C0) return -1;
  return ((h1 & 15) << 12) | (((h1 >> 10) & 1) << 11) | (((h2 >> 12) & 7) << 8) | (h2 & 255);
}
function movEnc(rd, imm, top) {
  const o = new Uint8Array(4);
  w16(o, 0, (top ? 0xF2C0 : 0xF240) | (((imm >> 11) & 1) << 10) | ((imm >> 12) & 15));
  w16(o, 2, (((imm >> 8) & 7) << 12) | (rd << 8) | (imm & 255));
  return o;
}
function movPair(b, o) { const lo = movwDec(b, o), hi = movwDec(b, o + 4); return lo < 0 || hi < 0 ? -1 : ((hi << 16) | lo) >>> 0; }
function branch(src, dst, link) {
  const off = dst - (src + 4);
  const S = (off >>> 24) & 1, I1 = (off >>> 23) & 1, I2 = (off >>> 22) & 1;
  const h1 = 0xF000 | (S << 10) | ((off >>> 12) & 0x3FF);
  const h2 = (link ? 0xD000 : 0x9000) | (((~I1 ^ S) & 1) << 13) | (((~I2 ^ S) & 1) << 11) | ((off >>> 1) & 0x7FF);
  const o = new Uint8Array(4); w16(o, 0, h1); w16(o, 2, h2); return o;
}

// ------------------------------------------------------------ data pack
// Header: u32 word offsets (in 16 bit units) of 22 tables, then the end.
function dpSplit(d) {
  const n = u32(d, 0) * 2 / 4 - 1, offs = [];
  for (let i = 0; i <= n; i++) offs.push(u32(d, 4 * i) * 2);
  const t = []; for (let i = 0; i < n; i++) t.push(d.slice(offs[i], offs[i + 1]));
  return t;
}
function dpJoin(tables) {
  const n = tables.length, hdr = 4 * (n + 1), h = new Uint8Array(hdr);
  let pos = hdr;
  tables.forEach((t, i) => { w32(h, 4 * i, pos / 2); pos += t.length; });
  w32(h, 4 * n, pos / 2);
  return concat([h, ...tables]);
}
const words = (t) => { const a = []; for (let i = 0; i + 1 < t.length; i += 2) a.push(u16(t, i)); return a; };
const toBytes = (a) => { const b = new Uint8Array(2 * a.length); a.forEach((v, i) => w16(b, 2 * i, v)); return b; };
// composites: table 4 = start of each (16 bit units into table 5)
function comp(tabs, i) { const ix = words(tabs[4]), d = words(tabs[5]); return d.slice(ix[i], i + 1 < ix.length ? ix[i + 1] : d.length); }

// ------------------------------------------------------------ maps
function rgb(v) { return [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31]; }
function to565(c) { return (Math.round(c[0] * 31 / 255) << 11) | (Math.round(c[1] * 63 / 255) << 5) | Math.round(c[2] * 31 / 255); }
function mapCells(e) {
  const h = C.spriteHeader(e);
  if (h.bpp !== 3 || !(h.flags & 0x20) || h.numSprites !== 64) throw new Error('unexpected map picture');
  const cells = [];
  for (let s = 0; s < h.numSprites; s++) {
    let off = u32(e, h.pixOffset + 8 * s); const ln = u32(e, h.pixOffset + 8 * s + 4); const unc = off & 0x80000000; off &= 0x7fffffff;
    let d = e.slice(h.pixOffset + off, h.pixOffset + off + ln);
    if (h.flags & 0x80) d = d.map((x) => x ^ 0x53);
    if (!unc) d = C.rleDecode(d, false);
    cells.push(d);
  }
  const pal = []; for (let k = 0; k < 256; k++) pal.push(rgb(u16(e, h.palOffset + 2 * k)));
  return { h, cells, pal };
}
/* Reduce the colours of a group of 8 bit maps that share their pixel indices (seasons
 * of one field): k-means over the indices, each picture keeps its own colours per cluster. */
function reduce(group, K) {
  const cnt = new Float64Array(256);
  for (const s of group) for (const c of s.cells) for (const v of c) cnt[v]++;
  const used = []; for (let k = 0; k < 256; k++) if (cnt[k]) used.push(k);
  const X = used.map((k) => group.flatMap((s) => s.pal[k])), w = used.map((k) => cnt[k]), D = X[0].length;
  const d2 = (a, b) => { let s = 0; for (let i = 0; i < D; i++) s += (a[i] - b[i]) ** 2; return s; };
  let cent;
  if (used.length <= K) cent = X.map((x) => x.slice());
  else {
    cent = [X[w.indexOf(Math.max(...w))].slice()];
    while (cent.length < K) {
      let best = -1, bi = 0;
      for (let i = 0; i < X.length; i++) { let d = 1e18; for (const c of cent) { const e = d2(X[i], c); if (e < d) d = e; } d *= Math.sqrt(w[i]); if (d > best) { best = d; bi = i; } }
      cent.push(X[bi].slice());
    }
  }
  const map = new Array(X.length).fill(0);
  for (let it = 0; it < 20; it++) {
    for (let i = 0; i < X.length; i++) { let d = 1e18, b = 0; cent.forEach((c, k) => { const e = d2(X[i], c); if (e < d) { d = e; b = k; } }); map[i] = b; }
    const s = cent.map(() => ({ v: new Array(D).fill(0), w: 0 }));
    for (let i = 0; i < X.length; i++) { const t = s[map[i]]; for (let j = 0; j < D; j++) t.v[j] += X[i][j] * w[i]; t.w += w[i]; }
    cent = s.map((t, k) => (t.w ? t.v.map((x) => x / t.w) : cent[k]));
  }
  const remap = new Uint8Array(256); used.forEach((k, i) => { remap[k] = map[i]; });
  return { remap, pals: group.map((_, g) => cent.map((c) => to565(c.slice(3 * g, 3 * g + 3)))) };
}
const HEAD = 24 + 512 + 8 * 64;          // header, palette, cell table of one 8x8 map
/* Pack entries for a group: all headers first, then the cell data, shared between the
 * pictures where it is the same (offsets always point forward). */
function packGroup(group, K, ext) {
  const { remap, pals } = reduce(group, K);
  ext = ext || [];
  const enc = group.map((s) => s.cells.map((c) => C.rleEncode(c.map((v) => remap[v])).map((x) => x ^ 0x53)));
  // in the pack: every cell a picture inside the pack uses; outside (region B): cells only rain pictures use
  const place = (into, list, r) => { const key = r.join(','); if (into.seen.has(key)) return into.seen.get(key);
    const pad = (4 - into.pos % 4) % 4; if (pad) { list.push(new Uint8Array(pad)); into.pos += pad; }
    const t = [into.pos, r.length]; into.seen.set(key, t); list.push(r); into.pos += r.length; return t; };
  const A = { seen: new Map(), pos: 0 }, Bx = { seen: new Map(), pos: 0 }, dA = [], dB = [];
  group.forEach((_, j) => { if (!ext[j]) enc[j].forEach((r) => place(A, dA, r)); });
  const tables = group.map((_, j) => enc[j].map((r) => {
    const key = r.join(',');
    if (A.seen.has(key)) return { a: A.seen.get(key) };
    return { b: place(Bx, dB, r) };
  }));
  const n = group.length, blob = concat(dA), out = [], outside = [];
  group.forEach((s, j) => {
    const e = new Uint8Array(HEAD + (j === n - 1 ? blob.length : 0));
    e.set(s.h.raw.subarray(0, 24));
    w32(e, 0, HEAD * (n - j) + blob.length); e[4] = 0xA3; e[5] = 3; e[15] = 1; w16(e, 18, 24); w16(e, 20, 536);
    pals[j].forEach((v, k) => w16(e, 24 + 2 * k, v));
    const rel = [];
    tables[j].forEach((t, k) => {
      if (t.a) { w32(e, 536 + 8 * k, HEAD * (n - j) - 536 + t.a[0]); w32(e, 536 + 8 * k + 4, t.a[1]); rel.push(-1); }
      else { w32(e, 536 + 8 * k, 0); w32(e, 536 + 8 * k + 4, t.b[1]); rel.push(t.b[0]); }
    });
    if (j === n - 1) e.set(blob, HEAD);
    out.push(e); outside.push(rel.some((x) => x >= 0) ? rel : null);
  });
  return Object.assign(out, { outside, bdata: concat(dB) });
}
/* One map on its own, colours reduced (for the Tropical maps). */
function reduceOne(e, K) {
  const m = mapCells(e); m.h.raw = e;
  return packGroup([m], K)[0];
}

// ------------------------------------------------------------ scripts (animations)
// Table 13 = start of each script (16 bit, in 4 byte units) in table 14. A script: one word,
// then commands: low byte = command, high byte = which parameters follow (one bit each).
// Command 16 starts another script (first parameter), command 1 shows a sprite, command 15
// refers to a numbered entry that moved between the editions (OP15).
function scripts(tabs) {
  const ix = words(tabs[13]), w = words(tabs[14]);
  return { ix, w, get: (a) => w.slice(2 * ix[a], a + 1 < ix.length ? 2 * ix[a + 1] : w.length) };
}
function parseScript(s) {
  const ops = []; let i = 1;
  while (i < s.length) {
    const op = s[i];
    if (op === 0xFCBD && i === s.length - 1) { i++; break; }
    let n = 0; for (let m = op >> 8; m; m >>= 1) n += m & 1;
    ops.push({ op: op & 255, mask: op >> 8, p: s.slice(i + 1, i + 1 + n) }); i += 1 + n;
  }
  return ops;
}
/** Copies scripts (with the scripts and sprites they use) from one archive into another. */
function importer(src, dst, entries) {
  const S = scripts(src.tabs), D = scripts(dst.tabs);
  const anims = new Map(), sprites = new Map(), have = new Map(), made = [];
  dst.entries.forEach((e, i) => { const k = e.length + ':' + C.crc32(e); if (!have.has(k)) have.set(k, i); });
  const sprite = (i) => {
    if (sprites.has(i)) return sprites.get(i);
    const e = src.entries[i], k = e.length + ':' + C.crc32(e);
    let id = have.get(k);
    if (id === undefined) { id = entries.length; entries.push(e); have.set(k, id); }
    sprites.set(i, id); return id;
  };
  const anim = (a) => {
    if (anims.has(a)) return anims.get(a);
    const id = D.ix.length + made.length; anims.set(a, id); made.push(null);
    const s = S.get(a), out = [s[0]];
    for (const o of parseScript(s)) {
      const p = o.p.slice();
      if (o.mask & 0x80 && p.length) {
        if (o.op === 16) p[0] = anim(p[0]);
        else if (o.op === 1) p[0] = sprite(p[0]);
        else if (o.op === 15 && OP15[p[0]]) p[0] = OP15[p[0]];
      }
      out.push(o.op | (o.mask << 8), ...p);
    }
    if (out.length & 1) out.push(0xFCBD);
    made[id - D.ix.length] = out;
    return id;
  };
  const done = () => {
    const ix = D.ix.slice(), w = D.w.slice();
    for (const out of made) { if (w.length / 2 > 0xFFFF) throw new Error('script table full'); ix.push(w.length / 2); w.push(...out); }
    dst.tabs[13] = toBytes(ix); dst.tabs[14] = toBytes(w);
  };
  return { anim, sprite, done };
}

// ------------------------------------------------------------ lab games per start field (1.7.2, version 7)
/*
 * Land, Water and Sky have other lab games than Tropical and Glacier (Matching Meals, Catching Poop and
 * Cleaning Dust in place of Fish Matching, Fruit Gathering and Curling); Jade Forest has Matching Meals and
 * Catching Poop next to Cloudy Coin. The game code is the same in all firmwares, only the numbers of the
 * pictures differ. With the family byte (0xF05, written by the Paramix menu when it starts a field) the
 * firmware places below take the Land numbers (translated into this ROM, missing pictures are copied from the
 * user's Land, Water or Sky ROM). Sites: XIP address, kind (w: movw/mov.w, a: addw/add.w with rn), rd, rn,
 * original value, resource (c composite, s script, p picture), Land number, families (1 Land, 2 Jade, 3 both).
 * Tables (movw/movt pairs): XIP address of the pair, register, table name, families, flags (1: in every scene,
 * for the PLAY list of the care menu, which runs in the home scene).
 */
const SIX_GAMES = true;
const G_SCENES = [44, 45, 46, 47, 48, 49, 50, 51, 92, 95, 96, 97];   // lab card list (44, 45..51 back from game k), result, games
// Seven Tropical/Glacier games, plus the three distinct Land variants.
const G_SEQ = [0, 1, 2, 3, 4, 5, 6, 0xA, 0xB, 0xE];
const G_OPEN = 0x1001FEBA, G_OPEN_ORIG = '5bf02dff', G_ALL = 0x100;
const G_NAV = [[0x1002FFE4, 1], [0x1003003A, 2]];       // ldrh.w r1,[r2,#126] -> six_cnext / six_cprev
const G_NAV_ORIG = 'b2f87e10';
const G_BG_SITE = 0x1008F89C;
// 1.7.7 SIX_PL2 (ParaLab 0.2.186): Cleaning Dust time-out, Matching Meals results, Catching Poop cells, weather
const DUST_LOSS_SITE = 0x63DC6, DUST_LOSS_ORIG = 0x10095748;
const DUST_LOSS_CODE = 0x6A8, DUST_LOSS_ROWS = 0x6C0;
// Existing archive scripts with the same scene and sprite content as the Land variants.
const DUST_LOSS_SCRIPTS = [2587, 2585, 2583, 2581];
const dustLossHook = () => branch(XIP(DUST_LOSS_SITE), SIX_XIP + DUST_LOSS_CODE, true);
const MATCHING_RESULT = [[0x1007107A, 2001], [0x100710B8, 1985], [0x100710F6, 1993], [0x10071136, 1997]];
const MATCHING_RESULT_FLAG = 0x1000;
const G_POOP_SPAWN = 0x10051C5A, G_POOP_SPAWN_OFF = 0x62C5A, G_POOP_SPAWN_ORIG = '18f0adfe';
const G_POOP_ENTRY = 0xAC8, G_POOP_TAIL = 0xAF0;
const G_PICKUP_ENTRY = 0x350, G_PICKUP_END = 0x36C;
const G_PICKUP_SITES = [0xA03C0, 0xA0606], G_PICKUP_ORIG = '6ff35f20';
const pickupHook = at => branch(XIP(at), SIX_XIP + G_PICKUP_ENTRY, true);
const WEATHER_ENTRY = 0x36C, WEATHER_END = 0x380;
const WEATHER_SITE = 0x26E1C, WEATHER_ORIG = '9df91f00';
const weatherHook = () => branch(XIP(WEATHER_SITE), SIX_XIP + WEATHER_ENTRY, true);
// The original Land and Jade Catching Poop backgrounds already exist in the
// Tropical/Glacier archive. Entries are ordered by the native transition code.
const G_BG_LAND = [2126, 2127, 2128, 2129, 2130];
const G_BG_JADE = [2140, 2141, 2126, 2127, 2128];
const G_SITES = [
  ['0x10050b1e','w','r0',"",1225,'c',997,3],
  ['0x10050b46','w','r1',"",2626,'s',1967,3],
  ['0x10070760','w','r2',"",1227,'c',999,3],
  ['0x10070778','w','r0',"",1228,'c',1001,3],
  ['0x1007079a','w','r0',"",1232,'c',1005,3],
  ['0x100707ba','w','r0',"",1236,'c',1009,3],
  ['0x10071054','w','r0',"",1253,'c',1026,3],
  ['0x1007107a','w','r1',"",2645,'s',2001,3],
  ['0x10071092','w','r0',"",1250,'c',1023,3],
  ['0x100710b8','w','r1',"",2636,'s',1985,3],
  ['0x100710d0','w','r0',"",1251,'c',1024,3],
  ['0x100710f6','w','r1',"",2643,'s',1993,3],
  ['0x10071110','w','r0',"",1252,'c',1025,3],
  ['0x10071136','w','r1',"",2644,'s',1997,3],
  ['0x100711fc','w','r2',"",1227,'c',999,3],
  ['0x1007122a','w','r0',"",1228,'c',1001,3],
  ['0x1007124c','w','r0',"",1232,'c',1005,3],
  ['0x1007126c','w','r0',"",1236,'c',1009,3],
  ['0x100713aa','a','r2','r2',1231,'c',1004,3],
  ['0x100713e8','a','r2','r2',1231,'c',1004,3],
  ['0x10071418','a','r1','r1',2167,'p',1387,3],
  ['0x10069ef4','a','r1','r1',1231,'c',1004,3],
  ['0x10069f32','a','r1','r1',1231,'c',1004,3],
  ['0x10069f68','a','r1','r1',2167,'p',1387,3],
  ['0x10051e6e','w','r0',"",1285,'c',1060,3],
  ['0x10051e94','w','r1',"",2662,'s',2025,3],
  ['0x10051eac','w','r0',"",1286,'c',1061,3],
  ['0x10051ed2','w','r1',"",2667,'s',2027,3],
  ['0x10051eea','w','r0',"",1287,'c',1062,3],
  ['0x10051f10','w','r1',"",2669,'s',2030,3],
  ['0x10051f2a','w','r0',"",1288,'c',1063,3],
  ['0x10051f50','w','r1',"",2671,'s',2033,3],
  ['0x100843a8','w','r2',"",1256,'c',1029,3],
  ['0x100843c4','w','r2',"",1257,'c',1030,3],
  ['0x10084368','w','r2',"",1262,'c',1035,3],
  ['0x10084304','w','r2',"",1271,'c',1044,3],
  ['0x1007d08a','w','r2',"",1263,'c',1036,3],
  ['0x1007d152','w','r2',"",1262,'c',1035,3],
  ['0x1008f4f4','w','r0',"",1275,'c',1048,3],
  ['0x1006aa1a','w','r0',"",1271,'c',1044,3],
  ['0x1006aa34','a','r0','r0',1271,'c',1044,3],
  ['0x100842ca','w','r2',"",1279,'c',1054,3],
  ['0x1008f768','w','r0',"",1265,'c',1038,3],
  ['0x10021758','w','r2',"",1291,'c',1066,1],
  ['0x1002176e','w','r2',"",1298,'c',1072,1],
  ['0x1005219e','w','r1',"",2675,'s',2034,1],
  ['0x1005236a','w','r0',"",1294,'c',1069,1],
  ['0x100528f8','w','r0',"",1294,'c',1069,1],
  ['0x1006fc84','a','r1','r1',1301,'c',1075,1],
  ['0x1005fd98','w','r0',"",1296,'c',1071,1],
  ['0x1005fda4','w','r0',"",1298,'c',1072,1],
  ['0x100788e8','w','r0',"",1296,'c',1071,1],
  ['0x100788f4','w','r0',"",1298,'c',1072,1],
  ['0x10051696','w','r0',"",1254,'c',1027,3],
  ['0x1005184c','w','r0',"",1284,'c',1059,3],
];
const G_TABS = [
  ['0x100410a4','r3','play',1,1],
  ['0x10041200','r0','play',1,1],
  ['0x1005168a','r0','intro03',3],
  ['0x10051840','r0','intro03',3],
  ['0x10083938','r1','avatar',3],
  ['0x1007d0a6','r0','avatar2',3],
  ['0x1007d16e','r0','avatar2',3],
  ['0x1008f782','r0','avatar2',3],
  ['0x100301de','r1','cardPic',3],
  ['0x100303d8','r1','cardPic',3],
  ['0x100304aa','r1','cardPic',3],
  ['0x100306a6','r1','cardPic',3],
  ['0x100478c4','r1','cardPic',3],
  ['0x10047b8c','r1','cardPic',3],
  ['0x100301fc','r0','cardName',3],
  ['0x100303f6','r0','cardName',3],
  ['0x100304c8','r0','cardName',3],
  ['0x100306c4','r0','cardName',3],
  ['0x100478e2','r0','cardName',3],
  ['0x10047baa','r0','cardName',3],
  [G_BG_SITE,'r0','bg03',3],
  ['0x1008f8d0','r0','bg03',3],
  ['0x1008f906','r0','bg03',3],
  ['0x1008f934','r0','bg03',3],
  ['0x1008f96a','r0','bg03',3],
  ['0x1008f9ee','r0','bg03',3],
  ['0x1008fa24','r0','bg03',3],
  ['0x1008fa52','r0','bg03',3],
  ['0x1008fa88','r0','bg03',3],
  ['0x1008fafa','r0','bg03',3],
  ['0x100300b0','r0','cardLevel',3],
  ['0x10047e1e','r0','cardLevel',3],
];
const G_TABLES = {
  avatar: { addr: 0x100A008A, n: 23, w: 2, f1: [[0,'s',1984],[1,'c',1022],[2,'s',1981],[3,'c',1019],[4,'s',1982],[5,'c',1020],[6,'s',1983],[7,'c',1021],[20,'c',1038],[21,'c',1039],[22,'c',1040]], f2: [[0,'s',1984],[1,'c',1022],[2,'s',1981],[3,'c',1019],[4,'s',1982],[5,'c',1020],[6,'s',1983],[7,'c',1021],[20,'c',1038],[21,'c',1039],[22,'c',1040]] },
  avatar2: { addr: 0x100A00B2, n: 3, w: 2, f1: [[0,'c',1038],[1,'c',1039],[2,'c',1040]], f2: [[0,'c',1038],[1,'c',1039],[2,'c',1040]] },
  cardPic: { addr: 0x10093544, n: 7, w: 4, f1: [[0,'p',1335],[1,'p',1336],[2,'p',1337],[3,'p',1338],[6,'p',1339],[5,'p',1340]], f2: [[0,'p',1335],[1,'p',1336],[2,'p',1337],[3,'p',1338],[5,'p',1340]] },
  cardName: { addr: 0x10093560, n: 8, w: 2, f1: [[0,'=',803],[1,'=',804],[2,'=',805],[3,'=',806],[6,'=',807],[5,'=',808]], f2: [[0,'=',803],[1,'=',804],[2,'=',805],[3,'=',806],[5,'=',808]] },
  cardLevel: { addr: 0x10093976, n: 7, w: 2, f1: [[0,'=',1],[1,'=',4],[2,'=',4],[3,'=',4],[6,'=',1],[5,'=',1]], f2: [[0,'=',1],[1,'=',4],[2,'=',4],[3,'=',4],[5,'=',1]] },
  intro03: { addr: 0x10094368, n: 2, w: 2, f1: [[0,'s',2005],[1,'s',2015]], f2: [[0,'s',2005],[1,'s',2015]] },
  bg03: { addr: 0x10091CC4, n: 5, w: 2, f1: G_BG_LAND.map((id, i) => [i, '=', id]), f2: G_BG_JADE.map((id, i) => [i, '=', id]) },
  play: { addr: 0x10094140, n: 24, w: 2, f1: [[0,'=',809],[2,'=',101],[12,'=',811],[14,'=',103],[18,'=',812],[20,'=',104]] },
};
const P_GM = 0x980, P_GM_FN = 0x9B0, P_GM_END = 0xB00;

/* movw / mov.w / addw / add.w with an immediate: kind w or a, rd, rn, value */
function immDec(b, o) {
  const h1 = u16(b, o), h2 = u16(b, o + 2), i12 = (((h1 >> 10) & 1) << 11) | (((h2 >> 12) & 7) << 8) | (h2 & 255), rd = (h2 >> 8) & 15, rn = h1 & 15;
  if (h2 & 0x8000) return null;
  const expand = (v) => { const x = v & 255; if ((v >> 10) === 0) return [x, (x << 16) | x, ((x << 24) | (x << 8)) >>> 0, (x * 0x01010101) >>> 0][(v >> 8) & 3];
    const u = 0x80 | (v & 0x7F), r = v >> 7; return ((u >>> r) | (u << (32 - r))) >>> 0; };
  if ((h1 & 0xFBF0) === 0xF240) return { kind: 'w', rd, imm: ((h1 & 15) << 12) | i12 };
  if ((h1 & 0xFBFF) === 0xF04F) return { kind: 'w', rd, imm: expand(i12) };
  if ((h1 & 0xFBF0) === 0xF200) return { kind: 'a', rd, rn, imm: i12 };
  if ((h1 & 0xFBF0) === 0xF100) return { kind: 'a', rd, rn, imm: expand(i12) };
  return null;
}
/** Finds Land resources in this ROM (same content) or copies them over. */
function translator(L, tt, entries, exactScripts = false, scriptOperand = (_, value) => value) {
  const lix = words(L.tabs[4]), lcw = words(L.tabs[5]), lsx = words(L.tabs[13]), lsw = words(L.tabs[14]);
  const tix = words(tt[4]), tcw = words(tt[5]), tsx = words(tt[13]), tsw = words(tt[14]);
  const n0 = { c: tix.length, s: tsx.length };
  const lComp = (i) => lcw.slice(lix[i], i + 1 < lix.length ? lix[i + 1] : lcw.length);
  const tComp = (i) => tcw.slice(tix[i], i + 1 < tix.length ? tix[i + 1] : tcw.length);
  const lScr = (a) => lsw.slice(2 * lsx[a], a + 1 < lsx.length ? 2 * lsx[a + 1] : lsw.length);
  const tScr = (a) => tsw.slice(2 * tsx[a], a + 1 < tsx.length ? 2 * tsx[a + 1] : tsw.length);
  const key = (e) => e.length + ':' + C.crc32(e);
  const tSpr = new Map(); entries.forEach((e, i) => { const k = key(e); if (!tSpr.has(k)) tSpr.set(k, i); });
  const tScrM = new Map(); for (let a = 0; a < n0.s; a++) { const k = tScr(a).join(','); if (!tScrM.has(k)) tScrM.set(k, a); }
  const tCompM = new Map(); for (let i = 0; i < n0.c; i++) { const k = tComp(i).join(','); if (!tCompM.has(k)) tCompM.set(k, i); }
  const shape = (s) => parseScript(s).map((o) => o.op + ':' + o.mask).join(',');
  const fSpr = new Map(), fScr = new Map(), fComp = new Map();
  const findSprite = (i) => { if (!fSpr.has(i)) { const j = i < L.entries.length ? tSpr.get(key(L.entries[i])) : undefined; fSpr.set(i, j === undefined ? null : j); } return fSpr.get(i); };
  const mapScript = (s, sub, spr) => {
    const out = [s[0]];
    for (const o of parseScript(s)) {
      const p = o.p.slice();
      if (o.mask & 0x80 && p.length) {
        if (o.op === 16) { const r = sub(p[0]); if (r === null) return null; p[0] = r; }
        else if (o.op === 1) { const r = spr(p[0]); if (r === null) return null; p[0] = r; }
        else if (SIX_PL3) p[0] = scriptOperand(o.op, p[0]);
      }
      out.push(o.op | (o.mask << 8), ...p);
    }
    if (out.length & 1) out.push(0xFCBD);
    return out;
  };
  const findScript = (a, d = 0) => {
    if (fScr.has(a)) return fScr.get(a);
    fScr.set(a, null);
    if (a >= lsx.length || d > 12) return null;
    const out = mapScript(lScr(a), (x) => findScript(x, d + 1), findSprite);
    const r = out && tScrM.has(out.join(',')) ? tScrM.get(out.join(',')) : null;
    fScr.set(a, r); return r;
  };
  const findComp = (i) => {
    if (fComp.has(i)) return fComp.get(i);
    let r = null;
    if (i < lix.length) {
      const w = lComp(i).slice(), t = w[0] >> 12; let ok = true;
      if (t === 1 && w.length > 3) { const x = findSprite(w[3]); if (x === null) ok = false; else w[3] = x; }
      else if (t === 5 && w.length > 3) { const x = findScript(w[3]); if (x === null) ok = false; else w[3] = x; }
      if (ok && tCompM.has(w.join(','))) r = tCompM.get(w.join(','));
    }
    fComp.set(i, r); return r;
  };
  // the same block of Land numbers sits elsewhere in this ROM: offset of the nearest neighbour found
  const near = (find, id) => { for (let d = 1; d < 40; d++) for (const k of [id - d, id + d]) { if (k < 0) continue; const r = find(k); if (r !== null) return r - k; } return null; };
  const looseScript = (a) => {
    const r = findScript(a); if (r !== null) return r;
    const off = near(findScript, a);
    return off !== null && a + off >= 0 && a + off < n0.s && a < lsx.length && shape(tScr(a + off)) === shape(lScr(a)) ? a + off : null;
  };
  const looseComp = (i) => {
    const r = findComp(i); if (r !== null) return r;
    const off = near(findComp, i); if (off === null || i + off >= n0.c || i >= lix.length) return null;
    const w = lComp(i), g = tComp(i + off);
    if (g.length !== w.length || g[0] !== w[0] || g[1] !== w[1] || g[2] !== w[2]) return null;
    if ((w[0] >> 12) === 5 && shape(tScr(g[3])) !== shape(lScr(w[3]))) return null;
    return i + off;
  };
  const gSpr = new Map(), gScr = new Map(), gComp = new Map(), spriteFlags = [];
  const sprite = (i) => {
    if (gSpr.has(i)) return gSpr.get(i);
    let j = findSprite(i);
    if (j === null) {
      j = entries.length; entries.push(L.entries[i]); tSpr.set(key(L.entries[i]), j);
      if (SIX_PL3 && exactScripts) spriteFlags.push([j, u16(L.tabs[12], 2 * i)]);   // SIX_PL3: the sprite's flags come along
    }
    gSpr.set(i, j); return j;
  };
  const script = (a) => {
    if (gScr.has(a)) return gScr.get(a);
    let j = exactScripts ? findScript(a) : looseScript(a);
    if (j !== null) { gScr.set(a, j); return j; }
    j = tsx.length; gScr.set(a, j); tsx.push(tsw.length / 2); tsw.push(0, 0);
    const out = [lScr(a)[0]];
    for (const o of parseScript(lScr(a))) {
      const p = o.p.slice();
      if (o.mask & 0x80 && p.length) {
        if (o.op === 16) p[0] = script(p[0]);
        else if (o.op === 1) p[0] = sprite(p[0]);
        else if (o.op === 15 && OP15[p[0]] && (!SIX_PL3 || L.entries !== entries)) p[0] = OP15[p[0]];
        else if (SIX_PL3) p[0] = scriptOperand(o.op, p[0]);
      }
      out.push(o.op | (o.mask << 8), ...p);
    }
    if (out.length & 1) out.push(0xFCBD);
    // the placeholder was the last script so far: put the real one there (scripts after it are appended later)
    pend.push([j, out]);
    return j;
  };
  const pend = [];
  const comp = (i) => {
    if (gComp.has(i)) return gComp.get(i);
    let j = looseComp(i); if (j !== null) { gComp.set(i, j); return j; }
    const w = lComp(i).slice(), t = w[0] >> 12;
    if (t === 1 && w.length > 3) w[3] = sprite(w[3]); else if (t === 5 && w.length > 3) w[3] = script(w[3]);
    j = tix.length; tix.push(tcw.length); tcw.push(...w); if (tcw.length & 1) tcw.push(0);
    gComp.set(i, j); return j;
  };
  const res = (kind, v) => (kind === 'c' ? comp(v) : kind === 's' ? script(v) : sprite(v));
  const done = () => {
    if (spriteFlags.length) {
      const flags = new Uint8Array(2 * entries.length);
      flags.set(tt[12]);
      for (const [id, value] of spriteFlags) w16(flags, 2 * id, value);
      tt[12] = flags;
    }
    // scripts: rebuild the added ones in order (their sizes were not known when the numbers were given)
    if (pend.length) {
      pend.sort((a, b) => a[0] - b[0]);
      const ix = tsx.slice(0, pend[0][0]), w = tsw.slice(0, 2 * tsx[pend[0][0]]);
      for (const [j, out] of pend) { if (ix.length !== j) throw new Error('script order'); ix.push(w.length / 2); w.push(...out); }
      if (w.length / 2 > 0xFFFF) throw new Error('script table full');
      tt[13] = toBytes(ix); tt[14] = toBytes(w);
    }
    if (tcw.length > 0xFFFF) throw new Error('composite table full');
    tt[4] = toBytes(tix); tt[5] = toBytes(tcw);
  };
  return { res, done, findSprite };
}
/* Site list and tables of the games (region B, after the rain cells). Returns the bytes; page gets the
   addresses. base: flash offset where the bytes go. */
function gamesBuild(rom, X, base) {
  const f = (x) => x - 0x10000000 + 0x11000, rd16 = (a) => u16(rom, f(a)), rd32 = (a) => u32(rom, f(a));
  const REG = (r) => (r === 'ip' ? 12 : +String(r).slice(1));
  const MAP = (off) => 0x60000000 + off;     // flash, as the firmware reads its archive
  const parts = [], tabAt = {}; let pos = 0;
  const put = (b) => { const at = pos; parts.push(b); pos += b.length; const pad = (4 - pos % 4) % 4; if (pad) { parts.push(new Uint8Array(pad)); pos += pad; } return at; };
  // tables: copy of the original with the family values
  for (const [name, T] of Object.entries(G_TABLES)) {
    for (let fam = 1; fam <= 2; fam++) {
      const sub = T['f' + fam]; if (!sub) continue;
      const b = new Uint8Array(T.n * T.w);
      for (let i = 0; i < T.n; i++) { const v = T.w === 4 ? rd32(T.addr + 4 * i) : rd16(T.addr + 2 * i); if (T.w === 4) w32(b, 4 * i, v); else w16(b, 2 * i, v); }
      for (const [i, kind, lv] of sub) { const v = kind === '=' ? lv : X.res(kind, lv); if (T.w === 4) w32(b, 4 * i, v); else w16(b, 2 * i, v); }
      tabAt[name + fam] = MAP(base + put(b));
    }
  }
  const ent = [];
  const site = (xip, rd, rn, vals, flags = 0) => { const b = new Uint8Array(20); w32(b, 0, (xip + 4) | 1); vals.forEach((v, k) => w32(b, 4 + 4 * k, v)); b[16] = rd; b[17] = rn; b[18] = flags; ent.push(b); };
  const patches = [];
  for (const [a, kind, rd, rn, gv, res, lv, fams] of G_SITES) {
    const xip = parseInt(a, 16), d = immDec(rom, f(xip));
    // the place must still hold the original instruction with the original value
    if (!d || d.kind !== kind || d.imm !== gv || d.rd !== REG(rd) || (kind === 'a' && d.rn !== REG(rn))) throw new Error('game place changed ' + a);
    const nv = X.res(res, lv);
    site(xip, REG(rd), kind === 'a' ? REG(rn) : 0xFF, [gv, fams & 1 ? nv : gv, fams & 2 ? nv : gv]);
    patches.push([xip, 4]);
  }
  for (const [a, rd, name, fams, flags = 0] of G_TABS) {
    const xip = Number(a), t = movPair(rom, f(xip));
    if (t !== G_TABLES[name].addr) throw new Error('game table place changed ' + a);
    site(xip, REG(rd), 0xFF, [t, fams & 1 && tabAt[name + 1] ? tabAt[name + 1] : t, fams & 2 && tabAt[name + 2] ? tabAt[name + 2] : t], flags);
    patches.push([xip, 8]);
  }
  ent.push(new Uint8Array(4));
  const listAt = put(concat(ent));
  // original bytes of every place (for taking the games out again): count, then XIP address, length, 8 bytes
  const rest = new Uint8Array(4 + 16 * (patches.length + G_NAV.length)); let n = 0;
  for (const [xip, len] of patches.concat(G_NAV.map(([x]) => [x, 4]))) { const o = 4 + 16 * n++; w32(rest, o, xip); w32(rest, o + 4, len); rest.set(rom.subarray(f(xip), f(xip) + len), o + 8); }
  w32(rest, 0, n);
  const restAt = put(rest);
  return { bytes: concat(parts), patches, list: MAP(base + listAt), rest: base + restAt };
}

// ------------------------------------------------------------ install
function kindOf(rom) {
  if (rom.length !== 0x1000000) return null;
  const a = u32(rom, 0xD29000), b = u32(rom, 0xD49000);
  const footer = u32(rom, 0xD29FF8);
  if (a === 5 || a === 6 || (a === 4 && ((footer + 4) >>> 0) === 0x96CB83B8 && u32(rom, 0xD29FFC) === (~footer >>> 0))) return 'gen3';
  if (b === 4) return 'jade';
  return null;
}
function sixInfo(rom) {
  if (rom.length < SIX_OFF + 0x400 || u32(rom, SIX_OFF) !== SIX_MAGIC) return null;
  const version = u32(rom, SIX_OFF + 4);
  return { version, kind: version >= 3 && u32(rom, SIX_OFF + 28) === 1 ? 'jade' : 'gen3', flagOff: u32(rom, SIX_OFF + 12),
    sprites: u32(rom, SIX_OFF + 16), comps: u32(rom, SIX_OFF + 20), anims: version >= 2 ? u32(rom, SIX_OFF + 24) : 0,
    planet: version >= 5 && (u32(rom, SIX_OFF + 32) & 1) === 1, fieldMenu: version >= 6 && (u32(rom, SIX_OFF + 32) & 2) === 2,
    // On the stock 1.7.6 helper bit 0x80 marked the WALKING repair.
    // Fork helpers used that bit for the cleanup hooks instead.
    scene: version >= 7 && (!!(u32(rom, SIX_OFF + 32) & SCENE_LAND) ||
      (!!(u32(rom, SIX_OFF + 32) & CLEAN_FLAG) && hex(rom, CLEAN_SITES[0][0], 4) === CLEAN_SITES[0][1])),
    allLabGames: version >= 7 && !!(u32(rom, SIX_OFF + 32) & G_ALL),
    games: version >= 7 && (u32(rom, SIX_OFF + 32) & 4) === 4, dna: version >= 7 && (u32(rom, SIX_OFF + 32) & 8) === 8, hunt: version >= 7 && (u32(rom, SIX_OFF + 32) & 16) === 16, food: version >= 7 && (u32(rom, SIX_OFF + 32) & 64) === 64, gamesRest: version >= 7 ? u32(rom, SIX_OFF + 36) : 0 };
}
// Replace the complete adult-only branch in existing v7 helpers. All entry
// points, configuration and appended graphics stay at their original addresses.
const ADULT_FIELDS_AT = SIX_OFF + 0x862;
const ADULT_FIELDS_OLD = 'ea7db25cd20708d000202070012060700220a0700327084628e0';
const ADULT_FIELDS_NEW = 'eb7df25c22f00102f25406e000bf00bf00bf00bf00bf00bf00bf';
const P_CLEAN_LIST = 0xB00, CLEAN_LIST_END = 0xB40, P_CLEAN = 0xF60, CLEAN_FLAG = 128;
const CLEAN_SITES = [
  [0x38886, 'eef7a7ff', P_CLEAN_LIST],
  [0x560A6, '91f92810', P_CLEAN],
  [0x56056, '2bf09df8', 0xF70],
  [0x2196A, '07f0b5ff', 0xFB0],
];
const TOY_ENTRIES = 0xAD4, TOY_ENTRIES_END = 0xAF0, TOY_CODE = 0xB40;
const TOY_SITES = [
  [0x389CE, 'eef703ff', 0], // placement scene's field list
  [0x55048, '90f93000', 1], [0x55538, '90f93000', 1],
  [0x55390, '91f93010', 2],
  [0x55050, '2cf056f9', 3], [0x55540, '2bf0defe', 3],
  [0x5565A, '29f0d3f8', 4], // check for toys displaced by the new placement
  [0x5568C, '3ff062fb', 5], [0x556AE, '3ff071fa', 6],
];
/* 1.7.7 SIX_PL3 (ParaLab 0.2.189 by ZW Cai, GPLv3): the toy picker reads the field bit of positions 3..5 from the
 * other bank (toy_field_bit), the arrows of the placement scene use the six positions, toy_slot_r0/toy_in_bank only
 * map positions 3..5. A ROM with the toys of 1.7.7 test23..29 gets the new toy code again. */
const TOY_FIELD_BIT = 0x168, TOY_FIELD_BIT_END = 0x1B0;
const TOY_FIELD_BIT_SITES = [[0x55126, 'd4f717f9'], [0x552AE, 'd4f753f8'], [0x552D6, 'd4f73ff8']];
const toyFieldBitHook = at => branch(XIP(at), SIX_XIP + TOY_FIELD_BIT, true);
const TOY_ARROW_SITES = [[0x8263C, '91f93010', 2], [0x8287C, '90f93000', 1]];
function sixToyArrowUpdateNeeded(rom) {
  if (!SIX_PL3 || !TOY_ARROW_SITES.every(([at, original]) => hex(rom, at, 4) === original)) return false;
  const hooks = sixToyHooks(rom.subarray(SIX_OFF, SIX_OFF + P_DNA));
  return !!hooks && hooks.every(([at, bytes]) => hex(rom, at, 4) === hex(bytes, 0, 4));
}
function sixToyUpdateNeeded(rom) {
  if (SIX_PL3) {
    if (!TOY_FIELD_BIT_SITES.every(([at, orig]) => hex(rom, at, 4) === orig) ||
        !rom.subarray(SIX_OFF + TOY_FIELD_BIT, SIX_OFF + TOY_FIELD_BIT_END).every(byte => byte === 0)) return false;
    const previous = sixToyHooks(rom.subarray(SIX_OFF, SIX_OFF + P_DNA));
    if (previous && previous.every(([at, bytes]) => hex(rom, at, 4) === hex(bytes, 0, 4))) return true;
  }
  return TOY_SITES.every(([at, orig]) => hex(rom, at, 4) === orig) &&
    rom.subarray(SIX_OFF + TOY_ENTRIES, SIX_OFF + TOY_ENTRIES_END).every(byte => byte === 0) &&
    rom.subarray(SIX_OFF + TOY_CODE, SIX_OFF + P_DNA).every(byte => byte === 0);
}
function sixToyHooks(blob, sites = TOY_SITES) {
  if (!blob || blob.length < P_DNA) return null;
  const hooks = sites.map(([at, , entry]) => {
    const fn = u32(blob, TOY_ENTRIES + 4 * entry);
    return (fn & 1) && fn >= SIX_XIP + TOY_CODE && fn < SIX_XIP + P_DNA
      ? [at, branch(XIP(at), fn & ~1, true)] : null;
  });
  return hooks.every(Boolean) ? hooks : null;
}
function sixAdultUpdateNeeded(rom) {
  return hex(rom, ADULT_FIELDS_AT, ADULT_FIELDS_OLD.length / 2) === ADULT_FIELDS_OLD;
}
function sixCleanUpdateNeeded(rom) {
  return CLEAN_SITES.every(([at, orig]) => hex(rom, at, orig.length / 2) === orig) &&
    rom.subarray(SIX_OFF + P_CLEAN_LIST, SIX_OFF + CLEAN_LIST_END).every(byte => byte === 0) &&
    rom.subarray(SIX_OFF + P_CLEAN, SIX_OFF + 0x1000).every(byte => byte === 0xFF);
}
function sixFieldsUpdateNeeded(rom) {
  const info = sixInfo(rom);
  if (SIX_JADE_DNA && info?.kind === 'jade') return info.fieldMenu && info.version === SIX_VERSION && info.dna && sixAdultUpdateNeeded(rom);
  return info?.kind === 'gen3' && info.fieldMenu && info.version === SIX_VERSION && info.dna &&
    (sixAdultUpdateNeeded(rom) || sixCleanUpdateNeeded(rom) || sixToyUpdateNeeded(rom) || sixToyArrowUpdateNeeded(rom));
}
function sixFieldsUpdate(rom, blob) {
  if (!sixFieldsUpdateNeeded(rom)) return rom;
  const adult = sixAdultUpdateNeeded(rom), gen3 = sixInfo(rom).kind === 'gen3';
  const clean = gen3 && blob && blob.length > 0xFB0 && sixCleanUpdateNeeded(rom);
  const toy = gen3 && sixToyUpdateNeeded(rom) && (!SIX_PL3 || blob?.subarray(TOY_FIELD_BIT, TOY_FIELD_BIT_END).some(Boolean)) && sixToyHooks(blob);
  const arrows = SIX_PL3 && gen3 && (toy || sixToyArrowUpdateNeeded(rom)) &&
    TOY_ARROW_SITES.every(([at, original]) => hex(rom, at, 4) === original) &&
    sixToyHooks(toy ? blob : rom.subarray(SIX_OFF, SIX_OFF + P_DNA), TOY_ARROW_SITES);
  if (!adult && !clean && !toy && !arrows) return rom;
  const out = new Uint8Array(rom);
  if (adult) out.set(bookBytes(ADULT_FIELDS_NEW), ADULT_FIELDS_AT);
  if (clean) {
    out.set(blob.subarray(P_CLEAN_LIST, CLEAN_LIST_END), SIX_OFF + P_CLEAN_LIST);
    out.set(blob.subarray(P_CLEAN), SIX_OFF + P_CLEAN);
    for (const [at, , target] of CLEAN_SITES) out.set(branch(XIP(at), SIX_XIP + target, true), at);
    w32(out, SIX_OFF + 32, u32(out, SIX_OFF + 32) | CLEAN_FLAG | (sixInfo(rom).scene ? SCENE_LAND : 0));
  }
  if (toy) {
    if (SIX_PL3) out.set(blob.subarray(TOY_FIELD_BIT, TOY_FIELD_BIT_END), SIX_OFF + TOY_FIELD_BIT);
    out.set(blob.subarray(TOY_ENTRIES, TOY_ENTRIES_END), SIX_OFF + TOY_ENTRIES);
    out.set(blob.subarray(TOY_CODE, P_DNA), SIX_OFF + TOY_CODE);
    for (const [at, patch] of toy) out.set(patch, at);
    if (SIX_PL3) for (const [at] of TOY_FIELD_BIT_SITES) out.set(toyFieldBitHook(at), at);
  }
  if (arrows) for (const [at, patch] of arrows) out.set(patch, at);
  return out;
}
const movPairBytes = (r, t) => concat([movEnc(r, t & 0xFFFF), movEnc(r, t >>> 16, true)]);
/** Can this ROM get more fields? (Tropical/Glacier: Land, Water, Sky; Jade Forest: Sky) */
function sixCan(rom) {
  const k = kindOf(rom); if (!k) return false;
  if (sixInfo(rom)) return true;
  const K = KINDS[k], f = (o) => 0x11000 + o;
  return hex(rom, f(K.bg.at), 4) === K.bg.orig && hex(rom, f(K.child.at), 6) === K.child.orig &&
    K.sites.concat(K.planet.sites).every(([o, r, t]) => hex(rom, f(o), 8) === hex(movPairBytes(r, t), 0, 8)) &&
    K.planet.calls.every((o) => hex(rom, f(o), 4) === hex(branch(XIP(f(o)), K.planet.fn, true), 0, 4));
}
/** Is this a Land, Water or Sky ROM that can give its fields? */
function sixSource(land) {
  if (!land || land.length !== 0x1000000) return false;
  const id = u32(land, 0xD49000);
  if (id < 1 || id > 3) return false;
  return movPair(land, LAND_BG_AT) === LAND_BG && movPair(land, LAND_ADULT_AT) === LAND_ADULT && LAND_FP.every(([o, h]) => hex(land, o, h.length / 2) === h);
}
/** Does this ROM need a Land, Water or Sky ROM for its extra fields? (Jade Forest does not) */
/** SCENE_LAND: six fields of an older Studio with the wrong walk pictures; saving again with the Land ROM fixes them. */
function sixStale(si) { return !!si && si.kind === 'gen3' && !si.scene; }
function sixNeedsSource(rom) { return kindOf(rom) === 'gen3'; }
/** Takes the extra fields out again (firmware places, helper page, added pictures and scripts). */
function sixStrip(rom) {
  const info = sixInfo(rom);
  if (!info) return rom;
  const out = new Uint8Array(rom), K = KINDS[info.kind], f = (o) => 0x11000 + o;
  if (info.kind === 'gen3' && info.version === SIX_VERSION && (u32(rom, SIX_OFF + 32) & SHOP_MEALS)) {
    for (const at of sixShopMealFlags(rom)) {
      w16(out, at, u16(out, at) & ~SHOP_FOR_SALE);
      const level = at - SHOP_FLAGS_OFF + SHOP_LEVEL_OFF;
      if ((u32(rom, SIX_OFF + 32) & SHOP_MEALS_LEVEL) && u16(rom, level) === SHOP_SIX_FIELD_MEAL_LEVEL) w16(out, level, SHOP_NATIVE_MEAL_LEVEL);
    }
  }
  const put = (o, h) => { for (let k = 0; k < h.length / 2; k++) out[o + k] = parseInt(h.substr(2 * k, 2), 16); };
  if (info.dna) dnaStrip(out, K, info);
  if (info.food && K.food) foodStrip(out, K);
  put(f(K.bg.at), K.bg.orig); put(f(K.child.at), K.child.orig);
  if (info.kind === 'gen3') for (const [o, h] of OLD_PATCH) put(o, h);
  for (const [o, r, t] of K.sites.concat(K.planet.sites, ...EXTRAS.map((X) => X.sites[info.kind]))) out.set(movPairBytes(r, t), f(o));
  for (const o of K.planet.calls) out.set(branch(XIP(f(o)), K.planet.fn, true), f(o));
  if (info.fieldMenu) fmStrip(out, K);
  if (info.games && info.gamesRest >= B_OFF && info.gamesRest < B_END) {
    const r = info.gamesRest, n = u32(out, r);
    for (let k = 0; k < n && k < 4096; k++) { const o = r + 4 + 16 * k, xip = u32(out, o), len = u32(out, o + 4); out.set(out.slice(o + 8, o + 8 + len), xip - 0x10000000 + 0x11000); }
  }
  if (info.allLabGames) put(f(G_OPEN - 0x10000000), G_OPEN_ORIG);
  // SIX_PL2 parts come out whenever they are there (also with the switch off)
  if (info.allLabGames && hex(out, G_POOP_SPAWN_OFF, 4) === hex(branch(G_POOP_SPAWN, SIX_XIP + G_POOP_ENTRY, true), 0, 4)) put(G_POOP_SPAWN_OFF, G_POOP_SPAWN_ORIG);
  if (info.allLabGames) for (const at of G_PICKUP_SITES) if (hex(out, at, 4) === hex(pickupHook(at), 0, 4)) put(at, G_PICKUP_ORIG);
  if (info.kind === 'gen3' && hex(out, WEATHER_SITE, 4) === hex(weatherHook(), 0, 4)) put(WEATHER_SITE, WEATHER_ORIG);
  if (info.kind === 'gen3') for (const [at, r] of SHIRO_SITES) if ([shiroHook(at, r, true), shiroHook(at, r, false)].some(h => hex(out, at, 4) === hex(h, 0, 4))) out.set(movPairBytes(r, SHIRO_TABLE), at);
  if (info.allLabGames && hex(out, DUST_LOSS_SITE, 4) === hex(dustLossHook(), 0, 4)) out.set(movPairBytes(1, DUST_LOSS_ORIG), DUST_LOSS_SITE);
  out.fill(0xFF, SIX_OFF, SIX_OFF + 0x1000);
  if (u32(out, B_OFF) === B_MAGIC) out.fill(0xFF, B_OFF, 0x1000000);
  if (info.kind === 'jade') return out;
  const T = C.openRom(out), tabs = dpSplit(T.files[0]);
  const ix = words(tabs[4]), cw = words(tabs[5]);
  tabs[4] = toBytes(ix.slice(0, info.comps)); tabs[5] = toBytes(cw.slice(0, ix[info.comps]));
  if (u32(rom, SIX_OFF + 32) & MATCHING_ACTOR_FLAG) tabs[12] = tabs[12].subarray(0, 2 * info.sprites);   // SIX_PL3 sprite flags
  if (info.version >= 2) { const S = scripts(tabs); tabs[13] = toBytes(S.ix.slice(0, info.anims)); tabs[14] = toBytes(S.w.slice(0, 2 * S.ix[info.anims])); }
  return C.buildRom({ rom: out, entries: T.entries.slice(0, info.sprites), files: [null, null, T.files[2]], limit: T.limit, assetEnd: T.assetEnd }, new Map(), dpJoin(tabs)).rom;
}
/* The game's field menu: are the places as the original firmware has them? */
function fmCan(rom, K) {
  const F = K.fm, f = (o) => 0x11000 + o;
  if (!F) return false;
  if (hex(rom, f(F.build[0]), 4) !== hex(branch(0x10000000 + F.build[0], F.build[1], true), 0, 4)) return false;
  if (!F.prev.slice(1).every((o) => hex(rom, f(o), 4) === hex(branch(0x10000000 + o, F.prev[0], true), 0, 4))) return false;
  if (!F.cmp.concat([F.set]).every((o) => hex(rom, f(o), 4) === F.read)) return false;
  return F.imm.every(([o, old]) => rom[f(o) + 2] === old);
}
function fmStrip(out, K) {
  const F = K.fm, f = (o) => 0x11000 + o, rd = (o) => { for (let k = 0; k < 4; k++) out[f(o) + k] = parseInt(F.read.substr(2 * k, 2), 16); };
  out.set(branch(0x10000000 + F.build[0], F.build[1], true), f(F.build[0]));
  for (const o of F.prev.slice(1)) out.set(branch(0x10000000 + o, F.prev[0], true), f(o));
  F.cmp.concat([F.set]).forEach(rd);
  for (const [o, old] of F.imm) out[f(o) + 2] = old;
}
function fmInstall(out, page, K) {
  const F = K.fm, f = (o) => 0x11000 + o, fn = (k) => u32(page, P_FM_FN + 4 * k) & ~1;
  w32(page, P_FM, F.obj); w32(page, P_FM + 4, F.field); w32(page, P_FM + 8, F.level);
  w32(page, P_FM + 12, F.build[1] | 1); w32(page, P_FM + 16, F.prev[0] | 1);
  F.off.forEach((v, i) => { page[P_FM + 0x14 + i] = v; });
  page[P_FM + 0x18] = F.ent.length; page.fill(0, P_FM + 0x19, P_FM + 0x1C);
  page.fill(0, P_FM + 0x1C, P_FM + 0x24); F.ent.forEach((v, i) => { page[P_FM + 0x1C + i] = v; });
  out.set(branch(0x10000000 + F.build[0], fn(0), true), f(F.build[0]));
  for (const o of F.cmp) out.set(branch(0x10000000 + o, fn(1), true), f(o));
  out.set(branch(0x10000000 + F.set, fn(2), true), f(F.set));
  for (const o of F.prev.slice(1)) out.set(branch(0x10000000 + o, fn(3), true), f(o));
  for (const [o, , nu] of F.imm) out[f(o) + 2] = nu;
}
/* Helper page and firmware jumps. alt: alternative tables by name (rows like the original). */
function install(out, kind, blob, alt, counts, planet, fieldMenu, games) {
  const K = KINDS[kind], f = (o) => 0x11000 + o, sites = (planet ? K.sites.concat(K.planet.sites) : K.sites).concat(...EXTRAS.filter((X) => alt[X.name]).map((X) => X.sites[kind]));
  const page = new Uint8Array(0x1000).fill(0xFF); page.set(blob.subarray(0, Math.min(blob.length, P_DNA)));
  page.fill(0, TOY_FIELD_BIT, TOY_FIELD_BIT_END);   // SIX_PL3: these come with their hooks (sixFieldsUpdate, sixShiroUpdate)
  page.fill(0, SHIRO_RESUME, SHIRO_RESUME + 4);
  page.fill(0, TOY_ENTRIES, TOY_ENTRIES_END);
  page.fill(0, P_CLEAN_LIST, P_DNA);
  w32(page, 8, K.flag); w32(page, 12, FLAG_OFF);
  w32(page, 16, counts[0]); w32(page, 20, counts[1]); w32(page, 24, counts[2]); w32(page, 28, K.id); w32(page, 32, (planet ? 1 : 0) | (fieldMenu ? 2 : 0) | (games ? 4 : 0) | (kind === 'gen3' ? SCENE_LAND : 0) | EXTRAS.reduce((m, X) => m | (alt[X.name] ? X.bit : 0), 0)); w32(page, 36, games ? games.rest : 0);
  // background table and child list
  alt.bg.forEach((v, i) => w16(page, T_BG + 2 * i, v));
  w32(page, P_BG, K.bg.table); w32(page, P_BG + 4, SIX_XIP + T_BG); w32(page, P_BG + 8, K.bg.mode);
  K.child.list.forEach((v, i) => w16(page, T_CHILD_O + 2 * i, v)); alt.child.forEach((v, i) => w16(page, T_CHILD + 2 * i, v));
  w32(page, P_CHILD, SIX_XIP + T_CHILD_O); w32(page, P_CHILD + 4, SIX_XIP + T_CHILD); w32(page, P_CHILD + 8, K.child.sp);
  // other tables, then the site list
  let pos = T_MORE; const at = {};
  for (const name of new Set(sites.map((x) => x[3]))) {
    const v = alt[name]; if (v === undefined) throw new Error('table ' + name + ' missing');
    { const X = EXTRAS.find((y) => y.name === name); if (X) { at[name] = X.at; v.forEach((x, i) => w16(page, X.at + 2 * i, x)); continue; } }   // add-on tables: fixed places (also for the add-on path)
    if (typeof v === 'number') { at[name] = v - SIX_XIP; continue; }   // a value instead of a table
    at[name] = pos; v.forEach((x, i) => w16(page, pos + 2 * i, x)); pos += (2 * v.length + 3) & ~3;
  }
  if (pos > Math.min(SIX_PL2 && kind === 'gen3' ? EGG_CUTSCENE.at : 0x800, ...EXTRAS.filter((X) => alt[X.name]).map((X) => X.at))) throw new Error('helper page full');
  if (12 * (sites.length + 1) > T_MORE - T_SITES) throw new Error('helper page full');
  sites.forEach(([o, , t, name, leaf], i) => { const e = T_SITES + 12 * i; w32(page, e, (XIP(f(o)) + (leaf && SIX_PL3 ? 2 : 0) + 4) | 1); w32(page, e + 4, t); w32(page, e + 8, SIX_XIP + at[name]); });
  w32(page, T_SITES + 12 * sites.length, 0);
  // planet: original function, field byte, row per field slot
  w32(page, P_PMAP, K.planet.fn | 1); w32(page, P_PMAP + 4, K.planet.field);
  K.planet.rows.forEach((v, i) => { page[P_PMAP + 8 + i] = v; });
  if (fieldMenu) fmInstall(out, page, K);
  out.set(page, SIX_OFF);
  // firmware: background function -> b.w, child -> bl + b, sites -> bl + 2 nop
  const fn = (k) => u32(page, P_FN + 4 * k) & ~1;
  out.set(branch(XIP(f(K.bg.at)), fn(FN_BG), false), f(K.bg.at));
  { const src = XIP(f(K.child.at)), b = new Uint8Array(6); b.set(branch(src, fn(FN_CHILD), true));
    w16(b, 4, 0xE000 | (((XIP(f(K.child.back)) - (src + 8)) >> 1) & 0x7FF)); out.set(b, f(K.child.at)); }
  for (const [o, r, , , leaf] of sites) out.set(leafHook(XIP(f(o)) + (leaf && SIX_PL3 ? 2 : 0), fn(FN_TAB[r]), !!leaf && SIX_PL3), f(o));
  if (planet) for (const o of K.planet.calls) out.set(branch(XIP(f(o)), fn(FN_PMAP), true), f(o));
  if (games) gamesInstall(out, page, K, games);
  out.set(page, SIX_OFF);
  return out;
}
function gameHook(at, page, entry) {
  return branch(at, u32(page, P_GM_FN + 4 * entry) & ~1, true);
}
function gamesConfigure(out, page) {
  const open = G_OPEN - 0x10000000 + 0x11000;
  if (hex(out, open, 4) !== G_OPEN_ORIG) throw new Error('Lab menu opening routine changed');
  page.set(G_SCENES, P_GM + 0x0C);
  page.fill(0, P_GM + 0x18, P_GM + 0x28);
  page.set(G_SEQ, P_GM + 0x18);
  w32(page, 32, u32(page, 32) | G_ALL);
  out.set(gameHook(G_OPEN, page, 3), open);
}
function gamesInstall(out, page, K, games) {
  const fo = xip => xip - 0x10000000 + 0x11000;
  w32(page, P_GM, games.list); w32(page, P_GM + 4, K.flag + 1); w32(page, P_GM + 8, 0x18001CB4);
  gamesConfigure(out, page);
  for (const [xip, len] of games.patches) {
    const b = new Uint8Array(len); b.set(gameHook(xip, page, 0)); if (len === 8) { w16(b, 4, 0xBF00); w16(b, 6, 0xBF00); }   // Paramix: both halfwords nop (as 1.7.6)
    out.set(b, fo(xip));
  }
  for (const [xip, entry] of G_NAV) {
    if (hex(out, fo(xip), 4) !== G_NAV_ORIG) throw new Error('game place changed ' + xip.toString(16));
    out.set(gameHook(xip, page, entry), fo(xip));
  }
}
function oldArcadeBackgrounds(rom, info) {
  const begin = B_OFF;
  const end = info.gamesRest;
  const list = u32(rom, SIX_OFF + P_GM) - 0x60000000;
  if (end <= begin || end >= B_END || list < begin || list >= end) return [];
  for (let at = list; at + 20 <= end && u32(rom, at); at += 20) {
    if (u32(rom, at) !== ((G_BG_SITE + 4) | 1) || u32(rom, at + 4) !== G_TABLES.bg03.addr) continue;
    const offsets = [8, 12].map(off => u32(rom, at + off) - 0x60000000);
    if (offsets.some(off => off < begin || off + 10 > list) || offsets[0] === offsets[1]) return [];
    return offsets.flatMap((off, i) => G_BG_LAND.every((_, k) => u16(rom, off + 2 * k) === G_BG_LAND[0])
      ? [[off, i ? G_BG_JADE : G_BG_LAND]] : []);
  }
  return [];
}
function sixLabGamesUpdateNeeded(rom) {
  const info = sixInfo(rom);
  return !!(info?.kind === 'gen3' && info.version === SIX_VERSION && info.games &&
    (!info.allLabGames || oldArcadeBackgrounds(rom, info).length ||
      (SIX_PL2 && (hex(rom, G_POOP_SPAWN_OFF, 4) === G_POOP_SPAWN_ORIG ||
        G_PICKUP_SITES.every(at => hex(rom, at, 4) === G_PICKUP_ORIG) || dustLossUpdateNeeded(rom)))));
}
function sixLabGamesUpdate(rom, blob) {
  if (!sixLabGamesUpdateNeeded(rom)) return rom;
  const info = sixInfo(rom), out = new Uint8Array(rom);
  for (const [at, ids] of oldArcadeBackgrounds(rom, info)) ids.forEach((id, i) => w16(out, at + 2 * i, id));
  if (!SIX_PL2 && info.allLabGames) return out;
  const pickupCode = SIX_PL2 && blob ? blob.subarray(G_PICKUP_ENTRY, G_PICKUP_END) : null;
  const pickup = !!pickupCode && pickupCode.some(Boolean) && G_PICKUP_SITES.every(at => hex(out, at, 4) === G_PICKUP_ORIG);
  if (info.allLabGames && !pickup && !dustLossUpdateNeeded(out) && hex(out, G_POOP_SPAWN_OFF, 4) !== G_POOP_SPAWN_ORIG) return out;
  if (!blob || blob.length < P_GM_END || blob.length > 0x1000 || u32(blob, 0) !== SIX_MAGIC || u32(blob, 4) !== SIX_VERSION ||
      (u32(blob, P_GM_FN + 12) & ~1) < SIX_XIP + P_GM_FN || (u32(blob, P_GM_FN + 12) & ~1) >= SIX_XIP + P_GM_END)
    throw new Error('Lab game helper missing');
  const oldPage = rom.subarray(SIX_OFF, SIX_OFF + 0x1000);
  const page = new Uint8Array(oldPage);
  if (!info.allLabGames) {
    page.set(blob.subarray(P_GM_FN, SIX_PL2 ? G_POOP_ENTRY : TOY_ENTRIES), P_GM_FN);
    const assetHooks = [...G_SITES, ...G_TABS].map(([at]) => [Number(at), 0]);
    for (const [xip, entry] of [...assetHooks, ...G_NAV]) {
      const at = xip - 0x10000000 + 0x11000;
      if (!gameHook(xip, oldPage, entry).every((byte, i) => rom[at + i] === byte))
        throw new Error('Lab game hook changed ' + xip.toString(16));
      out.set(gameHook(xip, page, entry), at);
    }
    gamesConfigure(out, page);
  }
  if (SIX_PL2) {
    // Catching Poop: vacuum and special pickup in their own cells
    if (hex(out, G_POOP_SPAWN_OFF, 4) === G_POOP_SPAWN_ORIG) {
      for (const [start, end] of [[G_POOP_ENTRY, TOY_ENTRIES], [G_POOP_TAIL, P_GM_END]]) {
        const code = blob.subarray(start, end), target = page.subarray(start, end);
        if (!target.every((byte, i) => byte === code[i]) && !target.every(byte => byte === 0 || byte === 0xFF))
          throw new Error('Catching Poop helper area is occupied');
        target.set(code);
      }
      out.set(branch(G_POOP_SPAWN, SIX_XIP + G_POOP_ENTRY, true), G_POOP_SPAWN_OFF);
    }
    if (pickup) {
      const target = page.subarray(G_PICKUP_ENTRY, G_PICKUP_END);
      if (!target.every((byte, i) => byte === pickupCode[i]) && !target.every(byte => byte === 0 || byte === 0xFF))
        throw new Error('Catching Poop pickup helper area is occupied');
      target.set(pickupCode);
      for (const at of G_PICKUP_SITES) out.set(pickupHook(at), at);
    }
    dustLossUpdate(out, page, blob);
  }
  out.set(page, SIX_OFF);
  return out;
}
/* 1.7.7 SIX_PL2 (ParaLab 0.2.186): Cleaning Dust time-out animation of the field */
function dustLossUpdate(out, page, blob) {
  if (!dustLossUpdateNeeded(out)) return;
  const code = blob.subarray(DUST_LOSS_CODE, DUST_LOSS_ROWS), area = page.subarray(DUST_LOSS_CODE, SHIRO_CODE);
  if (!code.some(Boolean) || !area.every((byte, i) => byte === code[i] || byte === 0 || byte === 0xFF)) return;
  page.set(code, DUST_LOSS_CODE);
  page.set(toBytes(DUST_LOSS_SCRIPTS), DUST_LOSS_ROWS);
  out.set(dustLossHook(), DUST_LOSS_SITE);
  w16(out, DUST_LOSS_SITE + 4, 0xBF00);
  w16(out, DUST_LOSS_SITE + 6, 0xBF00);
}
function dustLossUpdateNeeded(rom) { return SIX_PL2 && hex(rom, DUST_LOSS_SITE, 8) === hex(movPairBytes(1, DUST_LOSS_ORIG), 0, 8); }
/* 1.7.7 SIX_PL2: weather, Shirotamas, egg hunt cutscene (ParaLab 0.2.186) */
const nativeWeather = rom => hex(rom, WEATHER_SITE, 4) === WEATHER_ORIG;
const nativeShiro = rom => SHIRO_SITES.every(([at, r]) => hex(rom, at, 8) === hex(movPairBytes(r, SHIRO_TABLE), 0, 8));
// SIX_PL3: the r0 site is inside a leaf routine that returns through LR: a plain branch there, the helper goes on at
// shiro_resume (six.s 0x1BC). Before (legacy) it was a call, which overwrote LR (Shirotamas scene return address).
const SHIRO_RESUME = 0x1BC;
const shiroHook = (at, r, legacy = !SIX_PL3) => branch(XIP(at), SIX_XIP + SHIRO_CODE + 0x10 * r, legacy || r === 1);
const legacyShiro = rom => SIX_PL3 && SHIRO_SITES.every(([at, r]) =>
  hex(rom, at, 4) === hex(shiroHook(at, r, true), 0, 4) && hex(rom, at + 4, 4) === '00bf00bf');
function sixSceneUpdateNeeded(rom) {
  if (leafOld(rom).length) return true;   // SIX_PL3: egg hunt picture hooks of test11..29
  const info = sixInfo(rom);
  return SIX_PL2 && info?.kind === 'gen3' && info.version === SIX_VERSION &&
    (nativeWeather(rom) || legacyShiro(rom) || (info.scene && nativeShiro(rom)) || (!(u32(rom, SIX_OFF + 32) & EGG_CUTSCENE.bit) && extraCan(rom, 'gen3', EGG_CUTSCENE)));
}
function sixWeatherUpdate(rom, blob) {
  if (!nativeWeather(rom)) return rom;
  const code = blob.subarray(WEATHER_ENTRY, WEATHER_END);
  const at = SIX_OFF + WEATHER_ENTRY, target = rom.subarray(at, SIX_OFF + WEATHER_END);
  if (!code.some(Boolean) || (!target.every((byte, i) => byte === code[i]) && !target.every(byte => byte === 0 || byte === 0xFF))) return rom;
  const out = new Uint8Array(rom);
  out.set(code, at);
  out.set(weatherHook(), WEATHER_SITE);
  return out;
}
function sceneTable(rom) {
  const [site, , original] = KINDS.gen3.sites.find(x => x[3] === 'scene');
  const ret = (XIP(0x11000 + site) + 4) | 1;
  for (let at = SIX_OFF + T_SITES; at + 12 <= SIX_OFF + T_MORE && u32(rom, at); at += 12) {
    if (u32(rom, at) !== ret || u32(rom, at + 4) !== original) continue;
    const table = SIX_OFF + u32(rom, at + 8) - SIX_XIP;
    if (table >= SIX_OFF + T_MORE && table + 30 <= SIX_OFF + EGG_CUTSCENE.at) return table;
  }
  throw new Error('six-field scene table is damaged');
}
function sixShiroUpdate(rom, blob) {
  let resume = null;
  if (SIX_PL3) {
    resume = blob.subarray(SHIRO_RESUME, SHIRO_RESUME + 4);
    const expected = branch(SIX_XIP + SHIRO_RESUME, XIP(SHIRO_SITES.at(-1)[0] + 8), false);
    if (!expected.every((byte, i) => byte === resume[i])) return rom;
    if (legacyShiro(rom)) {   // installed by test23..29: new code, resume, plain branch at the r0 site
      const out = new Uint8Array(rom), [at, r] = SHIRO_SITES.at(-1);
      out.set(blob.subarray(SHIRO_CODE, SHIRO_ROWS), SIX_OFF + SHIRO_CODE);
      out.set(resume, SIX_OFF + SHIRO_RESUME);
      out.set(shiroHook(at, r), at);
      return out;
    }
  }
  if (!sixInfo(rom).scene || !nativeShiro(rom)) return rom;
  const code = blob.subarray(SHIRO_CODE, SHIRO_ROWS), area = rom.subarray(SIX_OFF + SHIRO_CODE, SIX_OFF + SHIRO_END);
  if (!code.some(Boolean) || !area.every((byte, i) => byte === code[i] || byte === 0 || byte === 0xFF)) return rom;
  const walk = sceneTable(rom), ctx = C.openRom(rom), tabs = dpSplit(ctx.files[0]);
  const native = rows(rom, SHIRO_TABLE, 4, 3, {}), ix = words(tabs[4]), data = words(tabs[5]);
  const alt = [];
  for (let field = 0; field < 3; field++) {
    const at = walk + 10 * field, ground = u16(rom, at + 2);
    const character = u16(rom, at + 4), landmark = u16(rom, at + 6);
    const template = native[4 * field + 2];
    const composite = data.slice(ix[template], ix[template + 1]);
    if (composite.length !== 4 || composite[0] !== 0x1007 || [ground, character, landmark].some(id => id >= ctx.entries.length))
      throw new Error('invalid six-field Shirotamas art');
    composite[3] = character;
    alt.push(native[4 * field], ground, ix.length, landmark);
    ix.push(data.length);
    data.push(...composite);
  }
  if (data.length > 0xFFFF) throw new Error('composite table full');
  tabs[4] = toBytes(ix); tabs[5] = toBytes(data);
  const out = C.buildRom(ctx, new Map(), dpJoin(tabs)).rom;
  out.set(code, SIX_OFF + SHIRO_CODE);
  if (resume) out.set(resume, SIX_OFF + SHIRO_RESUME);
  out.set(toBytes(alt), SIX_OFF + SHIRO_ROWS);
  for (const [at, r] of SHIRO_SITES) {
    out.set(shiroHook(at, r), at);
    w16(out, at + 4, 0xBF00);
    w16(out, at + 6, 0xBF00);
  }
  return sixFix(out);
}
function sixSceneUpdate(rom, blob) {
  rom = leafFix(rom);
  if (!blob || !sixSceneUpdateNeeded(rom)) return rom;
  // Older six-field helpers can have the quest and egg animation tables but
  // still read the original three pictures in the final cutscene.
  rom = extraAdd(rom, EGG_CUTSCENE);
  return sixShiroUpdate(sixWeatherUpdate(rom, blob), blob);
}
/* 1.7.7 SIX_PL2: Matching Meals shows the result animations of Land, Water and Sky (needs the Land ROM once) */
function sixMatchingResultNeeded(rom) {
  const info = sixInfo(rom);
  return SIX_PL2 && info?.kind === 'gen3' && info.version === SIX_VERSION && info.allLabGames && !(u32(rom, SIX_OFF + 32) & MATCHING_RESULT_FLAG);
}
/* SIX_PL3 (ParaLab 0.2.190): command 28 of the result scripts picks an actor from the edition's actor table, whose
 * Land numbers differ from Tropical/Glacier: mapped on import. A ROM with the results of test23..29 gets its installed
 * scripts again with the mapping (no Land ROM needed). Our bit 0x10000 (ParaLab 0x4000 = our shop level bit). */
const MATCHING_ACTOR_FLAG = 0x10000;
const MATCHING_ACTORS = new Map([[0x24, 0x40], [0x34, 0x50], [0x44, 0x60]]);
const matchingActor = (op, value) => op === 28 ? MATCHING_ACTORS.get(value) ?? value : value;
function sixMatchingActorNeeded(rom) {
  const info = sixInfo(rom), flags = u32(rom, SIX_OFF + 32);
  return SIX_PL3 && info?.kind === 'gen3' && info.version === SIX_VERSION && info.allLabGames &&
    !!(flags & MATCHING_RESULT_FLAG) && !(flags & MATCHING_ACTOR_FLAG);
}
function sixMatchingResultUpdate(rom, land) {
  const installed = sixMatchingActorNeeded(rom);
  if (!installed && (!land || !sixMatchingResultNeeded(rom))) return rom;
  if (!installed && !sixSource(land)) throw new Error('Matching Meals needs a Land, Water or Sky ROM');
  const list = u32(rom, SIX_OFF + P_GM) - 0x60000000, end = sixInfo(rom).gamesRest;
  if (list < B_OFF || list >= end || end >= B_END) throw new Error('invalid Lab game lookup');
  const sites = new Map();
  for (let at = list; at + 20 <= end && u32(rom, at); at += 20) sites.set(u32(rom, at), at);
  if (!MATCHING_RESULT.every(([xip]) => sites.has((xip + 4) | 1))) throw new Error('Matching Meals lookup is missing');
  const dst = C.openRom(rom), src = installed ? dst : C.openRom(land), entries = dst.entries.slice();
  const tables = dpSplit(dst.files[0]);
  const assets = translator({ tabs: dpSplit(src.files[0]), entries: installed ? entries : src.entries }, tables, entries, true,
    SIX_PL3 ? matchingActor : undefined);
  const ids = MATCHING_RESULT.map(([xip, id]) => assets.res('s', installed ? u32(rom, sites.get((xip + 4) | 1) + 8) : id));
  assets.done();
  const out = C.buildRom({ ...dst, entries }, new Map(), dpJoin(tables)).rom;
  MATCHING_RESULT.forEach(([xip], i) => {
    const at = sites.get((xip + 4) | 1);
    w32(out, at + 8, ids[i]);
    w32(out, at + 12, ids[i]);
  });
  w32(out, SIX_OFF + 32, u32(out, SIX_OFF + 32) | MATCHING_RESULT_FLAG | (SIX_PL3 ? MATCHING_ACTOR_FLAG : 0));
  return sixFix(out);
}
/* DNA per field: can this ROM (with six fields of version 7 or new) get it? */
function dnaCan(rom, K) {
  const D = K && K.dna, fo = (x) => x - 0x10000000 + 0x11000;
  if (!SIX_DNA || !D) return false;
  return dnaSites(K).every(([x, h]) => hex(rom, fo(x), h.length / 2) === h);
}
/* the firmware places of the DNA part (with the food places when on) */
function dnaSites(K) { const D = K.dna, food = D.food || K.food; return SIX_FOOD && food ? D.sites.concat(food.sites) : D.sites; }
/* An old DNA part without the food places: put the DNA part in again (the saved values stay).
 * Jade Forest (no DNA part): the food part alone. */
function sixFood(rom, blob) {
  const info = sixInfo(rom), K = info && KINDS[info.kind], fo = (x) => x - 0x10000000 + 0x11000;
  if (!SIX_FOOD || !info || info.version < 7 || !K || !blob || blob.length <= P_DNA_FN + 4 * 11 || u32(blob, P_DNA_FN + 4 * 11) === 0) return rom;
  const F = (K.dna && K.dna.food) || K.food;
  if (!F || !F.sites.every(([x, h]) => hex(rom, fo(x), h.length / 2) === h)) return rom;
  const out = new Uint8Array(rom);
  if (info.dna) { dnaStrip(out, K, info); dnaInstall(out, K, blob, info.fieldMenu); }
  else if (K.food && !K.dna) foodInstall(out, K, blob);
  else if (K.food && K.dna && info.food) return rom;   // Jade: the food part stays until the DNA part comes (sixDna)
  else return rom;
  return out;
}
/* Food part alone (Jade Forest): the code of the DNA part, only the values the food code reads. */
function foodInstall(out, K, blob) {
  const F = K.food, page = out.subarray(SIX_OFF, SIX_OFF + 0x1000);
  page.fill(0xFF, P_DNA, DNA_END); page.set(blob.subarray(P_DNA, P_CLEAN), P_DNA); page.fill(0, P_DNA, P_DNA + 0x40);
  w32(page, P_DNA, F.ram); w16(page, P_DNA + 6, F.field); page[P_DNA + 15] = F.slots;
  w16(page, P_DNA + 0x34, F.hist); F.kinds.forEach((v, i) => { page[P_DNA + 0x36 + i] = v; });
  w32(page, 32, u32(page, 32) | 64);
  sitesPut(out, F.sites, (k) => u32(page, P_DNA_FN + 4 * k) & ~1);
}
function foodStrip(out, K) {
  const F = K.food, page = out.subarray(SIX_OFF, SIX_OFF + 0x1000);
  for (const [x, h] of F.sites) for (let k = 0; k < h.length / 2; k++) out[x - 0x10000000 + 0x11000 + k] = parseInt(h.substr(2 * k, 2), 16);
  w32(page, 32, u32(page, 32) & ~64); page.fill(0xFF, P_DNA, DNA_END);
}
function sitesPut(out, sites, fn) {
  for (const [x, h, how, a] of sites) {
    const n = h.length / 2, b = new Uint8Array(n);
    if (how === 'hex') { for (let k = 0; k < n; k++) b[k] = parseInt(a.substr(2 * k, 2), 16); }
    else { b.set(branch(x, fn(a), how === 'bl')); for (let k = 4; k < n; k += 2) w16(b, k, 0xBF00); }
    out.set(b, x - 0x10000000 + 0x11000);
  }
}
/* Puts the DNA part in (page at SIX_OFF of out, its code from blob) and patches the firmware. */
function dnaInstall(out, K, blob, fieldMenu) {
  const D = K.dna, fo = (x) => x - 0x10000000 + 0x11000;
  if (!blob || blob.length <= P_DNA_FN) throw new Error('six fields program missing');
  const page = out.subarray(SIX_OFF, SIX_OFF + 0x1000);
  page.fill(0xFF, P_DNA, DNA_END); page.set(blob.subarray(P_DNA, P_CLEAN), P_DNA);
  w32(page, P_DNA, D.base); w16(page, P_DNA + 4, D.cnt); w16(page, P_DNA + 6, D.field); w16(page, P_DNA + 8, D.stash); w16(page, P_DNA + 10, D.mark);
  w16(page, P_DNA + 12, D.bits); page[P_DNA + 14] = D.mask; page[P_DNA + 15] = D.slots;
  page.fill(0, P_DNA + 0x10, P_DNA + 0x28); D.regions.forEach(([o, n], i) => { w16(page, P_DNA + 0x10 + 4 * i, o); w16(page, P_DNA + 0x12 + 4 * i, n); });
  D.icons.forEach((v, i) => w16(page, P_DNA + 0x28 + 2 * i, v));
  { const food = D.food || K.food; if (SIX_FOOD && food) { w16(page, P_DNA + 0x34, food.hist); food.kinds.forEach((v, i) => { page[P_DNA + 0x36 + i] = v; }); } }
  w32(page, 32, u32(page, 32) | 8);
  const fn = (k) => u32(page, P_DNA_FN + 4 * k) & ~1;
  sitesPut(out, dnaSites(K), fn);
  out.set(branch(XIP(0x11000 + K.child.at), fn(DNA_CHILD), true), 0x11000 + K.child.at);
  if (fieldMenu) out.set(branch(0x10000000 + K.fm.set, fn(DNA_FSET), true), 0x11000 + K.fm.set);
}
/* Takes the DNA part out again (the firmware places as before, the six fields stay). */
function dnaStrip(out, K, info) {
  const D = K.dna, fo = (x) => x - 0x10000000 + 0x11000, page = out.subarray(SIX_OFF, SIX_OFF + 0x1000);
  if (!D) return;
  for (const [x, h] of dnaSites(K)) for (let k = 0; k < h.length / 2; k++) out[fo(x) + k] = parseInt(h.substr(2 * k, 2), 16);
  const fn = (k) => u32(page, P_FN + 4 * k) & ~1;
  out.set(branch(XIP(0x11000 + K.child.at), fn(FN_CHILD), true), 0x11000 + K.child.at);
  if (info.fieldMenu) out.set(branch(0x10000000 + K.fm.set, u32(page, P_FM_FN + 8) & ~1, true), 0x11000 + K.fm.set);
  if ((u32(page, 32) & CLEAN_FLAG) && hex(out, CLEAN_SITES[0][0], 4) !== CLEAN_SITES[0][1]) {
    for (const [at, orig] of CLEAN_SITES) out.set(bookBytes(orig), at);
    page.fill(0, P_CLEAN_LIST, CLEAN_LIST_END);
  }
  const toy = sixToyHooks(page);
  if (toy && toy.every(([at, bytes]) => hex(out, at, 4) === hex(bytes, 0, 4))) {
    const arrows = sixToyHooks(page, TOY_ARROW_SITES);   // SIX_PL3 parts come out whenever they are there
    if (arrows?.every(([at, bytes]) => hex(out, at, 4) === hex(bytes, 0, 4))) for (const [at, original] of TOY_ARROW_SITES) out.set(bookBytes(original), at);
    for (const [at, orig] of TOY_SITES) out.set(bookBytes(orig), at);
    page.fill(0, TOY_ENTRIES, TOY_ENTRIES_END);
    page.fill(0, TOY_CODE, P_DNA);
    if (TOY_FIELD_BIT_SITES.every(([at]) => hex(out, at, 4) === hex(toyFieldBitHook(at), 0, 4))) {
      for (const [at, original] of TOY_FIELD_BIT_SITES) out.set(bookBytes(original), at);
      page.fill(0, TOY_FIELD_BIT, TOY_FIELD_BIT_END);
    }
  }
  w32(page, 32, (u32(page, 32) & ~(8 | CLEAN_FLAG)) | (info.scene ? SCENE_LAND : 0)); page.fill(0xFF, P_DNA, DNA_END);
}
/**
 * DNA per field on or off for a ROM that has six fields already (no Land ROM needed). Returns the ROM
 * unchanged when there is nothing to do or the ROM cannot take it.
 */
function sixDna(rom, blob, on) {
  const info = sixInfo(rom);
  if (info && info.version >= 7 && on && (info.dna || !KINDS[info.kind].dna)) return sixFieldsUpdate(sixFood(rom, blob), blob);
  if (info && info.food && !on) { const o = new Uint8Array(rom); foodStrip(o, KINDS[info.kind]); return o; }
  if (!info || info.version < 7 || !!info.dna === !!on) return rom;
  const K = KINDS[info.kind], out = new Uint8Array(rom);
  if (!on) {
    dnaStrip(out, K, info);
    if ((info.kind === 'gen3' || SIX_JADE_DNA) && info.fieldMenu &&
        hex(out, ADULT_FIELDS_AT, ADULT_FIELDS_NEW.length / 2) === ADULT_FIELDS_NEW) {
      out.set(bookBytes(ADULT_FIELDS_OLD), ADULT_FIELDS_AT);
    }
    return out;
  }
  if (SIX_JADE_DNA && info.food && K.food && K.dna) foodStrip(out, K);   // Jade: the food part alone makes room for the DNA part
  if (!SIX_DNA || !K.dna || !blob || u32(blob, P_DNA_FN) === 0 || !dnaCan(out, K)) return rom;
  dnaInstall(out, K, blob, info.fieldMenu);
  return sixFieldsUpdate(out, blob);
}
/** Can this ROM get DNA per field? */
function sixDnaCan(rom) { const i = sixInfo(rom), k = i ? i.kind : kindOf(rom); return SIX_DNA && !!k && !!KINDS[k].dna; }
/* rows of an original table with some rows replaced: table at XIP address, per row n values */
function rows(rom, addr, n, nrows, repl) {
  const o = addr - 0x10000000 + 0x11000, v = [];
  for (let r = 0; r < nrows; r++) for (let i = 0; i < n; i++) v.push(repl[r] ? repl[r][i] : u16(rom, o + 2 * (n * r + i)));
  return v;
}
/**
 * More fields: returns a new image. rom: Tropical/Glacier or Jade Forest image without the menu
 * (call feldStrip first). land: the user's Land, Water or Sky image (only for Tropical/Glacier).
 * blob: six.bin.
 */
function sixApply(rom, land, blob, opts = {}) {
  const planet = opts.planet !== false;
  let have = sixInfo(rom);
  let fieldMenu = opts.fieldMenu !== false;
  const wantGames = SIX_GAMES && opts.games !== false && kindOf(rom) === 'gen3';
  const wantDna = SIX_DNA && opts.dna !== false && !!(KINDS[have ? have.kind : kindOf(rom)] || {}).dna;
  const wantFood = SIX_FOOD && opts.dna !== false;

  if (sixStale(have) && have.version === SIX_VERSION && land && have.planet === planet &&
      have.fieldMenu === fieldMenu && have.games === wantGames) return sixMatchingResultUpdate(sixSceneUpdate(sixShopUpdate(sixLabGamesUpdate(sixHuntBgLand(sixWalkingUpdate(rom, land), land), blob)), blob), land);
  if (have && have.version >= SIX_VERSION && have.planet === planet && have.fieldMenu === fieldMenu && have.games === wantGames) {
    let upgraded = sixDna(rom, blob, wantDna);
    if (wantFood) upgraded = sixFood(upgraded, blob);
    if (land) upgraded = sixHuntBgLand(upgraded, land);
    upgraded = sixFieldsUpdate(sixHunt(upgraded), blob);
    return sixMatchingResultUpdate(sixSceneUpdate(sixShopUpdate(sixLabGamesUpdate(upgraded, blob)), blob), land);
  }
  if (have) rom = sixStrip(rom);
  const kind = kindOf(rom);
  if (kind && fieldMenu && !fmCan(rom, KINDS[kind])) fieldMenu = false;
  if (!kind || !sixCan(rom)) throw new Error('more fields need a Tropical, Glacier or Jade Forest ROM with the original firmware');
  if (!blob || blob.length > 0x1000 || u32(blob, 0) !== SIX_MAGIC || u32(blob, 4) !== SIX_VERSION) throw new Error('six fields program missing');
  const dnaOk = wantDna && dnaCan(rom, KINDS[kind]);
  for (let i = SIX_OFF; i < SIX_OFF + 0x1000; i++) if (rom[i] !== 0xFF) throw new Error('area 0x10F000 is in use');
  if (kind === 'jade') {
    const T = C.openRom(rom), ix = words(dpSplit(T.files[0])[4]);
    if (ix.length <= 781 || comp(dpSplit(T.files[0]), 773)[0] !== 0x1007) throw new Error('unexpected Jade Forest data');
    const J = JADE_SKY, alt = {
      bg: rows(rom, KINDS.jade.bg.table, 16, 3, { 1: J.bg }), child: J.child,
      teen: rows(rom, 0x1007DFC4, 4, 3, { 1: J.teen }), adult: rows(rom, 0x1007DFDC, 16, 3, { 1: J.adult }),
      speed: rows(rom, 0x1008BCE8, 3, 3, { 1: J.speed }), egg: rows(rom, 0x100820E8, 1, 3, { 1: J.egg }),
      wagon: rows(rom, 0x100820D0, 4, 3, { 1: J.wagon }), scene: rows(rom, 0x10081198, 5, 3, { 1: J.scene }),
      spec1: 0x0FE40FE2 };   // Land 4066, Sky 4068 (Yayacorntchi) in the Water slot
    // planet: Sky stages in the Water row (the field slot of Sky)
    alt.plTab = rows(rom, 0x1008CBD0, 11, 3, { 1: SKY_PLANET });
    alt.pl0 = rows(rom, 0x100811DA, 11, 1, {}); alt.pl1 = SKY_PLANET; alt.pl2 = rows(rom, 0x100811F0, 11, 1, {});
    for (const X of EXTRAS) if (X.on() && opts[X.name] !== false && extraCan(rom, 'jade', X)) { const v = X.tab(rom, 'jade'); if (v) alt[X.name] = v; }
    const outJ = install(new Uint8Array(rom), 'jade', blob, alt, [0, 0, 0], planet, fieldMenu);
    if (fieldMenu) outJ.set(bookBytes(ADULT_FIELDS_OLD), ADULT_FIELDS_AT);
    if (dnaOk) dnaInstall(outJ, KINDS.jade, blob, fieldMenu);
    else if (wantFood) return sixFood(outJ, blob);
    return SIX_JADE_DNA ? sixFieldsUpdate(outJ, blob) : outJ;
  }
  if (!sixSource(land)) throw new Error('the second ROM must be a Land, Water or Sky ROM');
  const trop = rom;
  const T = C.openRom(trop), L = C.openRom(land);
  const tt = dpSplit(T.files[0]), lt = dpSplit(L.files[0]);
  const lw = (off) => u16(land, off), lfw = (x) => 0x11000 + x - 0x10000000;
  // Land backgrounds: 3 fields x 10 composites (5 times of day x clear/rain), base before them
  const lbg = []; for (let i = 0; i < 30; i++) lbg.push(lw(lfw(LAND_BG) + 2 * i));
  const adult = []; for (let i = 0; i < 48; i++) adult.push(lw(lfw(LAND_ADULT) + 2 * i));
  const entries = T.entries.slice();
  const nspr0 = entries.length, ix = words(tt[4]), cw = words(tt[5]), ncomp0 = ix.length, nanim0 = words(tt[13]).length;
  const compNew = new Map(), sprNew = new Map();
  const fields = [0, 1, 2].map((fi) => {
    const row = lbg.slice(10 * fi, 10 * fi + 10), base = row[0] - 1;
    const clear = [base, row[0], row[2], row[4], row[6], row[8]], rain = [row[1], row[3], row[5], row[7], row[9]];
    const sprs = [], ext = [];
    for (const c of clear.concat(rain)) {
      const w = comp(lt, c);
      if (w[0] !== 0x1007 || w.length < 4) throw new Error('unexpected Land picture ' + c);
      if (!sprs.includes(w[3])) { sprs.push(w[3]); ext.push(!clear.includes(c)); }
    }
    return { row, base, sprs, ext };
  });
  const bList = [], bData = []; let bPos = 0;
  for (const fd of fields) {
    const group = fd.sprs.map((i) => { const m = mapCells(L.entries[i]); m.h.raw = L.entries[i]; return m; });
    const packed = packGroup(group, K_COLORS, fd.ext);
    fd.sprs.forEach((i, j) => {
      sprNew.set(i, entries.length);
      if (packed.outside[j]) bList.push({ id: entries.length, rel: packed.outside[j].map((x) => (x < 0 ? -1 : x + bPos)) });
      entries.push(packed[j]);
    });
    bData.push(packed.bdata); bPos += packed.bdata.length; const pad = (4 - bPos % 4) % 4; if (pad) { bData.push(new Uint8Array(pad)); bPos += pad; }
  }
  const bHead = 8 + bList.length * 260;
  if (B_OFF + bHead + bPos > B_END) throw new Error('rain pictures too big');
  const addComp = (c) => {
    if (compNew.has(c)) return compNew.get(c);
    const w = comp(lt, c).slice(); w[3] = sprNew.get(w[3]);
    const id = ix.length; ix.push(cw.length); cw.push(...w); if (cw.length & 1) cw.push(0);
    compNew.set(c, id); return id;
  };
  const tBg = [];
  for (const fd of fields) {
    const half = [addComp(fd.base)];
    for (let s = 0; s < 5; s++) { const c = addComp(fd.row[2 * s]), r = addComp(fd.row[2 * s + 1]); half.push(c, r, r); }
    tBg.push(...half, ...half);
  }
  if (cw.length > 0xFFFF) throw new Error('composite table full');
  tt[4] = toBytes(ix); tt[5] = toBytes(cw);
  // scenes: travel backgrounds, field eggs, scene animations, wagon
  const imp = importer({ tabs: lt, entries: L.entries }, { tabs: tt, entries: T.entries }, entries);
  const speed = []; for (let i = 0; i < 9; i++) speed.push(imp.anim(lw(lfw(LAND_SPEED) + 2 * i)));
  const firstPic = (a, d = 0) => {
    for (const o of parseScript(scripts(lt).get(a))) {
      if (o.mask & 0x80 && o.p.length && o.op === 1) return o.p[0];
      if (o.mask & 0x80 && o.p.length && o.op === 16 && d < 4) { const r = firstPic(o.p[0], d + 1); if (r >= 0) return r; }
    }
    return -1;
  };
  const egg = [0, 1, 2].map((fi) => imp.anim(LAND_EGG + fi));
  const eggPic = [0, 1, 2].map((fi) => { const p = firstPic(LAND_EGG + fi); if (p < 0) throw new Error('unexpected Land picture ' + (LAND_EGG + fi)); return imp.sprite(p); });
  const scene = [], wagon = [], tw = rows(trop, 0x10095778, 4, 3, {});
  for (let fi = 0; fi < 3; fi++) {
    LAND_SCENE.forEach((c, k) => scene.push(k > 0 ? imp.sprite(c + fi) : imp.anim(c + fi)));
    wagon.push(imp.anim(LAND_WAGON[0] + fi), imp.anim(LAND_WAGON[1] + fi), tw[4 * fi + 2], tw[4 * fi + 3]);
  }
  const huntBg = SIX_HUNTBG ? landHuntBg(land, imp) : null;
  imp.done();
  // lab games per start field: Land pictures go in with the rest, the site list after the rain cells
  let games = null;
  const gBase = (B_OFF + bHead + bPos + 0xFFF) & ~0xFFF;
  if (SIX_GAMES && opts.games !== false) {
    const X = translator({ tabs: lt, entries: L.entries }, tt, entries);
    games = gamesBuild(trop, X, gBase);
    X.done();
    if (gBase + games.bytes.length > B_END) throw new Error('rain pictures too big');
  }
  for (const [a, n] of TROP_MAPS) for (let i = a; i < a + n; i++) entries[i] = reduceOne(entries[i], K_COLORS);
  const out = C.buildRom({ rom: trop, entries, files: [null, null, T.files[2]], limit: T.limit, assetEnd: T.assetEnd }, new Map(), dpJoin(tt)).rom;
  const alt = { bg: tBg, child: [2002, 2003, 2004], teen: Array.from({ length: 12 }, (_, i) => 3005 + i), adult, speed, egg, eggPic, scene, wagon,
    spec1: 0x0FE30FE2, spec2: 0x0FE40FE4 };   // specials Chodracotchi 4066, Mermarintchi 4067, Yayacorntchi 4068
  // planet stages of Land, Water, Sky (from the Land ROM, the same in all three)
  alt.plTab = []; for (let i = 0; i < 33; i++) alt.plTab.push(lw(lfw(LAND_PLANET) + 2 * i));
  if (alt.plTab[0] !== 2 || alt.plTab[11] !== 2 || alt.plTab[22] !== 2) throw new Error('unexpected Land planet table');
  alt.pl0 = alt.plTab.slice(0, 11); alt.pl1 = alt.plTab.slice(11, 22); alt.pl2 = alt.plTab.slice(22, 33);
  for (const X of EXTRAS) if (X.on() && opts[X.name] !== false && extraCan(trop, 'gen3', X)) { const v = X.tab(trop, 'gen3', { huntBg }); if (v) alt[X.name] = v; }
  install(out, 'gen3', blob, alt, [nspr0, ncomp0, nanim0], planet, fieldMenu, games);
  if (dnaOk) dnaInstall(out, KINDS.gen3, blob, fieldMenu);
  else if (fieldMenu) out.set(bookBytes(ADULT_FIELDS_OLD), ADULT_FIELDS_AT);
  // region B: rain cells
  for (let i = B_OFF; i < B_END; i++) if (trop[i] !== 0xFF) throw new Error('area 0xF00000 is in use');
  const bh = new Uint8Array(bHead); w32(bh, 0, B_MAGIC); w32(bh, 4, bList.length);
  bList.forEach((x, k) => { const o = 8 + k * 260; w32(bh, o, x.id); x.rel.forEach((r, t) => w32(bh, o + 4 + 4 * t, r < 0 ? 0xFFFFFFFF : r)); });
  out.set(bh, B_OFF); out.set(concat(bData), B_OFF + bHead);
  if (games) out.set(games.bytes, gBase);
  if (!SIX_PL2) return sixFix(sixShopUpdate(sixFieldsUpdate(out, blob)));
  const upgraded = sixSceneUpdate(sixShopUpdate(sixLabGamesUpdate(sixFieldsUpdate(out, blob), blob)), blob);
  return sixFix(sixMatchingResultUpdate(upgraded, land));
}
/** Fix the walking picture indices without rebuilding the other six-field imports. */
function sixWalkingUpdate(rom, land) {
  const info = sixInfo(rom);
  if (!sixStale(info)) return rom;
  if (info.version !== SIX_VERSION || !sixSource(land)) throw new Error('the WALKING update needs a Land, Water or Sky ROM');
  const [site, , originalTable] = KINDS.gen3.sites.find(x => x[3] === 'scene');
  const ret = (XIP(0x11000 + site) + 4) | 1;
  let table = 0;
  for (let at = SIX_OFF + T_SITES; at + 12 <= SIX_OFF + T_MORE && u32(rom, at); at += 12) {
    if (u32(rom, at) === ret && u32(rom, at + 4) === originalTable)
      table = SIX_OFF + u32(rom, at + 8) - SIX_XIP;
  }
  if (table < SIX_OFF + T_MORE || table + 30 > SIX_OFF + 0x800)
    throw new Error('six-field scene table is damaged');
  const dst = C.openRom(rom), src = C.openRom(land), entries = dst.entries.slice();
  const imp = importer({ tabs: dpSplit(src.files[0]), entries: src.entries },
    { tabs: dpSplit(dst.files[0]), entries: dst.entries }, entries);
  const out = new Uint8Array(rom);
  for (let field = 0; field < 3; field++) for (let col = 1; col < 5; col++)
    w16(out, table + 2 * (5 * field + col), imp.sprite(LAND_SCENE[col] + field));
  // The imported sprites are appended so existing characters and scripts keep their indices.
  const built = C.buildRom({ ...dst, rom: out, entries }, new Map()).rom;
  w32(built, SIX_OFF + 32, u32(built, SIX_OFF + 32) | SCENE_LAND);
  return sixFix(built);
}
/** Points the rain pictures at their cells in region B again (call after every archive rebuild). */
function sixFix(rom) {
  if (!sixInfo(rom) || u32(rom, B_OFF) !== B_MAGIC) return rom;
  const out = new Uint8Array(rom), n = u32(out, B_OFF + 4), data = B_OFF + 8 + n * 260;
  const pack = 0x111000 + u32(out, 0x111000 + 16 + 16 + 4);
  for (let k = 0; k < n; k++) {
    const o = B_OFF + 8 + k * 260, id = u32(out, o), h = pack + u32(out, pack + 4 * id), pix = h + u16(out, h + 20);
    for (let t = 0; t < 64; t++) { const r = u32(out, o + 4 + 4 * t); if (r !== 0xFFFFFFFF) w32(out, pix + 8 * t, data + r - pix); }
  }
  w32(out, 0x111004, C.arc2Checksum(out, 0x111000, u32(out, 0x111008)));   // archive checksum
  return out;
}

const SIX_B64 = '__SIX_B64__';
function embedded() { return SIX_B64.startsWith('__') ? null : b64(SIX_B64); }

/* The native three-row Tama File selector can browse multiple banks without changing
 * the number of scene objects. Only install where the three extra fields and
 * their character data can be verified. Flash offsets are for Tropical/Glacier.
 */
const BOOK_B64 = '__BOOK_B64__', BOOK_AT = 0x300, BOOK_MAGIC = 0x36304b42;
const BOOK_VERSION = 3;
const BOOK_NEON_COUNTS = [24, 38, 24];
const BOOK_NEON_NAMES = ['COSMIC PLANET', 'NEW TAMAGOTCHI PLANET', 'TAMAGOTCHI PLANET'];
const BOOK_LAND_SPRITES = [144, 183, 145, 184, 146, 185];
const BOOK_SITES = [
  [0x166d4, '80b586b0', 'jump', 0],
  [0x16630, '80b586b0', 'jump', 1],
  [0x1680c, '80b586b0', 'jump', 2],
  [0x16778, '80b586b0', 'jump', 3],
  [0x292d8, '84b0adf80c00', 'jump', 4],
  [0x6fee4, 'a4f776fd', 'call', 5],
  [0x6e18a, '01f23621', 'call', 6],
  [0x90bcc, '45f25652c5f2555280fb023202ebd27202eb4202801a', 'call', 7],
  [0x90c08, '42f6b850c1f20900', 'r0', 8],
  [0x90ca6, '42f6b850c1f20900', 'r0', 8],
  [0x6e33c, '0068806a', 'call', 9],
  [0x6e340, 'd0f82801', 'to', 0x6e396],
  [0x90bf4, 'a4f794f9', 'call', 10],
  [0x90c92, 'a4f745f9', 'call', 10],
  [0x6d3ba, '43f2aa41c1f20901', 'r1', 11],
  [0x6d4e2, 'd0f8cc04', 'call', 12],
  [0x6d4e6, '0f9040b1', 'to', 0x6d56a],
  [0x90c72, '0220', 'hex', '0520'], // wrap backward to field 5
  [0x6e1d4, '2020', 'hex', '82e0'], // bank-aware refresh replaces the native scan
  [0x70160, '06d0', 'hex', '06e0'], // all six areas can now show their special character
  [0x16b88, '40f2ec40', 'hex', '40f2f040'], // allocate a pointer for the page arrow
];
const LEGACY_BOOKS = {
  gen1: { code: '__BOOK_GEN1_B64__', fields: [1, 2, 3], sites: [
    [0x155e4, '80b584b0', 'jump', 0],
    [0x15570, '80b584b0', 'jump', 1],
    [0x156f4, '80b584b0', 'jump', 2],
    [0x15658, '80b584b0', 'jump', 3],
    [0x628f6, '01f22321', 'call', 6],
    [0x7e4a8, '45f25652c5f2555280fb023202ebd27202eb4202801a', 'call', 7],
    [0x7e4e4, '4af2bc70c1f20700', 'r0', 8],
    [0x7e582, '4af2bc70c1f20700', 'r0', 8],
    [0x62aa2, '0068806a', 'call', 9],
    [0x62aa6, 'd0f82801', 'to', 0x62afc],
    [0x7e4d0, 'b1f72aff', 'call', 10],
    [0x7e56e, 'b1f7dbfe', 'call', 10],
    [0x61a9e, '4af29c21c1f20701', 'r1', 11],
    [0x61c4a, 'd0f8ec02', 'call', 12],
    [0x61c4e, '0f9040b1', 'to', 0x61cd2],
    [0x7e54e, '0220', 'hex', '0520'],
    [0x62940, '1320', 'hex', '7fe0'],
    [0x64876, '06d0', 'hex', '06e0'],
    [0x15a78, '4ff44370', 'movw', 0x310],
    [0x645c8, '13201190', 'jump', 14],
  ] },
  jade: { code: '__BOOK_JADE_B64__', fields: [1, 2, 4], sites: [
    [0x156d0, '80b586b0', 'jump', 0],
    [0x1562c, '80b586b0', 'jump', 1],
    [0x15808, '80b586b0', 'jump', 2],
    [0x15774, '80b586b0', 'jump', 3],
    [0x65bc2, '01f22521', 'call', 6],
    [0x82374, '45f25652c5f2555280fb023202ebd27202eb4202801a', 'call', 7],
    [0x823b0, '4ff65810c1f20700', 'r0', 8],
    [0x8244e, '4ff65810c1f20700', 'r0', 8],
    [0x65d74, '0068806a', 'call', 9],
    [0x65d78, 'd0f82801', 'to', 0x65dce],
    [0x8239c, 'aff766f9', 'call', 10],
    [0x8243a, 'aff717f9', 'call', 10],
    [0x64df2, '4ff63071c1f20701', 'r1', 11],
    [0x64f1a, 'd0f87c03', 'call', 12],
    [0x64f1e, '0f9040b1', 'to', 0x64fa2],
    [0x8241a, '0220', 'hex', '0520'],
    [0x65c0c, '1820', 'hex', '82e0'],
    [0x67b98, '06d0', 'hex', '06e0'],
    [0x15b84, '4ff46770', 'movw', 0x3a0],
    [0x678e4, '18201190', 'jump', 14],
  ] },
};
const LEGACY_BOOK_VERSION = 4;
/* 1.7.7 BOOK_JADE_SKY (from ParaLab 0.2.64): Jade Forest with Sky gets a Sky page in its Tama File (book-jade.bin version 5,
 * the backward wrap goes through the helper, its count of regions). */
const BOOK_JADE_SKY = true, JADE_BOOK_VERSION = 5;
function legacyBookSites(legacy, version) {
  return version !== JADE_BOOK_VERSION ? legacy.sites : legacy.sites.map((site) => site[0] === 0x8241A ? [site[0], '0220adf82e00', 'call', 19] : site);
}
function legacyBookKind(rom) {
  const id = C.editionIdOf(rom);
  if (id >= 1 && id <= 3) return 'gen1';
  if (id === 4) return 'jade';
  return null;
}
const bookBytes = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
function bookSites(version) {
  if (version === 1) return BOOK_SITES.slice(0, -1);
  if (version === 2) return BOOK_SITES;
  return BOOK_SITES.map((site) => site[0] === 0x90c72 ? [site[0], site[1], 'hex', '0820'] : site)
    .concat([[0x6feac, '20201190', 'jump', 14]]);
}

function bookReplacement(page, at, site) {
  const [off, orig, type, key] = site;
  if (type === 'hex') return bookBytes(key);
  if (type === 'movw') return movEnc(0, key);
  if (type === 'to') return branch(XIP(off), XIP(key), false);
  const target = XIP(at) + u32(page, 8 + 4 * key);
  if (type === 'r0' || type === 'r1') return movPairBytes(type === 'r0' ? 0 : 1, target);
  const bytes = new Uint8Array(orig.length / 2);
  bytes.set(branch(XIP(off), target, type === 'call'));
  for (let i = 4; i < bytes.length; i += 2) w16(bytes, i, 0xbf00);
  return bytes;
}

function bookPlanetNames(english) {
  const n = u16(english, 0), first = u16(english, 2);
  if (first !== n + 2 || u16(english, 2 * (n + 1)) * 2 !== english.length) return [];
  const glyphs = BOOK_NEON_NAMES.map((name) => Array.from(name, (letter) => C.TXT_ENC[letter]));
  const matches = (id, codes) => {
    const at = 2 * u16(english, 2 * (id + 1)), end = 2 * u16(english, 2 * (id + 2));
    return at >= first * 2 && end === at + 2 * (codes.length + 1) && u16(english, end - 2) === 0 &&
      codes.every((code, k) => u16(english, at + 2 * k) === code);
  };
  for (let id = 0; id + glyphs.length <= n; id++) {
    if (glyphs.every((codes, k) => matches(id + k, codes))) return glyphs.map((_, k) => id + k);
  }
  return [];
}

function bookCharacters(rom) {
  const info = sixInfo(rom);
  const nt = root.ParamixNeonTransplant || null;
  if (kindOf(rom) !== 'gen3') return null;
  if (info) {
    if (info.kind !== 'gen3' || info.version !== SIX_VERSION || info.flagOff !== FLAG_OFF ||
        u32(rom, B_OFF) !== B_MAGIC || u32(rom, B_OFF + 4) !== 9) return null;
    const pack = C.ASSET_BASE + u32(rom, C.ASSET_BASE + 36), data = B_OFF + 8 + 9 * 260;
    const sprites = new Set();
    for (let k = 0; k < 9; k++) {
      const off = B_OFF + 8 + k * 260, id = u32(rom, off);
      if (id < info.sprites || id > 4096 || sprites.has(id) || pack + id * 4 + 4 > rom.length) return null;
      sprites.add(id);
      const h = pack + u32(rom, pack + 4 * id), pix = h + u16(rom, h + 20);
      if (h < pack || pix < h || pix + 64 * 8 > B_OFF) return null;
      for (let t = 0; t < 64; t++) {
        const rel = u32(rom, off + 4 + 4 * t);
        const size = u32(rom, pix + t * 8 + 4);
        if (rel !== 0xffffffff && (!size || size > B_END - data - rel)) return null;
      }
    }
  } else if (!nt?.installed(rom)) return null;
  const chars = C.charTable(C.arc2Files(rom, C.ASSET_BASE)[0]);
  const added = [];
  for (let field = 1; field <= 6; field++) {
    const ids = chars.filter((c) => c.field === field && c.stage >= 3 && c.stage <= 5).map((c) => c.id).sort((a, b) => a - b);
    if (ids.length !== 22 || new Set(ids).size !== 22) return null;
    if (field <= 3) added.push(...ids);
    else {
      const ordinal = field === 4 ? 2 : field - 5, record = 0xaed4c + ordinal * 8;
      const list = u32(rom, record) - XIP(0);
      if (list < 0x11000 || list + 44 > 0x111000 || u32(rom, record + 4) !== ids.length ||
          ids.some((id, i) => u16(rom, list + 2 * i) !== id)) return null;
    }
  }
  if (new Set(added).size !== 66) return null;
  const data = neonBookCharacters(rom, chars);
  const landSprites = info ? BOOK_LAND_SPRITES : [];
  if (!data) return info && !chars.some(c => c.field >= 7 && c.field <= 9) ? { ids: added, names: [], landSprites } : null;
  const ids = added.concat(data.ids);
  const neonSprites = nt?.profileSprites?.(rom) ?? [];
  return new Set(ids).size === ids.length ? { ids, names: data.names, landSprites, neonSprites } : null;
}

function neonBookCharacters(rom, chars) {
  const neon = BOOK_NEON_COUNTS.map((_, k) => chars.filter((c) =>
    c.id > 1000 && c.id < 9000 && c.field === 7 + k && c.stage >= 3 && c.stage <= 5)
    .map((c) => c.id).sort((a, b) => a - b));
  if (neon.some((ids, k) => ids.length !== BOOK_NEON_COUNTS[k])) return null;
  const ids = neon.flat();
  if (new Set(ids).size !== ids.length) return null;
  const texts = C.arc2Files(rom, C.ASSET_BASE)[2];
  const english = C.arc2Files(texts, 0)[1];
  const manifest = 0x107FE0, packed = u32(rom, manifest + 4);
  const first = (packed & 0xFFFF) + 86;
  const localized = u32(rom, manifest) === 0x314E5A4E && packed >>> 16 === 86 &&
    u32(rom, manifest + 8) === (~packed >>> 0) && u32(rom, manifest + 16) === 0x31465A4E &&
    first + 3 <= u16(english, 0);
  const names = localized ? [first, first + 1, first + 2] : bookPlanetNames(english);
  return names.length ? { ids, names } : null;
}

function legacyBookCharacters(rom, profile) {
  const nt = root.ParamixNeonTransplant || null;
  const imported = !!nt?.installed(rom), sky = BOOK_JADE_SKY && profile === LEGACY_BOOKS.jade && sixInfo(rom)?.kind === 'jade';
  if (!imported && !sky) return null;
  const chars = C.charTable(C.arc2Files(rom, C.ASSET_BASE)[0]);
  const rosters = profile.fields.concat(sky ? [3] : []).map(field =>
    chars.filter(c => c.field === field && c.stage >= 3 && c.stage <= 5 && c.id < 9000)
      .map(c => c.id).sort((a, b) => a - b));
  if (rosters.some(ids => ids.length !== 22 || new Set(ids).size !== 22)) return null;
  const neon = imported ? neonBookCharacters(rom, chars) : { ids: [], names: [] };
  return neon && { ...neon, rosters: rosters.slice(0, 3).flat(), sky: sky ? rosters[3] : [] };
}

/* Paramix: the stub page also holds the LOOK block (and in a start device the launch records): the Tama File helper
 * takes the first free place from BOOK_AT on (16-byte steps), it runs from anywhere. */
function bookFree(rom, stubOff, len) {
  for (let at = stubOff + BOOK_AT; at + len <= stubOff + 0x1000; at += 16) if (rom.subarray(at, at + len).every((b) => b === 255)) return at;
  return -1;
}
function bookFind(rom, stubOff) {
  for (let at = stubOff + BOOK_AT; at + 8 <= stubOff + 0x1000; at += 16) if (u32(rom, at) === BOOK_MAGIC) return at;
  return -1;
}
function sixBookApply(rom, stubOff) {
  const kind = legacyBookKind(rom), legacy = LEGACY_BOOKS[kind];
  let at;
  let data;
  try { data = legacy ? legacyBookCharacters(rom, legacy) : bookCharacters(rom); } catch (_) { return false; }
  if (!data) return false;
  const { ids, names, rosters, sky = [], landSprites = [], neonSprites = [] } = data;
  const version = BOOK_JADE_SKY && kind === 'jade' ? JADE_BOOK_VERSION : legacy ? LEGACY_BOOK_VERSION : names.length ? BOOK_VERSION : 2;
  const sites = legacy ? legacyBookSites(legacy, version) : bookSites(version);
  if (sites.some(([off, orig]) => hex(rom, off, orig.length / 2) !== orig)) return false;
  const code = legacy ? legacy.code : BOOK_B64;
  const file = legacy ? 'book-' + kind : 'book';
  const page = code.startsWith('__')
    ? (typeof require === 'undefined' ? null : require('node:fs').readFileSync(__dirname + '/../six/' + file + '.bin'))
    : b64(code);
  if (!page) return false;
  const idsAt = u32(page, 60), countAt = u32(page, 68), namesAt = u32(page, 72);
  const spritesAt = u32(page, 8 + 4 * 11);
  const rostersAt = legacy ? u32(page, 76) : 0;
  const skyAt = version === JADE_BOOK_VERSION ? u32(page, 80) : 0;
  if (u32(page, 0) !== BOOK_MAGIC || u32(page, 4) !== (legacy ? version : BOOK_VERSION) ||
      idsAt + 2 * ids.length > page.length || countAt >= page.length ||
      namesAt + 2 * names.length > page.length || (!legacy && spritesAt + 36 > page.length) ||
      (legacy && rostersAt + 2 * rosters.length > page.length) ||
      (sky.length && skyAt + 2 * sky.length > page.length) ||
      (at = bookFree(rom, stubOff, page.length)) < 0) return false;
  w32(page, 4, version);
  page[countAt] = legacy ? (BOOK_JADE_SKY ? 3 + (names.length ? 3 : 0) + (sky.length ? 1 : 0) : 6) : names.length ? 9 : 6;
  if (rosters) rosters.forEach((id, i) => w16(page, rostersAt + 2 * i, id));
  if (sky.length) {
    sky.forEach((id, i) => w16(page, skyAt + 2 * i, id));
    const skySprites = spritesAt + 4 * (page[countAt] - 1);
    w16(page, skySprites, 142); w16(page, skySprites + 2, 181);
  }
  ids.forEach((id, i) => w16(page, idsAt + 2 * i, id));
  names.forEach((id, i) => w16(page, namesAt + 2 * i, id));
  landSprites.forEach((id, i) => w16(page, spritesAt + 12 + 2 * i, id));
  neonSprites.forEach((id, i) => w16(page, spritesAt + 24 + 2 * i, id));
  rom.set(page, at);
  sites.forEach((site) => rom.set(bookReplacement(page, at, site), site[0]));
  return true;
}

function sixBookStrip(rom, stubOff) {
  const at = bookFind(rom, stubOff);
  if (at < 0) return;
  const page = rom.subarray(at, stubOff + 0x1000);
  const version = u32(page, 4);
  const legacy = version === LEGACY_BOOK_VERSION || version === JADE_BOOK_VERSION ? LEGACY_BOOKS[legacyBookKind(rom)] : null;
  const sites = legacy ? legacyBookSites(legacy, version) : bookSites(version);
  if (version === JADE_BOOK_VERSION && legacy !== LEGACY_BOOKS.jade) throw new Error('the native Tama File patch has changed');
  if ((!legacy && (version < 1 || version > BOOK_VERSION)) || sites.some((site) => {
    const b = bookReplacement(page, at, site);
    return hex(rom, site[0], b.length) !== hex(b, 0, b.length);
  })) throw new Error('the native Tama File patch has changed');
  sites.forEach(([off, orig]) => rom.set(bookBytes(orig), off));
}

root.ParamixSix = { SIX_PL2, SIX_PL3, sixMatchingActorNeeded, sixSceneUpdate, sixSceneUpdateNeeded, sixMatchingResultNeeded, sixMatchingResultUpdate, BOOK_JADE_SKY, sixHuntBgNeeded, sixHuntBgLand, HUNTBG: SIX_HUNTBG, sixStale, sixWalkingUpdate, VERSION: SIX_VERSION, DNA: SIX_DNA, HUNT: SIX_HUNT, sixHunt, sixLabGamesUpdate, sixLabGamesUpdateNeeded, sixFieldsUpdate, sixFieldsUpdateNeeded, sixShopUpdate, sixShopUpdateNeeded, sixDna, sixDnaCan, sixApply, sixStrip, sixFix, sixCan, sixSource, sixInfo, sixNeedsSource, sixBookApply, sixBookStrip, kindOf, embedded, FLAG_OFF, SIX_OFF, packGroup, reduceOne, mapCells };
if (typeof module !== 'undefined') module.exports = root.ParamixSix;
})(typeof window !== 'undefined' ? window : globalThis);
