/* 1.7.7 CARE_WIN: the Paradise menu's schedule screen and the game hook (week bits). Synthetic save only.
 * cc -w -DFELD_MENU7 -DFELD_CARE -DCARE_WIN test/feld_carewin_test.c -o /tmp/cw && /tmp/cw /tmp/cwimg */
#include "feld_test_support.h"
#undef main
static unsigned g_rtc;
#define CW_RTC g_rtc
#include "../feld/src/feld/paradise_care_game.c"
#define hook_window care_window
int main(int argc, char **argv){
  host_flash=malloc(0x1000000); g_dir=argc>1?argv[1]:"/tmp"; int bad=0;
#define OK(c,m) do{ if(!(c)){ printf("WRONG %s\n",m); bad++; } else printf("ok   %s\n",m); }while(0)
  fixture(); g_cfg.tama_off=0x108u; g_set[CARE_SAVE]=CARE_MARK; g_set[CARE_SAVE+1]=(u8)(CARE_EXPLICIT|CARE_AUTOPILOT);
  memset(g_set+CARE_WIN_AT,0xFF,25); stamp(g_set); memcpy(host_flash+SET_A,g_set,PAGE); memcpy(host_flash+SET_B,g_set,PAGE);
  /* CARE: A A (to SCHEDULE), B (screen), B (mode: schedule), C (save), B (done screen), C (back) */
  keys("aabbcbc"); int j=setjmp(g_jb); if(!j) care_menu();
  OK(j!=2 && g_seq[g_pos]==0, "keys used up");
  u8 *s=host_flash+SET_A;
  OK(s[CARE_WIN_AT]==CARE_WIN_MARK && s[CARE_WIN_AT+1]==0 && s[CARE_WIN_AT+2]==7 && s[CARE_WIN_AT+3]==17, "schedule saved: Mon-Fri 7-17");
  /* days 0 (base 2025-01-01, a Wednesday) + seconds: 10:00 is in, 18:00 out, Saturday 10:00 out */
  memcpy(g_set,s,PAGE);
  u32 d=0, sec=36000; memcpy(g_set+0x0C,&d,4); memcpy(g_set+0x10,&sec,4); g_rtc=0;
  OK(hook_window(g_set)==1, "Wednesday 10:00 in");
  g_rtc=8*3600; OK(hook_window(g_set)==0, "Wednesday 18:00 out");
  g_rtc=3*86400; OK(hook_window(g_set)==0, "Saturday 10:00 out");
  g_rtc=5*86400; OK(hook_window(g_set)==1, "Monday 10:00 in");
  g_rtc=5*86400-4*3600; OK(hook_window(g_set)==0, "Monday 6:00 out");
  /* week bits = cw_open for every hour */
  int same=1; for(u32 i=0;i<168u;i++){ int b=(s[CARE_WIN_WEEK+(i>>3)]>>(i&7))&1; if(b!=cw_open(345600u+i*3600u+1800u,0x04,7,17)) same=0; }
  OK(same, "week bits");
  /* change: from 7 -> 8 (A to DAYS, A to FROM, B), C save, B, C */
  memcpy(host_flash+SET_A,s,PAGE); keys("aabaabcbc"); j=setjmp(g_jb); if(!j) care_menu();
  OK(host_flash[SET_A+CARE_WIN_AT+2]==8, "start hour 8");
  /* back to always: A A B (screen) B (mode) C B C */
  keys("aabbcbc"); j=setjmp(g_jb); if(!j) care_menu();
  OK(host_flash[SET_A+CARE_WIN_AT]!=CARE_WIN_MARK, "always again");
  memcpy(g_set,host_flash+SET_A,PAGE); g_rtc=3*86400; OK(hook_window(g_set)==1, "always: Saturday in");
  printf(bad?"%d WRONG\n":"all good\n",bad); return bad;
}
