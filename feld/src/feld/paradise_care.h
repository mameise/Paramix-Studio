#ifndef PARADISE_CARE_H
#define PARADISE_CARE_H

/* 1.7.7 CARE_AUTO: automatic care, by ZW Cai (ParaLab, GPLv3). Paramix keeps its mark at 0xFC8: 0xF80..0xFBB holds
 * the Tama File bits of the added regions (opened and seen, six fields with the native Tama File, book.s). */
#define CARE_SAVE 0xFC8u
/* 1.7.7 CARE_WIN (carewin.h): AUTO CARE on a schedule, 0xFCA = 0x57 when on a schedule, then days, start, end hour,
 * then the week as 168 bits (Monday 0:00 first, one per hour; the menu works it out, the game hook only looks it up) */
#define CARE_WIN_AT 0xFCAu
#define CARE_WIN_MARK 0x57u
#define CARE_WIN_WEEK (CARE_WIN_AT+4u)
#define CARE_MARK 0xC7u
#define CARE_FOOD 1u
#define CARE_JOY 2u
#define CARE_HEALTH 4u
#define CARE_AUTO_CLEAN 8u
#define CARE_NO_POOP 16u
#define CARE_BATHE 32u
#define CARE_EXPLICIT 128u
#define CARE_LEGACY_AUTOPILOT (CARE_FOOD|CARE_JOY|CARE_HEALTH|CARE_AUTO_CLEAN)
#define CARE_AUTOPILOT (CARE_LEGACY_AUTOPILOT|CARE_BATHE)
#define CARE_MASK (CARE_AUTOPILOT|CARE_NO_POOP)
#define CARE_HOOK_OFF 0xC00u
#define CARE_HOOK_MAGIC 0x45524143u
#define CARE_OPTIONS_MAGIC 0x32524143u
#define CARE_AUTOPILOT_PATCH 1u
#define CARE_FUEL_PATCH 2u
#define CARE_FUEL_MAX 60u

/* Offsets in the CRC-prefixed settings page. These are shared by the
 * on-device editor and the native game hook. */
struct CareLayout {
  unsigned short pet, poop_count, poop_timers, poop_elapsed, stars, heal_timer, dirt;
};
static const struct CareLayout care_layouts[] = {
  {0x104,0x140,0x170,0x18A,0x1DC,0x17C,0x142},
  {0x108,0x144,0x174,0x18E,0x1E0,0x180,0x146},
  {0x114,0x150,0x188,0x1A2,0x20C,0x194,0x152},
  {0x114,0x151,0x190,0x1AA,0x220,0x19C,0x153},
};

static inline unsigned care_enabled(const unsigned char *save){
  unsigned raw=save[CARE_SAVE+1u];
  return save[CARE_SAVE]!=CARE_MARK ? 0u : raw==CARE_LEGACY_AUTOPILOT ? CARE_AUTOPILOT : raw&CARE_MASK;
}

static inline void care_clear_event(unsigned char *save,unsigned pet,unsigned event){
  unsigned bit=1u<<(event&7u), byte=event>>3;
  save[pet-0xAu+byte]&=(unsigned char)~bit;
  save[pet-5u+byte]&=(unsigned char)~bit;
}

static inline void care_set_dirt(unsigned char *save,const struct CareLayout *layout,unsigned dirt){
  save[layout->dirt]=(unsigned char)dirt;
  unsigned char *flags=save+layout->pet+0x14u;
  *flags=(unsigned char)((*flags&~0x10u)|(dirt==3u?0x10u:0u));
}

/* 1.7.7 CARE_COLD (test20): heal as the game's medicine does, only the health byte and the timers. Events 0xA (cold)
 * and 0xB (injury) stay: the child's cold comes once, its bit says it has been (firmware test at 0x1001465C on gen3).
 * Clearing it made the game ask for the cold on every tick (screen back home, black, again), the Tama stayed sick. */
#define CARE_COLD 1
/* 1.7.8 CARE_DYING: pet+0x10 is the game's health state (2 cold, 3 injury, 4 DEATH countdown, 5 dying, 6 dead) and
 * the first heal_timer word its countdown. Zeroing both while DEATH (event 8) waited made the game ask for DYING (12)
 * at once (gen3 tick 0x10013844), then the next heal put the state back to 0: DYING stayed pending for good and held
 * back EVOLUTION (1), the Tama never grew (Bernd's Glacier, FROZEN KID with 138 h stage age). Now the heal also takes
 * back DEATH and DYING, which frees a save that is stuck already; a dead Tama (DEAD, 13) is left alone. */
#ifndef CARE_DYING
#define CARE_DYING 1
#endif
static inline unsigned care_event(const unsigned char *save,unsigned pet,unsigned event){
  unsigned bit=1u<<(event&7u), byte=event>>3;
  return (save[pet-0xAu+byte]&bit) && !(save[pet-5u+byte]&bit);
}
static inline void care_heal(unsigned char *save,const struct CareLayout *layout){
#if CARE_DYING
  unsigned pet=layout->pet;
  if(care_event(save,pet,0xDu)) return;
  save[pet-0xAu+1u]&=(unsigned char)~0x11u;   /* only the requests of 8 and 12; the second field stays as the game set it */
#endif
  save[layout->pet+0x10u]=0;
  for(unsigned i=0;i<8u;i++) save[layout->heal_timer+i]=0;
#if !CARE_COLD
  care_clear_event(save,layout->pet,0xAu);
  care_clear_event(save,layout->pet,0xBu);
#endif
}

static inline void care_clear_poop(unsigned char *save,const struct CareLayout *layout){
  for(unsigned i=0;i<12u;i++) save[layout->poop_timers+i]=0;
  save[layout->poop_count]=save[layout->poop_count+1u]=0;
  save[layout->poop_elapsed]=save[layout->poop_elapsed+1u]=0;
  care_clear_event(save,layout->pet,0x10u);
}

static inline void care_manage_poop(unsigned char *save,const struct CareLayout *layout,unsigned mask){
  if(mask&CARE_AUTO_CLEAN){
    unsigned count=save[layout->poop_count], old=save[layout->poop_count+1u];
    if(count<=6u && old<count){
      unsigned amount=save[layout->pet+0x1Bu]+count-old;
      save[layout->pet+0x1Bu]=(unsigned char)(amount<=CARE_FUEL_MAX?amount:CARE_FUEL_MAX);
    }
  }
  care_clear_poop(save,layout);
  if(mask&CARE_NO_POOP) care_clear_event(save,layout->pet,0xEu);
}
#endif
