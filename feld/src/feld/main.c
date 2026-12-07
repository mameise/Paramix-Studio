/* Paramix menu for the Paradise (field switch, items, Tamapoints, app launch).
 *
 * Started by the stub (A+C on the home screen), runs from PRAM.
 * Everything that depends on the edition (ID page, fields, factory settings,
 * location of bag and money, item catalog) lives in the settings block
 * g_cfg and is filled in by the Studio when it installs the menu. The
 * defaults here are for Land.
 *
 * Switching from field cur to field tgt:
 *  1. Compress the save (all used pages from user_start on) into slot[cur]
 *     and verify it by reading it back.
 *  2. Rewrite the save area: contents of slot[tgt], or, if the field has
 *     never run, the factory settings pages for tgt.
 *  3. Set the ID page to tgt.
 *  4. Free slot[tgt], restart.
 * If power fails between 1 and 4, the old save is still in slot[cur] and the
 * ID still points to cur: on the next start the program offers to restore it.
 *
 * Items and Tamapoints: the settings block 0xEFE000 (copy at 0xEFF000) holds
 * money (u32), the item list (u16 per slot, ends at 0) and the counts
 * (4 bits per slot). Protected by CRC-16/ARC over bytes 4 to 4096 (at 0,
 * inverse at 2). Same as in the TamaParadise app: counts 1 to 15 only, new
 * items go into the first free slot, nothing is deleted. */
#include "io.h"
#include "hw.h"
#include "flash.h"
#include "font.h"
#if !defined(HOST) || defined(FELD_CLEAN)
#include "../../../emu/src/emu/paraclock.h"
#endif
#ifndef HOST
#ifdef PARA_BACK
#include "../../../emu/src/emu/paraback.h"
#endif
#endif

#define FELD_MAGIC 0x444C4546u      /* "FELD" */
#define SLOT_MAGIC 0x544C5346u      /* "FSLT" */
#define CAT_MAGIC  0x54414350u      /* "PCAT" */
#if defined(FELD_LOOK) && defined(FELD_CLEAN)
#undef FELD_LOOK                    /* 1.7.7: a ROM without the Paradise has no Tama */
#endif
#define PAGE 0x1000u
#define NPAGE_MAX 500u
#define SET_A 0xEFE000u
#define SET_B 0xEFF000u
#define F_FIELDS 1u
#define F_BAG    2u
#define F_TAMA   4u                 /* 1.6.8: TAMA menu (level, care, character) */
#define F_SAVES  8u                 /* 1.6.8: the slots are saves (any field), not fields */
#define F_LAUNCH 16u                /* 1.6.8: launcher ROM: the menu is the home screen (C stays, display off when idle) */
#define F_NEON_TRAVEL 0x20000u      /* 1.7.7 NEON_TRAVEL (ParaLab 0.2.79): Neon, young and adult Tamas may travel */
#define NEON_TRAVEL_SAVE 0xFC4u
#define NEON_TRAVEL_ON 0xB6u
#ifdef TOY_ONE
/* 1.7.7 TOY_ONE (from ParaLab 0.2.103 by ZW Cai): outdoor toys take one slot when TAMA, 1-SLOT TOYS is on. The Studio
 * puts a small helper into the placement scene of the game; it reads this byte (ParaLab keeps it at 0xFCC, there our
 * AUTO CARE schedule lies). */
#define F_TOY_ONE 0x40000u
#define TOY_ONE_SAVE 0xFE4u
#define TOY_ONE_ON 0xD3u
#endif
#define F_CLEAN  32u                /* 1.7.2: ROM without the Paradise: the menu starts by itself and keeps the clock */
#define SAVE_OFF 0xF06u             /* settings block: number of the active save + 1 (save mode) */

#define APPS_MAX 6
typedef struct { u16 off; u8 val; u8 pad; } Patch;
typedef struct {
  u32 magic, version;
  u32 slot_off, slot_size, nslots;
  u32 user_start, user_end, id_page;
  u32 stub_off;                      /* stub: word +8 = program source (XIP), 0 = none */
  u32 flags;
  u32 id_c; u16 id_h0, id_h1;        /* ID page: footer u16 h0, u16 h1, C-id, ~(C-id) */
  u32 nfields;
  u32 field_id[4];
  char field_name[4][12];
  u32 field_col[4];
  Patch fac_common[16];              /* factory settings: off 0 = end of list */
  Patch fac_field[4][4];
  u32 money_off, list_off, count_off;
  u32 cat_off, cat_n;                /* catalog: 8 byte header, then 28 bytes per entry (u16 id, u8 fixed, u8 len, u16 image, u16 0, 20 chars) */
  u32 field_byte;                    /* offset of the field in the settings block (Land 439, Jade 443, Tropical 499) */
  u32 pack_off;                      /* image table in flash (for the item pictures), 0 = none */
  /* from version 4: fields 5 and 6 (six fields: Land, Water, Sky next to Tropical, Glacier, Forest) */
  u32 six_off;                       /* offset of the field set byte in the settings block, 0 = none */
  u32 field_id2[2];
  char field_name2[2][12];
  u32 field_col2[2];
  Patch fac_field2[2][4];
  u32 slot_off2, slot_n1;            /* slots slot_n1.. lie at slot_off2 (0 = all at slot_off) */
  u8 six_map[8];                     /* field of (set byte * 4 + field byte), 0xFF = none */
  /* from version 5 (1.6.0): more programs (each a full PRAM image in the flash, started through the
   * stub entry at +0x0C), and the name of the stub's own program ("" = by its kind) */
  char name0[12];
  u32 napps;
  struct { u32 src; char name[12]; } apps[APPS_MAX];
  /* from version 6 (1.6.8): TAMA menu. tama_off: the pet in the settings block (+4/+6 character,
   * +0x10 sickness, +0x18 bits 2..4 stage, +0x1C hunger 0..6, +0x1D happiness 0..20), level_off:
   * planet level (low nibble = level, high nibble = level already celebrated) */
  u32 tama_off, level_off;
  /* from version 7 (1.6.8): the flash app as a 64 KB image (start device: menu entry DOWNLOAD), 0 = none */
  u32 dl_src;
  /* from version 8 (1.6.8): six more programs (the small V1Emu ones fit many times) */
  struct { u32 src; char name[12]; } apps2[6];
  /* from version 9 (1.6.9 test13): the main program of the start device when it is one of the list (DOOM stays
   * at 0x0A0000): shown first and started by itself when vflags bit 0 is set (0 = the stub's own) */
  u32 main_src, vflags;
  /* from version 10 (1.7.2 FELD_CLEAN): a ROM without the Paradise (flag F_CLEAN): the menu's own clock sector
   * ("PMXK": time base, seconds counter at that time, display time, check), 0 = none */
#ifdef FELD_CLEAN
  u32 clock_sec;
#endif
} Cfg;

#ifdef HOST
#define CFG_QUAL
#else
#define CFG_QUAL const
#endif
#if !defined(FELD_MENU7) || !defined(HOST)
__attribute__((section(".pmxcfg"), used))
#endif
#ifdef FELD_CLEAN
#define CFG_SIZE_OK (sizeof(Cfg)==612 && offsetof(Cfg,clock_sec)==608)
#define CFG_VER 10
#define CFG_TAIL , 0
#else
#define CFG_SIZE_OK (sizeof(Cfg)==608)
#define CFG_VER 9
#define CFG_TAIL
#endif
volatile CFG_QUAL Cfg g_cfg = { FELD_MAGIC, CFG_VER, 0x830000u, 0x58000u, 3, 0xD4A000u, 0x1000000u, 0xD49000u, 0xB0000u,
  F_FIELDS|F_BAG, 0x70169E2Cu, 1, 4, 3, {1,2,3,0}, {"LAND","WATER","SKY",""},
  {0x5647u, 0x2BDFu, 0x7E9Fu, 0xFD45u},
  {{8,0x11,0},{16,0xc0,0},{17,0xa8,0},{168,1,0},{576,0x3f,0},{577,0x1f,0},{1856,1,0}},
  {{{4,0x0c,0},{170,2,0},{439,0,0}}, {{4,4,0},{170,1,0},{439,1,0}}, {{4,4,0},{170,1,0},{439,2,0}}},
  0xb4u, 0x240u, 0x740u, 0, 0, 439u, 0, 0, {0,0}, {"",""}, {0,0}, {{{0,0,0}}}, 0, 0, {0}, "", 0, {{0,""}}, 0, 0, 0, {{0,""}}, 0, 0 CFG_TAIL };
#define XIP_DEC 0x11000u
#include <stddef.h>
_Static_assert(offsetof(Cfg,flags)==36 && offsetof(Cfg,id_c)==40 && offsetof(Cfg,nfields)==48 && offsetof(Cfg,field_name)==68
  && offsetof(Cfg,field_col)==116 && offsetof(Cfg,fac_common)==132 && offsetof(Cfg,fac_field)==196
  && offsetof(Cfg,money_off)==260 && offsetof(Cfg,cat_n)==276 && offsetof(Cfg,field_byte)==280 && offsetof(Cfg,six_off)==288 && offsetof(Cfg,field_name2)==300
  && offsetof(Cfg,field_col2)==324 && offsetof(Cfg,fac_field2)==332 && offsetof(Cfg,slot_off2)==364 && offsetof(Cfg,six_map)==372 && CFG_SIZE_OK && offsetof(Cfg,main_src)==600 && offsetof(Cfg,dl_src)==500 && offsetof(Cfg,tama_off)==492 && offsetof(Cfg,name0)==380 && offsetof(Cfg,napps)==392 && offsetof(Cfg,apps)==396, "settings block layout");
#define NF_MAX 6u

/* Saved field (header page at the start of its slot). res[0] = POOL_MAGIC (1.2.12): the
 * packed data lies in the pages dpg[0..res[1]-1] of the shared pool (all slot pages except
 * the header pages), so one field can use the room the other fields do not need. Without
 * it (older menus) the data follows the header in the field's own slot. */
#define POOL_MAGIC 0x4C4F4F50u      /* "POOL" */
#define PEND_MAGIC 0x444E4550u      /* "PEND" in res[2]: switch from this field under way (1.6.8) */
#define DPG_MAX 1024u
typedef struct {
  u32 magic, field, npages, bytes, sum, res[3];
  struct { u16 page, clen; } e[NPAGE_MAX];
  u16 dpg[DPG_MAX];
} SlotHdr;
_Static_assert(sizeof(SlotHdr)<=4096u, "slot header fits one page");
#ifdef FELD_MENU7
#define SLOT_TIME_OFF 4080u
#define SLOT_TIME_MAGIC 0x43544D50u /* PMTC: sender/receiver counter origin */
_Static_assert(sizeof(SlotHdr)<=SLOT_TIME_OFF, "clock metadata fits header tail");
#endif /* FELD_MENU7 */

#define GPIO2 0x4001A000u

static u16 g_fb[128*128];
static u8  g_page[PAGE] __attribute__((aligned(4)));             /* uncompressed page (1.6.8: all flash buffers word aligned, the flash DMA needs it: error 41) */
static u8  g_cmp[PAGE+PAGE/8+16] __attribute__((aligned(4)));    /* one compressed page */
static u8  g_out[PAGE] __attribute__((aligned(4)));              /* write buffer */
static SlotHdr g_hdr;
static u16 g_head[4096], g_prev[4096];
static u8  g_ff[PAGE] __attribute__((aligned(4)));               /* empty page: erase = write an empty page */
static u8  g_set[PAGE] __attribute__((aligned(4)));              /* settings block being edited */

#ifdef HOST
#include "host.h"
#else
#define FLASH_BASE ((volatile u8*)0x60000000u)
#endif
static u32 rd32(u32 a){ return *(const volatile u32*)(FLASH_BASE + a); }
static u32 rd16(u32 a){ return *(const volatile u16*)(FLASH_BASE + a); }
static const volatile u8* fl(u32 a){ return (const volatile u8*)(FLASH_BASE + a); }

/* ---------------------------------------------------------------- Display */
#define RGB(r,g,b) ((u16)((((r)>>3)<<11)|(((g)>>2)<<5)|((b)>>3)))
static void rect(int x0,int y0,int x1,int y1,u16 c){
  if(x0<0)x0=0; if(y0<0)y0=0; if(x1>128)x1=128; if(y1>128)y1=128;
  for(int y=y0;y<y1;y++) for(int x=x0;x<x1;x++) g_fb[y*128+x]=c;
}
static int glyph(int c){ return c<32 ? 92+c : c-32; }
static int slen(const char *s){ int n=0; while(s[n]) n++; return n; }
static int text_w(const char *s, int sc){ int n=slen(s); return n ? n*6*sc-sc : 0; }
static void textn(int x,int y,const char *s,int n,u16 c,int sc){
  for(int i=0;i<n && s[i];i++,x+=6*sc){
    int ch=(u8)s[i]; if(ch>=0x60 && ch!='x') ch-=32;
    const u8 *g=g_font[glyph(ch)&127];
    for(int r=0;r<7;r++) for(int k=0;k<5;k++) if(g[r]&(16>>k)) rect(x+k*sc,y+r*sc,x+k*sc+sc,y+r*sc+sc,c);
  }
}
static void text(int x,int y,const char *s,u16 c,int sc){ textn(x,y,s,999,c,sc); }
static void ctext(int y,const char *s,u16 c,int sc){ text((128-text_w(s,sc))/2,y,s,c,sc); }
static void show(void){ hw_push(g_fb,128,0,0,128,128); }
static void utoa_(u32 v, char *s){ char t[12]; int n=0; do{ t[n++]=(char)('0'+v%10u); v/=10u; }while(v); for(int i=0;i<n;i++) s[i]=t[n-1-i]; s[n]=0; }

#define BG    RGB(16,16,40)
#define WHITE RGB(255,255,255)
#define GREY  RGB(140,140,160)
#define RED   RGB(255,80,80)
#define GOLD  RGB(255,200,60)
#define ORANGE RGB(255,170,40)
#define PINK  RGB(255,120,200)

static u16 fcol(u32 i){ return (u16)(i<4u ? g_cfg.field_col[i] : g_cfg.field_col2[i-4u]); }
static const char *fname(u32 i){ return i<4u ? (const char*)g_cfg.field_name[i] : (const char*)g_cfg.field_name2[i-4u]; }
static u32 fid(u32 i){ return i<4u ? g_cfg.field_id[i] : g_cfg.field_id2[i-4u]; }
static u32 nfields(void){ return g_cfg.nfields>NF_MAX ? NF_MAX : g_cfg.nfields; }

static void progress(const char *what, u32 n, u32 tot){
  rect(0,40,128,100,BG);
  ctext(44,what,WHITE,1);
  rect(14,62,114,72,GREY); rect(15,63,113,71,BG);
  u32 w = tot ? (98u*n)/tot : 0; if(w>98u) w=98u;
  rect(15,63,15+(int)w,71,RGB(40,120,255));
  hw_push(g_fb,128,0,40,128,100);
}

/* ---------------------------------------------------------------- Buttons */
static const signed char g_qd[16]={0,-1,1,0, 1,0,0,-1, -1,0,0,1, 0,1,-1,0};
static u32 g_enc_last; static int g_enc_acc;
static u32 g_btn_last;
#define SYST_CSR REG(0xE000E010u)
#define SYST_RVR REG(0xE000E014u)
#define SYST_CVR REG(0xE000E018u)
static u32 g_tick_last, g_ms, g_sub, g_enc_t;
static void clock_start(void){ SYST_RVR=0xFFFFFFu; SYST_CVR=0; SYST_CSR=5u; g_tick_last=SYST_CVR; }
static void clock_poll(void){
  u32 c=SYST_CVR, d=(g_tick_last-c)&0xFFFFFFu; g_tick_last=c;
  g_sub+=d; while(g_sub>=96000u){ g_sub-=96000u; g_ms++; }
}
#define K_A    10
#define K_OK    2
#define K_BACK  3
/* returns: wheel steps (+n/-n, 1..9), K_OK (B or wheel), K_BACK (C), K_A (A), 0 nothing.
 * The wheel counts once it has been still for 25 ms after a movement, so it does
 * not matter how many edges one detent produces. Fast turning gives several steps. */
static int g_step;
#ifdef HOST
static int input(void){ return host_input(&g_step); }
#else
static int input(void){
  hw_wdt_feed(); clock_poll();
  u32 n=REG(GPIO2) & 3u;
  if(n!=g_enc_last){ g_enc_acc+=g_qd[(g_enc_last<<2)|n]; g_enc_last=n; g_enc_t=g_ms; }
  else if(g_enc_acc && g_ms-g_enc_t>=25u){
    int a=g_enc_acc<0 ? -g_enc_acc : g_enc_acc; int st=(a+2)/4; if(st<1) st=1; if(st>9) st=9;
    g_step = g_enc_acc>0 ? st : -st; g_enc_acc=0; return 1; }
  u32 b=hw_buttons(), dn=b & ~g_btn_last; g_btn_last=b;
  if(dn & BTN_A) return K_A;
  if(dn & (BTN_B|BTN_WHEEL)) return K_OK;
  if(dn & BTN_C) return K_BACK;
  return 0;
}
#endif
#ifdef HOST
static void delay_loop(u32 n){ (void)n; }
#else
static void delay_loop(u32 n){ for(volatile u32 i=0;i<n;i++){ if(!(i&0xFFFu)) hw_wdt_feed(); } }
#endif
#ifdef HOST
static void wait_release(void){}
#else
static void wait_release(void){
  for(u32 k=0;k<400000u;k++){ if(!hw_buttons()) { delay_loop(200000u); break; } hw_wdt_feed(); }
  g_btn_last=hw_buttons();
}
#endif
static int yes_no(void){ wait_release(); for(;;){ int k=input(); if(k==K_OK) return 1; if(k==K_BACK) return 0; } }
#ifdef FELD_MENU7
/* Poll without repainting or waiting for release again on idle samples.
 * input() normally returns 0; repaint/release on every sample can swallow a
 * physical B/C press before its rising edge reaches the menu handler. */
static int menu_key(void){ int k; do { k=input(); } while(!k); return k; }
#endif /* FELD_MENU7 */

/* ---------------------------------------------------------------- Compression
 * LZSS per page: flag byte for 8 entries (bit 1 = reference), reference =
 * 2 bytes ((distance-1)<<4 | (length-3)), distance 1..4096, length 3..17; if
 * the length field is 15, one more byte follows that is added to length 18 (up to 273).
 * Saves are two thirds zeros, hence the long lengths. */
#define LZ_MAX 273u
static u32 lz_hash(const u8 *p){ return ((u32)p[0]*1089u + (u32)p[1]*33u + p[2]) & 4095u; }
static u32 lz_pack(const u8 *in, u8 *out){
  for(u32 i=0;i<4096u;i++) g_head[i]=0xFFFFu;
  u32 i=0, o=0, fpos=0, bit=8;
  while(i<PAGE){
    if(bit==8){ fpos=o++; out[fpos]=0; bit=0; }
    u32 best=0, boff=0;
    if(i+3<=PAGE){
      u32 j=g_head[lz_hash(in+i)], tries=0;
      while(j!=0xFFFFu && tries<48u){
        u32 l=0; while(l<LZ_MAX && i+l<PAGE && in[j+l]==in[i+l]) l++;
        if(l>best){ best=l; boff=i-j; if(l==LZ_MAX) break; }
        j=g_prev[j]; tries++;
      }
    }
    u32 step = best>=3u ? best : 1u;
    if(best>=3u){
      u32 ln=best-3u;
      out[fpos]|=(u8)(1u<<bit);
      if(ln<15u){ u32 v=((boff-1u)<<4)|ln; out[o++]=(u8)v; out[o++]=(u8)(v>>8); }
      else { u32 v=((boff-1u)<<4)|15u; out[o++]=(u8)v; out[o++]=(u8)(v>>8); out[o++]=(u8)(ln-15u); }
    } else out[o++]=in[i];
    bit++;
    for(u32 k=0;k<step;k++,i++){
      if(i+3<=PAGE){ u32 h=lz_hash(in+i); g_prev[i]=g_head[h]; g_head[h]=(u16)i; }
    }
  }
  return o;
}
static int lz_unpack(const volatile u8 *in, u32 n, u8 *out){
  u32 i=0, o=0;
  while(o<PAGE){
    if(i>=n) return 1;
    u32 f=in[i++];
    for(u32 b=0;b<8u && o<PAGE;b++){
      if(f & (1u<<b)){
        if(i+2>n) return 2;
        u32 v=in[i] | ((u32)in[i+1]<<8); i+=2;
        u32 off=(v>>4)+1u, len=(v&15u)+3u;
        if((v&15u)==15u){ if(i>=n) return 2; len+=in[i++]; }
        if(off>o || o+len>PAGE) return 3;
        for(u32 k=0;k<len;k++,o++) out[o]=out[o-off];
      } else { if(i>=n) return 4; out[o++]=in[i++]; }
    }
  }
  return i==n ? 0 : 5;
}

/* ---------------------------------------------------------------- Flash */
/* Erase by programming an empty page: the program command also erases on the
 * device (confirmed), a plain erase has not been tested. */
