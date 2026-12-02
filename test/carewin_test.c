/* 1.7.7 CARE_WIN: gcc -o /tmp/cwt test/carewin_test.c && /tmp/cwt (from the repo root) */
#include <stdio.h>
#include <time.h>
#include "../emu/src/emu/carewin.h"
static unsigned at(int y,int m,int d,int h){ struct tm t={0}; t.tm_year=y-1900;t.tm_mon=m-1;t.tm_mday=d;t.tm_hour=h; return (unsigned)timegm(&t);}
int main(){ int bad=0;
#define T(c,m) if(!(c)){printf("WRONG %s\n",m);bad++;}
 /* 2026-11-25 is Wednesday */
 T(cw_open(at(2026,11,25,8),0x04,7,17),"wed 8 mo-fr");
 T(!cw_open(at(2026,11,25,17),0x04,7,17),"wed 17 out");
 T(!cw_open(at(2026,11,25,6),0x04,7,17),"wed 6 out");
 T(!cw_open(at(2026,11,28,10),0x04,7,17),"sat out");
 T(cw_open(at(2026,11,28,10),0x56,7,17),"sat sa-so");
 T(cw_open(at(2026,11,29,10),0x66,7,17),"sun single");
 T(cw_open(at(2026,11,28,1),0x44,22,6),"fri night 22-6 counts for fri (sat 1:00)");
 T(!cw_open(at(2026,11,29,1),0x44,22,6),"sat night not fri");
 T(cw_open(at(2026,11,25,3),0x06,0,24),"0-24 whole");
 T(cw_open(at(2026,11,25,3),0xFF,0xFF,0xFF)==0,"defaults mo-fr 7-17, 3:00 out");
 T(cw_open(0,0x04,7,17),"unknown time open");
 T(cw_open(at(2026,11,30,10),0x40,7,17),"fr-mo: monday in");
 T(!cw_open(at(2026,11,25,10),0x40,7,17),"fr-mo: wednesday out");
 { char o[6]; cw_dname(o,0x04,0); T(o[0]=='M'&&o[3]=='F',"name mo-fr"); }
 T(cw_days_next(0x04)==0x56 && cw_days_next(0x66)==0x04 && cw_days_next(0x31)==0x04,"preset cycle");
 printf(bad?"%d WRONG\n":"all good\n",bad); return bad; }
