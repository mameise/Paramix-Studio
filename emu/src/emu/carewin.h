/* 1.7.7 CARE_WIN: AUTO CARE on a schedule. Mode 0 off, 1 on (always), 2 on chosen days between a start and an
 * end hour (local time of the Paradise: base found at the start plus its seconds counter 0x45000304).
 * Days: first and last day of a range (byte: first << 4 | last, 0 = Monday .. 6 = Sunday); a last day before the
 * first runs over the weekend (Fri-Mon). The list menus step through presets (Mon-Fri, Sat-Sun, Mon-Sun, Mon-Sat,
 * single days), TamaEmu and T18Emu take the range as two digits (1 = Monday .. 7 = Sunday).
 * Hours: start 0..23, end 1..24; an end before the start runs over midnight and counts for the day it started.
 * Without a known time the window counts as open (the Tama is not left alone). Values out of range (an older
 * settings block has 0xFF there) read as Mon-Fri 7:00 to 17:00. Header only, shared by all emulators. */
#ifndef CAREWIN_H
#define CAREWIN_H
#include <stdint.h>
#define CW_NPRE 11u
static const uint8_t CW_PRE[CW_NPRE] = { 0x04u, 0x56u, 0x06u, 0x05u, 0x00u, 0x11u, 0x22u, 0x33u, 0x44u, 0x55u, 0x66u };
static const char CW_DAY2[2][15] = { "MODIMIDOFRSASO", "MOTUWETHFRSASU" };
static inline uint32_t cw_days(uint8_t d) { return (d >> 4) <= 6u && (d & 15u) <= 6u ? d : 0x04u; }
static inline uint32_t cw_from(uint8_t h) { return h < 24u ? h : 7u; }
static inline uint32_t cw_to(uint8_t h) { return h >= 1u && h <= 24u ? h : 17u; }
/* next value when the setting is changed (B) */
static inline uint8_t cw_days_next(uint8_t d)
{
  uint32_t s = cw_days(d);
  for (uint32_t i = 0; i < CW_NPRE; i++) if (CW_PRE[i] == s) return CW_PRE[(i + 1u) % CW_NPRE];
  return CW_PRE[0];
}
static inline uint8_t cw_from_next(uint8_t h) { return (uint8_t)((cw_from(h) + 1u) % 24u); }
static inline uint8_t cw_to_next(uint8_t h) { return (uint8_t)(cw_to(h) % 24u + 1u); }
/* "MO-FR" or "SA" (o: 6 bytes), en: English */
static inline void cw_dname(char *o, uint8_t d, int en)
{
  uint32_t s = cw_days(d), f = s >> 4, l = s & 15u; const char *n = CW_DAY2[en ? 1 : 0];
  o[0] = n[2 * f]; o[1] = n[2 * f + 1]; if (f == l) { o[2] = 0; return; }
  o[2] = '-'; o[3] = n[2 * l]; o[4] = n[2 * l + 1]; o[5] = 0;
}
/* "07:00" (o: 6 bytes) */
static inline void cw_hh(char *o, uint32_t h) { o[0] = (char)('0' + h / 10u); o[1] = (char)('0' + h % 10u); o[2] = ':'; o[3] = '0'; o[4] = '0'; o[5] = 0; }
/* t: local time in seconds since 1970 (0 = unknown). Is the window open now? */
static inline int cw_open(uint32_t t, uint8_t days, uint8_t from, uint8_t to)
{
  if (!t) return 1;
  uint32_t d = t / 86400u, h = (t % 86400u) / 3600u, dow = (d + 3u) % 7u;   /* 1970-01-01 was a Thursday */
  uint32_t f = cw_from(from), e = cw_to(to), s = cw_days(days), a = s >> 4, b = s & 15u, in;
  if (f < e) in = h >= f && h < e;
  else if (h >= f) in = 1;
  else if (h < e) { in = 1; dow = (dow + 6u) % 7u; }   /* after midnight: the day it started */
  else in = 0;
  return in && (a <= b ? dow >= a && dow <= b : dow >= a || dow <= b);
}
/* AUTO CARE active now? mode as above */
static inline int cw_active(uint8_t mode, uint32_t t, uint8_t days, uint8_t from, uint8_t to)
{
  return mode == 1u || (mode == 2u && cw_open(t, days, from, to));
}
#endif
