/*
 * My Lab firmware on the Tamagotchi Paradise: board adapter (mameise).
 *
 * pdx_lcd: replaces the My Lab panel init. Sets the Paradise pins (panel on
 * the alternate SPI0 pin group, buttons A/B/C/wheel button as inputs with
 * pull-up, panel power and CS), resets the panel and sends the Paradise panel
 * init. The picture is turned by 90 degrees (MADCTL).
 *
 * pdx_present (game only): replaces the My Lab frame push. Wheel button: our
 * settings screen. Picture CROP (middle 128 of the 160 columns, by the game's
 * own DMA) or FIT (the whole picture made smaller, 128 x 102, sent by us),
 * battery in the bar, sound on or off, flash screen. The settings live in the
 * flash sector 0xE00000 (written with the game's own flash routines).
 *
 * pdx_start_check: at switching on, C held for a second starts our flash app
 * from the rescue block (0xFF0000), so the Studio can always write again over
 * UART, without opening the device.
 *
 * Only registers and constants, no .data/.bss, position independent. The few
 * run time values sit in the mailbox RAM (0x20000E00).
 * License: GNU GPL version 3 or later.
 */
typedef unsigned int u32; typedef unsigned short u16; typedef unsigned char u8;
#define REG(a) (*(volatile u32*)(a))
#define BB(reg,bit) (*(volatile u32*)(0x42000000u + (((u32)(reg)-0x40000000u)<<5) + ((u32)(bit)<<2)))
#define GPIO0 0x40018000u
#define GPIO1 0x40019000u
#define PANEL 0x4000E000u
#ifndef MADCTL
#define MADCTL 0x68u   /* BGR, rows/columns exchanged, columns mirrored: turned 90 degrees clockwise */
#endif
#define MAD_UP 0x08u   /* the Paradise's own direction (our screens) */

static void udelay(volatile u32 n){ while(n--) __asm__ volatile("nop"); }
#define MS(x) udelay((u32)(x)*16000u)

/* two bit fields per pin (mode 0x08, pull 0x34) */
static void field2(u32 reg, u32 pin, u32 v){ u32 r=REG(reg); r&=~(3u<<(2*pin)); r|=(v&3u)<<(2*pin); REG(reg)=r; }

/* pulls as on the Paradise: buttons up (P0.8..P0.11), port 1 like the Paradise firmware */
void pdx_pulls(void){
  for(u32 p=8;p<12;p++) field2(GPIO0+0x34,p,1);
  REG(GPIO1+0x34)=0x55540140u;
}
static void pads(void){
  for(u32 p=8;p<12;p++){ BB(GPIO0+0x04,p)=0; field2(GPIO0+0x08,p,0); field2(GPIO0+0x34,p,1); }
  BB(GPIO0+0x00,4)=1; BB(GPIO0+0x04,4)=1;
  BB(GPIO0+0x00,5)=0; BB(GPIO0+0x04,5)=1;
  BB(GPIO1+0x00,5)=0; BB(GPIO1+0x04,5)=1; field2(GPIO1+0x08,5,2);
  BB(GPIO1+0x00,9)=0; BB(GPIO1+0x04,9)=1; field2(GPIO1+0x08,9,2);
  field2(GPIO1+0x08,6,1); field2(GPIO1+0x08,8,1);
  BB(GPIO1+0x04,10)=0; field2(GPIO1+0x08,10,1);
  REG(GPIO1+0x34)=0x55540140u;
  REG(0x45000020u) |= 2u;   /* SPI0 on the alternate pin group (P1), as on the Paradise */
}

