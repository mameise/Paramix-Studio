/* V1Emu: the first Tamagotchis and the Digital Monster (Epson E0C6S46/E0C6S48, 4-bit) on the
 * Tamagotchi Paradise. Core: TamaLIB by Jean-Christophe Rona (GPL v2 or later), see ../core.
 * Started from the Paramix menu like the other further programs.
 * Keys: A, B, C as on the toy; wheel short = tap (vibration sensor of the Angel); wheel long = save
 * and back; wheel within 3 s after a resumed start = start over (asks first).
 * The screen: 32x16 dots four times enlarged, the eight icons above and below.
 * Author: mameise */
#include "../../../emu/src/emu/hw.h"
#include "../../../emu/src/emu/exitkey.h"
#ifdef CLK_ECO
#include "../../../emu/src/emu/eco.h"
#endif
#include "../../../emu/src/emu/flash.h"
#include "../core/tamalib.h"
#include "../core/hal.h"
#include "../core/cpu.h"
#define PARA_ATTR
#include "../../../emu/src/emu/paraclock.h"
#ifdef PARA_BACK
#include "../../../emu/src/emu/paraback.h"
#endif

int hw_ask_reset(int en);
typedef int s32;

/* Settings block, filled in by the Studio (magic "PMX1"), at 0x140 in the program.
 * save_off: session (4 KB), then the settings of the device (4 KB). icons: the eight LCD icons of this toy
 * (16x16, bit 15 left), used when icons_ok is 1 (the Studio has a set for this ROM), else our own pictograms. */
typedef struct { u32 magic, version, rom_off, rom_len, save_off, flags; char name[16]; u32 icons_ok; u16 icons[8][16]; } V1Cfg;
#define V1_MAGIC 0x31584D50u   /* "PMX1" */
__attribute__((section(".pmxcfg"), used))
volatile const V1Cfg g_cfg = { V1_MAGIC, 1, 0, 0, 0, 0, {0}, 0, {{0}} };

#define SESSION (g_cfg.save_off)
#define SETTINGS (g_cfg.save_off + 0x1000u)
#include "font.h"
#ifdef V1_LINK
#include "../../../emu/src/emu/plink.h"
/* 1.6.9: Digimon battles between two Paradise. The toy's contact (P20, cpu.c) as edges with the toy's own time
 * ('D' frames: level, time in us). The other side plays them back at that time plus an offset, set at the first
 * edge of a burst (30 ms quiet before) to "now plus LK_LEAD": the lengths of the pulses stay exact, the
 * transport only shifts them. */
#define LK_LEAD 20000u
static struct { u32 t; u8 low; } g_lq[64];
static u8 g_lqh, g_lqt, g_rlow, g_have;
static s32 g_off; static u32 g_last_rt;
void v1_link_out(int low, u32_t t)
{
  u8 d[5] = { (u8)low, (u8)t, (u8)(t >> 8), (u8)(t >> 16), (u8)(t >> 24) };
  plink_send('D', d, 5);
}
int v1_link_in(u32_t t)
{
  while (g_lqh != g_lqt) {
    u32 rt = g_lq[g_lqh & 63u].t;
    if (!g_have || ((s32)(rt - g_last_rt) > 30000 && g_have != 2)) { g_off = (s32)(t - rt) + (s32)LK_LEAD; g_have = 2; }
    if ((s32)(t - (rt + (u32)g_off)) < 0) break;
    g_rlow = g_lq[g_lqh & 63u].low; g_last_rt = rt; g_lqh++; g_have = 1;
  }
  return g_rlow;
}
static void lk_got(u8 ty, const u8 *d, int n)
{
  if (ty != 'D' || n != 5) return;
  if ((u8)(g_lqt - g_lqh) >= 64u) g_lqh++;                        /* full: the oldest goes */
  g_lq[g_lqt & 63u].low = d[0];
  g_lq[g_lqt & 63u].t = (u32)d[1] | (u32)d[2] << 8 | (u32)d[3] << 16 | (u32)d[4] << 24;
  g_lqt++;
}
#endif
#define ST_MAGIC 0x54533156u   /* "V1ST" */

/* ---- time: SysTick 1 ms ---- */
static volatile u32 g_ms;
#define SYST_CSR REG(0xE000E010u)
#define SYST_RVR REG(0xE000E014u)
#define SYST_CVR REG(0xE000E018u)
#define CORE_HZ 96000000u
__attribute__((used)) void systick_c(void) { g_ms++; }
__attribute__((naked)) void SysTick_Handler(void) { __asm__ volatile("b systick_c\n"); }
#ifdef V1_PW
/* ---- test24: power saving with the screen dark (as V3Emu, V3_PW) ----
 * Screen dark, no key, tone, menu or link traffic: the chip runs from its internal 12 MHz RC with PLL and crystal off
 * and goes to deep sleep once the emulation has caught up; the RTC (1 s) or a key wakes it, the ms tick continues from
 * the RTC. The toy's time is then run in one go (it sleeps most of the time), never dropped: its clock stays right. */
#define OSC_CTRL REG(0x45000000u)
#define OSC_STAT REG(0x45000008u)
#define SYS_CLKCFG REG(0x4500000Cu)
#define SYS_AHBCP REG(0x45000010u)
#define ISO_CTRL REG(0x45000200u)
#define PMU_CTRL REG(0x45000300u)
#define GP0(o) REG(0x40018000u + (o))
#define NVIC_ISER0 REG(0xE000E100u)
#define NVIC_ICER0 REG(0xE000E180u)
#define NVIC_ICPR0 REG(0xE000E280u)
#define PW_KEYS 0xF00u                     /* P0.8 wheel, P0.9 A, P0.10 C, P0.11 B */
#define PW_IRQS ((1u << 2) | (1u << 26))   /* RTC, GPIO0 */
static int g_pw_low;
static u32 g_pw_rtc, g_pw_rtcms;
static volatile u8 g_pw_rtcw;
static u8 g_pw_kw;
__attribute__((used, noinline)) void pw_rtc_irq(void) { PMU_CTRL = (PMU_CTRL & ~0x47u) | 0x10u; g_pw_rtcw = 1; }
__attribute__((used, noinline)) void pw_gpio_irq(void) { GP0(0x20) = PW_KEYS; }
__attribute__((noinline, minsize)) static void pw_full(void)
{
  if (!g_pw_low) return;
  OSC_CTRL |= 1u << 4;
  for (u32 t = 0; !(OSC_STAT & (1u << 4)) && t < 2000000u; t++) {}
  OSC_CTRL |= 1u << 15;
  for (u32 t = 0; !(OSC_STAT & (1u << 6)) && t < 2000000u; t++) {}
  SYS_CLKCFG = 4u;
  for (u32 t = 0; ((SYS_CLKCFG >> 4) & 7u) != 4u && t < 2000000u; t++) {}
  SYST_RVR = CORE_HZ / 1000u - 1u; SYST_CVR = 0;
  g_pw_low = 0;
}
__attribute__((noinline, minsize)) static void pw_low(void)
{
  if (g_pw_low) return;
  SYS_AHBCP = 0;
  SYS_CLKCFG = 0;
  for (u32 t = 0; ((SYS_CLKCFG >> 4) & 7u) != 0u && t < 2000000u; t++) {}
  if (((SYS_CLKCFG >> 4) & 7u) != 0u) { SYS_CLKCFG = 4u; return; }
  OSC_CTRL &= ~((1u << 15) | (1u << 4));
  SYST_RVR = 12000000u / 1000u - 1u; SYST_CVR = 0;
  g_pw_low = 1;
}
__attribute__((noinline, minsize)) static u32 pw_sleep(void)
{
  u32 iso = ISO_CTRL;
  if (!(iso & 0x80u) || (iso & 7u) != 0u) { __asm__ volatile("wfi"); return 0; }
  ISO_CTRL = iso & ~8u;
  GP0(0x0C) &= ~PW_KEYS; GP0(0x10) |= PW_KEYS; GP0(0x20) = PW_KEYS; GP0(0x18) |= PW_KEYS;
  NVIC_ICPR0 = PW_IRQS; NVIC_ISER0 = PW_IRQS;
  u32 r0 = REG(0x45000304u), csr = SYST_CSR;
  SYST_CSR = 0;
  g_pw_rtcw = 0;
  PMU_CTRL = (PMU_CTRL & ~0x47u) | 2u;
  __asm__ volatile("dsb\n wfi\n isb" ::: "memory");
  PMU_CTRL = PMU_CTRL & ~0x47u;
  NVIC_ICER0 = PW_IRQS; GP0(0x18) &= ~PW_KEYS; GP0(0x20) = PW_KEYS;
  ISO_CTRL = (ISO_CTRL & ~8u) | (iso & 8u);
  SYST_CVR = 0; SYST_CSR = csr;
  u32 r = REG(0x45000304u);
  if (g_pw_rtcw) for (u32 t = 0; r == r0 && t < 200000u; t++) r = REG(0x45000304u);
  u32 n = r - r0;
  if (!n) g_pw_kw = 1;
  return n > 3600u ? 0u : n;
}
#endif
#ifdef V1_TONE_Q
/* test24: tone in real time (as V3Emu, V3_TONE_Q): changes with the toy's time (ms of g_vt), played on the real clock
 * 250 ms after the first of a sequence; more than 200 ms late: anew from there. A tone always at the full clock. */
