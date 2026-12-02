#include "paradise_care.h"
#ifdef CARE_WIN
#ifndef CW_RTC
#define CW_RTC (*(volatile unsigned *)0x45000304u)   /* the Paradise's seconds counter (host test: its own) */
#endif
/* the hour of the week from the Paradise's time: base in the settings page (+0x0C days since 2025-01-01, a Wednesday,
 * +0x10 seconds) plus its seconds counter; the bit for that hour (set by the menu) */
static int care_window(const unsigned char *save){
  if(save[CARE_WIN_AT]!=CARE_WIN_MARK) return 1;
  const unsigned *c=(const unsigned *)(save+0x0C);   /* Cortex-M3: unaligned is fine */
  unsigned h=((c[1]+CW_RTC)/3600u+c[0]*24u+48u)%168u;   /* hours since Monday 2024-12-30 */
  return (save[CARE_WIN_WEEK+(h>>3)]>>(h&7u))&1u;
}
#endif

unsigned care_game(unsigned char *save, unsigned version, unsigned before_fuel,unsigned options){
  const struct CareLayout *layout=&care_layouts[version];
  unsigned pet=layout->pet;
  if(options&CARE_FUEL_PATCH) save[pet+0x1Bu]=CARE_FUEL_MAX;
  unsigned mask=options&CARE_AUTOPILOT_PATCH?care_enabled(save):0u;
  if(!mask) return 1;
#ifdef CARE_WIN
  if(!care_window(save)) return 1;   /* outside the schedule: the game as it is */
#endif
  unsigned stage=(save[pet+0x18u]>>2)&7u;
  unsigned id=save[pet+4u]|(unsigned)save[pet+5u]<<8;
  if(!id || id==0xFFFFu || stage<2u || stage>5u) return 1;
  if(mask&CARE_FOOD){
    save[pet+0x1Cu]=6;
    save[pet+0x40u]=save[pet+0x41u]=0;
    care_clear_event(save,pet,0x11u);
  }
  if(mask&CARE_JOY){
    save[pet+0x1Du]=20;
    save[pet+0x42u]=save[pet+0x43u]=0;
    care_clear_event(save,pet,0x12u);
  }
  if(mask&CARE_HEALTH) care_heal(save,layout);
  if(mask&CARE_BATHE) care_set_dirt(save,layout,0);
  if(before_fuel && (mask&(CARE_AUTO_CLEAN|CARE_NO_POOP))){
    care_manage_poop(save,layout,mask);
    /* Babies can add fuel directly from the care timer. */
    if((mask&CARE_NO_POOP) && before_fuel>=0x100u && save[pet+0x1Bu]>(before_fuel&0xFFu))
      save[pet+0x1Bu]=(unsigned char)before_fuel;
  }
  return mask&CARE_NO_POOP?0x100u|save[pet+0x1Bu]:1u;
}