#define SPI_CTRL REG(PANEL+0x00)
#define SPI_STAT REG(PANEL+0x0C)
#define SPI_DATA REG(PANEL+0x1C)
#define SPIWAIT 200000u
static void spi_init(void){
  SPI_CTRL &= ~(1u<<18);
  REG(PANEL+0x04) &= ~6u; REG(PANEL+0x04) &= ~1u;
  SPI_CTRL &= ~0x10u; SPI_CTRL &= ~0x08u;
  REG(PANEL+0x20)=0;
  SPI_CTRL = (SPI_CTRL & ~0xF00u) | 0x700u;
  REG(PANEL+0x24) |= 0x80000000u;
  REG(PANEL+0x24) &= ~0xFF0000u;
  REG(PANEL+0x24) |= 0x80000000u;
  REG(PANEL+0x24) &= ~0xFFu;
  SPI_CTRL |= 1u;
  SPI_CTRL |= 0xC0u;
}
static void spi_put(u32 b){ for(u32 g=0; (SPI_STAT & 2u) && g<SPIWAIT; g++){} SPI_DATA=b; }
static void spi_end(void){ udelay(8); for(u32 g=0; (SPI_STAT & 0x10u) && g<SPIWAIT; g++){} SPI_CTRL |= 0xC0u; }
static void spi_tx(const u8* p, u32 n){ for(u32 i=0;i<n;i++) spi_put(p[i]); spi_end(); }
static void cmd(u8 c, const u8* par, u32 n){
  SPI_CTRL = (SPI_CTRL & ~0xF00u) | 0x700u;   /* 8 bit, as at the panel init */
  BB(GPIO0+0x00,5)=0; spi_tx(&c,1);
  if(n){ BB(GPIO0+0x00,5)=1; spi_tx(par,n); BB(GPIO0+0x00,5)=0; }
}
static void cmd1(u8 c, u8 v){ cmd(c,&v,1); }
static void win(u32 c0, u32 c1, u32 r0, u32 r1){
  u8 a[4]={0,(u8)c0,0,(u8)c1}, b[4]={0,(u8)r0,0,(u8)r1};
  cmd(0x2a,a,4); cmd(0x2b,b,4);
}
/* data phase: RAMWR, then pixels with spi_put, then px_end */
static void px_begin(void){ SPI_CTRL = (SPI_CTRL & ~0xF00u) | 0x700u; u8 c=0x2c; BB(GPIO0+0x00,5)=0; spi_tx(&c,1); BB(GPIO0+0x00,5)=1; }
static void px_end(void){ spi_end(); BB(GPIO0+0x00,5)=0; }
static void px(u32 v){ spi_put(v>>8); spi_put(v&255u); }

/* Paradise panel init (from our flash app), turned */
static const u8 init_tab[] = {
  0x36,1,MADCTL, 0x3a,1,0x05, 0x26,1,0x01, 0x20,0,
  0xb1,3,0x08,0x3b,0x3b, 0xb2,3,0x08,0x3b,0x3b, 0xb3,6,0x08,0x3b,0x3b,0x08,0x3b,0x3b,
  0xb4,1,0x03, 0xc0,3,0xe0,0x00,0x84, 0xc1,1,0xc4, 0xc2,2,0x0d,0x00, 0xc3,2,0x8d,0x2a,
  0xc4,2,0x8d,0xee, 0xc5,1,0x06,
  0xe0,16,0x0d,0x17,0x16,0x28,0x3f,0x39,0x30,0x31,0x2c,0x28,0x2f,0x39,0x00,0x04,0x01,0x10,
  0xe1,16,0x0a,0x15,0x18,0x25,0x3f,0x37,0x2e,0x30,0x2f,0x2c,0x33,0x3f,0x00,0x03,0x04,0x10,
  0x35,1,0x00,
  0 };
/* the game's window in the turned direction: logical columns are the panel rows (offset 1), rows the columns (offset 2) */
static void win_crop(void){ win(1,128,2,129); }
static void r_clear_all(void){
  cmd1(0x36,MAD_UP); win(2,129,1,128); px_begin(); for(u32 i=0;i<128u*128u;i++) px(0); px_end();
}

/* ---- run time values in the mailbox RAM ---- */
#define ST ((volatile u32*)0x20000E00u)
#define ST_MAGIC 0x31525850u   /* "PXR1" */
enum { S_MAGIC, S_SET, S_WHEEL, S_FRAMES, S_SHOWN, S_BATMV };
/* settings: bit 0 FIT, bit 1 battery bar, bit 2 sound off */
#define SET_FIT 1u
#define SET_BAT 2u
#define SET_MUTE 4u
#define FLASH_SET 0x60E00000u
#define SET_MAGIC 0x31535850u  /* "PXS1" */