static void erase_page(u32 a){ flash_prog4k(a, g_ff); }
static int page_ff(u32 a){ const volatile u32 *p=(const volatile u32*)(FLASH_BASE+a); for(u32 i=0;i<PAGE/4;i++) if(p[i]!=0xFFFFFFFFu) return 0; return 1; }
static u32 crc16arc(const u8 *b, u32 from, u32 to){
  u32 c=0;
  for(u32 i=from;i<to;i++){ c^=b[i]; for(u32 k=0;k<8u;k++) c = (c&1u) ? (c>>1)^0xA001u : c>>1; }
  return c & 0xFFFFu;
}
static void stamp(u8 *p){ u32 c=crc16arc(p,4,PAGE); p[0]=(u8)c; p[1]=(u8)(c>>8); p[2]=(u8)~c; p[3]=(u8)(~c>>8); }

/* Fields: index 0..nfields-1, ID g_cfg.field_id[i] */
static u32 cur_id(void){ return rd32(g_cfg.id_page); }
static int field_index(u32 id){ for(u32 i=0;i<nfields();i++) if(fid(i) && fid(i)==id) return (int)i; return -1; }
/* The active field is stored in the save (settings block), not in the ID:
 * verified on the emulator (fresh Land ROM with ID Water, field byte Land: egg in Land). */
static int set_ok(const u8 *p){ u32 c=crc16arc(p,4,PAGE); return (p[0]|(p[1]<<8))==c && (p[2]|(p[3]<<8))==(~c&0xFFFFu); }
#ifdef FELD_RING
/* 1.7.6 FELD_RING (Neon Planets): the settings block is not the pair 0xEFE000/0xEFF000 but a ring of 5 pages behind the
 * ID page; the newest has the highest number at 0xAD0 and a number n lives in page n % 5 (measured: 35 in page 0,
 * 31..34 in 1..4, the next save 36 in page 1). The menu reads the newest and writes the next one, as the game does. */
#define F_RING 128u
#define RING_N 5u
#define RING_SEQ 0xAD0u
static int ring_on(void){ return (g_cfg.flags & F_RING)!=0u; }
static u32 ring_base(void){ return g_cfg.id_page+PAGE; }
static int ring_page(u32 a){ return ring_on() && a>=ring_base() && a<ring_base()+RING_N*PAGE; }
static u32 set_addr(void){
  if(!ring_on()) return SET_A;
  u32 best=ring_base(), bs=0; int any=0;
  for(u32 i=0;i<RING_N;i++){ u32 a=ring_base()+i*PAGE, q=rd32(a+RING_SEQ); if(rd32(a)==0xFFFFFFFFu || q==0xFFFFFFFFu) continue; if(!any || q>bs){ bs=q; best=a; any=1; } }
  return best;
}
/* buf: a changed copy of the newest block: it goes into the next page of the ring with the next number */
static int set_put(u8 *buf){
  u32 q=rd32(set_addr()+RING_SEQ)+1u, dst=ring_base()+(q%RING_N)*PAGE;
  buf[RING_SEQ]=(u8)q; buf[RING_SEQ+1u]=(u8)(q>>8); buf[RING_SEQ+2u]=(u8)(q>>16); buf[RING_SEQ+3u]=(u8)(q>>24);
  stamp(buf); flash_prog4k(dst, buf);
  return flash_same(dst, buf, PAGE);
}
#define SET_RD (set_addr())
#else
#define SET_RD SET_A
#define ring_page(a) 0
#endif
/* field of a settings block, -1 = unknown */
static int field_of(const u8 *p){
  if(set_ok(p) && g_cfg.field_byte<PAGE){
    u32 f=p[g_cfg.field_byte];
    /* six fields: the set byte (0 or 1) picks the second three */
    if(g_cfg.six_off && g_cfg.six_off<PAGE && f<4u){
      u32 m=g_cfg.six_map[(p[g_cfg.six_off]==1u ? 4u : 0u) + f];
      if(m<nfields()) return (int)m;
    } else if(f<nfields()) return (int)f; }
  return -1;
}
static int field_now(void){
  flash_read(SET_RD, g_page, PAGE);
  int f=field_of(g_page);
  return f>=0 ? f : field_index(cur_id());
}
static u32 slot_base(u32 i){
  if(g_cfg.slot_off2 && g_cfg.slot_n1 && i>=g_cfg.slot_n1) return g_cfg.slot_off2 + (i-g_cfg.slot_n1)*g_cfg.slot_size;
  return g_cfg.slot_off + i*g_cfg.slot_size; }
static u32 spp(void){ return g_cfg.slot_size/PAGE - 1u; }            /* pool pages per slot */
static u32 pool_n(void){ return g_cfg.nslots*spp(); }
static u32 pool_addr(u32 k){ return slot_base(k/spp()) + (k%spp()+1u)*PAGE; }
static int slot_pool(u32 b){ return rd32(b+20)==POOL_MAGIC; }
static int slot_valid(u32 i){
  u32 b=slot_base(i);
  if(rd32(b)!=SLOT_MAGIC || rd32(b+4)!=i+1u) return 0;   /* slot ID = field number + 1 */
  u32 np=rd32(b+8), by=rd32(b+12);
  if(np>NPAGE_MAX) return 0;
  if(!slot_pool(b)) return by<=g_cfg.slot_size-PAGE;
  u32 nd=rd32(b+24);
  if(nd>DPG_MAX || by>nd*PAGE) return 0;
  for(u32 k=0;k<nd;k++) if(rd16(b+offsetof(SlotHdr,dpg)+2u*k)>=pool_n()) return 0;
  return 1;
}
/* Read n bytes of the packed data of slot i from position pos. */
static void slot_get(u32 i, u32 pos, u32 n, u8 *dst){
  u32 b=slot_base(i); int pool=slot_pool(b);
  while(n){
    u32 pg=pos/PAGE, o=pos%PAGE, c=PAGE-o; if(c>n) c=n;
    u32 a = pool ? pool_addr(rd16(b+offsetof(SlotHdr,dpg)+2u*pg)) : b+PAGE+pg*PAGE;
    for(u32 k=0;k<c;k++) dst[k]=fl(a+o)[k];
    dst+=c; pos+=c; n-=c;
  }
}
/* Pool pages taken by the saved fields other than skip. */
static u8 g_used[512] __attribute__((aligned(4)));
static void pool_mark(u32 skip){
  for(u32 k=0;k<sizeof g_used;k++) g_used[k]=0;
  for(u32 j=0;j<g_cfg.nslots;j++){
    if(j==skip || !slot_valid(j)) continue;
    u32 b=slot_base(j);
    if(slot_pool(b)){ u32 nd=rd32(b+24); for(u32 k=0;k<nd;k++){ u32 x=rd16(b+offsetof(SlotHdr,dpg)+2u*k); g_used[x>>3]|=(u8)(1u<<(x&7u)); } }
    else { u32 nd=(rd32(b+12)+PAGE-1u)/PAGE; for(u32 k=0;k<nd;k++){ u32 x=j*spp()+k; g_used[x>>3]|=(u8)(1u<<(x&7u)); } }
  }
}
/* Next free pool page for slot fi (its own pages first), marks it. 0xFFFF = full. */
static u32 pool_take(u32 fi){
  u32 n=pool_n(); if(n>sizeof(g_used)*8u) n=sizeof(g_used)*8u;
  for(u32 r=0;r<n;r++){
    u32 x=(fi*spp()+r)%n;
    if(!(g_used[x>>3]&(1u<<(x&7u)))){ g_used[x>>3]|=(u8)(1u<<(x&7u)); return x; }
  }
  return 0xFFFFu;
}
static void write_id(u32 id){
  u32 *w=(u32*)g_out;
  for(u32 i=0;i<PAGE/4;i++) w[i]=0xFFFFFFFFu;
  w[0]=id;
  ((u16*)g_out)[4084/2]=g_cfg.id_h0; ((u16*)g_out)[4086/2]=g_cfg.id_h1;
  w[4088/4]=g_cfg.id_c-id; w[4092/4]=~(g_cfg.id_c-id);
  flash_prog4k(g_cfg.id_page, g_out);
}
/* Factory settings page of a fresh field: zeros, the measured bytes, checksum. */
static void factory_page(u32 i, u8 *p){
  for(u32 k=0;k<PAGE;k++) p[k]=0;
  for(u32 k=0;k<16u && g_cfg.fac_common[k].off;k++) p[g_cfg.fac_common[k].off & 0xFFFu]=g_cfg.fac_common[k].val;
  const volatile Patch *fp = i<4u ? g_cfg.fac_field[i] : g_cfg.fac_field2[i-4u];
  for(u32 k=0;k<4u && fp[k].off;k++) p[fp[k].off & 0xFFFu]=fp[k].val;
  stamp(p);
}

#ifdef FELD_MENU7
/* Reserve enough pool space before invalidating an old header. extra is used
 * by copy-and-switch to reserve both the copy and the current live backup. */
static int stash_capacity(u32 fi,u32 extra){
  u32 bytes=0,np=0;
  for(u32 a=g_cfg.user_start;a<g_cfg.user_end;a+=PAGE) if(!page_ff(a)){
    if(++np>NPAGE_MAX) return 0;
    flash_read(a,g_page,PAGE); bytes+=lz_pack(g_page,g_cmp);
  }
  pool_mark(fi); u32 free=0,n=pool_n(); if(n>sizeof(g_used)*8u) return 0;
  for(u32 i=0;i<n;i++) if(!(g_used[i>>3]&(1u<<(i&7u)))) free++;
  return (bytes+PAGE-1u)/PAGE+extra<=free;
}
#endif /* FELD_MENU7 */
static int stash(u32 fi){
  u32 b=slot_base(fi), cap=g_cfg.slot_size-PAGE;
  u32 tot=0; for(u32 a=g_cfg.user_start;a<g_cfg.user_end;a+=PAGE) if(!page_ff(a)) tot++;
  if(tot>NPAGE_MAX) return 10;
  erase_page(b);                            /* invalidate the header first */
  for(u32 i=0;i<sizeof(g_hdr)/4;i++) ((u32*)&g_hdr)[i]=0xFFFFFFFFu;
  pool_mark(fi);
  u32 np=0, by=0, sum=0, on=0, nd=0, done=0;
  (void)cap;
  for(u32 a=g_cfg.user_start;a<g_cfg.user_end;a+=PAGE){
    if(page_ff(a)) continue;
    flash_read(a, g_page, PAGE);
    u32 n=lz_pack(g_page, g_cmp);
    g_hdr.e[np].page=(u16)(a>>12); g_hdr.e[np].clen=(u16)n; np++;
    for(u32 k=0;k<n;k++){ g_out[on++]=g_cmp[k]; sum+=g_cmp[k];
      if(on==PAGE){ u32 x=pool_take(fi); if(x==0xFFFFu || nd>=DPG_MAX) return 11;
        flash_prog4k(pool_addr(x),g_out); g_hdr.dpg[nd++]=(u16)x; on=0; } }
    by+=n;
    progress("SAVING", ++done, tot*2u);
  }
  if(on){ u32 x=pool_take(fi); if(x==0xFFFFu || nd>=DPG_MAX) return 11;
    for(u32 k=on;k<PAGE;k++) g_out[k]=0xFF; flash_prog4k(pool_addr(x),g_out); g_hdr.dpg[nd++]=(u16)x; }
  /* check against the pages just written (the header is not there yet) */
  u32 off=0;
  for(u32 i=0;i<np;i++){
    u32 a=(u32)g_hdr.e[i].page<<12, n=g_hdr.e[i].clen;
    for(u32 k=0;k<n;k++){ u32 p=off+k; g_cmp[k]=fl(pool_addr(g_hdr.dpg[p/PAGE])+p%PAGE)[0]; }
    if(lz_unpack(g_cmp, n, g_page)) return 12;
    if(!flash_same(a, g_page, PAGE)) return 13;
    off+=n;
    progress("CHECKING", tot+i+1u, tot*2u);
  }
  g_hdr.magic=SLOT_MAGIC; g_hdr.field=fi+1u; g_hdr.npages=np; g_hdr.bytes=by; g_hdr.sum=sum;
  g_hdr.res[0]=POOL_MAGIC; g_hdr.res[1]=nd; g_hdr.res[2]=PEND_MAGIC;
  { const u8 *h=(const u8*)&g_hdr; for(u32 k=0;k<PAGE;k++) g_out[k]= k<sizeof(g_hdr) ? h[k] : 0xFF; }
  flash_prog4k(b, g_out);
  if(!slot_valid(fi)) return 14;
  return 0;
}

#ifdef FELD_MENU7
/* A received save uses the sender's seconds-counter origin. Rebase only its
 * clock base when loading/copying, never the receiver's hardware counter or
 * other slots. Packed data and its checksum remain unchanged. */
static int slot_time(u32 fi,u32 addr,u8 *p){
  u32 o=slot_base(fi)+SLOT_TIME_OFF;
  if((addr!=SET_A && addr!=SET_B) || rd32(o)!=SLOT_TIME_MAGIC) return 0;
  u32 from=rd32(o+4),to=rd32(o+8);
  if(rd32(o+12)!=(SLOT_TIME_MAGIC^from^to) || !set_ok(p)) return 1;
  u32 days=p[12]|((u32)p[13]<<8)|((u32)p[14]<<16)|((u32)p[15]<<24);
  u32 sec=p[16]|((u32)p[17]<<8)|((u32)p[18]<<16)|((u32)p[19]<<24);
  if(days>40000u || sec>=86400u) return 1;
  long long base=(long long)days*86400+sec+(long long)from-to;
  if(base<0 || base>0xFFFFFFFFu) return 1;
  u32 d=(u32)base/86400u,s=(u32)base%86400u;
  for(u32 k=0;k<4;k++){ p[12+k]=(u8)(d>>(k*8u)); p[16+k]=(u8)(s>>(k*8u)); }
  stamp(p); return 0;
}
#endif /* FELD_MENU7 */
static int restore(u32 fi, int fresh){
  u32 b=slot_base(fi), np=0, off=0, ix=0;
  if(!fresh){
    np=rd32(b+8);
    u32 sum=0, by=rd32(b+12);
    for(u32 p=0;p<by;p+=PAGE){ u32 c=by-p<PAGE?by-p:PAGE; slot_get(fi,p,c,g_page); for(u32 k=0;k<c;k++) sum+=g_page[k]; }
    if(sum!=rd32(b+16)) return 20;
  }
  u32 tot=(g_cfg.user_end-g_cfg.user_start)/PAGE, done=0;
  /* Two passes: first everything except the settings block, then the block itself.
   * It holds the field; as long as it is old, the switch counts as not done and after
   * an interruption the menu offers to bring back the old save. */
  for(u32 pass=0;pass<2u;pass++){
    u32 o2=off, ix2=0;
    for(u32 a=g_cfg.user_start;a<g_cfg.user_end;a+=PAGE){
      int set = (a==SET_A || a==SET_B), want=0;
      if(fresh){
        if(set){ if(pass) { factory_page(fi,g_page); want=1; } else continue; }
      } else if(ix2<np && rd16(b+32+ix2*4)==(a>>12)){
        u32 n=rd16(b+34+ix2*4);
#ifndef FELD_MENU7
        if(set==(int)pass){ slot_get(fi,o2,n,g_cmp); if(lz_unpack(g_cmp, n, g_page)) return 21; want=1; }
#else /* FELD_MENU7 */
        if(set==(int)pass){ slot_get(fi,o2,n,g_cmp); if(lz_unpack(g_cmp, n, g_page) || slot_time(fi,a,g_page)) return 21; want=1; }
#endif /* FELD_MENU7 */
        o2+=n; ix2++;
        if(!want) continue;
      } else if(set!=(int)pass) continue;
      if(want){ if(!flash_same(a,g_page,PAGE)) flash_prog4k(a,g_page); if(!flash_same(a,g_page,PAGE)) return 22; }
      else if(!page_ff(a)){ erase_page(a); if(!page_ff(a)) return 23; }
      if(!pass && !(++done & 7u)) progress("LOADING", done, tot);
    }
    if(!fresh && ix2!=np) return 24;
  }
  (void)ix;
  return 0;
}

/* ---------------------------------------------------------------- Screens */
static void leave(void){
  rect(0,0,128,128,0); show();
#ifdef PARA_BACK
  para_back_fix(g_set);
#endif
  hw_back_to_paradise();
}
static void error_screen(int code){
  rect(0,0,128,128,BG);
  ctext(30,"ERROR",RED,2);
  char s[12]="CODE 00"; s[5]=(char)('0'+code/10); s[6]=(char)('0'+code%10);
  ctext(56,s,WHITE,1);
  if(code==10||code==11) ctext(68,"SAVE TOO BIG",WHITE,1);   /* the field stays as it is */
  ctext(84,"B OR C: BACK",GREY,1);
  show(); wait_release();
  for(;;){ int k=input(); if(k==K_OK||k==K_BACK) leave(); }
}
static void message(const char *l1, const char *l2, const char *l3){
  rect(0,0,128,128,BG);
  ctext(34,l1,WHITE,1); ctext(48,l2,WHITE,1); ctext(62,l3,WHITE,1);
  ctext(100,"C BACK",GREY,1);
  show(); wait_release();
  for(;;){ int k=input(); if(k==K_OK||k==K_BACK) return; }
}
static void done_screen(const char *what, u16 col){
#ifndef FELD_MENU7
  rect(0,0,128,128,BG);
  ctext(40,"DONE",WHITE,2);
  ctext(66,what,col,1);
  show();
  delay_loop(6000000u);
  leave();
#else /* FELD_MENU7 */
  u32 exit=0;
  for(;;){
    rect(0,0,128,128,BG); ctext(8,"DONE",WHITE,2); ctext(34,what,col,1);
    ctext(58,"EXIT MENU?",WHITE,1);
    rect(8,exit?94:78,120,exit?107:91,RGB(60,60,110));
    ctext(81,"NO - KEEP EDITING",GOLD,1); ctext(97,"YES - EXIT MENU",WHITE,1);
    ctext(118,"B OK   C STAY",GREY,1); show(); wait_release();
    int k=menu_key();
    if(k==1 || k==K_A) exit^=1u;
    if(k==K_BACK) return;
    if(k==K_OK){ if(exit) leave(); return; }
  }
#endif /* FELD_MENU7 */
}

/* Program in the stub? 0 = none, 1 = DOOM, 2 = TamaEmu, 3 = other, 4 = T7Emu */
static u32 g_app;
static void app_detect(void){
  u32 src=rd32(g_cfg.stub_off+8u);
  if(src<0x10000000u || src>=0x11000000u){ g_app=0; return; }
  u32 off=src-0x10000000u+XIP_DEC;
  u32 m=rd32(off+0x140u);
  g_app = m==0x43584D50u ? 2u : m==0x37584D50u ? 4u : m==0x38584D50u ? 5u : 3u;
  for(u32 i=0x140u;i<0x400u;i+=4u) if(rd32(off+i)==0x434D4450u){ g_app=1u; break; }
}
static const char *const g_appname[6]={"","DOOM","TAMAEMU","PROGRAM","T7EMU","T18EMU"};
static void start_app(void){
  rect(0,0,128,128,0); show();
#ifdef HOST
  host_exit("APP");
#endif
  ((void(*)(void))(0x10000000u + g_cfg.stub_off - XIP_DEC + 1u))();
  for(;;){}
}
/* All programs: 0 = the stub's own (if any), then the ones of the settings block (version 5) */
static u32 g_napp, g_appsrc[APPS_MAX+9], g_dl, g_sx;   /* g_dl: index of DOWNLOAD + 1, g_sx: of SETTINGS + 1 (start device) */
static char g_appnm[APPS_MAX+9][13];
static void apps_detect(void){
  g_napp=0;
  if(g_app){
    const volatile char *n=g_cfg.version>=5u && g_cfg.name0[0] ? g_cfg.name0 : g_appname[g_app];
    for(int k=0;k<12;k++){ g_appnm[0][k]=n[k]; if(!n[k]) break; } g_appnm[0][12]=0;
    g_appsrc[0]=0; g_napp=1;
  }
  /* the stub must have the entry at +0x0C (cpsid i; mov r4, r0) */
  if(g_cfg.version<5u || rd32(g_cfg.stub_off+0x0Cu)!=0x4604B672u) return;
  for(u32 i=0;i<g_cfg.napps && i<APPS_MAX+(g_cfg.version>=8u ? 6u : 0u);i++){
    const volatile char *nm = i<APPS_MAX ? g_cfg.apps[i].name : g_cfg.apps2[i-APPS_MAX].name;
    u32 s= i<APPS_MAX ? g_cfg.apps[i].src : g_cfg.apps2[i-APPS_MAX].src; if(s<0x10000000u || s>=0x11000000u) continue;
    for(int k=0;k<12;k++){ g_appnm[g_napp][k]=nm[k]; } g_appnm[g_napp][12]=0;
    g_appsrc[g_napp++]=s;
  }
#ifdef FELD_AUTO
  /* 1.6.9 test13: the chosen main program first */
  if(g_cfg.version>=9u && g_cfg.main_src){
    for(u32 j=1;j<g_napp;j++) if(g_appsrc[j]==g_cfg.main_src){
      u32 s=g_appsrc[j]; char t[13]; for(int k=0;k<13;k++) t[k]=g_appnm[j][k];
      for(u32 m=j;m>0;m--){ g_appsrc[m]=g_appsrc[m-1]; for(int k=0;k<13;k++) g_appnm[m][k]=g_appnm[m-1][k]; }
      g_appsrc[0]=s; for(int k=0;k<13;k++) g_appnm[0][k]=t[k];
      break;
    }
  }
#endif
  /* start device: our flash app as the last entry, so the PC can write the ROM again (the Paradise's own
   * download screen is not reachable any more) */
  g_dl=0; g_sx=0;
#ifndef NO_LSET
  /* start device (1.6.8): sound and display time, the Paradise's own settings screens are gone */
  if(g_cfg.flags & 16u){
    const char *d="SETTINGS"; int k=0; while(d[k]){ g_appnm[g_napp][k]=d[k]; k++; } g_appnm[g_napp][k]=0;
    g_appsrc[g_napp++]=0; g_sx=g_napp;
  }
#endif
  if((g_cfg.flags & 16u) && g_cfg.version>=7u && g_cfg.dl_src>=0x10000000u && g_cfg.dl_src<0x11000000u){
    const char *d="DOWNLOAD"; int k=0; while(d[k]){ g_appnm[g_napp][k]=d[k]; k++; } g_appnm[g_napp][k]=0;
    g_appsrc[g_napp++]=g_cfg.dl_src; g_dl=g_napp;
  }
}
#ifdef FELD_AUTO
/* 1.6.9 test13: start the main program by itself in the start device, once per switching on (as the stub's autostart,
 * same mailbox 0x20000FFC): "PMXL" a program went back on purpose, "PMXM" the menu decided already, "PMXR" restart
 * while the main program ran (reset button); anything else: switched on (seconds counter below 30) or woken from deep
 * sleep. B held: stay in the menu. */