#define TQ_N 32u
#define TQ_LAT 250u
static u32 tq_t[TQ_N]; static u16 tq_hz[TQ_N]; static u32 tq_h, tq_w, tq_g0, tq_r0, tq_on, tq_last;
static void tq_put(u32 hz, u32 gms) { if (tq_w - tq_h >= TQ_N) tq_h++; tq_t[tq_w % TQ_N] = gms; tq_hz[tq_w % TQ_N] = (u16)(hz > 0xFFFFu ? 0xFFFFu : hz); tq_w++; }
__attribute__((noinline)) static void tq_pump(void)
{
  u32 now = g_ms;
  while (tq_h != tq_w) {
    u32 i = tq_h % TQ_N;
    if (!tq_on) { tq_on = 1; tq_g0 = tq_t[i]; tq_r0 = now + TQ_LAT; }
    s32 late = (s32)(now - (tq_r0 + (tq_t[i] - tq_g0)));
    if (late < 0) return;
    if (late > 200) { tq_g0 = tq_t[i]; tq_r0 = now; }
#ifdef V1_TQ_KEEP
    /* 1.7.7 test31: played late (the loop or a picture held it up): the rest moves along with it, so every tone keeps
     * its length. Before, a short beep (Digimon: 31 ms) could be switched on and off in the same pass: no sound. */
    else if (late > 0) tq_r0 += (u32)late;
#endif
    u32 hz = tq_hz[i];
#ifdef V1_PW
    if (hz) pw_full();
#endif
    hw_tone(hz); tq_h++; tq_last = now;
  }
  if (!g_hw_tone_hz && now - tq_last > 1000u) tq_on = 0;
}
#endif

/* ---- HAL for TamaLIB: virtual time in us, moved on by the core's own waits ---- */
static u32 g_vt;
#ifdef V1_VT_ABS
static u32 g_vtt;
#endif
static u8 g_mat[16][32], g_icon[8], g_dirty = 1;
static u32 g_freq, g_snd_on, g_sound = 1, g_tone_now, g_tone_since, g_tone_cut;
static void *h_malloc(u32_t s) { (void)s; return 0; }
static void h_free(void *p) { (void)p; }
static void h_halt(void) {}
static bool_t h_log_on(log_level_t l) { (void)l; return 0; }
static void h_log(log_level_t l, char *b, ...) { (void)l; (void)b; }
static void h_sleep_until(timestamp_t ts) { if ((s32)(ts - g_vt) > 0) g_vt = ts; }
static timestamp_t h_ts(void) { return g_vt; }
static void h_update(void) {}
static u32 g_lcd_vt;   /* 1.6.8: toy time of the last change on its LCD (a picture is shown once it holds still) */
static void h_mat(u8_t x, u8_t y, bool_t v) { if (x < 32 && y < 16 && g_mat[y][x] != v) { g_mat[y][x] = v; g_dirty = 1; g_lcd_vt = g_vt; } }
static void h_icon(u8_t i, bool_t v) { if (i < 8 && g_icon[i] != v) { g_icon[i] = v; g_dirty = 1; g_lcd_vt = g_vt; } }   /* test46: Digimon too (core hw.c: its icon segments) */
/* 1.6.8 test26: the buzzer only on a change (the game switches it on and off very often), and never longer
 * than 3 s in one go (no tone of these toys is that long; a stuck tone stops) */
static void snd_apply(void)
{
  u32 hz = g_snd_on && g_sound && g_freq && !g_tone_cut ? g_freq / 10u : 0u;
  if (hz == g_tone_now) return;
  if (hz && !g_tone_now) g_tone_since = g_ms;
#ifdef V1_TONE_Q
  g_tone_now = hz; tq_put(hz, g_vt / 1000u);
#else
  g_tone_now = hz; hw_tone(hz);
#endif
}
static void h_freq(u32_t f) { g_freq = f; if (g_snd_on) snd_apply(); }
static void h_play(bool_t en) { if (en && !g_snd_on) g_tone_cut = 0; g_snd_on = en; snd_apply(); }
static int h_handler(void) { return 0; }
static hal_t g_hal_v1 = { h_malloc, h_free, h_halt, h_log_on, h_log, h_sleep_until, h_ts, h_update, h_mat, h_icon, h_freq, h_play, h_handler };

/* ---- settings on the device (wheel short), like T7Emu ---- */
#if defined(AUTO_CARE) && defined(CARE_WIN)
/* 1.7.7 CARE_WIN: autoc 0 off, 1 on, 2 on a schedule (days preset acd, hours afrom..ato, see carewin.h) */
#include "../../../emu/src/emu/carewin.h"
#ifdef V1_K1_PULL
typedef struct { u8 magic[4]; u8 pal, grid, shadow, sound, dim, lang, icons, ghost, dimto, off, sync, r0, autoc, acd, afrom, ato, dbg; } V1Set;   /* dbg 1: debug pad on (an older block: 0xFF, off) */
#else
typedef struct { u8 magic[4]; u8 pal, grid, shadow, sound, dim, lang, icons, ghost, dimto, off, sync, r0, autoc, acd, afrom, ato; } V1Set;
#endif
#elif defined(AUTO_CARE)
/* 1.7.7 AUTO_CARE: autoc 1 = on (an older block has 0xFF there: off) */
typedef struct { u8 magic[4]; u8 pal, grid, shadow, sound, dim, lang, icons, ghost, dimto, off, sync, r0, autoc; } V1Set;
#else
typedef struct { u8 magic[4]; u8 pal, grid, shadow, sound, dim, lang, icons, ghost, dimto, off, sync, r0; } V1Set;
#endif
#ifdef BL_PWM
#if defined(AUTO_CARE) && defined(CARE_WIN)
#ifdef V1_K1_PULL
static V1Set g_set = { {'V','1','S','2'}, 0, 1, 1, 1, 7, 0, 1, 4, 6, 3, 1, 0x80, 0, 0x04, 7, 17, 0 };
#else
static V1Set g_set = { {'V','1','S','2'}, 0, 1, 1, 1, 7, 0, 1, 4, 6, 3, 1, 0x80, 0, 0x04, 7, 17 };
#endif
#else
static V1Set g_set = { {'V','1','S','2'}, 0, 1, 1, 1, 7, 0, 1, 4, 6, 3, 1, 0x80 };
#endif
#else
static V1Set g_set = { {'V','1','S','2'}, 0, 1, 1, 1, 7, 0, 1, 4, 1, 3, 1, 0 };
#endif   /* ghost: percent 0..20 */
static const u16 PAL[6][2] = { { 0xB5B2u, 0x18E3u }, { 0xC618u, 0x0000u }, { 0xFFFFu, 0x0000u }, { 0xEF34u, 0x4A00u }, { 0x9E7Fu, 0x000Fu }, { 0xFDF9u, 0x780Fu } };
static const char *const PAL_NM[2][6] = { { "LCD", "GRAU", "WEISS", "GELB", "BLAU", "PINK" }, { "LCD", "GREY", "WHITE", "YELLOW", "BLUE", "PINK" } };
#define T_N 7   /* 10 s ... 10 min, index T_N = never */
static const u32 T_MS[T_N] = { 10000u, 20000u, 30000u, 60000u, 120000u, 300000u, 600000u };
static const char *const T_NM[2][T_N + 1] = { { "10 S", "20 S", "30 S", "1 MIN", "2 MIN", "5 MIN", "10 MIN", "NIE" }, { "10 S", "20 S", "30 S", "1 MIN", "2 MIN", "5 MIN", "10 MIN", "NEVER" } };
static const u8 DIM_PCT[4] = { 20u, 40u, 60u, 80u };
#ifdef BL_PWM
/* 1.6.8 (test45): r0 bit 7 = this layout, bits 0-3 = the light in general (0 = 100 %, then 5, 10, 20 .. 90 %),
 * dimto = dim level 1 .. 50 % (10 steps) */
