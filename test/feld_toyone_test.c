/* 1.7.7 TOY_ONE: TAMA, TOYS row (also with TRAVEL, six rows). Run: node test/feld_toyone_test.js */
#include "feld_test_support.h"
#include <setjmp.h>

#define REC 0x500000u
static void put16(u32 a, u32 v){ host_flash[a]=(u8)v; host_flash[a+1]=(u8)(v>>8); }
static void put32(u32 a, u32 v){ put16(a,v); put16(a+2,v>>16); }
static u32 g16(u32 o){ return g_set[o]|(g_set[o+1]<<8); }
static void look_fixture(int in_stub){
  fixture();
  g_cfg.version=9; g_cfg.flags=F_TAMA; g_cfg.tama_off=0x114; g_cfg.level_off=0x88; g_cfg.stub_off=0x700000;
  g_cfg.user_start=0x4F0000; g_cfg.user_end=0x510000;
  g_cfg.cat_off=0x10000; g_cfg.cat_n=3;
  static const u16 ids[3]={2001,2002,2003}; static const u8 st[3]={5,5,4};
  for(u32 k=0;k<3;k++){ u32 o=g_cfg.cat_off+8+28*k; put16(o,ids[k]); host_flash[o+2]=2; host_flash[o+3]=2; host_flash[o+6]=st[k]; host_flash[o+7]=1; host_flash[o+8]='A'+k; host_flash[o+9]='A'+k; }
  u32 x=g_cfg.cat_off+8+28*3; put32(x,EXT_MAGIC);
  u32 L = in_stub ? g_cfg.stub_off+0x400 : x+4+12*3;
  put32(L,LOOK_MAGIC); put16(L+8,3); put16(L+10,2); put16(L+12,3); put16(L+14,1|2|4); put32(L+16,REC); put32(L+20,0x600000);
  put16(L+36,0x89); host_flash[L+38]=7;
  for(u32 k=0;k<3;k++) put16(L+296+16*k,ids[k]);
  u32 p=L+296+16*3;
  for(u32 i=0;i<2;i++){ put16(p+4*i,0x94*8+i); put16(p+4*i+2,0xA4*8+i); }
  u32 m=p+8;
  static const u16 mo[3]={0xC4,0xE0,0xE8}; static const signed char mw[3]={2,4,-2}; static const u32 mt[3]={500,99999,12};
  for(u32 i=0;i<3;i++){ put16(m+16*i,mo[i]); host_flash[m+16*i+2]=(u8)mw[i]; put32(m+16*i+4,mt[i]); put16(m+16*i+8,0xF8*8+i); put16(m+16*i+10,0xFC*8+i); put16(m+16*i+12,0x100*8+i); }
  /* the Tama's picture record (also its file: small number at +8, character at +14 and +0x10A) */
  put32(REC+8,1); put16(REC+14,2001); put16(REC+0x10A,2001); put32(REC+0x10C,0x1234);
  u32 t=0x114; g_set[t+4]=0xD1; g_set[t+5]=7; g_set[t+6]=0xD1; g_set[t+7]=7; g_set[t+0x18]=5<<2; g_set[t+0x19]=0x1F; g_set[t+0xE]=1;
  g_set[0xE9]=0xF0;                                     /* a spare bit of the bit set beyond the 12 */
  stamp(g_set); memcpy(host_flash+SET_A,g_set,PAGE); memcpy(host_flash+SET_B,g_set,PAGE);
}
static void go(void (*f)(void), const char *s){ keys(s); int j=setjmp(g_jb); if(!j) f(); assert(j!=2); assert(!g_seq[g_pos]); }
static void tama(void){ tama_menu(); }
int main(int argc,char **argv){
  assert(argc==2); g_dir=argv[1]; host_flash=malloc(0x1000000); assert(host_flash);
  for(int travel=0;travel<2;travel++){
    look_fixture(1); g_cfg.flags|=F_TOY_ONE|(travel?F_NEON_TRAVEL:0u);
    set_load(); assert(g_set[TOY_ONE_SAVE]!=TOY_ONE_ON);
    /* LEVEL, LOOK, CARE, PROGRESS, [TRAVEL], TOYS: A to the last row, B switches it on, C back */
    go(tama, travel ? "aaaaabcc" : "aaaabcc");
    assert(!set_load()); assert(g_set[TOY_ONE_SAVE]==TOY_ONE_ON);
    if(travel) assert(g_set[NEON_TRAVEL_SAVE]!=NEON_TRAVEL_ON);   /* the travel row stays as it was */
    go(tama, "pbcc");   /* the wheel back from LEVEL: the last row, off again */
    assert(!set_load()); assert(g_set[TOY_ONE_SAVE]==0);
    printf("ok   TOYS row %s\n", travel ? "with TRAVEL (six rows)" : "(five rows)");
  }
  /* without the flag: no row (A from LEVEL four times comes back to LEVEL, B opens LEVEL editing then) */
  look_fixture(1); set_load(); go(tama, "c"); assert(g_set[TOY_ONE_SAVE]!=TOY_ONE_ON);
  printf("all good\n"); return 0;
}