#ifdef HOST
#include <stdlib.h>
static u32 h_mb, h_gpio=0xFFFFFFFFu, h_cnt;   /* host: from the environment (AUTO_MB, AUTO_GPIO, AUTO_CNT) */
#define AUTO_MB (&h_mb)
static u32 h_seen;
#define AUTO_SEEN h_seen
#define AUTO_GPIO h_gpio
#define AUTO_CNT h_cnt
#else
#define AUTO_MB ((volatile u32*)0x20000FFCu)
#define AUTO_SEEN REG(0x20000FF8u)
#define AUTO_GPIO REG(0x40018000u)
#define AUTO_CNT REG(0x45000304u)
#endif
#define MB_L 0x4C584D50u
#define MB_S 0x53584D50u   /* "PMXS": this "PMXL" was seen (FELD_SEEN) */
#define MB_M 0x4D584D50u
#define MB_R 0x52584D50u
static void start_app_i(u32 i);
#ifdef FELD_CLEAN
static int clean_mode(void);
#endif
#ifdef FELD_BFALL
/* 1.7.2 test19: C held after switching on (or after the reset button) starts the flash app (B there already means: no
 * autostart) (DOWNLOAD): a way back
 * when a program or a save leaves the screen black. Not when a program went back on purpose ("PMXL"), not when the
 * Paradise woke from deep sleep (mailbox lost, clock ran). Without the Paradise the menu only starts at switching on,
 * after a reset or when a program went back. */
static void b_fallback(void){
  if(!g_dl || (AUTO_GPIO & 0x400u)) return;
#ifdef FELD_BFALL_NOA
  if(!(AUTO_GPIO & 0x200u)) return;   /* 1.7.3 test29: not with A held too (A and C: the program key) */
#endif
  volatile u32 *mb=AUTO_MB; u32 m=*mb;
  if(m==MB_L) return;
#ifdef FELD_CLEAN
  if(!clean_mode())
#endif
  if(AUTO_CNT>=30u && m!=MB_R && m!=MB_M) return;
  *mb=MB_M;
  start_app_i(g_dl-1u);
}
#endif
#ifdef FELD_AUTODBG
static u32 g_adbg[4];   /* 1.7.3 test8: the autostart's mailbox, GPIO0 and B decision, shown small on the home screen */
#endif
static int auto_go(void){
  if(g_cfg.version<9u || !(g_cfg.vflags & 1u) || !g_napp || !(g_cfg.flags & F_LAUNCH)) return 0;
  volatile u32 *mb=AUTO_MB; u32 m=*mb;
#if defined(FELD_CLEAN) && defined(CLEAN_AUTO)
  /* 1.7.2 test19: without the Paradise the seconds counter says nothing about switching on (Bernd: the main program
   * did not start). The menu only starts at switching on, after a reset or when a program went back: start the main
   * program unless a program went back ("PMXL"). test21: "PMXM" of an earlier menu stays in the RAM over a write and
   * a reset (Bernd: clock set, then the menu): it no longer counts, and "PMXL" counts once. */
  if(clean_mode()){
#ifdef FELD_BSETTLE
    /* 1.7.3 test8: B is only "held" when it reads low over 5 looks a few ms apart (the pins may not have settled
     * right after the start, a reset could take that for B and show the menu) */
    int bh=1; for(u32 k=0;k<5u && bh;k++){ for(volatile u32 t=0;t<60000u;t++){} if(AUTO_GPIO & 0x800u) bh=0; }
#else
    int bh=!(AUTO_GPIO & 0x800u);
#endif
#ifdef FELD_AUTODBG
    g_adbg[0]=m; g_adbg[1]=AUTO_GPIO; g_adbg[2]=1u+(u32)bh; g_adbg[3]=AUTO_SEEN;
#endif
#ifdef FELD_SEEN
    /* 1.7.3 test9: Bernd: back from T18Emu with the wheel, then reset: the mailbox still said "PMXL" at the reset (menu
     * instead of the autostart). The menu notes that it has shown itself for this "PMXL" in the word before the mailbox
     * (the programs set it to 0 when they write "PMXL"); a "PMXL" seen already is an old one: a reset, autostart. */
    if(m==MB_L && AUTO_SEEN) m=0;   /* test12: any other word there is old too (the Paradise's stub counts in it: a device
                                      * written right after a program had gone back to the Paradise showed the menu once) */
    if(m==MB_L) AUTO_SEEN=MB_S;
#endif
    if(bh || m==MB_L){ *mb=0; return 0; }
    *mb=MB_R; return 1;
  }
#endif
  if(!(AUTO_GPIO & 0x800u)){ *mb=0x4D584D50u; return 0; }
  if(m==0x4C584D50u || m==0x4D584D50u) return 0;
  if(m!=0x52584D50u && AUTO_CNT>=30u){ *mb=0x4D584D50u; return 0; }
  *mb=0x52584D50u; return 1;
}
#endif
static void start_app_i(u32 i){
  if(!g_appsrc[i]){ start_app(); return; }
  rect(0,0,128,128,0); show();
#ifdef HOST
  host_exit(g_appnm[i]);
#endif
  ((void(*)(u32))(0x10000000u + g_cfg.stub_off - XIP_DEC + 0x0Cu + 1u))(g_appsrc[i]);
  for(;;){}
}

/* Large menu entry: name in large text, state in small text below. */
static int g_small;                   /* five entries: lower boxes, state at the right */
static void big_entry(int y, int sel, const char *name, const char *st, u16 c, u16 stc){
  if(g_small){
    if(sel){ rect(3,y,125,y+22,c); rect(5,y+2,123,y+20,BG); }
    text(9,y+4,name,c,2);
    int w=text_w(st,1), x=121-w, nx=9+text_w(name,2)+4; if(x<nx) x=nx;
    textn(x,y+8,st,(122-x)/6,stc,1);   /* 1.7.7: the last letter of a short value (OFF) was cut */
    return;
  }
  if(sel){ rect(3,y,125,y+28,c); rect(5,y+2,123,y+26,BG); }
  text(9,y+4,name,c,2);
  text(9,y+19,st,stc,1);
}

/* ---------------------------------------------------------------- Fields */
static int g_cur;                     /* index of the active field, -1 = not a field in the list */
static int g_act;                     /* slot of the live save: field mode = g_cur, save mode = its save number */
static int saves_mode(void){ return (g_cfg.flags & F_SAVES) && g_cfg.version>=6u && g_cfg.nslots>=2u; }
/* save mode: the number of the live save goes into its settings block */
static void act_mark(u32 j){
  flash_read(SET_A, g_page, PAGE);
  if(!set_ok(g_page) || g_page[SAVE_OFF]==j+1u) return;
  g_page[SAVE_OFF]=(u8)(j+1u); stamp(g_page);
  flash_prog4k(SET_A, g_page); flash_prog4k(SET_B, g_page);
}
/* Live save to slot g_act, then slot tgt (has) or a fresh start on field fld into the live area. */
static void field_switch2(u32 tgt, int has, u32 fld){
#ifdef FELD_MENU7
  if(!stash_capacity((u32)g_act,0)){ message("NOT ENOUGH ROOM","CURRENT SAVE KEPT",""); return; }
#endif /* FELD_MENU7 */
  rect(0,0,128,128,BG); ctext(8,"PLEASE WAIT",WHITE,1); ctext(20,"DO NOT SWITCH OFF",GREY,1); show();
  int e=stash((u32)g_act);
  if(e){ erase_page(slot_base((u32)g_act)); error_screen(e); }
  e=restore(has ? tgt : fld,!has);
  if(e) error_screen(e);
  if(fid(fld)){ write_id(fid(fld)); if(cur_id()!=fid(fld)) error_screen(30); }
  if(field_now()!=(int)fld) error_screen(31);
  if(saves_mode()) act_mark(tgt);
  { u32 b=slot_base((u32)g_act); flash_read(b, g_out, PAGE); g_out[28]=g_out[29]=g_out[30]=g_out[31]=0; flash_prog4k(b, g_out); }   /* switch done */
  if(has) erase_page(slot_base(tgt));
#ifdef FELD_MENU7
  g_act=(int)tgt; g_cur=(int)fld;
  flash_read(SET_A,g_set,PAGE);
#endif /* FELD_MENU7 */
  done_screen(fname(fld), fcol(fld));
}
static void field_switch(u32 tgt, int has){ field_switch2(tgt, has, tgt); }
static int field_confirm(u32 tgt, int has){
  rect(0,0,128,128,BG);
  ctext(14,"SWITCH TO",WHITE,1);
  ctext(30,fname(tgt),fcol(tgt),2);
  ctext(54, has ? "SAVED GAME" : "FIELD STARTS", WHITE,1);
  ctext(66, has ? "WILL BE LOADED" : "FROM SCRATCH", WHITE,1);
  ctext(92,"B = YES",WHITE,1);
  ctext(106,"C = NO",GREY,1);
  show();
  return yes_no();
}
static void big_entry(int y, int sel, const char *name, const char *st, u16 c, u16 stc);
static int launch_mode(void){ return (g_cfg.flags & F_LAUNCH) != 0u; }
/* Launcher ROM: after g_idle_ms without a key the display goes dark until the next key (1.6.8).
 * The time is kept in the Paradise's settings block at IDLE_OFF (0 = 2 minutes, else index + 1). */
#define IDLE_OFF 0xF07u
static const u32 g_idle_tab[5]={30000u,60000u,120000u,300000u,0u};
static const char *const g_idle_nm[5]={"30 S","1 MIN","2 MIN","5 MIN","NEVER"};
static u32 g_idle_t, g_idle_ms;
#ifdef BAT_SHOW
#ifdef HOST
static void bat_text(char *s){ const char *t="2.84V 80%"; int i=0; while((s[i]=t[i])) i++; }
#else
#include "../../../emu/src/emu/batt.h"
#endif
#endif
static void lset_menu(void);
#ifdef FELD_CLEAN
static int clean_mode(void);
#define SX_TEXT (clean_mode() ? "CLOCK, DISPLAY" : "SOUND, DISPLAY")
#else
#define SX_TEXT "SOUND, DISPLAY"
#endif
#if defined(FELD_PW) && !defined(HOST)
/* test23 (switch FELD_PW): the display dark, the menu waited for a key in a tight loop at the full clock and used
 * about as much power as with the display on. Now deep sleep (as TamaEmu, EMU_PW) between the polls: a key wakes at
 * once (edge interrupt on P0.8..11, the wheel on P2.0/P2.1), the RTC every second when it runs on 1 s (the wheel is seen then). The interrupts
 * stay masked: the pending one only ends the WFI, its flags are cleared here. */
#define FP_ISO REG(0x45000200u)
#define FP_PMU REG(0x45000300u)
#define FP_GP0(o) REG(0x40018000u + (o))
#define FP_KEYS 0xF00u
#define FP_GP2(o) REG(0x4001A000u + (o))
#define FP_IRQS ((1u << 2) | (1u << 26) | (1u << 28))   /* RTC, GPIO0, GPIO2 (the wheel, P2.0/P2.1) */
__attribute__((noinline)) static void dark_wait(void){
  u32 pm; __asm__ volatile("mrs %0, primask\n cpsid i" : "=r"(pm) :: "memory");
  for(;;){
    if(input()) break;
    if(hw_buttons() || g_enc_acc) continue;                       /* a key or the wheel being read: poll on */
    u32 iso=FP_ISO, rtc=(iso & 0x80u) && !(iso & 7u), csr=SYST_CSR;
    if(rtc) FP_ISO = iso & ~8u;                                  /* RTC_WKP 0: the RTC wakes */
    FP_GP0(0x0C) &= ~FP_KEYS; FP_GP0(0x10) |= FP_KEYS; FP_GP0(0x20) = FP_KEYS; FP_GP0(0x18) |= FP_KEYS;   /* both edges */
    FP_GP2(0x0C) &= ~3u; FP_GP2(0x10) |= 3u; FP_GP2(0x20) = 3u; FP_GP2(0x18) |= 3u;
    REG(0xE000E280u) = FP_IRQS; REG(0xE000E100u) = rtc ? FP_IRQS : FP_IRQS & ~(1u << 2);
    SYST_CSR = 0;
    FP_PMU = (FP_PMU & ~0x47u) | 2u;                              /* DSLEEP_EN */
    __asm__ volatile("dsb\n wfi\n isb" ::: "memory");
    FP_PMU = FP_PMU & ~0x47u;
    REG(0xE000E180u) = FP_IRQS; FP_GP0(0x18) &= ~FP_KEYS; FP_GP0(0x20) = FP_KEYS; FP_GP2(0x18) &= ~3u; FP_GP2(0x20) = 3u;
    FP_PMU = (FP_PMU & ~0x47u) | 0x10u;                           /* RTC_FLAG: write 1 */
    REG(0xE000E280u) = FP_IRQS;
    if(rtc) FP_ISO = (FP_ISO & ~8u) | (iso & 8u);
    SYST_CVR = 0; SYST_CSR = csr; g_tick_last = SYST_CVR;
    for(u32 t=0;t<20000u;t++) if(hw_buttons()) break;           /* the pins settle after the wake */
  }
  __asm__ volatile("msr primask, %0" :: "r"(pm) : "memory");
}
#elif defined(FELD_PW)
static void dark_wait(void){ while(!input()){} }
#endif
static int idle_input(void){
  int k=input();
  if(k){ g_idle_t=g_ms; return k; }
#ifndef HOST
  if(launch_mode() && g_idle_ms && g_ms-g_idle_t>=g_idle_ms){
    hw_backlight(0);
#ifdef FELD_PW
    dark_wait();
#else
    while(!input()){}
#endif
    hw_backlight(1); wait_release(); g_idle_t=g_ms;
    return -1;                        /* redraw */
  }
#endif
  return 0;
}
/* Program list (more than one program, or the launcher's home screen). Returns on C unless top. */
static void apps_menu(int top){
  u32 n=g_napp, sel=0, first=0;   /* first: top row of the list (1.6.8: more than 8 entries scroll) */
  g_idle_t=g_ms;
  for(;;){
    rect(0,0,128,128,BG);
    int y0 = n>=4u ? 1 : 12;
    if(n<4u) ctext(2, launch_mode() ? "PARAMIX" : "PROGRAMS",WHITE,1);
    if(n>8u){ if(sel<first) first=sel; if(sel>=first+8u) first=sel-7u; } else first=0;
    for(u32 i=first;i<n && i<first+(n>8u?8u:n);i++){
      int sx = g_sx && i+1u==g_sx;
      u16 c = (g_dl && i+1u==g_dl) || sx ? GREY : ORANGE;
      if(n>4u){
        int dy = n>7u ? 14 : 16, y=2+(int)(i-first)*dy;
        if(i==sel){ rect(1,y,127,y+dy-1,c); rect(2,y+1,126,y+dy-2,BG); }
        text(5,y+(dy-8)/2+1,g_appnm[i],c,1);
        const char *st = sx ? "OPEN" : "START";
        text(123-text_w(st,1),y+(dy-8)/2+1,st,GREY,1);
      } else big_entry(y0+(int)i*29, i==sel, g_appnm[i], g_dl && i+1u==g_dl ? "PC FLASH" : sx ? SX_TEXT : "START", c, GREY);
    }
#ifdef BAT_SHOW
    /* test17: the start device's home screen shows the battery bottom right */
    if(top && launch_mode()){ char bt[12]; bat_text(bt); text(5,119,"B START",GREY,1); if(n<=8u) text(123-text_w(bt,1),119,bt,GREY,1);
#ifdef FELD_AUTODBG
      if(g_adbg[2]){ static const char hx[]="0123456789ABCDEF"; char d[8]; u32 mm=g_adbg[0];
        d[0]= mm==MB_L ? 'L' : mm==MB_M ? 'M' : mm==MB_R ? 'R' : mm ? '?' : '0'; d[1]=hx[(g_adbg[1]>>8)&15u]; d[2]=g_adbg[2]==2u ? 'B' : '-'; d[3]= g_adbg[3]==MB_S ? 'S' : g_adbg[3] ? '?' : '0'; d[4]=0;
        text(58,119,d,GREY,1); }
#endif
    }
    else
#endif
    ctext(119, top && launch_mode() ? "B START" : "B OK   C BACK",GREY,1);
    if(n>8u){ char sc[8]; u32 a=sel+1u; int k=0; if(a>=10u) sc[k++]=(char)('0'+a/10u); sc[k++]=(char)('0'+a%10u); sc[k++]='/'; if(n>=10u) sc[k++]=(char)('0'+n/10u); sc[k++]=(char)('0'+n%10u); sc[k]=0; text(123-text_w(sc,1),119,sc,GREY,1); }
    show(); wait_release();
    for(;;){
      int k=idle_input();
      if(k<0) break;
      if(k==1){ sel=(u32)((int)sel + (g_step>0?1:-1) + (int)n) % n; break; }
      if(k==K_A){ sel=(sel+1u)%n; break; }
      if(k==K_BACK){ if(top && launch_mode()) continue; if(top) leave(); return; }
      if(k==K_OK){ if(g_sx && sel+1u==g_sx){ lset_menu(); g_idle_t=g_ms; break; } start_app_i(sel); }
    }
  }
}
/* Field list. with_app: program as the last entry (when there is no main menu).
 * Returns when C is pressed and there is a main menu. */
static void field_menu(int with_app, int top){
  int has[NF_MAX]; u32 nf=nfields(); for(u32 i=0;i<nf;i++) has[i]=slot_valid(i);
  u32 na = with_app ? (g_napp>1u ? 1u : g_napp) : 0u;
  u32 n = nf + na;
  u32 sel = na ? nf : (u32)g_cur;
  for(;;){
#ifdef FELD_MENU7
    for(u32 i=0;i<nf;i++) has[i]=slot_valid(i);
#endif /* FELD_MENU7 */
    rect(0,0,128,128,BG);
    int y0 = n>=4u ? 1 : 12;
    if(n<4u) ctext(2, top ? "PARAMIX" : "FIELD", WHITE,1);
    for(u32 i=0;i<n;i++){
      const char *nm = i<nf ? fname(i) : g_napp>1u ? "PROGRAMS" : g_appnm[0];
      const char *st = i>=nf ? (g_napp>1u ? "CHOOSE" : "START") : ((int)i==g_cur) ? "ACTIVE" : has[i] ? "SAVED" : "NEW";
      u16 c = i<nf ? fcol(i) : ORANGE, stc = (i<nf && (int)i==g_cur) ? WHITE : GREY;
      if(n>4u){                       /* six fields: compact rows */
        int y=2+(int)i*16;
        if(i==sel){ rect(1,y,127,y+15,c); rect(2,y+1,126,y+14,BG); }
        text(5,y+4,nm,c,1);
        text(123-text_w(st,1),y+4,st,stc,1);
      } else big_entry(y0+(int)i*29, i==sel, nm, st, c, stc);
    }
    ctext(119,"B OK   C BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ sel=(u32)((int)sel + (g_step>0?1:-1) + (int)n) % n; break; }
      if(k==K_A){ sel=(sel+1u)%n; break; }
      if(k==K_BACK){ if(top) leave(); return; }
      if(k==K_OK){
        if(sel>=nf){ if(g_napp>1u) apps_menu(0); else start_app_i(0); break; }
        if((int)sel==g_cur){ if(top) leave(); return; }
        if(field_confirm(sel,has[sel])) field_switch(sel,has[sel]);
        break;
      }
    }
  }
}