#define LV_N 11
#define DIM2_N 10
static const u8 LV_PCT[LV_N] = { 100u, 5u, 10u, 20u, 30u, 40u, 50u, 60u, 70u, 80u, 90u };
static const u8 DIM2_PCT[DIM2_N] = { 1u, 2u, 3u, 5u, 10u, 15u, 20u, 30u, 40u, 50u };
#endif
#ifdef V1_VOL
/* test24: volume as in the other emulators: sound 0 off, 1 normal (the old "on"), 2 loud, 3 quiet */
static const u8 VOL_OF[4] = { 0, 2, 3, 1 };
#endif
static int en(void) { return g_set.lang ? g_set.lang == 2u : (int)(g_cfg.flags & 1u); }
static u16 mix(u16 a, u16 b, int p)   /* p percent of b */
{
  int r = ((a >> 11) * (100 - p) + (b >> 11) * p) / 100, g = (((a >> 5) & 63) * (100 - p) + ((b >> 5) & 63) * p) / 100, bl = ((a & 31) * (100 - p) + (b & 31) * p) / 100;
  return (u16)((r << 11) | (g << 5) | bl);
}
static u16 BG, INK, OFF, SHD;
static int g_dimmed;
static void colours(void)
{
  u32 k = g_set.pal < 6u ? g_set.pal : 0u;
  BG = PAL[k][0]; INK = PAL[k][1]; OFF = mix(BG, INK, g_set.ghost); SHD = g_set.shadow ? mix(BG, INK, 8) : BG;
#ifdef BL_PWM
  { u32 l = LV_PCT[(g_set.r0 & 15u) % LV_N], d = DIM2_PCT[g_set.dimto % DIM2_N];
    hw_bl_set(g_dimmed ? (d < l ? d : l) : l); }   /* 1.6.8: the light, as the Paradise does it */
#else
  if (g_dimmed) { int p = 100 - DIM_PCT[g_set.dimto & 3u]; BG = mix(BG, 0, p); INK = mix(INK, 0, p); OFF = mix(OFF, 0, p); SHD = mix(SHD, 0, p); }
#endif
}
static void set_load(void)
{
  const volatile u8 *p = XIP_PTR(SETTINGS); V1Set t; u8 *d = (u8 *)&t;
  for (u32 i = 0; i < sizeof t; i++) d[i] = p[i];
  if (t.magic[0] == 'V' && t.magic[1] == '1' && t.magic[2] == 'S' && t.magic[3] == '2' && t.pal < 6u && t.dim <= T_N && t.off <= T_N && t.lang < 3u) { g_set = t; if (g_set.ghost > 20u) g_set.ghost = 4u; }
  else if (t.magic[0] == 'V' && t.magic[1] == '1' && t.magic[2] == 'S' && t.magic[3] == 'E' && t.pal < 6u) {   /* test23..25 */
    static const u8 OLD_OFF[5] = { 2, 3, 4, 5, T_N };
    g_set.pal = t.pal; g_set.grid = t.grid & 1u; g_set.shadow = t.shadow & 1u; g_set.sound = t.sound & 1u; g_set.off = OLD_OFF[t.dim < 5u ? t.dim : 1u];
  }
#ifdef BL_PWM
  if (!(g_set.r0 & 0x80u)) { static const u8 m[4] = { 6, 8, 9, 9 }; g_set.dimto = m[g_set.dimto & 3u]; g_set.r0 = 0x80u; }   /* was 20, 40, 60, 80 % */
#endif
  colours();
}
static void set_store(void)
{
  static u8 sec[0x1000] __attribute__((aligned(4)));
  const volatile u8 *p = XIP_PTR(SETTINGS); const u8 *s = (const u8 *)&g_set; u32 same = 1;
  for (u32 i = 0; i < sizeof g_set; i++) if (p[i] != s[i]) { same = 0; break; }
  if (same) return;
  for (u32 i = 0; i < sizeof sec; i++) sec[i] = i < sizeof g_set ? s[i] : 0xFF;
  hw_tone(0); g_tone_now = 0; flash_update4k(SETTINGS, sec);
}
static u16 g_row[128] __attribute__((aligned(4)));
/* Eight simple pictograms of our own (16x16), one per icon position */
static const u16 g_ico[8][16] = {
  { 0x0000,0x0000,0x2494,0x2494,0x2494,0x3FFC,0x1FF8,0x0FF0,0x0180,0x0180,0x0180,0x0180,0x0180,0x0180,0x07E0,0x0000 },  /* fork: food */
  { 0x0000,0x07E0,0x0FF0,0x1FF8,0x1FF8,0x1FF8,0x1FF8,0x0FF0,0x07E0,0x03C0,0x03C0,0x07E0,0x07E0,0x03C0,0x0000,0x0000 },  /* bulb: light */
  { 0x0000,0x07E0,0x1818,0x2004,0x2664,0x4662,0x4002,0x4002,0x4812,0x4422,0x23C4,0x2004,0x1818,0x07E0,0x0000,0x0000 },  /* face: game */
  { 0x0000,0x0180,0x0180,0x0180,0x0180,0x0180,0x7FFE,0x7FFE,0x0180,0x0180,0x0180,0x0180,0x0180,0x0180,0x0000,0x0000 },  /* cross: medicine */
  { 0x0000,0x0080,0x0180,0x03C0,0x07E0,0x0FF0,0x1FF8,0x1FF8,0x3FFC,0x3FFC,0x3FFC,0x1FF8,0x1FF8,0x07E0,0x0000,0x0000 },  /* drop: bath */
  { 0x0000,0x0000,0x0018,0x0018,0x0198,0x0198,0x1998,0x1998,0x1998,0x1998,0x1998,0x1998,0x7FFE,0x0000,0x0000,0x0000 },  /* bars: status */
  { 0x0000,0x0040,0x00E0,0x01F0,0x03F8,0x07FC,0x00E0,0x00E0,0x00E0,0x00E0,0x00E0,0x00E0,0x00E0,0x01F0,0x0000,0x0000 },  /* arrow: discipline */
  { 0x0000,0x0180,0x03C0,0x07E0,0x0FF0,0x0FF0,0x0FF0,0x0FF0,0x1FF8,0x1FF8,0x3FFC,0x7FFE,0x0000,0x0180,0x0000,0x0000 },  /* bell: attention */
};
#define ROT ((g_cfg.flags & 32u) != 0u)
static void draw(int all)
{
  if (!g_dirty && !all) return;
  g_dirty = 0;
  hw_px_begin(0, 0, 128, 128);   /* end exclusive */
  int gap = g_set.grid ? 3 : 4;  /* grid: one line between the dots */
  for (int y = 0; y < 128; y++) {
    for (int x = 0; x < 128; x++) g_row[x] = BG;
    if (y >= 34 && y < 98) {                                   /* the dots, four times enlarged */
      int r = (y - 34) >> 2, sub = (y - 34) & 3;
      const u8 *mr = ROT ? g_mat[15 - r] : g_mat[r];   /* Digimon: the LCD sits the other way round (flags bit 5) */
      if (sub < gap) for (int c = 0; c < 32; c++) { u16 v = (ROT ? mr[31 - c] : mr[c]) ? INK : SHD; u16 *p = g_row + c * 4; p[0] = p[1] = p[2] = v; if (gap == 4) p[3] = v; }
    } else if (g_set.icons) {
      int top = y < 34, iy = top ? y - 9 : y - 103;            /* icons 16 px high at y 9 and 103 */
      if (iy >= 0 && iy < 16) for (int k = 0; k < 4; k++) {
        int i = top ? k : 4 + k, on = (g_cfg.flags & 64u) ? g_icon[i] : g_icon[ROT ? 7 - i : i];   /* the picture of place i, lit by the toy's icon (turned: 7 - i); Digimon: core hw.c numbers its icons by place */
        u16 bits = g_cfg.icons_ok ? g_cfg.icons[i][iy] : g_ico[i][iy], col = on ? INK : OFF;
        if (!on && !g_set.ghost) continue;
        for (int b = 0; b < 16; b++) if (bits & (0x8000u >> b)) g_row[8 + k * 32 + b] = col;
      }
    }
    hw_px_row(g_row, 128);
  }
  hw_px_end();
}

/* ---- the settings menu (wheel short): A next line, B change, C close ---- */
static int g_menu, g_msel, g_mtop;
static void text(int x, int y, const char *s, u16 col, u16 *row, int ry)
{
  for (; *s; s++, x += 6) {
    int c = (unsigned char)*s; if (c >= 97 && c <= 122) c -= 32; c = (c < 32 || c > 127) ? 0 : c - 32;
    if (ry < y || ry >= y + 7) continue;
    u8 bits = g_font[c][ry - y];
    for (int k = 0; k < 5; k++) if ((bits & (0x10 >> k)) && x + k >= 0 && x + k < 128) row[x + k] = col;
  }
}
enum {
#ifdef BAT_SHOW
  M_BAT,   /* test17: the battery (shown, nothing to change) */
#endif
  M_PAL, M_GRID, M_SHD, M_ICO, M_GHOST, M_SND, M_LIGHT, M_DIM, M_DIMTO, M_OFF, M_SYNC,
#ifdef V1_CARE
  M_CARE,
#ifdef AUTO_CARE
  M_AUTO,
#ifdef CARE_WIN
  M_ADAYS, M_AFROM, M_ATO,
#endif
#endif
#endif
#ifdef V1_K1_PULL
  M_DBG,
#endif
  M_LANG, M_N };   /* shake: turn the wheel (1.6.8 test30) */
static int g_items[M_N], g_nitems;
#ifdef AUTO_CARE
static int care_now(void);
#endif
#ifdef V1_CARE
/* test31: "Full care" per toy (by the name the Studio writes), the RAM nibbles found on the PC and checked on the
 * toy's status pages: hunger and happy (Digimon: strength) raised to full */
#ifdef V1_CARE_ALL
/* 1.7.7 test9/test10 V1_CARE_ALL: poop (pp, the count) and illness (sk: when a bit of skt is set, the bits skc go,
 * as the toy's medicine does; Umino's medicine also empties the 14 nibbles from cl), found on the PC with the toy's own
 * toilet and medicine. ok: everything the toy has is known, only then AUTO CARE; FULL CARE does what is known.
 * P1/P2: 0x4D, 0x48 (8 = sick); the cure also reloads the sickness counter 0x20D..0x20F from 0x238..0x23A as the
 * game does after medicine (rl), else the Tama gets sick again at once and dies after three times (0x49). Genjintch, Yasashii: 0x07, 0x0C (medicine: 0). Umino: 0x167, 0x70.
 * Angel, Morino: no poop, no illness in 12 h without care. Digimon: poop 0x07, illness not found. Tamaotch: open. */