static u32 settings(void){
  if(ST[S_MAGIC]!=ST_MAGIC){
    const volatile u32* f=(const volatile u32*)FLASH_SET;
    ST[S_SET] = f[0]==SET_MAGIC ? (f[1] & 7u) : 0u;
    ST[S_WHEEL]=0; ST[S_FRAMES]=0; ST[S_SHOWN]=0xFFu; ST[S_BATMV]=0;
    ST[S_MAGIC]=ST_MAGIC;
  }
  return ST[S_SET];
}
/* the game's flash routines (core, v1.0.00): erase 4 KB, program */
typedef u32 (*erase_f)(u32, u32, u32);
typedef u32 (*prog_f)(u32, u32, u32, u32, u32);
static void settings_save(u32 s){
  u32 buf[64];
  for(u32 i=0;i<64u;i++) buf[i]=0xFFFFFFFFu;
  buf[0]=SET_MAGIC; buf[1]=s;
  __asm__ volatile("cpsid i");
  ((erase_f)0x34D1u)(0, FLASH_SET, 1);
  ((prog_f)0x3949u)(0, FLASH_SET, 256, (u32)buf, 1);
  __asm__ volatile("cpsie i");
}

/* ---- 5x7 letters, our own ---- */
static const u8 font[][5] = {
  {0x7e,0x11,0x11,0x11,0x7e},{0x7f,0x49,0x49,0x49,0x36},{0x3e,0x41,0x41,0x41,0x22},{0x7f,0x41,0x41,0x22,0x1c},
  {0x7f,0x49,0x49,0x49,0x41},{0x7f,0x09,0x09,0x09,0x01},{0x3e,0x41,0x49,0x49,0x7a},{0x7f,0x08,0x08,0x08,0x7f},
  {0x00,0x41,0x7f,0x41,0x00},{0x20,0x40,0x41,0x3f,0x01},{0x7f,0x08,0x14,0x22,0x41},{0x7f,0x40,0x40,0x40,0x40},
  {0x7f,0x02,0x0c,0x02,0x7f},{0x7f,0x04,0x08,0x10,0x7f},{0x3e,0x41,0x41,0x41,0x3e},{0x7f,0x09,0x09,0x09,0x06},
  {0x3e,0x41,0x51,0x21,0x5e},{0x7f,0x09,0x19,0x29,0x46},{0x46,0x49,0x49,0x49,0x31},{0x01,0x01,0x7f,0x01,0x01},
  {0x3f,0x40,0x40,0x40,0x3f},{0x1f,0x20,0x40,0x20,0x1f},{0x3f,0x40,0x38,0x40,0x3f},{0x63,0x14,0x08,0x14,0x63},
  {0x07,0x08,0x70,0x08,0x07},{0x61,0x51,0x49,0x45,0x43},
  {0x3e,0x51,0x49,0x45,0x3e},{0x00,0x42,0x7f,0x40,0x00},{0x42,0x61,0x51,0x49,0x46},{0x21,0x41,0x45,0x4b,0x31},
  {0x18,0x14,0x12,0x7f,0x10},{0x27,0x45,0x45,0x45,0x39},{0x3c,0x4a,0x49,0x49,0x30},{0x01,0x71,0x09,0x05,0x03},
  {0x36,0x49,0x49,0x49,0x36},{0x06,0x49,0x49,0x29,0x1e},
  {0x00,0x60,0x60,0x00,0x00},{0x23,0x13,0x08,0x64,0x62},{0x00,0x36,0x36,0x00,0x00},{0x08,0x08,0x08,0x08,0x08},
  {0x02,0x01,0x51,0x09,0x06},{0x00,0x7f,0x3e,0x1c,0x08}};