/* ---------------------------------------------------------------- Items and Tamapoints */
static int set_load(void){
  flash_read(SET_RD, g_set, PAGE);
  u32 c=crc16arc(g_set,4,PAGE);
  if((g_set[0]|(g_set[1]<<8))!=c || (g_set[2]|(g_set[3]<<8))!=(~c&0xFFFFu)) return 1;
  u32 y=g_set[0x1c]|(g_set[0x1d]<<8), m=g_set[0x1e]|(g_set[0x1f]<<8), d=g_set[0x20]|(g_set[0x21]<<8);
  if(y<2020u || y>2035u || m<1u || m>12u || d<1u || d>31u) return 2;   /* nothing saved yet */
  if(g_cfg.list_off+1280u>PAGE || g_cfg.count_off+320u>PAGE || g_cfg.money_off+4u>PAGE) return 3;
  return 0;
}
static int set_check_msg(void){
  int e=set_load();
  if(e==1){ message("SAVE DATA","IS DAMAGED","NOTHING CHANGED"); return 1; }
  if(e==2){ message("NO SAVE YET","PLAY A LITTLE","AND TRY AGAIN"); return 1; }
  if(e){ message("SAVE FORMAT","UNKNOWN",""); return 1; }
  return 0;
}
static void set_write(const char *what){
  rect(0,0,128,128,BG); ctext(40,"SAVING",WHITE,1); ctext(54,"DO NOT SWITCH OFF",GREY,1); show();
#ifdef FELD_RING
  if(ring_on()){ if(!set_put(g_set)) error_screen(40); done_screen(what, GOLD); return; }
#endif
  stamp(g_set);
  flash_prog4k(SET_A, g_set);
  flash_prog4k(SET_B, g_set);
  if(!flash_same(SET_A,g_set,PAGE) || !flash_same(SET_B,g_set,PAGE)) error_screen(40);
  done_screen(what, GOLD);
}
/* Start device settings (1.6.8): sound level of the Paradise (settings byte 8, bits 3..4: 0 off .. 3 loud,
 * found with the sound screen of the firmware) and the display time of this menu. */
#define SND_OFF 8u
#ifdef FELD_CLEAN
/* ---------------------------------------------------------------- 1.7.2 FELD_CLEAN: ROM without the Paradise
 * Nobody else keeps the time: the menu's own clock sector holds a time base (seconds since 1970, local) and the
 * seconds counter 0x45000304 at that moment (it runs on through deep sleep and resets, it starts at 0 when the
 * batteries come in). The programs get the time through the mailbox 0x20000FC0 as before. */
#define CK_MAGIC 0x4B584D50u                /* "PMXK" */
typedef struct { u32 magic, t0, c0, idle, chk; } Clk;
static int clean_mode(void){ return g_cfg.version>=10u && (g_cfg.flags & F_CLEAN) && g_cfg.clock_sec; }
#ifdef FELD_NOCLK
/* 1.7.3 test7: vflags bit 1 = the Studio's "set the clock at the start" off: the clock is only set under SETTINGS
 * (the programs keep their own clocks, as the real toys) */
#define CLK_ASK() (!(g_cfg.vflags & 2u))
#else
#define CLK_ASK() 1
#endif
#ifdef HOST
static u32 rtc_cnt(void){ return 100u; }
#else
static u32 rtc_cnt(void){ return REG(0x45000304u); }
#endif
static int clk_load(Clk *k){
  const volatile u32 *p=(const volatile u32*)(FLASH_BASE+g_cfg.clock_sec);
  k->magic=p[0]; k->t0=p[1]; k->c0=p[2]; k->idle=p[3]; k->chk=p[4];
  return k->magic==CK_MAGIC && k->chk==(k->magic^k->t0^k->c0^k->idle);
}
/* the time now (0 = not set, or the batteries were out since) */
static u32 clk_now(void){
  Clk k; if(!clk_load(&k) || !k.t0) return 0;
  u32 c=rtc_cnt(); if(c<k.c0) return 0;
  return k.t0+(c-k.c0);
}
static void clk_store(u32 t, u32 idle){
  for(u32 i=0;i<PAGE;i++) g_out[i]=0xFF;
  Clk *k=(Clk*)g_out; k->magic=CK_MAGIC; k->t0=t; k->c0=t ? rtc_cnt() : 0; k->idle=idle; k->chk=k->magic^k->t0^k->c0^k->idle;
  flash_prog4k(g_cfg.clock_sec, g_out);
#ifndef HOST
  if(t) para_mailbox_put(t, k->c0);
#endif
}
/* days since 1970 -> date */
static void civil(u32 z, u32 *y, u32 *m, u32 *d){
  z+=719468u; u32 era=z/146097u, doe=z-era*146097u, yoe=(doe-doe/1460u+doe/36524u-doe/146096u)/365u;
  u32 doy=doe-(365u*yoe+yoe/4u-yoe/100u), mp=(5u*doy+2u)/153u;
  *d=doy-(153u*mp+2u)/5u+1u; *m=mp<10u ? mp+3u : mp-9u; *y=yoe+era*400u+(*m<=2u);
}
static u32 mdays(u32 y, u32 m){ static const u8 n[12]={31,28,31,30,31,30,31,31,30,31,30,31}; return m==2u && !(y%4u) && (y%100u || !(y%400u)) ? 29u : n[m-1u]; }
static void two(char *s, u32 v){ s[0]=(char)('0'+v/10u%10u); s[1]=(char)('0'+v%10u); }
static void hhmm(u32 t, char *s){ u32 x=t%86400u; two(s,x/3600u); s[2]=':'; two(s+3,x/60u%60u); s[5]=0; }
/* set the clock: wheel changes, A goes to the next part, B saves, C back (not when must) */
static void clock_menu(int must){
  u32 t=clk_now(), y=2026u, mo=1u, d=1u, h=12u, mi=0u, sel=0;
  if(t){ civil(t/86400u,&y,&mo,&d); h=t%86400u/3600u; mi=t%3600u/60u; }
  for(;;){
    if(d>mdays(y,mo)) d=mdays(y,mo);
    rect(0,0,128,128,BG);
    ctext(4,"SET THE CLOCK",WHITE,1);
    char s[6];
    utoa_(y,s); text(5,26,s,sel==0u?ORANGE:WHITE,2);
    s[0]='-'; s[1]=0; text(52,26,s,GREY,2);
    two(s,mo); s[2]=0; text(65,26,s,sel==1u?ORANGE:WHITE,2);
    s[0]='-'; s[1]=0; text(89,26,s,GREY,2);
    two(s,d); s[2]=0; text(102,26,s,sel==2u?ORANGE:WHITE,2);
    two(s,h); s[2]=0; text(34,52,s,sel==3u?ORANGE:WHITE,2);
    s[0]=':'; s[1]=0; text(58,52,s,GREY,2);
    two(s,mi); s[2]=0; text(70,52,s,sel==4u?ORANGE:WHITE,2);
    ctext(84,"WHEEL: CHANGE",GREY,1);
    ctext(96,"A: NEXT   B: SAVE",GREY,1);
    if(!must) ctext(108,"C: BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){
        int st=g_step;
        if(sel==0u){ int v=(int)y+st; if(v<2024) v=2099; if(v>2099) v=2024; y=(u32)v; }
        else if(sel==1u){ mo=(u32)(((int)mo-1+st%12+12)%12)+1u; }
        else if(sel==2u){ u32 n=mdays(y,mo); d=(u32)(((int)d-1+st%(int)n+(int)n)%(int)n)+1u; }
        else if(sel==3u){ h=(u32)(((int)h+st%24+24)%24); }
        else { mi=(u32)(((int)mi+st%60+60)%60); }
        break;
      }
      if(k==K_A){ sel=(sel+1u)%5u; break; }
      if(k==K_BACK && !must) return;
      if(k==K_OK){
        Clk c; u32 idle=clk_load(&c) ? c.idle : 0u;
        rect(0,0,128,128,BG); ctext(54,"SAVING",WHITE,1); show();
        clk_store((u32)para_days((int32_t)y,(int32_t)mo,(int32_t)d)*86400u+h*3600u+mi*60u, idle);
        return;
      }
    }
  }
}
#endif
static void lset_load(void){
  g_idle_ms=120000u;
#ifdef FELD_CLEAN
  if(clean_mode()){ Clk k; if(clk_load(&k) && k.idle>=1u && k.idle<=5u) g_idle_ms=g_idle_tab[k.idle-1u]; return; }
#endif
  if(set_load()==1) return;
  u32 v=g_set[IDLE_OFF]; if(v>=1u && v<=5u) g_idle_ms=g_idle_tab[v-1u];
}
#ifdef FELD_CLEAN
/* clean ROM: the clock and this menu's display time */
static void lset_clean(void){
  Clk k; u32 idl = clk_load(&k) && k.idle>=1u && k.idle<=5u ? k.idle-1u : 2u, idl0=idl, sel=0;
  for(;;){
    char tm[8]; u32 t=clk_now(); if(t) hhmm(t,tm); else { const char *n="NOT SET"; int i=0; while((tm[i]=n[i])) i++; }
    rect(0,0,128,128,BG);
    ctext(2,"SETTINGS",WHITE,1);
    big_entry(16, sel==0u, "CLOCK", tm, ORANGE, WHITE);
    big_entry(45, sel==1u, "DISPLAY", g_idle_nm[idl], ORANGE, WHITE);
    text(9,84,"DISPLAY: DARK",GREY,1);
    text(9,94,"WITHOUT A KEY",GREY,1);
    ctext(108,"B CHANGE",GREY,1);
    ctext(119,"C SAVE AND BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int c=input();
      if(c==1 || c==K_A){ sel^=1u; break; }
      if(c==K_OK){ if(sel==0u) clock_menu(0); else idl=(idl+1u)%5u; break; }
      if(c==K_BACK){
        if(idl!=idl0){
          rect(0,0,128,128,BG); ctext(54,"SAVING",WHITE,1); show();
          u32 t2=clk_now(); clk_store(t2, idl+1u);
          g_idle_ms=g_idle_tab[idl];
        }
        return;
      }
    }
  }
}
#endif
static void lset_menu(void){
#ifdef FELD_CLEAN
  if(clean_mode()){ lset_clean(); return; }
#endif
  int e=set_load();
  if(e==1 || e==2){ set_check_msg(); return; }
  static const char *const snd_nm[4]={"OFF","LOW","MEDIUM","LOUD"};
  u32 snd=(g_set[SND_OFF]>>3)&3u, snd0=snd;
  u32 idl=g_set[IDLE_OFF]; idl = idl>=1u && idl<=5u ? idl-1u : 2u; u32 idl0=idl;
  u32 sel=0;
  for(;;){
    rect(0,0,128,128,BG);
    ctext(2,"SETTINGS",WHITE,1);
    big_entry(16, sel==0u, "SOUND", snd_nm[snd], ORANGE, WHITE);
    big_entry(45, sel==1u, "DISPLAY", g_idle_nm[idl], ORANGE, WHITE);
    text(9,74,"SOUND: THE PARADISE",GREY,1);
    text(9,84,"DISPLAY: THIS MENU,",GREY,1);
    text(9,94,"DARK WITHOUT A KEY",GREY,1);
    ctext(108,"B CHANGE",GREY,1);
    ctext(119,"C SAVE AND BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1 || k==K_A){ sel^=1u; break; }
      if(k==K_OK){ if(sel==0u) snd=(snd+1u)&3u; else idl=(idl+1u)%5u; break; }
      if(k==K_BACK){
        if(snd!=snd0 || idl!=idl0){
          g_set[SND_OFF]=(u8)((g_set[SND_OFF]&~0x18u)|(snd<<3));
          g_set[IDLE_OFF]=(u8)(idl+1u);
          rect(0,0,128,128,BG); ctext(40,"SAVING",WHITE,1); ctext(54,"DO NOT SWITCH OFF",GREY,1); show();
#ifdef FELD_RING
          if(ring_on()){ if(!set_put(g_set)) error_screen(41); } else {
#endif
          stamp(g_set);
          flash_prog4k(SET_A, g_set);
          flash_prog4k(SET_B, g_set);
          if(!flash_same(SET_A,g_set,PAGE) || !flash_same(SET_B,g_set,PAGE)) error_screen(41);
#ifdef FELD_RING
          }
#endif
          g_idle_ms=g_idle_tab[idl];
        }
        return;
      }
    }
  }
}
static u32 money_get(void){ u32 o=g_cfg.money_off; return g_set[o]|(g_set[o+1]<<8)|(g_set[o+2]<<16)|((u32)g_set[o+3]<<24); }
static void money_put(u32 v){ u32 o=g_cfg.money_off; g_set[o]=(u8)v; g_set[o+1]=(u8)(v>>8); g_set[o+2]=(u8)(v>>16); g_set[o+3]=(u8)(v>>24); }
static u32 list_id(u32 i){ u32 o=g_cfg.list_off+2u*i; return g_set[o]|(g_set[o+1]<<8); }
static void list_set(u32 i, u32 id){ u32 o=g_cfg.list_off+2u*i; g_set[o]=(u8)id; g_set[o+1]=(u8)(id>>8); }
static u32 count_get(u32 i){ u8 b=g_set[g_cfg.count_off+i/2u]; return (i&1u) ? (b>>4) : (b&15u); }
static void count_set(u32 i, u32 v){ u32 o=g_cfg.count_off+i/2u; u8 b=g_set[o]; g_set[o]=(u8)((i&1u) ? ((b&0x0F)|(v<<4)) : ((b&0xF0)|(v&15u))); }
static u32 list_len(void){ u32 n=0; while(n<640u && list_id(n)) n++; return n; }

/* Catalog in flash: 28 bytes per entry, sorted by ID */
static int cat_find(u32 id){
  int lo=0, hi=(int)g_cfg.cat_n-1;
  while(lo<=hi){ int m=(lo+hi)/2; u32 v=rd16(g_cfg.cat_off+8u+28u*(u32)m); if(v==id) return m; if(v<id) lo=m+1; else hi=m-1; }
  return -1;
}
static int cat_fixed(u32 id){ int k=cat_find(id); return k>=0 && fl(g_cfg.cat_off+8u+28u*(u32)k+2u)[0]; }
static char g_nm[24];
static const char *item_name(u32 id){
  int k=cat_find(id);
  if(k>=0){ u32 o=g_cfg.cat_off+8u+28u*(u32)k; u32 n=fl(o+3)[0]; if(n>20u) n=20u; if(n){ for(u32 i=0;i<n;i++) g_nm[i]=(char)fl(o+8+i)[0]; g_nm[n]=0; return g_nm; } }
  char d[8]; utoa_(id,d); g_nm[0]='I'; g_nm[1]='T'; g_nm[2]='E'; g_nm[3]='M'; g_nm[4]=' '; int i=0; while(d[i]){ g_nm[5+i]=d[i]; i++; } g_nm[5+i]=0;
  return g_nm;
}
/* Item picture from the ROM image table (same format as in the Studio: core.js spriteDecode).
 * First palette, transparent pixels stay background.
 * The image entry is first copied to RAM with aligned 32-bit reads (the way the flash
 * app reads whole dumps on the device) and checked against the sum the Studio stored in
 * the catalog. Only a matching copy is decoded, so bad data can never hang the menu.
 * A picture that cannot be drawn leaves a short code in the box. */
#define PIC_MAX 12288u
static u8 g_spr[16384];
static u32 g_picw[PIC_MAX/4u + 1u];
static u8 *const g_pic = (u8*)g_picw;
static void copy_words(u32 a, u32 n){            /* flash a (4-aligned) -> g_pic[0..n) */
  const volatile u32 *s=(const volatile u32*)(FLASH_BASE + a);
  for(u32 i=0;i<(n+3u)/4u;i++) g_picw[i]=s[i];
}
static u32 pr16(u32 o){ return g_pic[o]|(g_pic[o+1]<<8); }
static u32 pr32(u32 o){ return g_pic[o]|(g_pic[o+1]<<8)|(g_pic[o+2]<<16)|((u32)g_pic[o+3]<<24); }
static u32 spr_rle(u32 src, u32 ln, int x, int word, u8 *out, u32 cap){
  u32 i=0, o=0;
#define SB(k) ((u8)(g_pic[src+(k)] ^ (x?0x53u:0u)))
  if(!word){
    while(i<ln && o<cap){ u32 c=SB(i); i++; if(!c) break;
      if(c&0x80u){ u32 n=c&0x7Fu; for(u32 k=0;k<n && o<cap && i+k<ln;k++) out[o++]=SB(i+k); i+=n; }
      else { u8 v=SB(i); i++; for(u32 k=0;k<c && o<cap;k++) out[o++]=v; } }
  } else {
    while(i+4<=ln && o<cap){ u32 c=SB(i)|(SB(i+1)<<8)|(SB(i+2)<<16)|((u32)SB(i+3)<<24); i+=4; if(!c) break;
      if(c&0x80000000u){ u32 n=(c&0x0FFFFFFFu)*4u; for(u32 k=0;k<n && o<cap && i+k<ln;k++) out[o++]=SB(i+k); i+=n; }
      else { for(u32 r=0;r<c && o<cap;r++) for(u32 k=0;k<4u && o<cap;k++) out[o++]=SB(i+k); i+=4; } }
  }
#undef SB
  return o;
}
static void pic_code(int cy, const char *c){ ctext(cy-3, c, GREY, 1); }
static void hex4(char *t, u32 v){ const char *h="0123456789ABCDEF"; for(int i=0;i<4;i++) t[i]=h[(v>>(12-4*i))&15u]; }
static void pic_hex(int cy, u32 a, u32 b){
  char t[12]; hex4(t,a); t[4]=' '; hex4(t+5,b); t[9]=0;
  ctext(cy+8, t, GREY, 1);
}
static void copy_bytes(u32 a, u32 n){ for(u32 i=0;i<n;i++) g_pic[i]=fl(a+i)[0]; }
/* Read through the cached XIP window: point it at the picture, copy, point it back.
 * The firmware's own code is not running (the menu runs from PRAM). */
static void copy_xip(u32 a, u32 n){
#ifdef HOST
  copy_words(a, n);
#else
  u32 base=REG(0x4002F004u), ctrl=REG(0x4002F000u);
  REG(0x4002F004u)=0x60000000u | (a & 0x00FFF000u);
  REG(0x4002F000u)=3u;
  const volatile u32 *s=(const volatile u32*)(0x10000000u + (a & 0xFFFu));
  for(u32 i=0;i<(n+3u)/4u;i++) g_picw[i]=s[i];
  REG(0x4002F004u)=base; REG(0x4002F000u)=ctrl;
#endif
}
static u32 pic_sum(u32 n){ u32 s=0; for(u32 i=0;i<n;i++) s+=g_pic[i]; s&=0xFFFFu; return s ? s : 1u; }
#define EXT_MAGIC 0x54584550u   /* "PEXT": per item address, length, sum, first word of the picture */
static void draw_item_pic(u32 id, int cx, int cy, int box){
  int k=cat_find(id);
  if(!g_cfg.pack_off){ pic_code(cy,"NO PICS"); return; }
  if(k<0){ pic_code(cy,"P1"); return; }
  u32 co=g_cfg.cat_off+8u+28u*(u32)k, pic=rd16(co+4u), want=rd16(co+6u);
  u32 xo=g_cfg.cat_off+8u+28u*g_cfg.cat_n, e, end=0;
  if(rd32(xo)==EXT_MAGIC){
    /* Studio 1.0.4 and later: the picture's address and size are in the catalog */
    u32 q=xo+4u+12u*(u32)k;
    e=rd32(q); end=rd16(q+4u); want=rd16(q+6u);
    if(!e || !end || end>PIC_MAX){ pic_code(cy,"P7"); return; }
    /* three ways to read, the first whose sum matches wins:
       W = 32-bit reads in the 0x60000000 window, B = byte reads there,
       X = cached XIP window at 0x10000000 pointed at the picture (menu runs from PRAM) */
    u32 sW, sB=0, sX=0;
    copy_words(e, end); sW=pic_sum(end);
    if(sW!=want){ copy_bytes(e, end); sB=pic_sum(end); }
    if(sW!=want && sB!=want){ copy_xip(e, end); sX=pic_sum(end); }
    if(sW!=want && sB!=want && sX!=want){
      char t[12];
      ctext(cy-12,"RD",GREY,1);
      hex4(t,sW); t[4]=' '; hex4(t+5,want); t[9]=0; ctext(cy-2,t,GREY,1);
      hex4(t,sB); t[4]=' '; hex4(t+5,sX); t[9]=0; ctext(cy+8,t,GREY,1);
      copy_words(e,4u); hex4(t,pr16(0)); t[4]=' '; hex4(t+5,rd32(q+8u)&0xFFFFu); t[9]=0; ctext(cy+18,t,GREY,1);
      return;
    }
  } else {
    u32 P=g_cfg.pack_off, n=rd32(P)/4u; if(pic>=n){ pic_code(cy,"P2"); return; }
    e=P+rd32(P+4u*pic);
    if(e&3u){ pic_code(cy,"P6"); return; }
  }
  if(!end) copy_words(e, 64u);                                   /* header */
  u32 flags=g_pic[4], bpp=g_pic[5], sw=g_pic[8], sh=g_pic[9], iw=g_pic[12], ih=g_pic[13];
  u32 tr=pr16(16), po=pr16(18), px=pr16(20);
  if(bpp>3u || !sw || !sh){ pic_code(cy,"P3"); return; }
  if(!iw) iw=1; if(!ih) ih=1;
  u32 cnt=iw*ih, bits=1u<<bpp, mask=(1u<<bits)-1u, npx=sw*sh, need=(npx*bits+7u)/8u;
  if(need>sizeof(g_spr)){ pic_code(cy,"P4"); return; }
  if(!end){
    u32 hdr=px+8u*cnt; if(hdr>PIC_MAX || po+2u*(mask+1u)>PIC_MAX){ pic_code(cy,"P5"); return; }
    copy_words(e, hdr);                                          /* header and sub-image table */
    end=hdr;
    for(u32 c=0;c<cnt;c++){
      u32 x;
      if(flags & 0x60u){ u32 off=pr32(px+8u*c)&0x7FFFFFFFu, ln=pr32(px+8u*c+4u); x=px+off+((pr32(px+8u*c)&0x80000000u)?need:ln); }
      else x=px+(c+1u)*need;
      if(x>end) end=x;
    }
    u32 pend=po+2u*(mask+1u); if(pend>end) end=pend;
    if(end>PIC_MAX){ pic_code(cy,"P5"); return; }
    copy_words(e, end);                                          /* whole entry */
    if(want && pic_sum(end)!=want){ pic_code(cy,"RD"); pic_hex(cy,pic_sum(end),want); return; }
  }
  /* every offset used below must lie inside the copied entry */
  if(px+8u*cnt>end || po+2u*(mask+1u)>end){ pic_code(cy,"P5"); return; }
  int W=(int)(sw*iw), H=(int)(sh*ih), sc=1, dn=1;
  while(W/dn>box || H/dn>box) dn*=2;
  if(dn==1 && W*2<=box && H*2<=box) sc=2;
  int x0=cx-(W/dn*sc)/2, y0=cy-(H/dn*sc)/2;
  int xr=(flags&0x80u)!=0;
  for(u32 c=0;c<cnt;c++){
    if(flags & 0x60u){
      u32 off=pr32(px+8u*c), ln=pr32(px+8u*c+4u), unc=off&0x80000000u; off&=0x7FFFFFFFu;
      if(unc){ for(u32 q=0;q<need;q++) g_spr[q]=(u8)(g_pic[px+off+q]^(xr?0x53u:0u)); }
      else { u32 got=spr_rle(px+off, ln, xr, (flags&0x40u)!=0, g_spr, need); for(u32 q=got;q<need;q++) g_spr[q]=0; }
    } else { for(u32 q=0;q<need;q++) g_spr[q]=(u8)(g_pic[px+c*need+q]^(xr?0x53u:0u)); }
    int gx=(int)(c%iw)*(int)sw, gy=(int)(c/iw)*(int)sh;
    for(u32 q=0;q<npx;q++){
      int x=gx+(int)(q%sw), y=gy+(int)(q/sw);
      if((x%dn) || (y%dn)) continue;
      u32 bit=q*bits, v=(g_spr[bit>>3]>>(bit&7u))&mask;
      if((flags&4u) && v==tr) continue;
      u16 col=(u16)pr16(po+2u*v);
      int X=x0+x/dn*sc, Y=y0+y/dn*sc;
      rect(X,Y,X+sc,Y+sc,col);
    }
  }
}
static const char *group_name(u32 id){ switch(id/1000u){ case 5: return "FOOD"; case 6: return "SNACKS"; case 7: return "TOYS"; case 8: return "GOODS"; default: return "OTHER"; } }