#ifdef V1_CALL_CARE
/* cc: the toy's calls are ended by care_calls (P1 layout: 0x204/0x205, 0x208, 0x209) */
typedef struct { char nm[11]; u8 hv, av; u16 hun, hap; u16 pp; u8 sk, skt, skc, cl, ok, rl, cc; } V1Care;
#else
typedef struct { char nm[11]; u8 hv, av; u16 hun, hap; u16 pp; u8 sk, skt, skc, cl, ok, rl; } V1Care;
#endif
#ifdef V1_CALL_CARE
#define V1_CC , 1
#else
#define V1_CC
#endif
static const V1Care CARE[] = {
  { "TAMA P1", 15, 15, 0x40, 0x41, 0x4D, 0x48, 8, 15, 0, 1, 1 V1_CC }, { "TAMA P1 EN", 15, 15, 0x40, 0x41, 0x4D, 0x48, 8, 15, 0, 1, 1 V1_CC },
  { "TAMA P2", 15, 15, 0x40, 0x41, 0x4D, 0x48, 8, 15, 0, 1, 1 V1_CC },
#ifdef V1_ANGEL_HAP
  /* 1.7.7: Angel has the P1 layout: happy is 0x41 (0x43 stayed empty, an hourly call and a care mistake 0x42 each;
   * on the PC 96 h: 0x41 full, 0 care mistakes) */
  { "ANGEL", 15, 15, 0x40, 0x41, 0, 0, 0, 0, 0, 1, 0 V1_CC },
#else
  { "ANGEL", 15, 15, 0x40, 0x43, 0, 0, 0, 0, 0, 1 },
#endif
#ifdef V1_GENJIN_CARE
  /* 1.7.8 V1_GENJIN_CARE: this entry stood behind the #endif and was dropped (Genjintchi without AUTO CARE) */
  { "GENJIN", 4, 5, 0x3E, 0x3D, 0x07, 0x0C, 8, 15, 0, 1 },
#endif
  { "UMINO", 4, 4, 0x7E, 0x7F, 0x167, 0x70, 15, 15, 0xA6, 1 }, { "YASASHII", 4, 4, 0x31, 0x32, 0x07, 0x0C, 8, 15, 0, 1 },
  { "TAMAOTCH", 4, 4, 0x1E0, 0x1E1, 0, 0, 0, 0, 0, 0 }, { "MORINO", 15, 15, 0x40, 0x41, 0, 0, 0, 0, 0, 1 },
  { "DIGIMON V1", 4, 4, 0x3E, 0x3D, 0x07, 0, 0, 0, 0, 0 }, { "DIGIMON V2", 4, 4, 0x3E, 0x3D, 0x07, 0, 0, 0, 0, 0 },
  { "DIGIMON V3", 4, 4, 0x3E, 0x3D, 0x07, 0, 0, 0, 0, 0 },
};
#else
typedef struct { char nm[11]; u8 hv, av; u16 hun, hap; } V1Care;
static const V1Care CARE[] = {
  { "TAMA P1", 15, 15, 0x40, 0x41 }, { "TAMA P1 EN", 15, 15, 0x40, 0x41 }, { "TAMA P2", 15, 15, 0x40, 0x41 },
  { "ANGEL", 15, 15, 0x40, 0x43 }, { "GENJIN", 4, 5, 0x3E, 0x3D }, { "UMINO", 4, 4, 0x7E, 0x7F }, { "YASASHII", 4, 4, 0x31, 0x32 }, { "TAMAOTCH", 4, 4, 0x1E0, 0x1E1 }, { "MORINO", 15, 15, 0x40, 0x41 },
  { "DIGIMON V1", 4, 4, 0x3E, 0x3D }, { "DIGIMON V2", 4, 4, 0x3E, 0x3D }, { "DIGIMON V3", 4, 4, 0x3E, 0x3D },
};
#endif
static const V1Care *care_find(void)
{
  for (u32 i = 0; i < sizeof CARE / sizeof CARE[0]; i++) {
    int k = 0; while (k < 11 && CARE[i].nm[k] && CARE[i].nm[k] == g_cfg.name[k]) k++;
    if ((k == 11 || !CARE[i].nm[k]) && (k >= 15 || !g_cfg.name[k])) return &CARE[i];
  }
  return 0;
}
static u8 g_cared;
#if defined(AUTO_CARE) && defined(V1_CARE_ALL) && defined(V1_CALL_CARE)
/* 1.7.7 V1_CALL_CARE (P1, P1 EN, P2; RAM after rhubarbtart tama_notes, checked on the PC over 96 h): the call stays even
 * with full hearts. 0x208 call for empty hearts, 0x209 call without a reason (wants discipline; ignored = discipline
 * mistake 0x51), 0x204/0x205 the lights call while asleep (icon while 0x205 < 4, after 64 min a care mistake 0x42).
 * All three are ended as the game does at the end of a call; discipline is not touched. */