static int glyph(char c){
  if(c>='A'&&c<='Z') return c-'A';
  if(c>='0'&&c<='9') return 26+c-'0';
  switch(c){ case '.':return 36; case '%':return 37; case ':':return 38; case '-':return 39; case '?':return 40; case '>':return 41; }
  return -1;
}
/* ---- battery (as the Paradise firmware measures it, see emu/src/emu/batt.h) ---- */
static u32 bat_mv(void){
  REG(0x45000100u) |= 1u << 12;
  REG(0x4003A000u) = (REG(0x4003A000u) & ~0xE000u) | 0x8000u;
  REG(0x4003A004u) |= 0x8000u;
  u32 sum=0, n=0;
  for(int i=0;i<8;i++){
    REG(0x4003A004u) |= 1u;
    u32 t=0; while(!(REG(0x4003A004u) & 2u) && ++t<100000u){}
    if(t>=100000u) break;
    sum += (REG(0x4003A008u)>>6) & 0x3FFu; n++;
  }
  return n ? sum*3300u/(n*1024u) : 0u;
}
static u32 bat_pct(u32 mv){ return mv>=3000u ? 100u : mv<=2200u ? 0u : (mv-2200u)*100u/800u; }
static void bat_text(char* s, u32 mv){
  u32 k=0, p=bat_pct(mv);
  if(!mv){ s[0]='?'; s[1]=0; return; }
  s[k++]=(char)('0'+mv/1000u); s[k++]='.'; s[k++]=(char)('0'+(mv/100u)%10u); s[k++]=(char)('0'+(mv/10u)%10u); s[k++]='V'; s[k++]=' ';
  if(p>=100u) s[k++]='1';
  if(p>=10u) s[k++]=(char)('0'+(p/10u)%10u);
  s[k++]=(char)('0'+p%10u); s[k++]='%'; s[k]=0;
}

/* ---- the game's own driver (v1.0.00, game XIP) ---- */
typedef void (*blit_f)(u32, u32, u32, u32, u32);
typedef u32 (*ready_f)(u32);
typedef void (*cfg_f)(u32);
#define GAME_SPI_CFG 0x10068B57u
typedef void (*pwm_off_f)(u32, u32);
#define GAME_BLIT 0x10014D51u
#define GAME_READY 0x10068B43u
#define SPI_HANDLE 0x1801C920u
/* ---- while the game runs, everything goes through the game's own display driver ----
 * (on the device our own register writes did not reach the panel properly once the game had set up its DMA).
 * Commands byte by byte as the game's panel init does (8 bit, D/C on P0.5), pixels by the game's DMA (16 bit). */
typedef u32 (*tx_f)(u32, u32, u32, u32);
typedef u32 (*gpio_f)(u32, u32, u32, u32);
typedef u32 (*dma_f)(u32, u32, u32);
typedef void (*ramwr_f)(void);
#define G_TX 0x10068B4Du
#define G_GPIO 0x10068AADu
#define G_DMA 0x10068B61u
#define G_RAMWR 0x10014DC5u
static void wait_idle(void){ for(u32 g=0; ((ready_f)GAME_READY)(SPI_HANDLE)!=1u && g<4000000u; g++){} }
static void g_width(u32 w){ wait_idle(); *(volatile u8*)(SPI_HANDLE+26u)=(u8)w; ((cfg_f)GAME_SPI_CFG)(SPI_HANDLE); wait_idle(); }
static void g_byte(u32 b, u32 dc){
  volatile u16 h=(u16)b;
  ((gpio_f)G_GPIO)(5,1,2,dc);
  ((tx_f)G_TX)(SPI_HANDLE,(u32)&h,1,0);
  wait_idle();
}
static void g_cmd(u8 c, const u8* p, u32 n){ g_width(8); g_byte(c,0); for(u32 i=0;i<n;i++) g_byte(p[i],1); }
static void g_cmd1(u8 c, u8 v){ g_cmd(c,&v,1); }
static void g_win(u32 c0, u32 c1, u32 r0, u32 r1){
  u8 a[4]={0,(u8)c0,0,(u8)c1}, b[4]={0,(u8)r0,0,(u8)r1};
  g_cmd(0x2a,a,4); g_cmd(0x2b,b,4);
}
static void g_ramwr(void){ ((ramwr_f)G_RAMWR)(); }
static void g_px(const u16* buf, u32 n){
  g_width(16);
  ((gpio_f)G_GPIO)(5,1,2,1);
  ((dma_f)G_DMA)(SPI_HANDLE,(u32)buf,n);
  wait_idle();
}
static void g_win_fit(void){ g_win(1+13,1+13+101,2,129); }
static void g_win_crop(void){ g_win(1,128,2,129); }
static void fill_rows(u32 y0, u32 y1, u32 c){
  u16 b[128]; for(u32 i=0;i<128u;i++) b[i]=(u16)c;
  g_win(2,129,1+y0,1+y1); g_ramwr();
  for(u32 y=y0;y<=y1;y++) g_px(b,128);
}
static void clear_all(void){ g_cmd1(0x36,MAD_UP); fill_rows(0,127,0); }
/* one text line of 8 rows at row y (our direction), colours fg/bg, from x0 */
static void text_row(u32 y, const char* s, u32 fg, u32 bg, u32 x0){
  u16 b[128];
  g_win(2,129,1+y,1+y+7); g_ramwr();
  for(u32 r=0;r<8u;r++){
    const char* p=s; u32 col=0; int g=-1; u16* o=b;
    for(u32 xx=0;xx<128u;xx++){
      u32 on=0;
      if(xx>=x0 && *p){
        if(col==0) g=glyph(*p);
        if(col<5u && g>=0 && r<7u) on=(font[g][col]>>r)&1u;
        if(++col==6u){ col=0; p++; }
      }
      o[xx]=(u16)(on?fg:bg);
    }
    g_px(b,128);
  }
}