/* Draw a list: title, 10 rows from y=12, footer. */
static void list_draw(const char *title, u32 n, u32 sel, u32 top, int (*row)(u32 i, char *name, char *right, u16 *col), const char *foot){
  rect(0,0,128,128,BG);
  ctext(2,title,WHITE,1);
  for(u32 r=0;r<10u && top+r<n;r++){
    u32 i=top+r; int y=12+(int)r*10;
    char nm[24], rt[8]; u16 c=WHITE; nm[0]=0; rt[0]=0;
    row(i,nm,rt,&c);
    if(i==sel) rect(0,y-1,128,y+8,RGB(60,60,110));
    int rw=text_w(rt,1);
    int maxc = (122-rw)/6;
    textn(3,y,nm,maxc,c,1);
    text(125-rw,y,rt,GREY,1);
  }
  if(n>10u){ int h=100*10/(int)n; if(h<6) h=6; int y=12+(int)(100-h)*(int)top/(int)(n-10u); rect(126,y,128,y+h,GREY); }
  ctext(118,foot,GREY,1);
  show();
}

#ifndef FELD_MENU7
/* Bag list: index -> slot (only items that are not fixed), entry 0 = add */
#else /* FELD_MENU7 */
/* Circular navigation, including accelerated wheel steps. */
static u32 wrap_step(u32 v, int step, u32 lo, u32 hi){
  int n=(int)(hi-lo+1u), x=(int)(v-lo)+step%n;
  return lo+(u32)((x%n+n)%n);
}
/* Bag list: three actions, then slots (only items that are not fixed). */
#define BAG_ACTIONS 3u
#endif /* FELD_MENU7 */
static u16 g_bag[640]; static u32 g_bagn;
#ifdef BAG_DEL
#define BAG_SHOWN(i) (count_get(i) != 0u)
/* 1.6.9: count 0 = the game has the item no more (its own list keeps such entries, e.g. an apple eaten up); they are
 * not shown, a count can be set to 0 to take an item out again */
static void bag_build(void){ g_bagn=0; u32 n=list_len(); for(u32 i=0;i<n;i++) if(!cat_fixed(list_id(i)) && count_get(i)) g_bag[g_bagn++]=(u16)i; }
#else
static void bag_build(void){ g_bagn=0; u32 n=list_len(); for(u32 i=0;i<n;i++) if(!cat_fixed(list_id(i))) g_bag[g_bagn++]=(u16)i; }
#define BAG_SHOWN(i) 1
#endif
static int bag_row(u32 i, char *name, char *right, u16 *col){
#ifndef FELD_MENU7
  if(i==0){ const char *s="+ ADD ITEM"; int k=0; while(s[k]){ name[k]=s[k]; k++; } name[k]=0; *col=GOLD; return 0; }
  u32 slot=g_bag[i-1]; const char *s=item_name(list_id(slot)); int k=0; while(s[k] && k<22){ name[k]=s[k]; k++; } name[k]=0;
#else /* FELD_MENU7 */
  if(i<BAG_ACTIONS){ const char *s=i==0 ? "+ ADD ITEM" : i==1 ? "+ ADD ALL MISSING" : "= SET OWNED COUNTS"; int k=0; while(s[k]){ name[k]=s[k]; k++; } name[k]=0; *col=GOLD; return 0; }
  u32 slot=g_bag[i-BAG_ACTIONS]; const char *s=item_name(list_id(slot)); int k=0; while(s[k] && k<22){ name[k]=s[k]; k++; } name[k]=0;
#endif /* FELD_MENU7 */
  right[0]='x'; utoa_(count_get(slot), right+1);
  return 0;
}
static u16 g_cat[512]; static u32 g_catn;
#ifndef FELD_MENU7
static void cat_build(void){ g_catn=0; for(u32 k=0;k<g_cfg.cat_n && g_catn<512u;k++){ u32 o=g_cfg.cat_off+8u+28u*k; if(!fl(o+2)[0]) g_cat[g_catn++]=(u16)rd16(o); } }
#else /* FELD_MENU7 */
static int g_show_max;
static u32 owned_count(u32 id){ u32 n=list_len(); for(u32 i=0;i<n;i++) if(list_id(i)==id) return count_get(i); return 0; }
static void cat_build(void){
  g_catn=0;
  for(u32 k=0;k<g_cfg.cat_n && g_catn<512u;k++){
    u32 o=g_cfg.cat_off+8u+28u*k, id=rd16(o);
    if(id && !fl(o+2)[0] && (g_show_max || owned_count(id)<15u)) g_cat[g_catn++]=(u16)id;
  }
}
#endif /* FELD_MENU7 */
static int cat_row(u32 i, char *name, char *right, u16 *col){
#ifndef FELD_MENU7
  u32 id=g_cat[i]; const char *s=item_name(id); int k=0; while(s[k] && k<22){ name[k]=s[k]; k++; } name[k]=0;
#else /* FELD_MENU7 */
  if(!i){ const char *s=g_show_max ? "SHOW MAX ITEMS: YES" : "SHOW MAX ITEMS: NO"; int k=0; while(s[k]){ name[k]=s[k]; k++; } name[k]=0; *col=GOLD; return 0; }
  u32 id=g_cat[i-1u]; const char *s=item_name(id); int k=0; while(s[k] && k<22){ name[k]=s[k]; k++; } name[k]=0;
#endif /* FELD_MENU7 */
  u32 n=list_len(); for(u32 j=0;j<n;j++) if(list_id(j)==id){
#ifdef BAG_DEL
    if(!count_get(j)) break;
#endif
    right[0]='x'; utoa_(count_get(j), right+1); *col=GREY; break; }
  return 0;
}
/* Set the count (1..15). Returns the new count, or 0 if cancelled. BAG_DEL: lo 0 allows 0 (= remove), then
 * cancelled is 16. */
#ifdef BAG_DEL
static u32 count_edit(u32 id, u32 v, u32 lo){
  if(v<lo) v=lo; if(v>15u) v=15u;
#else
static u32 count_edit(u32 id, u32 v){
  const u32 lo=1u;
  if(v<1u) v=1u; if(v>15u) v=15u;
#endif
  for(;;){
    rect(0,0,128,128,BG);
    const char *nm=item_name(id); int L=slen(nm);
    if(L<=20) ctext(4,nm,WHITE,1); else { textn(4,2,nm,20,WHITE,1); textn(4,11,nm+20,20,WHITE,1); }
    rect(30,20,98,84,RGB(40,40,70));
    draw_item_pic(id,64,52,64);
    char s[8]; s[0]='x'; utoa_(v,s+1);
#ifdef BAG_DEL
    if(!v) ctext(90,"REMOVE",GOLD,2); else
#endif
    ctext(90,s,GOLD,2);
    ctext(108,"WHEEL: COUNT",GREY,1);
    ctext(119,"B OK   C BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
#ifndef FELD_MENU7
      if(k==1){ int nv=(int)v+(g_step>0?1:-1); if(nv<(int)lo) nv=(int)lo; if(nv>15) nv=15; v=(u32)nv; break; }
#else /* FELD_MENU7 */
      if(k==1){ v=wrap_step(v,g_step,lo,15u); break; }
#endif /* FELD_MENU7 */
      if(k==K_A){ v = v>=15u ? lo : v+1u; break; }
      if(k==K_OK) return v;
#ifdef BAG_DEL
      if(k==K_BACK) return 16u;
#else
      if(k==K_BACK) return 0;
#endif
    }
  }
}
static int g_dirty;
#ifdef FELD_MENU7
/* Plan before changing RAM: capacity failure must leave even zero-count entries
 * untouched. Missing means absent OR count zero. Never recycle another ID's slot.
 * Walk the complete catalog, independently of the single-item picker's UI limit.
 * Returns affected entries, or 641 if there is not enough room. */
static u32 bulk_items(int missing, u32 v, int apply){
  if(v<1u || v>15u) return 0;
  u32 n=list_len(), changed=0, extra=0;
  if(missing){
    for(u32 k=0;k<g_cfg.cat_n;k++){
      u32 o=g_cfg.cat_off+8u+28u*k;
      if(fl(o+2u)[0]) continue;
      u32 id=rd16(o), slot=0;
      if(!id) continue;
      while(slot<n && list_id(slot)!=id) slot++;
      if(slot==n){ extra++; changed++; }
      else if(!count_get(slot)) changed++;
    }
    if(extra>640u-n) return 641u;
    if(!apply) return changed;
    for(u32 k=0;k<g_cfg.cat_n;k++){
      u32 o=g_cfg.cat_off+8u+28u*k;
      if(fl(o+2u)[0]) continue;
      u32 id=rd16(o), slot=0;
      if(!id) continue;
      while(slot<n && list_id(slot)!=id) slot++;
      if(slot==n){ list_set(n++,id); count_set(slot,v); }
      else if(!count_get(slot)) count_set(slot,v);
    }
    if(n<640u) list_set(n,0);
  } else {
    for(u32 i=0;i<n;i++) if(!cat_fixed(list_id(i)) && count_get(i) && count_get(i)!=v){
      changed++;
      if(apply) count_set(i,v);
    }
  }
  return changed;
}
static void bulk_menu(int missing){
  u32 v=1u;
  const char *title=missing ? "ADD ALL MISSING" : "SET OWNED COUNTS";
  for(;;){
    u32 changed=bulk_items(missing,v,0);
    if(changed>640u){ message("BAG IS FULL","NOTHING CHANGED",""); return; }
    rect(0,0,128,128,BG); ctext(4,title,WHITE,1);
    char s[12]; s[0]='x'; utoa_(v,s+1); ctext(30,s,GOLD,3);
    utoa_(changed,s); ctext(64,s,GOLD,2); ctext(83,"ITEMS TO CHANGE",GREY,1);
    ctext(108,"WHEEL: COUNT",GREY,1); ctext(119,"B OK   C BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ v=wrap_step(v,g_step,1u,15u); break; }
      if(k==K_A){ v=v>=15u ? 1u : v+1u; break; }
      if(k==K_BACK) return;
      if(k==K_OK){
        if(!changed){ message("NOTHING TO CHANGE","",""); return; }
        rect(0,0,128,128,BG); ctext(12,title,WHITE,1);
        utoa_(changed,s); ctext(32,s,GOLD,2); ctext(52,"ITEMS TO CHANGE",GREY,1);
        s[0]='x'; utoa_(v,s+1); ctext(68,s,GOLD,2);
        ctext(96,"B APPLY",WHITE,1); ctext(110,"C CANCEL",GREY,1); show();
        if(yes_no() && bulk_items(missing,v,1)) g_dirty=1;
        return;
      }
    }
  }
}
#endif /* FELD_MENU7 */
static void cat_pick(void){
#ifndef FELD_MENU7
  cat_build();
  if(!g_catn){ message("NO ITEM LIST","IN THIS ROM",""); return; }
  u32 sel=0, top=0;
#else /* FELD_MENU7 */
  g_show_max=0; cat_build();
  u32 sel=g_catn ? 1u : 0u, top=0;
#endif /* FELD_MENU7 */
  for(;;){
#ifdef FELD_MENU7
    u32 n=g_catn+1u;
#endif /* FELD_MENU7 */
    if(sel<top) top=sel; if(sel>=top+10u) top=sel-9u;
#ifndef FELD_MENU7
    char t[24]; const char *g=group_name(g_cat[sel]); int k=0; const char *a="ADD: "; while(a[k]){ t[k]=a[k]; k++; } int j=0; while(g[j]){ t[k++]=g[j++]; } t[k]=0;
    list_draw(t, g_catn, sel, top, cat_row, "A NEXT GROUP  C BACK");
#else /* FELD_MENU7 */
    const char *title=!g_catn ? "ALL ITEMS AT MAX" : sel ? group_name(g_cat[sel-1u]) : "ADD ITEM FILTER";
    list_draw(title,n,sel,top,cat_row,"A NEXT GROUP  C BACK");
#endif /* FELD_MENU7 */
    wait_release();
    for(;;){
      int c=input();
#ifndef FELD_MENU7
      if(c==1){ int s=(int)sel+g_step; if(s<0) s=0; if(s>=(int)g_catn) s=(int)g_catn-1; sel=(u32)s; break; }
      if(c==K_A){ u32 gr=g_cat[sel]/1000u; u32 s=sel; while(s<g_catn && g_cat[s]/1000u==gr) s++; sel = s<g_catn ? s : 0u; break; }
#else /* FELD_MENU7 */
      if(c==1){ sel=wrap_step(sel,g_step,0,n-1u); break; }
      if(c==K_A){
        if(!sel){ if(g_catn) sel=1u; }
        else { u32 i=sel-1u, gr=g_cat[i]/1000u; while(i<g_catn && g_cat[i]/1000u==gr) i++; sel=i<g_catn ? i+1u : 0u; }
        break;
      }
#endif /* FELD_MENU7 */
      if(c==K_BACK) return;
      if(c==K_OK){
#ifndef FELD_MENU7
        u32 id=g_cat[sel], n=list_len(), slot=n;
#else /* FELD_MENU7 */
        if(!sel){ g_show_max=!g_show_max; cat_build(); sel=top=0; break; }
        u32 id=g_cat[sel-1u], n=list_len(), slot=n;
#endif /* FELD_MENU7 */
        for(u32 i=0;i<n;i++) if(list_id(i)==id){ slot=i; break; }
        if(slot>=640u){ message("BAG IS FULL","",""); return; }
#ifdef BAG_DEL
#ifndef FELD_MENU7
        u32 v=count_edit(id, slot<n ? count_get(slot) : 1u, 1u);
        if(v<16u){ list_set(slot,id); count_set(slot,v); g_dirty=1; return; }
#else /* FELD_MENU7 */
        u32 v=count_edit(id,slot<n ? count_get(slot) : 1u,1u);
        if(v<16u){ list_set(slot,id); count_set(slot,v); if(slot==n && n+1u<640u) list_set(n+1u,0); g_dirty=1; return; }
#endif /* FELD_MENU7 */
#else
#ifndef FELD_MENU7
        u32 v=count_edit(id, slot<n ? count_get(slot) : 1u);
        if(v){ list_set(slot,id); count_set(slot,v); g_dirty=1; return; }
#else /* FELD_MENU7 */
        u32 v=count_edit(id,slot<n ? count_get(slot) : 1u);
        if(v){ list_set(slot,id); count_set(slot,v); if(slot==n && n+1u<640u) list_set(n+1u,0); g_dirty=1; return; }
#endif /* FELD_MENU7 */
#endif
        break;
      }
    }
  }
}
static void items_menu(void){
  if(set_check_msg()) return;
  g_dirty=0;
  u32 sel=0, top=0;
  for(;;){
    bag_build();
#ifndef FELD_MENU7
    u32 n=g_bagn+1u; if(sel>=n) sel=n-1u;
#else /* FELD_MENU7 */
    u32 n=g_bagn+BAG_ACTIONS; if(sel>=n) sel=n-1u;
#endif /* FELD_MENU7 */
    if(sel<top) top=sel; if(sel>=top+10u) top=sel-9u;
    list_draw("ITEMS", n, sel, top, bag_row, "B EDIT   C BACK");
    wait_release();
    for(;;){
      int c=input();
#ifndef FELD_MENU7
      if(c==1){ int s=(int)sel+g_step; if(s<0) s=0; if(s>=(int)n) s=(int)n-1; sel=(u32)s; break; }
#else /* FELD_MENU7 */
      if(c==1){ sel=wrap_step(sel,g_step,0,n-1u); break; }
#endif /* FELD_MENU7 */
      if(c==K_A){ sel=(sel+1u)%n; break; }
      if(c==K_OK){
        if(sel==0){ cat_pick(); }
#ifdef FELD_MENU7
        else if(sel<BAG_ACTIONS){ bulk_menu(sel==1u); }
#endif /* FELD_MENU7 */
#ifdef BAG_DEL
#ifndef FELD_MENU7
        else { u32 slot=g_bag[sel-1]; u32 v=count_edit(list_id(slot), count_get(slot), 0u); if(v<16u && v!=count_get(slot)){ count_set(slot,v); g_dirty=1; } }
#else /* FELD_MENU7 */
        else { u32 slot=g_bag[sel-BAG_ACTIONS]; u32 v=count_edit(list_id(slot), count_get(slot), 0u); if(v<16u && v!=count_get(slot)){ count_set(slot,v); g_dirty=1; } }
#endif /* FELD_MENU7 */
#else
#ifndef FELD_MENU7
        else { u32 slot=g_bag[sel-1]; u32 v=count_edit(list_id(slot), count_get(slot)); if(v && v!=count_get(slot)){ count_set(slot,v); g_dirty=1; } }
#else /* FELD_MENU7 */
        else { u32 slot=g_bag[sel-BAG_ACTIONS]; u32 v=count_edit(list_id(slot), count_get(slot)); if(v && v!=count_get(slot)){ count_set(slot,v); g_dirty=1; } }
#endif /* FELD_MENU7 */
#endif
        break;
      }
      if(c==K_BACK){
        if(!g_dirty) return;
#ifndef FELD_MENU7
        rect(0,0,128,128,BG); ctext(34,"SAVE CHANGES?",WHITE,1); ctext(60,"THE TAMA RESTARTS",GREY,1);
#else /* FELD_MENU7 */
        rect(0,0,128,128,BG); ctext(34,"SAVE CHANGES?",WHITE,1); ctext(60,"YOU CAN KEEP EDITING",GREY,1);
#endif /* FELD_MENU7 */
        ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
        if(yes_no()) set_write("ITEMS SAVED");
        return;
      }
    }
  }
}
#ifndef FELD_MENU7
static void points_menu(void){
#else /* FELD_MENU7 */
static void points_edit(void){
#endif /* FELD_MENU7 */
  if(set_check_msg()) return;
  u32 v=money_get(); if(v>99999u) v=99999u;
  u8 dg[5]; { u32 t=v; for(int i=4;i>=0;i--){ dg[i]=(u8)(t%10u); t/=10u; } }
  int pos=0;
  for(;;){
    rect(0,0,128,128,BG);
    ctext(10,"TAMAPOINTS",GOLD,1);
    for(int i=0;i<5;i++){
      int x=14+i*21; char s[2]={(char)('0'+dg[i]),0};
      if(i==pos) rect(x-2,40,x+17,68,RGB(60,60,110));
      text(x,43,s,i==pos?GOLD:WHITE,3);
    }
    ctext(80,"WHEEL: DIGIT",GREY,1);
    ctext(92,"B NEXT  A BACK",GREY,1);
    ctext(106,"C CANCEL",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ dg[pos]=(u8)((dg[pos]+10+(g_step>0?1:-1))%10); break; }
      if(k==K_A){ if(pos>0) pos--; break; }
      if(k==K_BACK) return;
      if(k==K_OK){
        if(pos<4){ pos++; break; }
        u32 nv=0; for(int i=0;i<5;i++) nv=nv*10u+dg[i];
        if(nv==money_get()) return;
        rect(0,0,128,128,BG); ctext(24,"SET TAMAPOINTS TO",WHITE,1);
#ifndef FELD_MENU7
        char s[8]; utoa_(nv,s); ctext(44,s,GOLD,2); ctext(70,"THE TAMA RESTARTS",GREY,1);
#else /* FELD_MENU7 */
        char s[8]; utoa_(nv,s); ctext(44,s,GOLD,2); ctext(70,"YOU CAN KEEP EDITING",GREY,1);
#endif /* FELD_MENU7 */
        ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
        if(yes_no()){ money_put(nv); set_write("TAMAPOINTS SAVED"); }
        return;
      }
    }
  }
}

#ifdef FELD_MENU7
static int points_row(u32 i,char *name,char *right,u16 *col){
  const char *s=i ? "EDIT AMOUNT" : "SET MAX: 99999"; int k=0;
  while(s[k]){ name[k]=s[k]; k++; } name[k]=0; (void)right; *col=i?WHITE:GOLD; return 0;
}
static void points_menu(void){
  if(set_check_msg()) return;
  u32 sel=0;
  for(;;){
    list_draw("TAMAPOINTS",2,sel,0,points_row,"B OK   C BACK"); wait_release();
    int k=menu_key();
    if(k==1 || k==K_A) sel^=1u;
    if(k==K_BACK) return;
    if(k==K_OK){
      if(sel){ points_edit(); continue; }
      rect(0,0,128,128,BG); ctext(24,"SET TAMAPOINTS TO",WHITE,1); ctext(44,"99999",GOLD,2);
      ctext(70,"YOU CAN KEEP EDITING",GREY,1); ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
      if(yes_no() && money_get()!=99999u){ money_put(99999u); set_write("TAMAPOINTS SAVED"); }
      continue;
    }
  }
}

#endif /* FELD_MENU7 */
/* ---------------------------------------------------------------- TAMA (1.6.8) */
/* Characters come with the catalog (fixed byte 2): +6 stage (3 kid, 4 young, 5 adult), +7 field index + 1 (0 = none). */
static int tama_ok(void){ return (g_cfg.flags & F_TAMA) && g_cfg.version>=6u && g_cfg.tama_off && g_cfg.tama_off+0x20u<PAGE && g_cfg.level_off && g_cfg.level_off<PAGE; }
static u32 lv_get(void){ return g_set[g_cfg.level_off] & 15u; }
static u32 t_id(void){ u32 o=g_cfg.tama_off+4u; return g_set[o]|(g_set[o+1]<<8); }
static u32 t_stage(void){ return (g_set[g_cfg.tama_off+0x18u]>>2)&7u; }
static const char *stage_name(u32 st){ switch(st){ case 1: return "EGG"; case 2: return "BABY"; case 3: return "KID"; case 4: return "YOUNG"; case 5: return "ADULT"; default: return "?"; } }
static u16 g_chr[256]; static u32 g_chrn;
static void chr_build(u32 st){ g_chrn=0; for(u32 k=0;k<g_cfg.cat_n && g_chrn<256u;k++){ u32 o=g_cfg.cat_off+8u+28u*k; if(fl(o+2)[0]==2u && fl(o+6)[0]==st) g_chr[g_chrn++]=(u16)k; } }
static void chr_name(u32 k, char *out){ u32 o=g_cfg.cat_off+8u+28u*k, n=fl(o+3)[0]; if(n>20u) n=20u; for(u32 i=0;i<n;i++) out[i]=(char)fl(o+8u+i)[0]; out[n]=0; }
static int chr_row(u32 i, char *name, char *right, u16 *col){
  u32 k=g_chr[i], o=g_cfg.cat_off+8u+28u*k; chr_name(k,name);
  u32 f=fl(o+7)[0]; const char *fn=""; if(f && f-1u<nfields()){ fn=fname(f-1u); *col=fcol(f-1u); }
  int q=0; while(fn[q] && q<3){ right[q]=fn[q]; q++; } right[q]=0;
  if(rd16(o)==t_id()) *col=GOLD;
  return 0;
}
/* the pet's own file (pages of the save with the character in the header): character there too */
static u32 tama_files(u32 old, u32 nw){
  u32 n=0;
  for(u32 a=g_cfg.user_start; a+PAGE<=g_cfg.user_end && a<SET_A; a+=PAGE){
    if(ring_page(a)) continue;   /* FELD_RING: the settings ring is not a pet's file */
#ifdef FELD_TAMA_ANY
    /* 1.7.2 test25 (GitHub: after Breed the change was confirmed but the Tama stayed): the file of a bred Tama was
     * not found. Now: a small number at +8 (not only 1) and the character at +0x0C or +0x0E */
    { u32 g=rd32(a+8u); if(g==0u || g>255u || (rd16(a+14u)!=old && rd16(a+12u)!=old)) continue; }
#else
    if(rd32(a+8u)!=1u || rd16(a+14u)!=old) continue;
#endif
    flash_read(a, g_page, PAGE);
#ifdef FELD_TAMA_ANY
    if((g_page[14]|(g_page[15]<<8))==old)
#endif
    { g_page[14]=(u8)nw; g_page[15]=(u8)(nw>>8); }
    if((g_page[12]|(g_page[13]<<8))==old){ g_page[12]=(u8)nw; g_page[13]=(u8)(nw>>8); }
    if((g_page[0x10A]|(g_page[0x10B]<<8))==old){ g_page[0x10A]=(u8)nw; g_page[0x10B]=(u8)(nw>>8); }
    flash_prog4k(a, g_page); n++;
  }
  return n;
}
#ifdef FELD_NOFILE
/* 1.7.8 FELD_NOFILE (GitHub "Tama not found" after saving LOOK): a Neon baby has no Tama file yet (measured: the game
 * keeps drawing the baby from its file, settings alone change nothing). Say so before editing, not after. */
static int tama_find(u32 id){
  for(u32 a=g_cfg.user_start; a+PAGE<=g_cfg.user_end && a<SET_A; a+=PAGE){
    if(ring_page(a)) continue;
    u32 g=rd32(a+8u); if(g==0u || g>255u) continue;
    if(rd16(a+14u)==id || rd16(a+12u)==id) return 1;
  }
  return 0;
}
static int tama_nofile(void){
  u32 id=t_id(); if(!id || tama_find(id)) return 0;
  if(t_stage()<3u) message("YOUR TAMA IS A BABY","CHANGE IT AGAIN","WHEN IT IS A KID");
  else message("TAMA FILE NOT FOUND","NOTHING CHANGED","");
  return 1;
}
#endif
static void chr_pick(void){
  static const u8 st_list[3]={3,4,5}; u32 si=t_stage()>=3u && t_stage()<=5u ? t_stage()-3u : 2u;
  u32 sel=0, top=0;
#ifdef FELD_NOFILE
  if(tama_nofile()) return;
#endif
  chr_build(st_list[si]);
  for(;;){
    if(!g_chrn){ message("NO CHARACTERS","IN THIS ROM",""); return; }
    if(sel>=g_chrn) sel=g_chrn-1u;
    if(sel<top) top=sel; if(sel>=top+10u) top=sel-9u;
    char t[24]; const char *a="TAMA: "; int k=0; while(a[k]){ t[k]=a[k]; k++; } const char *b=stage_name(st_list[si]); int j=0; while(b[j]) t[k++]=b[j++]; t[k]=0;
    list_draw(t, g_chrn, sel, top, chr_row, "A STAGE  B OK  C BACK");
    wait_release();
    for(;;){
      int c=input();
      if(c==1){ int s=(int)sel+g_step; if(s<0) s=0; if(s>=(int)g_chrn) s=(int)g_chrn-1; sel=(u32)s; break; }
      if(c==K_A){ si=(si+1u)%3u; chr_build(st_list[si]); sel=0; top=0; break; }
      if(c==K_BACK) return;
      if(c==K_OK){
        u32 kk=g_chr[sel], o=g_cfg.cat_off+8u+28u*kk, nw=rd16(o), st=fl(o+6)[0], old=t_id();
        char nm[24]; chr_name(kk,nm);
        rect(0,0,128,128,BG); ctext(24,"YOUR TAMA BECOMES",WHITE,1); ctext(42,nm,GOLD,1); ctext(54,stage_name(st),GREY,1);
#ifndef FELD_MENU7
        ctext(76,"THE TAMA RESTARTS",GREY,1); ctext(96,"B = YES",WHITE,1); ctext(108,"C = NO",GREY,1); show();
#else /* FELD_MENU7 */
        ctext(76,"YOU CAN KEEP EDITING",GREY,1); ctext(96,"B = YES",WHITE,1); ctext(108,"C = NO",GREY,1); show();
#endif /* FELD_MENU7 */
        if(!yes_no()) break;
        u32 to=g_cfg.tama_off;
#ifdef FELD_TAMA_ANY
        /* without the Tama's file the game keeps showing the old Tama: say so instead of "changed" (files first, the
         * settings block in RAM stays untouched then) */
        if(old && old!=nw && !tama_files(old, nw)){ message("TAMA NOT FOUND","NOTHING CHANGED",""); return; }
#endif
        g_set[to+4]=(u8)nw; g_set[to+5]=(u8)(nw>>8); g_set[to+6]=(u8)nw; g_set[to+7]=(u8)(nw>>8);
        g_set[to+0x18u]=(u8)((g_set[to+0x18u]&~0x1Cu)|((st&7u)<<2));
#ifdef FELD_TAMA_ANY
#else
        if(old && old!=nw) tama_files(old, nw);
#endif
        set_write("TAMA CHANGED");
        return;
      }
    }
  }
}
static void level_edit(void){
  u32 v=lv_get(), old=v;
  for(;;){
    rect(0,0,128,128,BG); ctext(10,"PLANET LEVEL",GOLD,1);
    char s[4]; utoa_(v,s); ctext(40,s,WHITE,4);
    ctext(80,"WHEEL: LEVEL",GREY,1); ctext(94,"B OK   C BACK",GREY,1); show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ int nv=(int)v+(g_step>0?1:-1); if(nv<0) nv=0; if(nv>10) nv=10; v=(u32)nv; break; }
      if(k==K_A){ v=v>=10u?0u:v+1u; break; }
      if(k==K_BACK) return;
      if(k==K_OK){
        if(v==old) return;
        u32 o=g_cfg.level_off, b=g_set[o];
        /* up: the game celebrates the new level itself; down: nothing to celebrate */
        g_set[o]=(u8)(v>old ? ((b&0xF0u)|v) : ((v<<4)|v));
        set_write("LEVEL SAVED");
        return;
      }
    }
  }
}
static void care_full(void){
  rect(0,0,128,128,BG); ctext(24,"FULL CARE:",WHITE,1); ctext(40,"FED, HAPPY, HEALTHY",GOLD,1);
#ifndef FELD_MENU7
  ctext(70,"THE TAMA RESTARTS",GREY,1); ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
#else /* FELD_MENU7 */
  ctext(70,"YOU CAN KEEP EDITING",GREY,1); ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
#endif /* FELD_MENU7 */
  if(!yes_no()) return;
  u32 to=g_cfg.tama_off;
  g_set[to+0x1Cu]=6u; g_set[to+0x1Du]=20u; g_set[to+0x10u]=0u;
  set_write("TAMA CARED FOR");
}
static void big_entry(int y, int sel, const char *name, const char *st, u16 c, u16 stc);
#if defined(FELD_CARE) && !defined(FELD_CLEAN)
/* 1.7.7 CARE_AUTO: automatic care (by ZW Cai, ParaLab). The Studio puts a hook on the game's care tick in the stub
 * page (16-byte steps, magic at +0x40); on the device AUTO CARE sets the mark in the settings block, the hook then
 * keeps the Tama fed, happy, healthy and clean. */