static u8 g_ccall;
static void care_calls(void)
{
  if (cpu_v1_peek(0x208)) cpu_v1_poke(0x208, 0);
  if (cpu_v1_peek(0x209)) cpu_v1_poke(0x209, 0);
  if (cpu_v1_peek(0x205) < 4u) cpu_v1_poke(0x205, 15);
}
#endif
#ifdef AUTO_CARE
/* FULL CARE, and with AUTO CARE every 2 s: hunger and happy up to full */
static void care_apply(void)
{
  const V1Care *c = care_find(); if (!c) return;
  if (cpu_v1_peek(c->hun) < c->hv) cpu_v1_poke(c->hun, c->hv); if (cpu_v1_peek(c->hap) < c->av) cpu_v1_poke(c->hap, c->av);
#ifdef V1_CARE_ALL
  if (c->pp && cpu_v1_peek(c->pp)) cpu_v1_poke(c->pp, 0);
  if (c->sk) { u32 v = cpu_v1_peek(c->sk); if (v & c->skt) { cpu_v1_poke(c->sk, (u4_t)(v & ~(u32)c->skc));
      if (c->cl) for (u32 i = 0; i < 14u; i++) cpu_v1_poke(c->cl + i, 0);
      if (c->rl) for (u32 i = 0; i < 3u; i++) cpu_v1_poke(0x20D + i, cpu_v1_peek(0x238 + i)); } }
#endif
}
#endif
#endif
#ifdef V1_K1_PULL
/* 1.7.7 test31: Mothra and Genjintch have a debug pad on K13 (setting DEBUG); the game's debug flag is RAM 0x08 bit 0 */
static int dbg_toy(void)
{
  static const char *const N[2] = { "MOTHRA", "GENJIN" };
  for (u32 i = 0; i < 2u; i++) { u32 k = 0; while (N[i][k] && N[i][k] == g_cfg.name[k]) k++; if (!N[i][k] && !g_cfg.name[k]) return 1; }
  return 0;
}
static void dbg_apply(void)
{
  int on = dbg_toy() && g_set.dbg == 1u;
  cpu_v1_k1(on ? 0x7u : 0xFu);
  if (dbg_toy() && !on && (cpu_v1_peek(0x08) & 1u)) cpu_v1_poke(0x08, (u4_t)(cpu_v1_peek(0x08) & 0xEu));
}
#endif
static void menu_items(void)
{
  g_nitems = 0;
  for (int k = 0; k < M_N; k++) {
#ifdef V1_K1_PULL
    if (k == M_DBG && !dbg_toy()) continue;
#endif
    if (k == M_GHOST && !g_set.icons) continue;
    if (k == M_DIMTO && g_set.dim >= T_N) continue;
#ifndef BL_PWM
    if (k == M_LIGHT) continue;
#endif
    if (k == M_SYNC && !(g_cfg.flags & 8u)) continue;   /* only where V1Emu knows the toy's clock */
#if defined(V1_CARE_ALL) && defined(AUTO_CARE)
    if (k == M_AUTO) { const V1Care *c = care_find(); if (!c || !c->ok) continue; }   /* all of the toy's care known */
#endif
#ifdef V1_CARE
    if (k == M_CARE && !care_find()) continue;
#ifdef AUTO_CARE
    if (k == M_AUTO && !care_find()) continue;
#ifdef CARE_WIN
    if ((k == M_ADAYS || k == M_AFROM || k == M_ATO) && (g_set.autoc != 2u || !care_find())) continue;
#if defined(V1_CARE_ALL)
    if (k == M_ADAYS || k == M_AFROM || k == M_ATO) { const V1Care *c = care_find(); if (!c || !c->ok) continue; }
#endif
#endif
#endif
#endif
    g_items[g_nitems++] = k;
  }
  if (g_msel >= g_nitems) g_msel = g_nitems - 1;
}
#ifdef BAT_SHOW
#include "../../../emu/src/emu/batt.h"
static char g_bat[12];   /* read once per drawing of the menu */
#endif
static void pct(char *o, int v) { int n = 0; if (v >= 100) o[n++] = '1'; if (v >= 10) o[n++] = (char)('0' + (v / 10) % 10); o[n++] = (char)('0' + v % 10); o[n++] = '%'; o[n] = 0; }
static void menu_line(int it, const char **a, char *b)
{
  int e = en(); const char *v = 0; b[0] = 0;
  const char *on = e ? "ON" : "AN", *off = e ? "OFF" : "AUS";
  switch (it) {
#ifdef BAT_SHOW
    case M_BAT: *a = e ? "BATTERY" : "BATTERIE"; v = g_bat; break;
#endif
    case M_PAL: *a = e ? "COLOUR" : "FARBE"; v = PAL_NM[e][g_set.pal % 6u]; break;
    case M_GRID: *a = e ? "GRID" : "RASTER"; v = g_set.grid ? on : off; break;
    case M_SHD: *a = e ? "SHADOW" : "SCHATTEN"; v = g_set.shadow ? on : off; break;
    case M_ICO: *a = e ? "ICONS" : "SYMBOLE"; v = g_set.icons ? on : off; break;
    case M_GHOST: *a = e ? "ICONS UNLIT" : "SYMBOLE AUS"; if (g_set.ghost) pct(b, g_set.ghost); else v = e ? "HIDDEN" : "UNSICHTB."; break;
#ifdef V1_VOL
    case M_SND: { static const char *const VN[2][4] = { { "AUS", "NORMAL", "LAUT", "LEISE" }, { "OFF", "NORMAL", "LOUD", "QUIET" } };
      *a = e ? "SOUND" : "TON"; v = VN[e ? 1 : 0][g_set.sound & 3u]; break; }
#else
    case M_SND: *a = e ? "SOUND" : "TON"; v = g_set.sound ? on : off; break;
#endif
    case M_DIM: *a = e ? "DIM AFTER" : "DIMMEN NACH"; v = T_NM[e][g_set.dim <= T_N ? g_set.dim : T_N]; break;
#ifdef BL_PWM
    case M_LIGHT: *a = e ? "LIGHT" : "LICHT"; pct(b, LV_PCT[(g_set.r0 & 15u) % LV_N]); break;
    case M_DIMTO: *a = e ? "DIM TO" : "DIMMEN AUF"; pct(b, DIM2_PCT[g_set.dimto % DIM2_N]); break;
#else
    case M_DIMTO: *a = e ? "DIM TO" : "DIMMEN AUF"; pct(b, DIM_PCT[g_set.dimto & 3u]); break;
#endif
    case M_OFF: *a = e ? "SCREEN OFF" : "BILD AUS NACH"; v = T_NM[e][g_set.off <= T_N ? g_set.off : T_N]; break;
    case M_SYNC: *a = e ? "CLOCK" : "UHR"; v = g_set.sync ? "AUTO" : (e ? "GAME" : "SPIEL"); break;
#ifdef V1_CARE
    case M_CARE: *a = e ? "FULL CARE" : "PFLEGE VOLL"; if (g_cared) v = "OK"; break;
#ifdef AUTO_CARE
#ifdef CARE_WIN
    case M_AUTO: *a = e ? "AUTO CARE" : "AUTOPFLEGE"; v = g_set.autoc == 1u ? on : g_set.autoc == 2u ? (e ? "SCHEDULE" : "ZEITPLAN") : off; break;
    case M_ADAYS: *a = e ? " DAYS" : " TAGE"; cw_dname(b, g_set.acd, e); break;
    case M_AFROM: *a = e ? " FROM" : " VON"; cw_hh(b, cw_from(g_set.afrom)); break;
    case M_ATO: *a = e ? " UNTIL" : " BIS"; cw_hh(b, cw_to(g_set.ato)); break;
#else
    case M_AUTO: *a = e ? "AUTO CARE" : "AUTOPFLEGE"; v = g_set.autoc == 1u ? on : off; break;
#endif
#endif
#endif
#ifdef V1_K1_PULL
    case M_DBG: *a = "DEBUG"; v = g_set.dbg == 1u ? on : off; break;
#endif
    default: *a = e ? "LANGUAGE" : "SPRACHE"; v = e ? "ENGLISH" : "DEUTSCH"; break;
  }
  if (v) { int n = 0; while (v[n] && n < 11) { b[n] = v[n]; n++; } b[n] = 0; }
}
#define ROWS 9
static void menu_draw(void)
{
  if (g_msel < g_mtop) g_mtop = g_msel;
  if (g_msel >= g_mtop + ROWS) g_mtop = g_msel - ROWS + 1;
#ifdef BAT_SHOW
  bat_text(g_bat);
#endif
  hw_px_begin(0, 0, 128, 128);
  for (int y = 0; y < 128; y++) {
    for (int x = 0; x < 128; x++) g_row[x] = BG;
    text(4, 3, en() ? "SETTINGS" : "EINSTELLUNGEN", INK, g_row, y);
    if (y == 12) for (int x = 0; x < 128; x++) g_row[x] = OFF;
    for (int k = 0; k < ROWS && g_mtop + k < g_nitems; k++) {
      int i = g_mtop + k, ly = 16 + k * 11; const char *a; char b[12]; menu_line(g_items[i], &a, b);
      if (i == g_msel && y >= ly - 2 && y < ly + 9) for (int x = 0; x < 128; x++) g_row[x] = INK;
      u16 c = i == g_msel ? BG : INK;
      text(4, ly, a, c, g_row, y); int w = 0; while (b[w]) w++; text(124 - w * 6, ly, b, c, g_row, y);
    }
    if (g_mtop > 0 && y >= 4 && y < 8) for (int x = 118 - (y - 4); x <= 118 + (y - 4); x++) g_row[x] = OFF;              /* more above */
    if (g_mtop + ROWS < g_nitems && y >= 4 && y < 8) for (int x = 108 - (7 - y); x <= 108 + (7 - y); x++) g_row[x] = OFF; /* more below */
    text(4, 118, en() ? "A NEXT B SET C OK" : "A ZEILE B SETZEN C OK", OFF, g_row, y);
    hw_px_row(g_row, 128);
  }
  hw_px_end();
}
static u32 g_tap_until, g_enc;
static int g_set_dirty;
static void menu_close(u32 now, int tap)
{
  (void)now; (void)tap; g_menu = 0;
#ifdef V1_CARE
  g_cared = 0;
#endif
  if (g_set_dirty) { set_store(); g_set_dirty = 0; }
  draw(1);
}
static void menu_key(u32 k, u32 now)
{
  if (k & BTN_A) g_msel = (g_msel + 1) % g_nitems;
  if (k & BTN_B) {
    switch (g_items[g_msel]) {
#ifdef BAT_SHOW
      case M_BAT: break;
#endif
      case M_PAL: g_set.pal = (u8)((g_set.pal + 1u) % 6u); break;
      case M_GRID: g_set.grid ^= 1u; break;
      case M_SHD: g_set.shadow ^= 1u; break;
      case M_ICO: g_set.icons ^= 1u; break;
      case M_GHOST: g_set.ghost = (u8)(g_set.ghost >= 20u ? 0u : g_set.ghost + 1u); break;   /* 1% steps up to 20% */
#ifdef V1_VOL
      case M_SND: g_set.sound = (u8)((g_set.sound + 1u) & 3u); g_sound = g_set.sound; g_hw_vol = VOL_OF[g_set.sound & 3u]; snd_apply(); break;
#else
      case M_SND: g_set.sound ^= 1u; g_sound = g_set.sound; snd_apply(); break;
#endif
      case M_DIM: g_set.dim = (u8)((g_set.dim + 1u) % (T_N + 1u)); if (g_set.dim < T_N && g_set.off < T_N && g_set.off <= g_set.dim) g_set.off = (u8)(g_set.dim + 1u); break;
#ifdef BL_PWM
      case M_LIGHT: g_set.r0 = (u8)(0x80u | (((g_set.r0 & 15u) + 1u) % LV_N)); colours(); break;
      case M_DIMTO: g_set.dimto = (u8)((g_set.dimto + 1u) % DIM2_N); break;
#else
      case M_DIMTO: g_set.dimto = (u8)((g_set.dimto + 1u) & 3u); break;
#endif
      case M_OFF: do g_set.off = (u8)((g_set.off + 1u) % (T_N + 1u)); while (g_set.off < T_N && g_set.dim < T_N && g_set.off <= g_set.dim); break;
      case M_SYNC: g_set.sync ^= 1u; break;
#ifdef V1_K1_PULL
      case M_DBG: g_set.dbg = g_set.dbg == 1u ? 0u : 1u; dbg_apply(); break;
#endif
#ifdef V1_CARE
#ifdef AUTO_CARE
#if defined(AUTO_CARE) && defined(V1_CARE_ALL) && defined(V1_CALL_CARE)
      case M_CARE: if (care_find()) { care_apply(); if (care_find()->cc) care_calls(); g_cared = 1; } menu_draw(); return;
#else
      case M_CARE: if (care_find()) { care_apply(); g_cared = 1; } menu_draw(); return;
#endif
#ifdef CARE_WIN
      case M_AUTO: g_set.autoc = g_set.autoc == 1u ? 2u : g_set.autoc == 2u ? 0u : 1u; if (care_now()) care_apply(); break;
      case M_ADAYS: g_set.acd = cw_days_next(g_set.acd); break;
      case M_AFROM: g_set.afrom = cw_from_next(g_set.afrom); break;
      case M_ATO: g_set.ato = cw_to_next(g_set.ato); break;
#else
      case M_AUTO: g_set.autoc = g_set.autoc == 1u ? 0u : 1u; if (g_set.autoc == 1u) care_apply(); break;
#endif
#else
      case M_CARE: { const V1Care *c = care_find(); if (c) { if (cpu_v1_peek(c->hun) < c->hv) cpu_v1_poke(c->hun, c->hv); if (cpu_v1_peek(c->hap) < c->av) cpu_v1_poke(c->hap, c->av); g_cared = 1; } } menu_draw(); return;
#endif
#endif
      default: g_set.lang = (u8)(en() ? 1u : 2u); break;
    }
    g_set_dirty = 1; colours(); menu_items();
  }
  if (k & (BTN_C | BTN_WHEEL)) { menu_close(now, 0); return; }
  menu_draw();
}

/* ---- program and session ---- */
static u12_t g_prog[8192];
static u8 g_sec[0x1000] __attribute__((aligned(4)));
static u32 crc_rom(void) { u32 h = 2166136261u; for (u32 i = 0; i < 8192u; i++) h = (h ^ g_prog[i]) * 16777619u; return h; }
#ifdef SESS_FLAG
#define NOSESS ((g_cfg.flags & 0x1000u) != 0u)   /* 1.7.3 test7: flags bit 12, no session at all */
#else
#define NOSESS 0
#endif
static void drop_session(void);
static void save_session(void)
{
  if (NOSESS) { hw_tone(0); g_tone_now = 0; return; }   /* 1.7.3 test7: run state never written */
  for (u32 i = 0; i < sizeof g_sec; i++) g_sec[i] = 0xFF;
  u32 *w = (u32 *)g_sec; w[0] = ST_MAGIC; w[1] = crc_rom(); w[2] = g_vt;
  u32 n = cpu_v1_save(g_sec + 16); w[3] = n;
  hw_tone(0); g_tone_now = 0;
  flash_update4k(SESSION, g_sec);
}
static int load_session(void)
{
  if (NOSESS) { drop_session(); return 0; }   /* 1.7.3 test7: an old session is dropped, the toy starts fresh */
  const volatile u8 *s = XIP_PTR(SESSION);
  for (u32 i = 0; i < sizeof g_sec; i++) g_sec[i] = s[i];
  u32 *w = (u32 *)g_sec;
  if (w[0] != ST_MAGIC || w[1] != crc_rom() || w[3] == 0 || w[3] > sizeof g_sec - 16) return 0;
  g_vt = w[2];
  cpu_v1_load(g_sec + 16);
  return 1;
}
#ifdef SESS_ONCE
static u32 g_sess_ms;
#endif
static void drop_session(void) { if (!flash_isff(SESSION, 0x1000u)) flash_erase4k(SESSION); }
static void leave(int save)
{
#ifdef V1_PW
  pw_full();
#endif
#ifdef CLK_ECO
  hw_clk_shift(0, CORE_HZ);
#endif
  hw_tone(0);
  set_store();
  REG(0x20000FF8u) = 0;                  /* start counter of the home hooks */
  REG(0x20000FFCu) = 0x4C584D50u;        /* "PMXL": back on purpose, the autostart stays off */
  if (save) save_session();
#ifdef PARA_BACK
  para_back_fix(g_sec);                  /* 1.6.8: the Paradise skips the time spent here */
#endif
  hw_bl_pwm_off();
  for (u32 t = 0; hw_buttons() && t < 20000000u; t++) if ((t & 0xFFFFu) == 0) hw_wdt_feed();
  hw_back_to_paradise();
}