/* buttons: 1 while pressed */
static u32 keys(void){ u32 d=REG(GPIO0+0x00); return (~d>>8) & 0xFu; }   /* bit 0 wheel, 1 A, 2 C, 3 B */
#define K_WHEEL 1u
#define K_A 2u
#define K_C 4u
#define K_B 8u
static void wdt(void){ REG(0x4000800Cu)=0x5AFA55AAu; REG(0x4000900Cu)=0x5AFA55AAu; }
static void wait_free(void){ for(u32 n=0;n<3u;){ wdt(); MS(10); n = keys() ? 0 : n+1u; } }

void pdx_start_flash(void);
#ifndef PDX_APPS
#define PDX_APPS 1
#endif
#if PDX_APPS
/* 1.7.7 test21 PDX_APPS: programs (the Paramix emulators) next to the My Lab firmware. The Studio puts them into the
 * free flash and writes their list here: "PXAP", count, then per program its 64 KB image (flash offset) and its name.
 * Starting one works as the Paramix stub does: image into the PRAM, restart. A program goes back with a restart,
 * that is the My Lab again. */
#define APP_TAB 0x601FF000u
#define APP_MAGIC 0x50415850u   /* "PXAP" */
#define APP_MAX 12u
static u32 apps_n(void){ const volatile u32* t=(const volatile u32*)APP_TAB; return t[0]==APP_MAGIC && t[1]<=APP_MAX ? t[1] : 0u; }
static u32 app_off(u32 i){ return ((const volatile u32*)APP_TAB)[2u+4u*i]; }
static void app_name(u32 i, char* o){ const volatile u8* n=(const volatile u8*)(APP_TAB+12u+16u*i); u32 k=0; while(k<12u && n[k]){ char c=(char)n[k]; o[k++]= c>='a'&&c<='z' ? (char)(c-32) : c; } o[k]=0; }
static int app_ok(u32 off){
  if(off<0x10000u || off>0xFE0000u || (off & 0xFFFu)) return 0;
  u32 sp=REG(0x60000000u+off), pc=REG(0x60000000u+off+4u);
  return (sp>>24)==0x18u && pc<0x10000u;
}
static void app_start(u32 off){
  if(!app_ok(off)) return;
  __asm__ volatile("cpsid i");
  REG(0xE000E010u)=0;
  for(u32 i=0;i<8u;i++){ REG(0xE000E180u+4u*i)=0xFFFFFFFFu; REG(0xE000E280u+4u*i)=0xFFFFFFFFu; }
  REG(0x45000000u)=0x8041u; REG(0x4500000Cu)=4u;   /* as the Paramix stub before its restart */
  for(u32 g=0; REG(0x4500000Cu)!=0x44u && g<0x400000u; g++){}
  for(u32 i=0;i<0x10000u;i+=4u) REG(i)=REG(0x60000000u+off+i);
  __asm__ volatile("dsb\n isb");
  REG(0xE000ED08u)=0;
  REG(0xE000ED0Cu)=(REG(0xE000ED0Cu) & 0x700u) | 0x05FA0004u;
  __asm__ volatile("dsb");
  for(;;){}
}
#endif
#define FG 0xFFFFu
#define BG 0x0000u
#define HI 0x07E0u
#if PDX_APPS
/* the program list: wheel or A next, B start, C back */
static void apps_menu(u32 n){
  u32 row=0, dirty=0xFFFu;
  fill_rows(0,127,BG);
  text_row(4,"PROGRAMS",HI,BG,40);
  text_row(118,"B START C BACK",FG,BG,22);
  for(;;){
    for(u32 i=0;i<n;i++){
      if(!(dirty & (1u<<i))) continue;
      char line[16]; line[0]= i==row ? '>' : ' '; line[1]=' '; app_name(i,line+2);
      text_row(16+i*8u,line,i==row?HI:FG,BG,4);
    }
    dirty=0;
    wait_free();
    u32 k=0; while(!(k=keys())) { wdt(); MS(10); }
    MS(20);
    if(k & K_C) break;
    if(k & (K_A|K_WHEEL)){ dirty |= 1u<<row; row=(row+1u)%n; dirty |= 1u<<row; }
    if(k & K_B){ fill_rows(0,127,BG); text_row(60,"STARTING",FG,BG,40); app_start(app_off(row)); dirty |= 1u<<row; }
  }
}
#endif
static void menu(void){
#if PDX_APPS
  enum { R_SCREEN, R_BAT, R_SOUND, R_PROGS, R_FLASH, R_EXIT };
  static const char names[6][12] = { "SCREEN", "BATTERY", "SOUND", "PROGRAMS", "FLASH MODE", "EXIT" };
  u32 na=apps_n(), nr=6u, dy=12u;
#else
  enum { R_SCREEN, R_BAT, R_SOUND, R_FLASH, R_EXIT, R_PROGS=99 };
  static const char names[5][12] = { "SCREEN", "BATTERY", "SOUND", "FLASH MODE", "EXIT" };
  u32 na=0, nr=5u, dy=14u;
#endif
  u32 s=settings(), s0=s, row=0, mv=bat_mv();
  g_cmd1(0x36,MAD_UP);
  for(;;){
  fill_rows(0,127,BG);
  text_row(4,"MY LAB",HI,BG,46);
  { char bt[16], l2[24]; u32 k=0; const char* a="BATTERY "; bat_text(bt,mv); while(*a) l2[k++]=*a++; for(const char* q=bt;*q;) l2[k++]=*q++; l2[k]=0; text_row(100,l2,FG,BG,4); }
  text_row(116,"A NEXT B SET C BACK",FG,BG,7);
  u32 dirty=0x3Fu, again=0;
  for(;;){
    for(u32 i=0;i<nr;i++){
      if(!(dirty & (1u<<i))) continue;
      char line[24]; u32 k=0; const char* n=names[i];
      int off = i==R_PROGS && !na;
      line[k++]= i==row ? '>' : ' '; line[k++]=' ';
      while(*n) line[k++]=*n++;
      const char* v = i==R_SCREEN ? ((s&SET_FIT)?" FIT":" CROP") : i==R_BAT ? ((s&SET_BAT)?" ON":" OFF") : i==R_SOUND ? ((s&SET_MUTE)?" OFF":" ON") : off ? " NONE" : "";
      if(*v){ while(k<12u) line[k++]=' '; while(*v) line[k++]=*v++; }
      line[k]=0;
      text_row(24+i*dy,line,i==row?HI:FG,BG,4);
    }
    dirty=0;
    wait_free();
    u32 k=0; while(!(k=keys())) { wdt(); MS(10); }
    MS(20);
    if(k & (K_C|K_WHEEL)) break;
    if(k & K_A){ dirty |= 1u<<row; row = (row+1u) % nr; dirty |= 1u<<row; }
    if(k & K_B){
      dirty |= 1u<<row;
      if(row==R_SCREEN) s ^= SET_FIT;
      else if(row==R_BAT) s ^= SET_BAT;
      else if(row==R_SOUND){ s ^= SET_MUTE; if(s & SET_MUTE) ((pwm_off_f)0x1001A7B1u)(7,0); }
#if PDX_APPS
      else if(row==R_PROGS){ if(!na) continue; if(s!=s0){ ST[S_SET]=s; settings_save(s); s0=s; } apps_menu(na); again=1; break; }
#endif
      else if(row==R_FLASH){ if(s!=s0) settings_save(s); fill_rows(0,127,BG); pdx_start_flash(); }
      else break;
    }
  }
  if(!again) break;
  }
  wait_free();
  if(s!=s0){ ST[S_SET]=s; settings_save(s); }
  clear_all();
  ST[S_SHOWN]=0xFFu;   /* window and bars anew */
}