#include "paradise_care.h"
static const struct CareLayout *care_layout(void){
  switch(g_cfg.tama_off){
    case 0x104u: return &care_layouts[0];
    case 0x108u: return &care_layouts[1];
#ifdef FELD_RING
    case 0x114u: return &care_layouts[(g_cfg.flags&F_RING)?3:2];
#else
    case 0x114u: return &care_layouts[2];
#endif
    default: return 0;
  }
}
static int care_hook(void){
  if(!care_layout() || g_cfg.stub_off<0x90000u || g_cfg.stub_off>=0x110000u) return 0;
  for(u32 a=0;a+0x60u<=0x1000u;a+=16u){
    u32 b=g_cfg.stub_off+a;
    if(rd32(b+0x40u)==CARE_HOOK_MAGIC && rd32(b+0x58u)==CARE_OPTIONS_MAGIC) return (rd32(b+0x5Cu)&CARE_AUTOPILOT_PATCH)!=0;
  }
  return 0;
}
static void care_full(void);
#ifdef CARE_WIN
/* 1.7.7 CARE_WIN: when AUTO CARE helps, always or on chosen days between two hours (the game's own time). Kept at
 * 0xFCA (mark, days, start, end) with the week as bits for the game hook (paradise_care.h) */
#include "../../../emu/src/emu/carewin.h"
static const char CW_DN2[]="MOTUWETHFRSASU";
/* "MO-FR" (6 bytes) or "07" (3 bytes) */
static void cw_d(char *o,u32 s){ u32 f=s>>4,l=s&15u; o[0]=CW_DN2[2*f]; o[1]=CW_DN2[2*f+1]; o[2]='-'; o[3]=CW_DN2[2*l]; o[4]=CW_DN2[2*l+1]; o[5]=0; if(f==l) o[2]=0; }
static void cw_n(char *o,u32 h){ o[0]=(char)('0'+h/10u); o[1]=(char)('0'+h%10u); o[2]=0; }
static const char *const CW_L[4]={"MODE","DAYS","FROM","UNTIL"};
static const char *on_txt(u32 m){ return m==CARE_WIN_MARK?"SCHEDULE ON":"ALWAYS"; }
/* 0xFCA: mark, preset of the days (carewin.h CW_PRE), start hour, end hour; behind them the week bits */
__attribute__((noinline)) static void cw_screen(void){
  u8 *w=g_set+CARE_WIN_AT;
  if(w[1]>=CW_NPRE) w[1]=0; if(w[2]>23u) w[2]=7; if(w[3]-1u>23u) w[3]=17;
  u32 row=0;
  for(;;){
    u32 on=w[0]==CARE_WIN_MARK, nr=on?4u:1u;
    rect(0,0,128,128,BG); ctext(2,"SCHEDULE",WHITE,1);
    for(u32 i=0;i<nr;i++){ int y=24+16*(int)i; u16 c=i==row?BG:WHITE; char v[7]; const char *p=v;
      if(i==row) rect(3,y-3,125,y+10,GOLD);
      if(i==0) p=on?"ON":"ALWAYS"; else if(i==1) cw_d(v,CW_PRE[w[1]]); else cw_n(v,w[i]);
      text(9,y,CW_L[i],c,1); text(121-text_w(p,1),y,p,c,1); }
    ctext(107,"A NEXT  B CHANGE",GREY,1); ctext(119,"C SAVE",GREY,1); show(); wait_release();
    int k=menu_key();
    if(k==K_BACK) break;
    if(k==1 || k==K_A){ row=(row+1u)%nr; continue; }
    if(k!=K_OK) continue;
    if(row==0) w[0]=on?0u:CARE_WIN_MARK;
    else if(row==1) w[1]=(u8)((w[1]+1u)%CW_NPRE);
    else if(row==2) w[2]=(u8)((w[2]+1u)%24u);
    else w[3]=(u8)(w[3]%24u+1u);
  }
  /* the week for the game hook: bit per hour from Monday 0:00; an end before the start runs over midnight (its day) */
  u8 *b=g_set+CARE_WIN_WEEK; u32 f=CW_PRE[w[1]]>>4,l=CW_PRE[w[1]]&15u,i=0;
  for(u32 d=0;d<7u;d++) for(u32 h=0;h<24u;h++,i++){ u32 dd=d, in=h>=w[2];
    if(w[2]<w[3]) in=in && h<w[3]; else if(!in){ in=h<w[3]; dd=d?d-1u:6u; }
    if(in) in=f<=l ? dd>=f && dd<=l : dd>=f || dd<=l;
    if(in) b[i>>3]|=(u8)(1u<<(i&7u)); else b[i>>3]&=(u8)~(1u<<(i&7u)); }
  set_write(on_txt(w[0]));
}
#endif
static void care_menu(void){
  u32 sel=0;
  for(;;){
    u32 on=care_enabled(g_set)!=0;
    rect(0,0,128,128,BG); ctext(2,"CARE",WHITE,1);
    big_entry(20,sel==0,"FULL CARE","NOW",ORANGE,GREY);
    big_entry(52,sel==1,"AUTO CARE",on?"ON":"OFF",GOLD,on?WHITE:GREY);
#ifdef CARE_WIN
    big_entry(84,sel==2,"SCHEDULE",g_set[CARE_WIN_AT]==CARE_WIN_MARK?"ON":"ALWAYS",GOLD,on?WHITE:GREY);
    const u32 nsel=3u;
#else
    const u32 nsel=2u;
#endif
    ctext(119,"B OK   C BACK",GREY,1); show(); wait_release();
    int k=menu_key();
    if(k==K_BACK) return;
    if(k==1 || k==K_A){ sel=(sel+1u)%nsel; continue; }
    if(k!=K_OK) continue;
    if(sel==0){ care_full(); continue; }
#ifdef CARE_WIN
    if(sel==2){ cw_screen(); continue; }
#endif
    rect(0,0,128,128,BG); ctext(24,"AUTO CARE",WHITE,1); ctext(40,on?"SWITCH OFF?":"SWITCH ON?",GOLD,1);
    if(!on) ctext(56,"FED, HAPPY, HEALTHY,",GREY,1);
    if(!on) ctext(68,"CLEAN, NO POOP LEFT",GREY,1);
    ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
    if(!yes_no()) continue;
    u32 mask=on?0u:CARE_AUTOPILOT;
    g_set[CARE_SAVE]=CARE_MARK; g_set[CARE_SAVE+1u]=(u8)(CARE_EXPLICIT|mask);
    if(mask){
      const struct CareLayout *L=care_layout(); u32 to=g_cfg.tama_off;
      g_set[to+0x1Cu]=6u; g_set[to+0x1Du]=20u; care_heal(g_set,L); care_set_dirt(g_set,L,0); care_manage_poop(g_set,L,mask);
    }
    set_write(mask?"AUTO CARE ON":"AUTO CARE OFF");
  }
}
#endif /* FELD_CARE */
#ifdef FELD_LOOK
/* ---------------------------------------------------------------- LOOK and PROGRESS (1.7.7, switch FELD_LOOK)
 * The Studio puts a look block behind the catalog's PEXT table (feld.js lookBlob): the characters' layers (body,
 * eyes, mouth) for the picture, the colour palettes, the Tama file bits and the missions. For a changed look the
 * Tama's picture record gets an invalid length: the game builds the picture again, the Studio's patch keeps eyes and
 * colour while it sees that length. */
