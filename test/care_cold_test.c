/* 1.7.7 CARE_COLD (test20): AUTO CARE heals like the medicine, the cold and injury bits stay (all layouts).
 * cc -w test/care_cold_test.c -o /tmp/cc && /tmp/cc */
#include <stdio.h>
#include <string.h>
#include "../feld/src/feld/paradise_care_game.c"
static int bad;
static void ok(int c, const char *m, unsigned v){ printf("%s %s (layout %u)\n", c ? "ok   " : "WRONG", m, v); if(!c) bad++; }
int main(void){
  for(unsigned v=0; v<4u; v++){
    static unsigned char s[0x1000]; memset(s, 0, sizeof s);
    unsigned p=care_layouts[v].pet;
    s[CARE_SAVE]=CARE_MARK; s[CARE_SAVE+1]=CARE_EXPLICIT|CARE_AUTOPILOT;
    s[p+4]=0xE9; s[p+5]=0x03; s[p+0x18]=2u<<2;            /* a child */
    s[p+0x10]=2; s[care_layouts[v].heal_timer+4]=0x40;     /* sick, the cold's timer runs */
    s[p-0xA+1]=0x0C; s[p-5+1]=0x0C;                        /* cold (0xA) and injury (0xB) have been */
    care_game(s, v, 0, CARE_AUTOPILOT_PATCH); care_game(s, v, 1, CARE_AUTOPILOT_PATCH);
    ok(s[p+0x10]==0, "healed", v);
    ok(s[care_layouts[v].heal_timer+4]==0, "timer cleared", v);
    ok(s[p-0xA+1]==0x0C && s[p-5+1]==0x0C, "cold and injury bits kept", v);
    ok(s[p+0x1C]==6 && s[p+0x1D]==20, "fed and happy", v);
  }
  printf(bad ? "%d WRONG\n" : "all good\n", bad); return bad ? 1 : 0;
}