/* the frame push of the game (r0 = its 128 x 160 picture, RGB565) */
void pdx_present(const u16* buf){
  u32 s=settings();
  /* wheel button: settings screen (on the press, once) */
  u32 w = keys() & K_WHEEL;
  if(w && !ST[S_WHEEL]){ ST[S_WHEEL]=1; menu(); s=settings(); }
  else if(!w) ST[S_WHEEL]=0;
  u32 fit = s & SET_FIT;
  if(ST[S_SHOWN]!=fit){
    if(fit) clear_all();
    g_cmd1(0x36,MADCTL);
    if(fit) g_win_fit(); else g_win_crop();
    ST[S_SHOWN]=fit; ST[S_FRAMES]=0;
  }
  if(!fit){ ((blit_f)GAME_BLIT)(0,0,127,127,(u32)(buf+128u*16u)); return; }
  /* FIT: the nearest pixel: 160 -> 128 across, 128 -> 102 down, one DMA per row */
  u16 row[102];
  g_ramwr();
  for(u32 oy=0; oy<128u; oy++){
    const u16* r=buf+(oy+(oy>>2))*128u;
    for(u32 ox=0; ox<102u; ox++) row[ox]=r[(ox*128u+64u)/102u];
    g_px(row,102);
  }
  /* battery in the lower bar, about every 3 seconds */
  if((s & SET_BAT) && (ST[S_FRAMES]++ % 50u)==0u){
    char bt[16]; bat_text(bt, bat_mv());
    g_cmd1(0x36,MAD_UP); text_row(118,bt,FG,BG,4); g_cmd1(0x36,MADCTL); g_win_fit();
  }
}