#define LOOK_MAGIC 0x314B4C50u
static u32 g_look;
static u32 look_find(void){
  if(rd32(g_cfg.stub_off+0x400u)==LOOK_MAGIC) return g_cfg.stub_off+0x400u;   /* Land: in the stub page */
  if(!g_cfg.cat_off || g_cfg.version<3u) return 0;
  u32 e=g_cfg.cat_off+8u+28u*g_cfg.cat_n; if(rd32(e)!=EXT_MAGIC) return 0;
  e+=4u+12u*g_cfg.cat_n; return rd32(e)==LOOK_MAGIC ? e : 0;
}
#define LK16(o) rd16(g_look+(o))
#define LK32(o) rd32(g_look+(o))
static int look_ok(void){ return g_look && (LK16(14)&1u) && LK32(16); }
static u32 look_rec(u32 id){ for(u32 i=0,n=LK16(8);i<n;i++){ u32 a=g_look+296u+16u*i; if(rd16(a)==id) return a; } return 0; }
/* flash [a, a+n) to g_pic (the first of three ways whose byte sum matches), offset of a there or -1 */
static int pic_get(u32 a, u32 n, u32 want){
  u32 b=a&~3u, k=a-b; if(n+k>PIC_MAX) return -1;
  for(int w=0;w<3;w++){
    if(w==0) copy_words(b,n+k); else if(w==1) copy_bytes(b,n+k); else copy_xip(b,n+k);
    u32 s=0; for(u32 i=0;i<n;i++) s+=g_pic[k+i]; s&=0xFFFFu;
    if((s?s:1u)==want) return (int)k;
  }
  return -1;
}
/* one layer: sub picture sub of image idx, centred at cx, cy, colour slots 2..7 from palette tint (0..15, else none) */
static int look_layer(u32 idx, u32 sub, u32 want, int cx, int cy, u32 tint){
  u32 P=LK32(20); if(idx>=rd32(P)/4u) return 0;
  u32 e=P+rd32(P+4u*idx), sw=fl(e+8)[0], sh=fl(e+9)[0], po=rd16(e+18), px=rd16(e+20);
  if((e&3u) || fl(e+4)[0]!=0xA7u || fl(e+5)[0]!=2u || !sw || sw>64u || !sh || sh>64u || sub>=rd16(e+6)) return 0;
  u32 w=rd32(e+px+8u*sub), ln=rd32(e+px+8u*sub+4u); if((w&0x80000000u) || !ln || ln>4096u) return 0;
  u16 pal[16]; for(u32 i=0;i<16u;i++) pal[i]=(u16)rd16(e+po+2u*i);
  if(tint<16u && (LK16(14)&4u)) for(u32 i=2;i<8u;i++) if(pal[i]) pal[i]=(u16)LK16(40u+12u*tint+2u*(i-2u));
  int k=pic_get(e+px+w, ln, want); if(k<0) return 0;
  u32 need=sw*sh/2u, got=spr_rle((u32)k, ln, 1, 0, g_spr, need); for(u32 q=got;q<need;q++) g_spr[q]=0;
  int x0=cx-(int)sw/2, y0=cy-(int)sh/2;
  for(u32 q=0;q<sw*sh;q++){
    u32 v=(g_spr[q>>1]>>((q&1u)*4u))&15u; if(!v) continue;
    int X=x0+(int)(q%sw), Y=y0+(int)(q/sw); if(X<0 || X>127 || Y<11 || Y>78) continue;
    rect(X,Y,X+1,Y+1,pal[v]);
  }
  return 1;
}
static void look_draw(u32 body, u32 eyes, u32 col){
  u32 b=look_rec(body), e=look_rec(eyes); if(!b || !e){ ctext(40,"NO PICTURE",GREY,1); return; }
  u32 g=rd16(b+2u); int cx=64, cy=46;
  look_layer(g, fl(b+4u)[0], rd16(b+10u), cx, cy, col);
  look_layer(rd16(e+2u)+1u, 0, rd16(e+12u), cx+(signed char)fl(b+5u)[0], cy+(signed char)fl(b+6u)[0], 99u);
  look_layer(g+2u, 0, rd16(b+14u), cx+(signed char)fl(b+7u)[0], cy+(signed char)fl(b+8u)[0], col);
}
static u32 chr_k(u32 i){ return g_cfg.cat_off+8u+28u*g_chr[i]; }
static u32 look_next(u32 i, int d, u32 st){      /* next character (of stage st, 0 = any) with a picture */
  for(u32 n=0;n<g_chrn;n++){ i=(i+g_chrn+(u32)d)%g_chrn; if(look_rec(rd16(chr_k(i))) && (!st || fl(chr_k(i)+6u)[0]==st)) return i; }
  return i;
}
static u32 look_idx(u32 id){ for(u32 i=0;i<g_chrn;i++) if(rd16(chr_k(i))==id) return i; return 0xFFFFu; }
static void look_menu(void){
  u32 to=g_cfg.tama_off;
#ifdef FELD_NOFILE
  if(tama_nofile()) return;
#endif
  g_chrn=0; for(u32 k=0;k<g_cfg.cat_n && g_chrn<256u;k++){ u32 o=g_cfg.cat_off+8u+28u*k, s=fl(o+6)[0]; if(fl(o+2)[0]==2u && s>=3u && s<=5u) g_chr[g_chrn++]=(u16)k; }
  u32 bi=look_idx(t_id()), ei=look_idx(g_set[to+6]|(g_set[to+7]<<8)), col=g_set[to+0x19u]&31u, age=g_set[to+0xCu]|(g_set[to+0xDu]<<8), row=0;
  if(bi==0xFFFFu || !look_rec(rd16(chr_k(bi)))) bi=look_next(g_chrn-1u,1,0);
  if(ei==0xFFFFu || fl(chr_k(ei)+6u)[0]!=fl(chr_k(bi)+6u)[0]) ei=bi;
  if(col>15u) col=16u;
  for(;;){
    u32 bid=rd16(chr_k(bi)), eid=rd16(chr_k(ei));
    rect(0,0,128,128,BG); ctext(2,"LOOK",WHITE,1);
    look_draw(bid, eid, col);
    static const char *const rn[4]={"BODY","EYES","COLOR","AGE"};
    for(u32 r=0;r<4u;r++){
      char v[24]; int y=81+(int)r*9;
      if(r==0) chr_name(g_chr[bi],v); else if(r==1) chr_name(g_chr[ei],v); else if(r==2){ if(col<16u) utoa_(col+1u,v); else { v[0]='-'; v[1]=0; } } else utoa_(age,v);
      if(r==row) rect(0,y-1,128,y+8,RGB(60,60,110));
      text(3,y,rn[r],r==row?GOLD:GREY,1); textn(40,y,v,14,WHITE,1);
    }
    ctext(119,"A ROW  B SAVE  C BACK",GREY,1); show(); wait_release();
    int k=menu_key(), d=g_step>0?1:-1;
    if(k==K_BACK) return;
    if(k==K_A){ row=(row+1u)&3u; continue; }
    if(k==1){
      if(row==0){ bi=look_next(bi,d,0); ei=bi; }
      else if(row==1) ei=look_next(ei,d,fl(chr_k(bi)+6u)[0]);
      else if(row==2) col=(col+17u+(u32)d)%17u;
      else { int a=(int)age+g_step; age=a<0?0u:a>999?999u:(u32)a; }
      continue;
    }
    if(k!=K_OK) continue;
    rect(0,0,128,128,BG); ctext(30,"SAVE THIS LOOK?",WHITE,1); ctext(70,"YOU CAN KEEP EDITING",GREY,1); ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show();
    if(!yes_no()) continue;
    u32 old=t_id(), st=fl(chr_k(bi)+6u)[0];
    if(old && old!=bid && !tama_files(old, bid)){ message("TAMA NOT FOUND","NOTHING CHANGED",""); return; }
    u32 rec=LK32(16); flash_read(rec, g_page, PAGE); g_page[0x10C]=g_page[0x10D]=g_page[0x10E]=0; g_page[0x10F]=0xFF; flash_prog4k(rec, g_page);
    g_set[to+4]=(u8)bid; g_set[to+5]=(u8)(bid>>8); g_set[to+6]=(u8)eid; g_set[to+7]=(u8)(eid>>8);
    g_set[to+0xCu]=(u8)age; g_set[to+0xDu]=(u8)(age>>8);
    g_set[to+0x18u]=(u8)((g_set[to+0x18u]&~0x1Cu)|((st&7u)<<2));
    g_set[to+0x19u]=(u8)((g_set[to+0x19u]&~31u)|(col<16u?col:31u));
    set_write("LOOK SAVED");
    return;
  }
}
/* PROGRESS: Tama files (open bit, seen bit), missions (counter or bit set, three flag bits), Neon's planets */
static int bit_get(u32 b){ return (g_set[b>>3]>>(b&7u))&1u; }
static void bit_put(u32 b, int v){ if(v) g_set[b>>3]|=(u8)(1u<<(b&7u)); else g_set[b>>3]&=(u8)~(1u<<(b&7u)); }
static u32 prog_count(u32 r){
  u32 c=0, n=LK16(10+2u*r);
  if(r==0) for(u32 i=0;i<n;i++) c+=(u32)bit_get(LK16(296u+16u*LK16(8)+4u*i));
  if(r==1) for(u32 i=0;i<n;i++) c+=(u32)bit_get(LK16(296u+16u*LK16(8)+4u*LK16(10)+16u*i+8u));
  if(r==2){ u32 m=fl(g_look+38u)[0]&g_set[LK16(36)]; while(m){ c+=m&1u; m>>=1; } }
  return c;
}
static void prog_apply(u32 r, int on){
  u32 n=LK16(10+2u*r), a=g_look+296u+16u*LK16(8);
  if(r==0) for(u32 i=0;i<n;i++){ bit_put(rd16(a+4u*i),on); if(!on) bit_put(rd16(a+4u*i+2u),0); }
  if(r==1) for(u32 i=0;i<n;i++){
    u32 m=a+4u*LK16(10)+16u*i, o=rd16(m), t=rd32(m+4u); int w=(signed char)fl(m+2u)[0];
    if(w>0){ u32 v=0; for(int j=0;j<w;j++) v|=(u32)g_set[o+(u32)j]<<(8*j); v=on ? (v<t?t:v) : 0u; for(int j=0;j<w;j++) g_set[o+(u32)j]=(u8)(v>>(8*j)); }
    else for(u32 j=0;j<t && j<(u32)(-w)*8u;j++) bit_put(o*8u+j, on);
    for(u32 j=0;j<3u;j++) bit_put(rd16(m+8u+2u*j),on);
  }
  if(r==2 && on) g_set[LK16(36)]|=fl(g_look+38u)[0];
}
static const char *const g_prn[3]={"TAMA FILES","MISSIONS","PLANETS"};
static const char *const g_pra[3][2]={{"LOCK ALL","OPEN ALL"},{"ALL FROM START","ALL DONE"},{"OPEN ALL","OPEN ALL"}};
static u32 prog_n(u32 i){ return i<2u ? LK16(10+2u*i) : 3u; }
static int prog_row(u32 i, char *name, char *right, u16 *col){
  const char *s=g_prn[i]; int q=0; while(s[q]){ name[q]=s[q]; q++; } name[q]=0;
  utoa_(prog_count(i),right); q=slen(right); right[q++]='/'; utoa_(prog_n(i),right+q);
  *col=WHITE; return 0;
}
/* B on a row: the question shows what happens (by default what is still missing), the wheel switches open/lock */
static void prog_menu(void){
  u32 n=(LK16(14)&2u) ? 3u : 2u, sel=0;
  for(;;){
    list_draw("PROGRESS",n,sel,0,prog_row,"B OK   C BACK"); wait_release();
    int k=menu_key();
    if(k==K_BACK) return;
    if(k==1 || k==K_A){ sel=(sel+1u)%n; continue; }
    if(k!=K_OK || !prog_n(sel)) continue;
    u32 on = prog_count(sel)<prog_n(sel) || sel==2u;
    for(;;){
      rect(0,0,128,128,BG); ctext(30,g_prn[sel],WHITE,1); ctext(50,g_pra[sel][on],on?GOLD:ORANGE,1);
      if(sel<2u) ctext(70,"WHEEL: OTHER CHOICE",GREY,1);
      ctext(92,"B = YES",WHITE,1); ctext(106,"C = NO",GREY,1); show(); wait_release();
      k=menu_key(); if(k==1 && sel<2u){ on^=1u; continue; } if(k==K_OK || k==K_BACK) break;
    }
    if(k!=K_OK) continue;
    prog_apply(sel,(int)on); set_write("PROGRESS SAVED");
  }
}
#endif /* FELD_LOOK */
#if defined(FELD_CARE) && !defined(FELD_CLEAN)
static void care_any(void){ if(care_hook()) care_menu(); else care_full(); }
#else
static void care_any(void){ care_full(); }
#endif
static void tama_menu(void){
  if(set_check_msg()) return;
  u32 sel=0;
#ifdef FELD_LOOK
  g_look=look_find();
  u32 n = g_look && (LK16(10)|LK16(12)|(LK16(14)&2u)) ? 4u : 3u;   /* 1.7.7: LOOK instead of CHANGE, PROGRESS */
#ifdef NEON_TRAVEL
  u32 tr = (g_cfg.flags & F_NEON_TRAVEL) ? n++ : 99u;   /* 1.7.7 NEON_TRAVEL: the row after PROGRESS */
#ifdef TOY_ONE
  const u32 pg = n>3u;   /* PROGRESS row */
  u32 ty = (g_cfg.flags & F_TOY_ONE) ? n++ : 99u;   /* 1.7.7 TOY_ONE: the last row */
  int dy = n>5u ? 19 : n>4u ? 21 : n>3u ? 23 : 29, y0 = n>5u ? 10 : 12;   /* six rows: no button hint */
#else
  int dy = n>4u ? 21 : n>3u ? 23 : 29; const int y0 = 12;
#endif
#else
  int dy = n>3u ? 23 : 29; const int y0 = 12;
#endif
#else
  const u32 n=3u; const int dy=29, y0=12;
#endif
  for(;;){
    rect(0,0,128,128,BG); ctext(2,"TAMA",WHITE,1);
    char st[24], nm[24]; nm[0]=0;
#ifdef FELD_LOOK
    g_small = n>3u;
#endif
    utoa_(lv_get(),st); big_entry(y0,sel==0,"LEVEL",st,GOLD,GREY);
    { u32 id=t_id(); int k=cat_find(id); if(k>=0 && fl(g_cfg.cat_off+8u+28u*(u32)k+2u)[0]==2u) chr_name((u32)k,nm); else utoa_(id,nm); }
#ifdef FELD_LOOK
    big_entry(y0+dy,sel==1,look_ok() ? "LOOK" : "CHANGE",nm,PINK,GREY);
#else
    big_entry(41,sel==1,"CHANGE",nm,PINK,GREY);
#endif
    u16 cc=GREY;
    { u32 to=g_cfg.tama_off; char *p=st; const char *a="FOOD "; while(*a) *p++=*a++; utoa_(g_set[to+0x1Cu],p); while(*p) p++; a=" JOY "; while(*a) *p++=*a++; utoa_(g_set[to+0x1Du],p); while(*p) p++; if(g_set[to+0x10u]){ a=" SICK"; while(*a) *p++=*a++; }
#if defined(FELD_CARE) && !defined(FELD_CLEAN)
      if(care_hook() && care_enabled(g_set)){ a=" AUTO"; while(*a) *p++=*a++; }
#endif
      *p=0;
#ifdef CARE_SHORT
      /* 1.7.8 CARE_SHORT (GitHub photo: "FOOD 0 JOY" in small rows): next to the big CARE there are 10 letters. Short
       * form F6 J20, sick instead of the numbers, AUTO CARE as a green value */
#ifdef FELD_LOOK
      if(g_small){ p=st;
        if(g_set[to+0x10u]){ a="SICK"; while(*a) *p++=*a++; }
        else { *p++='F'; utoa_(g_set[to+0x1Cu],p); while(*p) p++; *p++=' '; *p++='J'; utoa_(g_set[to+0x1Du],p); while(*p) p++; }
        *p=0;
#if defined(FELD_CARE) && !defined(FELD_CLEAN)
        if(care_hook() && care_enabled(g_set)) cc=RGB(120,220,120);
#endif
      }
#endif
#endif
    }
    big_entry(y0+2*dy,sel==2,"CARE",st,ORANGE,cc);
#ifdef FELD_LOOK
#ifdef NEON_TRAVEL
#ifdef TOY_ONE
    if(pg) big_entry(y0+3*dy,sel==3,"PROGRESS","",RGB(120,220,120),GREY);
#else
    if(n>3u && tr!=3u) big_entry(y0+3*dy,sel==3,"PROGRESS","",RGB(120,220,120),GREY);
#endif
    if(tr<99u){ u32 on=g_set[NEON_TRAVEL_SAVE]==NEON_TRAVEL_ON; big_entry(y0+(int)tr*dy,sel==tr,"TRAVEL",on?"ON":"OFF",RGB(120,180,255),on?WHITE:GREY); }
#ifdef TOY_ONE
    if(ty<99u){ u32 on=g_set[TOY_ONE_SAVE]==TOY_ONE_ON; big_entry(y0+(int)ty*dy,sel==ty,"TOYS",on?"1 SLOT":"NORMAL",RGB(240,200,90),on?WHITE:GREY); }
#endif
#else
    if(n>3u) big_entry(y0+3*dy,sel==3,"PROGRESS","",RGB(120,220,120),GREY);
#endif
    g_small=0;
#endif
    if(n<6u) ctext(119,"B OK   C BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ sel=(u32)((int)sel+(g_step>0?1:-1)+(int)n)%n; break; }
      if(k==K_A){ sel=(sel+1u)%n; break; }
      if(k==K_BACK) return;
#ifdef FELD_LOOK
#ifdef NEON_TRAVEL
      if(k==K_OK && sel==tr){ u32 on=g_set[NEON_TRAVEL_SAVE]==NEON_TRAVEL_ON; g_set[NEON_TRAVEL_SAVE]=on?0u:NEON_TRAVEL_ON; set_write(on?"PLANET TRAVEL OFF":"PLANET TRAVEL ON"); break; }
#ifdef TOY_ONE
      if(k==K_OK && sel==ty){ u32 on=g_set[TOY_ONE_SAVE]==TOY_ONE_ON; g_set[TOY_ONE_SAVE]=on?0u:TOY_ONE_ON; set_write(on?"TOYS: NORMAL":"TOYS: 1 SLOT"); break; }
#endif
#endif
      if(k==K_OK){ if(sel==0) level_edit(); else if(sel==1){ if(look_ok()) look_menu(); else chr_pick(); } else if(sel==2) care_any(); else prog_menu(); break; }
#else
      if(k==K_OK){ if(sel==0) level_edit(); else if(sel==1) chr_pick(); else care_any(); break; }
#endif
    }
  }
}

/* ---------------------------------------------------------------- Saves (1.6.8) */
/* settings block of the save in slot i (unpacked into out). 0 = ok */
#ifdef FELD_MENU7
#ifdef HOST
static u32 g_slot_settings_reads;
#endif
#endif /* FELD_MENU7 */
static int slot_set(u32 i, u8 *out){
  if(!slot_valid(i)) return 1;
  u32 b=slot_base(i), np=rd32(b+8), pos=0;
  for(u32 k=0;k<np;k++){
    u32 pg=rd16(b+32u+k*4u), n=rd16(b+34u+k*4u);
#ifndef FELD_MENU7
    if(pg==(SET_A>>12)){ slot_get(i,pos,n,g_cmp); return lz_unpack(g_cmp,n,out) ? 2 : 0; }
#else /* FELD_MENU7 */
    if(pg==(SET_A>>12)){
#ifdef HOST
      g_slot_settings_reads++;
#endif
      slot_get(i,pos,n,g_cmp); return lz_unpack(g_cmp,n,out) ? 2 : 0;
    }
#endif /* FELD_MENU7 */
    pos+=n;
  }
  return 3;
}
static int g_sfld[NF_MAX]; static char g_snm[NF_MAX][16];
#ifdef FELD_MENU7
static u8 g_shas[NF_MAX];
#endif /* FELD_MENU7 */
/* field and Tama name of each save */
static void saves_scan(void){
  for(u32 i=0;i<g_cfg.nslots && i<NF_MAX;i++){
    g_sfld[i]=-1; g_snm[i][0]=0;
    int live=(int)i==g_act;
#ifdef FELD_MENU7
    g_shas[i]=(u8)(live || slot_valid(i));
#endif /* FELD_MENU7 */
    if(live) flash_read(SET_A, g_out, PAGE); else if(slot_set(i, g_out)) continue;
    g_sfld[i]=field_of(g_out);
    if(g_sfld[i]<0) g_sfld[i]=live ? g_cur : -1;
    if(g_cfg.tama_off && g_cfg.tama_off+8u<PAGE && set_ok(g_out)){
      u32 id=g_out[g_cfg.tama_off+4u]|(g_out[g_cfg.tama_off+5u]<<8); int k=cat_find(id);
      if(k>=0 && fl(g_cfg.cat_off+8u+28u*(u32)k+2u)[0]==2u){ char t[24]; chr_name((u32)k,t); t[15]=0; for(int q=0;q<16;q++){ g_snm[i][q]=t[q]; if(!t[q]) break; } }
    }
  }
}
#ifdef FELD_MENU7
#include "save_tools.h"