/* ---- the toy's clock (1.6.8 test26) ----
 * Tamagotchi P1, P2, Angel and Morino keep the time at RAM nibble 0x10: seconds (BCD, ones then tens),
 * minutes (BCD), hours (binary, 0..23). The Studio sets flags bit 3 for these ROMs. Bit 1: take the
 * Paradise's time (per program, tab Emulator). The time away is not played through. On a fresh start
 * the clock first has to be set in the game (Angel: or it never comes down); V1Emu does that with the
 * toy's own keys (B, B, A, C) and then writes the time. */
static u32 g_para_time, g_para_cnt;
#ifdef AUTO_CARE
/* CARE_WIN: AUTO CARE active now (switched on, and on a schedule inside the window) */
#ifdef CARE_WIN
static int care_now(void) { return cw_active(g_set.autoc, g_para_time ? g_para_time + (REG(0x45000304u) - g_para_cnt) : 0u, g_set.acd, g_set.afrom, g_set.ato); }
#else
static int care_now(void) { return g_set.autoc == 1u; }
#endif
#endif
static int clock_on(void) { return (g_cfg.flags & 10u) == 10u && g_set.sync && g_para_time; }
/* where the toy keeps its clock: the Tamagotchis at 0x10 (hours binary 0..23), Digimon V1/V2 at 0x1A (1.6.8 test36:
 * hours 0..11 at 0x1E, 0x1F = PM; 0x46 was a second counter of the game, not the clock). Both stand until the
 * time was set once in the game. */
#define DIGI ((g_cfg.flags & 64u) != 0u)
#ifdef V1_CLK12
/* 1.7.6 V1_CLK12: Mothra (Studio flag bit 9) keeps its clock like the Digimon: 0x1A seconds (BCD), 0x1C minutes (BCD),
 * 0x1E hour 1..12 (0 = never set), 0x1F PM (found on the PC by setting the clock with its keys) */
#define MOTH ((g_cfg.flags & 512u) != 0u)
#else
#define MOTH 0
#endif
#define CLK12 (DIGI || MOTH)
#define CB (CLK12 ? 0x1Au : 0x10u)
#define NEEDSET 1
static void clock_put(u32 d)
{
  u32 h = d / 3600u, m = d / 60u % 60u, sec = d % 60u;
  cpu_v1_poke(CB, (u4_t)(sec % 10u)); cpu_v1_poke(CB + 1, (u4_t)(sec / 10u));
  cpu_v1_poke(CB + 2, (u4_t)(m % 10u)); cpu_v1_poke(CB + 3, (u4_t)(m / 10u));
  if (CLK12) { cpu_v1_poke(CB + 4, (u4_t)(h % 12u ? h % 12u : 12u)); cpu_v1_poke(CB + 5, (u4_t)(h >= 12u)); }   /* 1..12, 0 = never set */
  else { cpu_v1_poke(CB + 4, (u4_t)(h & 15u)); cpu_v1_poke(CB + 5, (u4_t)(h >> 4)); }
}
static void clock_write(void) { clock_put((g_para_time + (REG(0x45000304u) - g_para_cnt)) % 86400u); }
static u32 clock_sec(void) { return cpu_v1_peek(CB) | (u32)cpu_v1_peek(CB + 1) << 4; }
#ifdef V1_CLK_DISC
/* 1.7.2 test16: the toy's clock follows the Paradise's seconds counter 0x45000304 (crystal), as in T7Emu: about every
 * 10 s, when the emulation is not behind on purpose. With the clock from the Paradise the toy shows the Paradise's
 * time, else its own time from the first check on (time dropped when far behind, or a slow ms tick in standby, made
 * it fall behind). A jump (set in the game) is a new reference; a clock that stands (never set) is left alone. */
static u32 g_cd[4];   /* reference: time of day, counter; last check: time of day, counter (counter 0 = none) */
static u32 clock_now(void)
{
  u32 s = clock_sec(), m = cpu_v1_peek(CB + 2) + 10u * cpu_v1_peek(CB + 3), h;
  if (CLK12) { h = cpu_v1_peek(CB + 4); if (h < 1u || h > 12u) return 0xFFFFFFFFu; h = h % 12u + (cpu_v1_peek(CB + 5) ? 12u : 0u); }
  else h = cpu_v1_peek(CB + 4) | (u32)cpu_v1_peek(CB + 5) << 4;
  if ((s & 15u) > 9u || s > 0x59u || m > 59u || h > 23u) return 0xFFFFFFFFu;
  return h * 3600u + m * 60u + (s >> 4) * 10u + (s & 15u);
}
static s32 tod_diff(u32 a, u32 b) { s32 d = (s32)((a + 86400u - b) % 86400u); return d > 43200 ? d - 86400 : d; }
static void clock_disc(s32 behind)
{
  u32 r = REG(0x45000304u);
  if (g_cd[1] && r - g_cd[3] < 10u) return;
  if (behind > 300 || (REG(0x45000200u) & 7u) || !(g_cfg.flags & 8u)) return;
  u32 obs = clock_now();
  if (obs == 0xFFFFFFFFu) { g_cd[1] = 0; return; }
  if (!g_cd[1]) {
    if (clock_on()) { g_cd[0] = (g_para_time + (r - g_para_cnt)) % 86400u; g_cd[1] = r; } else { g_cd[0] = obs; g_cd[1] = r; }
    g_cd[2] = obs; g_cd[3] = r; return;
  }
  s32 el = (s32)(r - g_cd[3]), mv = tod_diff(obs, g_cd[2]);
  if (mv == 0 && el >= 5) { g_cd[1] = 0; return; }                      /* the clock stands */
  if (mv < -5 || mv > el + 5) { g_cd[0] = obs; g_cd[1] = r; g_cd[2] = obs; g_cd[3] = r; return; }   /* set in the game */
  u32 exp = (g_cd[0] + (r - g_cd[1])) % 86400u; s32 d = tod_diff(exp, obs);
  if (d >= 2 || d <= -2) { clock_put(exp); obs = exp; }
  g_cd[2] = obs; g_cd[3] = r;
}
#endif
#ifdef V1_CLK_CHECK
/* test3: does the toy show the Paradise's time (hours and minutes, one minute of slack)? A resumed P2 kept its old
 * time (Bernd); now the time is checked after the start and written again if it is off, three times at most. */
static int clock_ok(void)
{
  u32 t = g_para_time + (REG(0x45000304u) - g_para_cnt), want = t % 86400u / 60u, h;
  u32 m = cpu_v1_peek(CB + 2) + 10u * cpu_v1_peek(CB + 3);
  if (CLK12) h = cpu_v1_peek(CB + 4) % 12u + (cpu_v1_peek(CB + 5) ? 12u : 0u);
  else h = cpu_v1_peek(CB + 4) | (u32)cpu_v1_peek(CB + 5) << 4;
  u32 diff = (h * 60u + m + 1440u - want) % 1440u;
  return diff <= 1u || diff >= 1439u;
}
#endif
/* keys the program presses itself (Tamagotchis): B, B, B, A, C (wake, clock, clock setting, one hour so the clock
 * starts, set), 3 s after the start; then the time is written and checked (a second try if the clock stands) */
#define NSET (DIGI ? 2 : MOTH ? 3 : 5)
static const u32 SETKEYS_T[5] = { BTN_B, BTN_B, BTN_B, BTN_A, BTN_C };
static const u32 SETKEYS_D[2] = { BTN_B, BTN_C };   /* Digimon: B shows the clock setting, C takes it (then the clock runs) */
static const u32 SETKEYS_M[3] = { BTN_B, BTN_A, BTN_C };   /* 1.7.6 Mothra: B opens the clock setting, A one hour, C sets */
#define SETKEYS (DIGI ? SETKEYS_D : MOTH ? SETKEYS_M : SETKEYS_T)
static int g_auto_k = -1; static u32 g_auto_at, g_auto_b, g_auto_until;

static void keys(u32 b)
{
  static u32 last = 0xFFFFFFFFu;
  if (b == last) return;
  last = b;
  thw_set_button(BTN_LEFT, (b & BTN_A) ? BTN_STATE_PRESSED : BTN_STATE_RELEASED);
  thw_set_button(BTN_MIDDLE, (b & BTN_B) ? BTN_STATE_PRESSED : BTN_STATE_RELEASED);
  thw_set_button(BTN_RIGHT, (b & BTN_C) ? BTN_STATE_PRESSED : BTN_STATE_RELEASED);
  thw_set_button(BTN_TAP, (b & 0x100u) ? BTN_STATE_PRESSED : BTN_STATE_RELEASED);
}