/* sound: the game's PWM start, timer 7 is the sound; nothing while it is off */
u32 pdx_sound_off(u32 timer){ return timer==7u && (settings() & SET_MUTE); }

void pdx_lcd(void){
  __asm__ volatile("cpsid i");
  pads();
  spi_init();
  BB(GPIO0+0x00,4)=1; MS(10); BB(GPIO0+0x00,4)=0; MS(20); BB(GPIO0+0x00,4)=1; MS(150);
  cmd(0x11,0,0); MS(150);
  const u8* p=init_tab;
  while(*p){ u8 c=p[0], n=p[1]; cmd(c,p+2,n); p+=2+n; }
  r_clear_all();
  cmd1(0x36,MADCTL); win_crop();
  cmd(0x29,0,0); MS(20);
  ST[S_SHOWN]=0xFFu;
  __asm__ volatile("cpsie i");
}

/* ---- flash app from the rescue block ---- */
#define RESCUE 0x60FF0000u
#define RESCUE_SIZE 0xE000u
void pdx_start_flash(void){
  if(REG(RESCUE+0xE000u)!=0x494E4F53u || REG(RESCUE+0xE004u)!=0x56454458u) return;   /* "SONIXDEV" */
  u32 sp=REG(RESCUE), pc=REG(RESCUE+4u);
  if((sp>>24)!=0x18u || pc>=RESCUE_SIZE) return;
  __asm__ volatile("cpsid i");
  REG(0xE000E010u)=0;
  for(u32 i=0;i<8u;i++){ REG(0xE000E180u+4u*i)=0xFFFFFFFFu; REG(0xE000E280u+4u*i)=0xFFFFFFFFu; }
  for(u32 i=0;i<RESCUE_SIZE;i+=4u) REG(i)=REG(RESCUE+i);
  __asm__ volatile("dsb\n isb");
  REG(0xE000ED08u)=0;
  __asm__ volatile("msr msp, %0\n bx %1" :: "r"(sp), "r"(pc|1u));
  for(;;){}
}
static int c_held(void){ return !(REG(GPIO0+0x00) & (1u<<10)); }
void pdx_start_check(void){
  BB(GPIO0+0x04,10)=0; field2(GPIO0+0x08,10,0); field2(GPIO0+0x34,10,1);
  MS(5);
  for(u32 i=0;i<50u;i++){ if(!c_held()) return; MS(20); }
  pdx_start_flash();
}