#endif /* FELD_MENU7 */
static u32 field_pick(void){                 /* field for a new game, 0xFF = back */
  u32 nf=nfields(), sel=0;
  for(;;){
    rect(0,0,128,128,BG); ctext(2,"START ON FIELD",WHITE,1);
    for(u32 i=0;i<nf;i++){ int y=14+(int)i*16; if(i==sel){ rect(1,y,127,y+15,fcol(i)); rect(2,y+1,126,y+14,BG); } text(5,y+4,fname(i),fcol(i),1); }
    ctext(119,"B OK   C BACK",GREY,1); show(); wait_release();
    for(;;){ int k=input();
      if(k==1){ sel=(u32)((int)sel+(g_step>0?1:-1)+(int)nf)%nf; break; }
      if(k==K_A){ sel=(sel+1u)%nf; break; }
      if(k==K_BACK) return 0xFFu;
      if(k==K_OK) return sel; }
  }
}
#ifndef FELD_MENU7
static void saves_menu(int with_app, int top){
  saves_scan();
#else /* FELD_MENU7 */
/* Slot selectors always show field, pet and an explicit ACTIVE/EMPTY state. */
static void save_label(u32 i,char *s){
  const char *a="SLOT "; int k=0; while(a[k]){ s[k]=a[k]; k++; } s[k++]=(char)('1'+i); s[k]=0;
}
#include "save_link.h"

static int g_slot_action;
static u32 g_copy_src[NF_MAX], g_copy_n;
static int save_action_row(u32 i,char *name,char *right,u16 *col){
  const char *s;
  if(g_slot_action==0){
    if(!i) s="NO COPY - NEW GAME";
    else if(i==g_copy_n+1u) s="RECEIVE FROM TAMA";
    else { save_label(g_copy_src[i-1u],name); u32 q=g_copy_src[i-1u];
      int k=slen(name); const char *f=g_sfld[q]>=0 ? fname((u32)g_sfld[q]) : "?";
      name[k++]=' '; while(*f && k<22) name[k++]=*f++; name[k]=0;
      const char *r=(int)q==g_act ? "ACTIVE" : "COPY"; k=0; while(r[k]){ right[k]=r[k]; k++; } right[k]=0; return 0; }
  } else s=i==0 ? "LOAD / RESUME" : i==1 ? "CLEAR THIS SLOT" : "SEND TO TAMA";
  int k=0; while(s[k]){ name[k]=s[k]; k++; } name[k]=0; *col=i==1 && g_slot_action ? RED : WHITE; return 0;
}
/* 0xff cancel; source selector 0=new game, 1..=source; existing 0=load,1=clear */
static u32 save_action(u32 tgt,int existing){
  g_slot_action=existing; g_copy_n=0;
  if(!existing) for(u32 i=0;i<g_cfg.nslots && i<NF_MAX;i++) if(i!=tgt && g_sfld[i]>=0 && g_shas[i]) g_copy_src[g_copy_n++]=i;
  u32 n=existing ? 3u : g_copy_n+2u, sel=0;
  for(;;){
    char title[24]; save_label(tgt,title);
    list_draw(title,n,sel,0,save_action_row,"B OK   C BACK");
    if(!existing && sel && sel<=g_copy_n){ ctext(106,g_snm[g_copy_src[sel-1u]],GREY,1); show(); }
    wait_release();
    int k=menu_key();
    if(k==1) sel=wrap_step(sel,g_step,0,n-1u);
    if(k==K_A) sel=(sel+1u)%n;
    if(k==K_BACK) return 0xFFu;
    if(k==K_OK) return sel;
  }
}
static int clear_confirm(u32 tgt){
  if((int)tgt==g_act){ message("SLOT IS ACTIVE","SWITCH SLOTS FIRST",""); return 0; }
  u32 yes=0;
  for(;;){
    rect(0,0,128,128,BG); char t[12]; save_label(tgt,t);
    ctext(14,"CLEAR SAVE?",RED,1); ctext(30,t,WHITE,2);
    if(g_sfld[tgt]>=0) ctext(54,fname((u32)g_sfld[tgt]),WHITE,1);
    ctext(66,g_snm[tgt],GREY,1); ctext(86,"CANNOT BE UNDONE",RED,1);
    ctext(104,yes ? "< YES >" : "< CANCEL >",GOLD,1); ctext(118,"B OK   C BACK",GREY,1); show(); wait_release();
    int k=menu_key();
    if(k==1 || k==K_A) yes^=1u;
    if(k==K_BACK || (k==K_OK && !yes)) return 0;
    if(k==K_OK) return !slot_clear(tgt);
  }
}
static void saves_menu(int with_app,int top){
#endif /* FELD_MENU7 */
  u32 ns=g_cfg.nslots>NF_MAX?NF_MAX:g_cfg.nslots;
#ifndef FELD_MENU7
  u32 na = with_app ? (g_napp>1u ? 1u : g_napp) : 0u, n=ns+na, sel = na ? ns : (u32)g_act;
#else /* FELD_MENU7 */
  u32 na=with_app ? (g_napp?1u:0u) : 0u, n=ns+na, sel=na?ns:(u32)g_act;
  saves_scan();
  wait_release();
#endif /* FELD_MENU7 */
  for(;;){
#ifndef FELD_MENU7
    rect(0,0,128,128,BG);
    if(n<=4u) ctext(2, top ? "PARAMIX" : "SAVES", WHITE,1);
#else /* FELD_MENU7 */
    rect(0,0,128,128,BG); ctext(1,"SAVES",WHITE,1);
#endif /* FELD_MENU7 */
    for(u32 i=0;i<n;i++){
#ifndef FELD_MENU7
      char nm[12], st[24]; u16 c=ORANGE, stc=GREY;
#else /* FELD_MENU7 */
      int y=12+(int)i*15; u16 col=i<ns && g_sfld[i]>=0 ? fcol((u32)g_sfld[i]) : GREY;
      if(i==sel){ rect(0,y,128,y+15,col); rect(1,y+1,127,y+14,BG); }
      char nm[16]; if(i<ns) save_label(i,nm); else { const char *s="PROGRAMS"; int k=0; while((nm[k]=s[k])) k++; }
      text(3,y+1,nm,WHITE,1);
#endif /* FELD_MENU7 */
      if(i<ns){
#ifndef FELD_MENU7
        const char *a="SAVE "; int k=0; while(a[k]){ nm[k]=a[k]; k++; } nm[k++]=(char)('1'+i); nm[k]=0;
        int f=g_sfld[i]; char *p=st;
        if((int)i!=g_act && !slot_valid(i)){ const char *e="EMPTY"; while(*e) *p++=*e++; c=GREY; }
        else if(n>4u && g_snm[i][0]){ for(int q=0;g_snm[i][q];q++) *p++=g_snm[i][q]; if(f>=0) c=fcol((u32)f); }   /* compact: the Tama, field by colour */
        else { const char *e=f>=0 ? fname((u32)f) : "?"; while(*e) *p++=*e++; if(g_snm[i][0]){ *p++=' '; for(int q=0;g_snm[i][q];q++) *p++=g_snm[i][q]; } if(f>=0) c=fcol((u32)f); }
        *p=0; if((int)i==g_act) stc=WHITE;
      } else { const char *e=g_napp>1u ? "PROGRAMS" : g_appnm[0]; int k=0; while(e[k] && k<11){ nm[k]=e[k]; k++; } nm[k]=0; e=g_napp>1u?"CHOOSE":"START"; int q=0; while(e[q]){ st[q]=e[q]; q++; } st[q]=0; }
      if(n>4u){
        int y=2+(int)i*16;
        if(i==sel){ rect(1,y,127,y+15,c); rect(2,y+1,126,y+14,BG); }
        text(5,y+4,nm,c,1); int w=text_w(st,1); int x=123-w; if(x<48) x=48; textn(x,y+4,st,(124-x)/6,stc,1);
      } else big_entry((n<4u?12:1)+(int)i*29, i==sel, nm, st, c, stc);
    }
    ctext(119,"B OK   C BACK",GREY,1);
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ sel=(u32)((int)sel + (g_step>0?1:-1) + (int)n) % n; break; }
      if(k==K_A){ sel=(sel+1u)%n; break; }
      if(k==K_BACK){ if(top) leave(); return; }
      if(k==K_OK){
        if(sel>=ns){ if(g_napp>1u) apps_menu(0); else start_app_i(0); break; }
        if((int)sel==g_act){ if(top) leave(); return; }
        int has=slot_valid(sel); u32 fld;
        if(has){ fld=(u32)g_sfld[sel]; if(g_sfld[sel]<0){ message("SAVE","UNREADABLE",""); break; } }
        else { fld=field_pick(); if(fld==0xFFu) break; }
        rect(0,0,128,128,BG);
        char t[8]="SAVE "; t[5]=(char)('1'+sel); t[6]=0;
        ctext(14, has ? "LOAD" : "NEW GAME IN", WHITE,1); ctext(28,t,WHITE,2);
        ctext(52,fname(fld),fcol(fld),1); if(has && g_snm[sel][0]) ctext(64,g_snm[sel],GREY,1);
        ctext(80,"YOUR GAME IS KEPT",GREY,1);
        ctext(96,"B = YES",WHITE,1); ctext(108,"C = NO",GREY,1); show();
        if(yes_no()) field_switch2(sel, has, fld);
        break;
#else /* FELD_MENU7 */
        const char *status=(int)i==g_act ? "ACTIVE" : g_shas[i] ? "SAVED" : "EMPTY";
        text(125-text_w(status,1),y+1,status,(int)i==g_act?GOLD:GREY,1);
        char detail[24]; int k=0;
        const char *f=g_sfld[i]>=0 ? fname((u32)g_sfld[i]) : "";
        while(*f && k<20) detail[k++]=*f++;
        if(k && g_snm[i][0] && k<20) detail[k++]=' ';
        for(int q=0;g_snm[i][q] && k<20;q++) detail[k++]=g_snm[i][q]; detail[k]=0;
        text(5,y+8,detail,col,1);
#endif /* FELD_MENU7 */
      }
    }
#ifdef FELD_MENU7
    ctext(118,"B OPTIONS   C BACK",GREY,1); show();
    int k=menu_key();
    if(k==1) sel=wrap_step(sel,g_step,0,n-1u);
    if(k==K_A) sel=(sel+1u)%n;
    if(k==K_BACK){ if(top) leave(); return; }
    if(k!=K_OK) continue;
    if(sel>=ns){ if(g_napp>1u) apps_menu(0); else start_app_i(0); continue; }
    int has=g_shas[sel];
    u32 action=save_action(sel,has); if(action==0xFFu) continue;
    if(has && action==1u){ if(clear_confirm(sel)) saves_scan(); continue; }
    if((has && action==2u) || (!has && action==g_copy_n+1u)){ if(save_link_menu(sel,!has)) saves_scan(); continue; }
    if(has && (int)sel==g_act){ if(top) leave(); return; }
    u32 src=0xFFu, fld;
    if(has){ if(g_sfld[sel]<0){ message("SAVE UNREADABLE","",""); continue; } fld=(u32)g_sfld[sel]; }
    else { if(action) src=g_copy_src[action-1u]; fld=field_pick(); if(fld==0xFFu) continue; }
    rect(0,0,128,128,BG); char t[16]; save_label(sel,t);
    ctext(10,has?"LOAD SAVE":src!=0xFFu?"COPY SAVE TO":"NEW GAME IN",WHITE,1); ctext(24,t,WHITE,2);
    if(src!=0xFFu){ save_label(src,t); ctext(46,"FROM",GREY,1); ctext(57,t,GOLD,1); }
    ctext(70,fname(fld),fcol(fld),1); ctext(82,"YOUR GAME IS KEPT",GREY,1);
    ctext(98,"B = YES",WHITE,1); ctext(110,"C = NO",GREY,1); show();
    if(!yes_no()) continue;
    if(src!=0xFFu){ int e=slot_copy(src,sel,fld); if(e){ message("COPY FAILED",e==3?"NOT ENOUGH ROOM":"SAVE UNREADABLE","SOURCE IS KEPT"); continue; } has=1; saves_scan(); }
    field_switch2(sel,has,fld);
    saves_scan();
#endif /* FELD_MENU7 */
  }
}

/* ---------------------------------------------------------------- Main menu */
static void main_menu(void){
  int fields = (g_cfg.flags & F_FIELDS) && g_cur>=0 && g_cfg.nfields>=2u;
  u32 kinds[5], n=0;                   /* 0 field, 1 items, 2 Tamapoints, 3 program, 4 Tama */
  if(fields) kinds[n++]=0;
  if(g_cfg.flags & F_BAG){ kinds[n++]=1; kinds[n++]=2; }
  if(tama_ok()) kinds[n++]=4;
  if(g_napp) kinds[n++]=3;
  u32 sel = g_napp ? n-1u : 0u;
  for(;;){
    int ok=set_load()==0;
    rect(0,0,128,128,BG);
    int y0 = n>=4u ? 1 : 12, dy = n>=5u ? 23 : 29;
    if(n<4u) ctext(2,"PARAMIX",WHITE,1);
    g_small = n>=5u;
    for(u32 i=0;i<n;i++){
      int y=y0+(int)i*dy; char st[24];
      switch(kinds[i]){
        case 0: if(saves_mode()){ const char *a="SAVE "; int q=0; while(a[q]){ st[q]=a[q]; q++; } st[q++]=(char)('1'+g_act); st[q++]=' '; a=fname((u32)g_cur); while(*a && q<22) st[q++]=*a++; st[q]=0; big_entry(y,i==sel,"SAVES",st,fcol((u32)g_cur),WHITE); }
                else big_entry(y,i==sel,"FIELD",fname((u32)g_cur),fcol((u32)g_cur),WHITE); break;
        case 1: { u32 c=0; if(ok){ u32 L=list_len(); for(u32 j=0;j<L;j++) if(!cat_fixed(list_id(j)) && BAG_SHOWN(j)) c++; utoa_(c,st); int k=slen(st); const char *a=" IN BAG"; for(int q=0;a[q];q++) st[k++]=a[q]; st[k]=0; } else { st[0]='-'; st[1]=0; }
                  big_entry(y,i==sel,"ITEMS",st,PINK,GREY); } break;
        case 2: if(ok) utoa_(money_get(),st); else { st[0]='-'; st[1]=0; }
                big_entry(y,i==sel,"POINTS",st,GOLD,GREY); break;
        case 4: { int k=cat_find(t_id()); if(ok && k>=0 && fl(g_cfg.cat_off+8u+28u*(u32)k+2u)[0]==2u) chr_name((u32)k,st); else if(ok) utoa_(t_id(),st); else { st[0]='-'; st[1]=0; }
                  big_entry(y,i==sel,"TAMA",st,RGB(120,220,120),GREY); } break;
        default: big_entry(y,i==sel,g_napp>1u ? "PROGRAMS" : g_appnm[0],g_napp>1u ? "CHOOSE" : "START",ORANGE,GREY); break;
      }
    }
    g_small = 0;
#ifndef FELD_MENU7
    ctext(119,"B OK   C BACK",GREY,1);
#else /* FELD_MENU7 */
    ctext(119,"B OK   C EXIT",GREY,1);
#endif /* FELD_MENU7 */
    show(); wait_release();
    for(;;){
      int k=input();
      if(k==1){ sel=(u32)((int)sel + (g_step>0?1:-1) + (int)n) % n; break; }
      if(k==K_A){ sel=(sel+1u)%n; break; }
      if(k==K_BACK) leave();
      if(k==K_OK){
        switch(kinds[sel]){ case 0: if(saves_mode()) saves_menu(0,0); else field_menu(0,0); break; case 1: items_menu(); break; case 2: points_menu(); break; case 4: tama_menu(); break; default: if(g_napp>1u) apps_menu(0); else start_app_i(0); }
        break;
      }
    }
  }
}

static void run(void){
  rect(0,0,128,128,BG); show();
#ifndef HOST
  REG(GPIO2+0x04) &= ~3u; g_enc_last=REG(GPIO2) & 3u;
  clock_start();
#endif
  app_detect();
  apps_detect();
#ifdef FELD_AUTO
#ifdef HOST
  { const char *e; if((e=getenv("AUTO_MB"))) h_mb=(u32)strtoul(e,0,16); if((e=getenv("AUTO_GPIO"))) h_gpio=(u32)strtoul(e,0,16); if((e=getenv("AUTO_CNT"))) h_cnt=(u32)strtoul(e,0,10);
#ifdef FELD_SEEN
    if((e=getenv("AUTO_SEEN"))) h_seen=(u32)strtoul(e,0,16);
#endif
  }
#endif
#ifdef FELD_BFALL
  b_fallback();
#endif
  if(auto_go()){
#if defined(FELD_CLEAN) && defined(CLEAN_AUTO)
    if(clean_mode() && !clk_now() && CLK_ASK()){ lset_load(); clock_menu(1); }   /* new batteries: the time first, then the main program */
#endif
    start_app_i(0);
  }
#endif
  g_cur = field_now();
  int fields = (g_cfg.flags & F_FIELDS) && g_cur>=0 && g_cfg.nfields>=2u;
  g_act=g_cur;
  if(fields && saves_mode()){
    /* the live save's number: from its settings block, else (menus before 1.6.8, or a save that never
     * met this menu) the field's slot if it is free, else the first free slot */
    flash_read(SET_A, g_page, PAGE);
    u32 v=set_ok(g_page) ? g_page[SAVE_OFF] : 0u;
    if(v>=1u && v<=g_cfg.nslots) g_act=(int)v-1;
    else {
      if((u32)g_act>=g_cfg.nslots || slot_valid((u32)g_act)){ g_act=0; for(u32 j=0;j<g_cfg.nslots;j++) if(!slot_valid(j)){ g_act=(int)j; break; } }
      if(!slot_valid((u32)g_act)) act_mark((u32)g_act);
    }
  }
  /* the game itself moved the Tama to this field (1.6.8): an older save of the field is still stored */
  if(fields && !saves_mode() && slot_valid((u32)g_cur) && rd32(slot_base((u32)g_cur)+28u)!=PEND_MAGIC){
    rect(0,0,128,128,BG);
    ctext(10,"THE TAMA MOVED TO",WHITE,1); ctext(22,fname((u32)g_cur),fcol((u32)g_cur),1); ctext(34,"IN THE GAME",WHITE,1);
    ctext(52,"AN OLDER SAVE OF",GREY,1); ctext(64,fname((u32)g_cur),fcol((u32)g_cur),1); ctext(76,"IS STILL STORED",GREY,1);
    ctext(96,"B = DELETE IT",WHITE,1); ctext(108,"C = KEEP IT",GREY,1);
    show();
    if(yes_no()) erase_page(slot_base((u32)g_cur));
  }
  /* interrupted switch? */
  else if(fields && slot_valid((u32)g_act) && (!saves_mode() || rd32(slot_base((u32)g_act)+28u)==PEND_MAGIC)){
    rect(0,0,128,128,BG);
    ctext(14,"SWITCH WAS",RED,1); ctext(26,"INTERRUPTED",RED,1);
    ctext(48,"RESTORE SAVE OF",WHITE,1); ctext(60,fname((u32)g_cur),fcol((u32)g_cur),1); ctext(72,"?",WHITE,1);
    ctext(96,"B = YES",WHITE,1); ctext(108,"C = NO",GREY,1);
    show();
    if(!yes_no()) leave();
    rect(0,0,128,128,BG); show();
    int e=restore((u32)g_act,0); if(e) error_screen(e);
    erase_page(slot_base((u32)g_act)); g_cur=field_now(); if(g_cur<0) g_cur=0; done_screen(fname((u32)g_cur), fcol((u32)g_cur));
  }
  if(launch_mode()){
    lset_load();
#ifdef FELD_CLEAN
    if(clean_mode() && !clk_now() && CLK_ASK()) clock_menu(1);   /* new batteries: the time first */
#endif
    while(!g_napp) message("NO PROGRAMS","IN THIS ROM","");
    apps_menu(1);
  }
  if(g_cfg.flags & (F_BAG|F_TAMA)) main_menu();
  if(fields){ if(saves_mode()) saves_menu(1,1); else field_menu(1,1); }
  if(g_napp>1u) apps_menu(1);
  if(g_napp) start_app_i(0);
  leave();
}

#ifdef HOST
void host_main(void){
  for(u32 i=0;i<PAGE;i++) g_ff[i]=0xFF;
  for(u32 p=0x90000u;p<0x110000u;p+=0x1000u) if(rd32(p+0x140u)==FELD_MAGIC){
    u8 *d=(u8*)&g_cfg; for(u32 k=0;k<sizeof(Cfg);k++) d[k]=fl(p+0x140u+k)[0]; break; }
  run();
}
#else
extern u32 __bss_start, __bss_end;
void Reset_Handler(void){
  __asm__ volatile("cpsid i");
#ifdef FELD_CLEAN
  /* 1.7.2 test5: without the Paradise its SRAM may still hold its old clock (written before the ROM was changed, or
   * look-alikes left by a program): the programs search the SRAM first and took that time instead of the menu's.
   * The SRAM below the stack is cleared, the programs then take the menu's clock from the mailbox. */
  if(clean_mode()){ u32 sp; __asm__ volatile("mov %0, sp" : "=r"(sp)); sp=(sp-0x100u) & ~3u;   /* the whole SRAM (128 KB) but the stack in use */
    for(volatile u32 *z=(volatile u32*)0x18000000u; (u32)z<sp; z++) *z=0;
    for(volatile u32 *z=(volatile u32*)0x1801F000u; (u32)z<0x18020000u; z++) *z=0; }
#endif
  /* 1.6.8: the Paradise's clock for the programs started from here (their own search finds nothing once
   * the menu has used the SRAM) */
  { u32 cnt=REG(0x45000304u), t=para_clock(cnt, 0, 0x1F000u, 0, 0);
#if defined(PARA_FLASH) && !defined(PARA_FLASH_LATE)
    if(!t && !para_mailbox(cnt)) t=para_flash(cnt);   /* 1.6.9 test37: the base in the Paradise's settings page */
#endif
    para_mailbox_put(t, cnt);
#ifdef PARA_BACK
    para_leave_mark(cnt, t);   /* the Paradise does not live while the menu and its programs run */
#endif
  }
  __asm__ volatile("" ::: "memory");
  for(u32* p=&__bss_start; p<&__bss_end; p++) *p=0;
  for(u32 i=0;i<PAGE;i++) g_ff[i]=0xFF;
  hw_init();
#ifdef PARA_FLASH_LATE
  /* 1.6.10 test2: the flash can only be read after hw_init (after the reset the window shows nothing): so the base
   * in the Paradise's settings page is read here, when neither the SRAM nor the mailbox gave the time */
  if(!para_mailbox(REG(0x45000304u))){ u32 c2=REG(0x45000304u), t2=para_flash(c2); if(t2) para_mailbox_put(t2, c2); }
#endif
#ifdef FELD_CLEAN
  if(clean_mode()){ u32 t=clk_now(); if(t) para_mailbox_put(t, rtc_cnt()); }   /* the programs take the time from here */
  /* 1.7.2 test5: DOOM moves the flash window to its own code; after it (also when it stopped without going back) the window
   * cache may still hold its lines: reading 64 KB evicts them before the next program runs from the flash */
  if(clean_mode()){ volatile u32 sum=0; for(u32 i=0;i<0x4000u;i++) sum+=*(volatile u32*)(0x10040000u+4u*i); (void)sum; __asm__ volatile("dsb\n isb"); }
#endif
  run();
  for(;;){}
}
__attribute__((naked)) static void Default_Handler(void){ __asm__ volatile("1: b 1b\n"); }
__attribute__((naked)) static void Irq_Off(void){ __asm__ volatile("cpsid i\n bx lr\n"); }
__attribute__((section(".vectors"), used))
const void* const g_vectors[16+64] = { (void*)0x1801F000u, (void*)Reset_Handler,
  [2 ... 15] = (void*)Default_Handler, [11] = (void*)Irq_Off, [14] = (void*)Irq_Off, [15] = (void*)Irq_Off,
  [16 ... 79] = (void*)Irq_Off };
#endif