extern u32 __bss_start, __bss_end;
void Reset_Handler(void)
{
  __asm__ volatile("cpsid i");
  /* the Paradise's clock, before its SRAM is overwritten; started from the menu: its mailbox */
  u32 cnt = REG(0x45000304u), para = para_clock(cnt, 0, 0x1F000u, 0, 0);
  if (!para) para = para_mailbox(cnt);
#if defined(PARA_FLASH) && !defined(PARA_FLASH_LATE)
  if (!para) para = para_flash(cnt);   /* 1.6.9 test37 */
#endif
#ifdef PARA_BACK
  para_leave_mark(cnt, para);            /* 1.6.8: the Paradise does not live meanwhile */
#endif
  __asm__ volatile("" ::: "memory");
  for (u32 *p = &__bss_start; p < &__bss_end; p++) *p = 0;
  { extern u32 __data_start, __data_end, __data_load;
    const u32 *src = &__data_load; for (u32 *p = &__data_start; p < &__data_end; p++) *p = *src++; }
  g_para_time = para; g_para_cnt = cnt;
  hw_init();
  hw_tone(0);
#if defined(PARA_FLASH) && defined(PARA_FLASH_LATE)
  /* test24 (as V3Emu): neither SRAM nor mailbox: the base in the Paradise's settings page (readable only after hw_init) */
  if (!g_para_time) { u32 c2 = REG(0x45000304u), t2 = 0;
#ifdef PARA_CLEAN_CLK
    t2 = para_cleanclk(c2);   /* 1.7.2 test17: start device without the Paradise */
#endif
    if (!t2) t2 = para_flash(c2); if (t2) { g_para_time = t2; g_para_cnt = c2; para_mailbox_put(t2, c2); } }
#endif
  /* the ROM: 12-bit words, two bytes each, high byte first */
  { const volatile u8 *r = XIP_PTR(g_cfg.rom_off); u32 n = g_cfg.rom_len / 2u; if (n > 8192u) n = 8192u;
    for (u32 i = 0; i < n; i++) g_prog[i] = (u12_t)(((u32)r[2 * i] << 8 | r[2 * i + 1]) & 0xFFFu); }
  tamalib_register_hal(&g_hal_v1);
  { extern int thw_digi, cpu_kmask_fix; thw_digi = DIGI; cpu_kmask_fix = DIGI;
#ifdef V1_KMASK_ALL
    /* 1.7.6: the key interrupt masks where they belong for every toy. Mothra and Genjintchi take their keys from that
     * interrupt (found on the PC: without it most presses were lost); the others never enable it, so nothing changes */
    cpu_kmask_fix = 1;
#endif
  }
#ifdef V1_DIRECT
  { extern int thw_direct; thw_direct = (g_cfg.flags & 128u) != 0u; }
#ifdef V1_ICONSEG
  { extern int thw_iconseg; thw_iconseg = (g_cfg.flags & 256u) != 0u; }   /* test28: Umino, Genjintch, Tamaotch (Studio flag) */
#endif   /* test31: Yasashii, segment = column (Studio flag) */
#endif   /* test46: Digimon takes its keys by interrupt */   /* 1.6.8: Digimon's own LCD wiring */
  tamalib_init(g_prog, 0, 1000000u);
  int restored = load_session();
  set_load(); g_sound = g_set.sound;
#ifdef V1_VOL
  g_hw_vol = VOL_OF[g_set.sound & 3u];
#endif
  u32 clk_chk = 0, clk_s0 = 0xFFu, clk_try = 0, clk_fix = 0;
  if (clock_on()) {
    if (restored) { clock_write(); clk_chk = 2500u; }
    else if (NEEDSET) { g_auto_k = 0; g_auto_at = 3000u; }
  }
  draw(1);
#ifdef V1_LINK
  if (DIGI) plink_init();
#endif
  SYST_RVR = CORE_HZ / 1000u - 1u; SYST_CVR = 0; SYST_CSR = 7;
  __asm__ volatile("cpsie i");

  g_enc = REG(0x4001A000u) & 3u;
  u32 emu_ms = g_ms, last_draw = g_ms, t_start = g_ms, wheel_ms = 0, last_in = g_ms, mk0 = 0;
  int bl = 1, lock = 1;
#ifdef V1_PW
  u32 pw_hold = 0, pw_tq = 0; int pw_back = 0;   /* ms the run stays behind for a tone while dark; time from dark to catch up */
  g_pw_rtc = REG(0x45000304u); g_pw_rtcms = g_ms;
#endif
#ifdef V1_CALL_WAKE
  int call_wake = 0;
#endif
#ifdef SESS_ONCE
  g_sess_ms = g_ms;
#endif
  for (;;) {
    hw_wdt_feed();
    u32 now = g_ms;
#ifdef BAT_GUARD
    /* test24: battery empty (as the other emulators): settings and run state saved, the picture, then off until new batteries */
    { static u32 bt; if (now - bt >= 1000u) { bt = now; if (bat_guard_tick()) {
#ifdef V1_PW
        pw_full();
#endif
#ifdef CLK_ECO
        hw_clk_shift(0, CORE_HZ);
#endif
        hw_tone(0); set_store(); save_session(); BAT_PIC_SHOW(); hw_backlight(0);
        for (;;) { hw_wdt_feed(); __asm__ volatile("wfi"); } } } }
#endif
#if defined(V1_CARE) && defined(AUTO_CARE)
#ifdef V1_CARE_ALL
    { static u32 at; if (care_now() && !g_menu && now - at >= 2000u) { at = now; { const V1Care *c = care_find(); if (c && c->ok) care_apply(); } } }   /* AUTO_CARE */
#ifdef V1_CALL_CARE
    { static u32 ct; if (now - ct >= 250u) { ct = now; const V1Care *c = care_find(); g_ccall = (u8)(c && c->ok && c->cc && care_now() && !g_menu); if (g_ccall) care_calls(); } }
#endif
#else
    { static u32 at; if (care_now() && !g_menu && now - at >= 2000u) { at = now; care_apply(); } }   /* AUTO_CARE */
#endif
#endif
    u32 b = hw_buttons();
#ifdef KEY_DEB
    /* 1.7.8 KEY_DEB (GitHub: iD L, one press counted twice now and then): a worn key chatters; the guest's own check
     * lets a gap of 15 ms through (measured in the device emulator). A press counts at once, a release only after the
     * keys stood still for KEY_DEB ms, and a new press only KEY_DEB ms after a release */
    { static u32 kb_, rb_, rt_, kr_; u32 up_, dn_;
      if (b != rb_) { rb_ = b; rt_ = now; }
      up_ = kb_ & ~b; dn_ = b & ~kb_;
      if (up_ && now - rt_ >= KEY_DEB) { kb_ &= ~up_; kr_ = now; }
      if (dn_ && now - kr_ >= KEY_DEB) kb_ |= dn_;
      b = kb_; }
#endif
    if (lock) { if (b) b = 0; else lock = 0; }         /* wait until the keys of the start are released */
#ifdef V1_PW
    int pw_quiet = !bl && !b && !g_tone_now && !g_menu && !wheel_ms && !pw_hold && g_auto_k < 0 && !clk_chk
#ifdef V1_TONE_Q
      && tq_h == tq_w && !g_hw_tone_hz
#endif
#ifdef V1_LINK
      && !(g_pl.last_rx && now - g_pl.last_rx < 30000u)
#endif
      ;
    if (pw_quiet && (s32)(now - emu_ms) < 2500) {   /* after a deep sleep 1 s behind: caught up at 12 MHz */
#ifdef CLK_ECO
      if (!g_pw_low) hw_clk_shift(0, CORE_HZ);
#endif
      pw_low();
    } else pw_full();
    if (pw_quiet) pw_back = 1;
    { u32 r = REG(0x45000304u);
      if (r != g_pw_rtc) {
        if (g_pw_kw) { u32 t = g_pw_rtcms + (r - g_pw_rtc) * 1000u;
          __asm__ volatile("cpsid i" ::: "memory"); if ((s32)(t - g_ms) > 0) g_ms = t; __asm__ volatile("cpsie i" ::: "memory");
          now = g_ms; g_pw_kw = 0; }
        g_pw_rtc = r; g_pw_rtcms = now; } }
#endif
#ifdef CLK_ECO
#ifdef V1_PW
    if (!g_pw_low) {
#endif
    /* test22: screen off, no key, no tone, no clock setting, no link traffic for 30 s: a lower clock (eco.h) */
#ifdef ECO_RTC
    (void)eco_rtc(now, CORE_HZ);   /* test27: a clock step whose ms tick runs slow is not used again */
#endif
    eco_poll(now, !bl && !b && !g_hw_tone_hz && !g_menu && g_auto_k < 0 && !clk_chk
#ifdef V1_LINK
      && !(g_pl.last_rx && now - g_pl.last_rx < 30000u)
#endif
      , (int)(now - emu_ms), CORE_HZ);
#ifdef V1_PW
    }
#endif
#endif
    if (b & BTN_WHEEL) {
      if (restored && now - t_start < 3000u) {
        int yes = hw_ask_reset(en());
        if (yes) { drop_session(); leave(0); }
        restored = 0; draw(1); continue;
      }
      if (!wheel_ms) wheel_ms = now ? now : 1;
      else if (EXIT_NOW(now - wheel_ms, 1500u)) leave(1);
    } else if (wheel_ms) { if (now - wheel_ms < 1000u) { if (g_menu) menu_key(BTN_WHEEL, now); else { g_menu = 1;
#ifdef BAT_SHOW
        g_msel = 1;   /* the battery line is only shown */
#else
        g_msel = 0;
#endif
        g_mtop = 0; menu_items(); menu_draw(); } } wheel_ms = 0; }
    /* turning the wheel shakes the toy (vibration sensor of the Angel and others, K03): any step of the encoder */
    { u32 n = REG(0x4001A000u) & 3u; if (n != g_enc) { g_enc = n; if (!g_menu) g_tap_until = now + 120u; last_in = now; } }
    if (b) {
      last_in = now;
      if (!bl || g_dimmed) {                            /* the key only wakes */
#ifdef WAKE_FRESH
        /* 1.7.3 test26 WAKE_FRESH: the picture first, then the light. Before the panel lit with the picture from before the dark (often hours old) until the new one was drawn. */
        bl = 1; if (g_dimmed) { g_dimmed = 0; colours(); }
#ifdef V1_PW
        pw_full();
#endif
        if (g_menu) menu_draw(); else draw(1);
        hw_backlight(1);
#else
        bl = 1; hw_backlight(1); if (g_dimmed) { g_dimmed = 0; colours(); }
#ifdef V1_PW
        pw_full();
#endif
        if (g_menu) menu_draw(); else draw(1);
#endif
        while (hw_buttons()) hw_wdt_feed();
#ifdef WAKE_WHEEL
        wheel_ms = 0;   /* 1.7.2: the wheel only wakes, its release does not open the settings */
#endif
        continue;
      }
    }
    /* clock setting by the program itself on a fresh start (one key every 400 ms, held 150 ms) */
    if (g_auto_k >= 0 && now - t_start >= g_auto_at) {
      /* Digimon reads its keys only twice a second: held 600 ms, 1.2 s apart; a valid time (hour 1..12) before B and C */
      if (g_auto_k == 0 && DIGI) clock_write();
      if (g_auto_k < NSET) { g_auto_b = SETKEYS[g_auto_k++]; g_auto_until = now + (DIGI ? 600u : 150u); g_auto_at = now - t_start + (DIGI ? 1200u : 400u); }
      else { clock_write(); g_auto_k = -1; clk_chk = now - t_start + 2500u; clk_s0 = 0xFFu; }
    }
#ifdef V1_K1_PULL
    dbg_apply();   /* 1.7.7 test31: K10..K13 high (a session from before had them low), DEBUG setting */
#endif
    /* does the toy's clock run? (a clock never set in the game stands still) If not: set it with the toy's keys, twice at most */
    if (clk_chk) {
      if (clk_s0 == 0xFFu && now - t_start >= clk_chk - 2000u) clk_s0 = clock_sec();
      if (now - t_start >= clk_chk) { clk_chk = 0; if (clock_sec() == clk_s0 && NEEDSET && clk_try++ < 2) { g_auto_k = 0; g_auto_at = now - t_start + 100u; }
#ifdef V1_CLK_CHECK
        else if (!clock_ok() && clk_fix++ < 3u) { clock_write(); clk_chk = now - t_start + 2500u; clk_s0 = 0xFFu; }
#endif
      }
    }
    u32 ab = (g_auto_b && (s32)(g_auto_until - now) > 0) ? g_auto_b : 0u;
    if (g_menu) {                                       /* the toy runs on, its keys go to the menu */
      u32 k = b & (BTN_A | BTN_B | BTN_C), nk = k & ~mk0; mk0 = k;
      if (nk) menu_key(nk, now);
      keys(ab);
    } else { mk0 = b & (BTN_A | BTN_B | BTN_C); keys((b & (BTN_A | BTN_B | BTN_C)) | ab | ((s32)(g_tap_until - now) > 0 ? 0x100u : 0u)); }
#ifdef V1_PW
    /* dark: up to 5 s behind (the toy's time is run later, at once); after the screen comes on that is caught up first;
     * a tone while dark: real time from there (pw_hold), so it sounds as it should */
    s32 lim = pw_back ? 5000 : 50;
#ifdef V1_CLK_DISC
    if (g_auto_k < 0 && !clk_chk) clock_disc((s32)(now - emu_ms));
#endif
    if ((s32)(now - emu_ms) > lim) emu_ms = now - (u32)lim;
    u32 t0 = g_ms, end = pw_hold ? now - pw_hold : now;
    while ((s32)(end - emu_ms) > 0 && g_ms - t0 < (pw_quiet ? 40u : 20u)) {
#else
    /* run the toy up to now (at most 50 ms behind) */
    if ((s32)(now - emu_ms) > 50) emu_ms = now - 50u;
    u32 t0 = g_ms;
    while ((s32)(now - emu_ms) > 0 && g_ms - t0 < 20u) {
#endif
#ifdef V1_VT_ABS
      /* 1.7.4 (user: Umino clock ahead 1 to 2 hours a day): "g_vt + 1000" also counted the last step's overshoot
       * (up to 150 us) as a full ms, so every toy ran 6 to 9 % fast. Now the toy's time goes on 1000 us per ms
       * exactly; a jump of g_vt (session, fallback) starts the count anew. */
      g_vtt += 1000u;
      if ((s32)(g_vt - g_vtt) > 5000 || (s32)(g_vtt - g_vt) > 5000) g_vtt = g_vt + 1000u;
      u32 target = g_vtt;
#else
      u32 target = g_vt + 1000u;
#endif
#ifdef V1_STALL
      /* 1.7.3 test21: the old fallback (+31 us whenever a step did not move the time) put the pacing time ahead of the
       * CPU's own time; in OSC3 (1 MHz, Umino) an instruction takes 5..12 us, so from then on every step added 31 us
       * and the toy got only about half its clock interrupts (its clock ran 2 to 3 times slow). Now only after
       * several steps in a row without time. */
      { u32 st = 0; while ((s32)(target - g_vt) > 0) { u32 v0 = g_vt; tamalib_step(); if (g_vt != v0) st = 0; else if (++st > 8u) { g_vt += 31u; st = 0; } } }
#else
      while ((s32)(target - g_vt) > 0) { u32 v0 = g_vt; tamalib_step(); if (g_vt == v0) g_vt += 31u; }
#endif
      emu_ms++;
#ifdef V1_TQ_KEEP
      tq_pump();   /* 1.7.7 test31: tones on time to the ms, not only after up to 20 ms of run */
#endif
#ifdef CLK_ECO
      ECO_CHECK(g_ms, g_ms - emu_ms, CORE_HZ);
#endif
#ifdef V1_LINK
      plink_poll(g_ms, 0, lk_got);
#endif
#ifdef V1_CALL_WAKE
#ifdef V1_CALL_CARE
      if (g_tone_now && !bl && !g_ccall) call_wake = 1;   /* AUTO CARE ends the call itself: no wake-up */
#else
      if (g_tone_now && !bl) call_wake = 1;   /* test24: the toy calls while dark: the screen comes on (as the other emulators) */
#endif
#endif
#ifdef V1_PW
      if (g_tone_now && !bl && !pw_hold && (s32)(now - emu_ms) > 1) { pw_hold = now - emu_ms; pw_full(); break; }
#endif
    }
    if (g_tone_now && now - g_tone_since > 3000u) { g_tone_cut = 1; snd_apply(); }   /* a stuck tone stops */
#ifdef V1_TONE_Q
    tq_pump();
#endif
#ifdef V1_CALL_WAKE
    if (call_wake) { call_wake = 0;
#ifdef WAKE_FRESH
      if (!bl) { bl = 1; last_in = now; if (g_dimmed) { g_dimmed = 0; colours(); }
#ifdef V1_PW
        pw_full();
#endif
        draw(1); hw_backlight(1); } }
#else
      if (!bl) { bl = 1; last_in = now; hw_backlight(1); if (g_dimmed) { g_dimmed = 0; colours(); }
#ifdef V1_PW
        pw_full();
#endif
        draw(1); } }
#endif
#endif
#ifdef V1_PW
    if (g_tone_now) pw_tq = emu_ms;
    if (pw_hold && (bl || emu_ms - pw_tq > 2000u)) pw_hold = 0;   /* 2 s of the toy's time without a tone */
    if (pw_back && bl && (s32)(now - emu_ms) <= 1) pw_back = 0;
#endif
    /* 1.6.8: draw a picture only once the toy has finished it (no change for 8 ms of toy time, at the latest after
     * 150 ms): drawn in the middle of an update, the clock looked broken and icons flickered */
    { static u32 dirty_ms; if (!g_dirty) dirty_ms = 0; else if (!dirty_ms) dirty_ms = now ? now : 1;
      if (bl && !g_menu && now - last_draw >= 33u && (g_vt - g_lcd_vt >= 8000u || (dirty_ms && now - dirty_ms > 150u))) { last_draw = now; draw(0); } }
    /* dim, then screen off, without a key */
    if (bl && !g_dimmed && g_set.dim < T_N && now - last_in > T_MS[g_set.dim]) { g_dimmed = 1; colours(); if (g_menu) menu_draw(); else draw(1); }
    if (bl && g_set.off < T_N && now - last_in > T_MS[g_set.off]) { bl = 0; hw_backlight(0);
#ifdef SESS_ONCE
      if (g_auto_k < 0 && !clk_chk) { save_session(); g_sess_ms = now; }
#endif
    }
#ifdef SESS_ONCE
    /* 1.6.8: the toy has no save of its own; the session is written every 15 minutes (quiet for 10 s) and when the
     * screen goes off, so a battery change takes back at most that much */
    if (now - g_sess_ms > 900000u && now - last_in > 10000u && g_auto_k < 0 && !clk_chk && !g_menu) { save_session(); g_sess_ms = now; }
#endif
#ifdef V1_PW
    if (emu_ms == g_ms) {
      if (pw_quiet && g_pw_low && !hw_buttons()) {
        /* deep sleep until the next RTC second or a key; the ms tick then continues from the time of the last RTC step */
        if (pw_sleep()) { u32 r = REG(0x45000304u), t = g_pw_rtcms + (r - g_pw_rtc) * 1000u;
          __asm__ volatile("cpsid i" ::: "memory"); if ((s32)(t - g_ms) > 0) g_ms = t; __asm__ volatile("cpsie i" ::: "memory");
          g_pw_rtc = r; g_pw_rtcms = t; }
      } else __asm__ volatile("wfi");
    }
#else
    if (emu_ms == g_ms) __asm__ volatile("wfi");
#endif
  }
}

__attribute__((naked)) static void Default_Handler(void) { __asm__ volatile("1: b 1b\n"); }
__attribute__((naked)) static void Irq_Off(void) { __asm__ volatile("cpsid i\n bx lr\n"); }
__attribute__((section(".vectors"), used))
const void *const g_vectors[16 + 64] = { (void *)0x18020000u, (void *)Reset_Handler,
  [2 ... 10] = (void *)Default_Handler, [11] = (void *)Irq_Off, [12 ... 13] = (void *)Default_Handler, [14] = (void *)Irq_Off,
  [15] = (void *)SysTick_Handler, [16 ... 79] = (void *)Irq_Off
#ifdef V1_LINK
  , [16 + 37] = (void *)plink_irq
#endif
#ifdef V1_PW
  , [16 + 2] = (void *)pw_rtc_irq, [16 + 26] = (void *)pw_gpio_irq
#endif
};
