#!/bin/sh
# Build the T18 app for the Paradise (arm-none-eabi-gcc, Cortex-M3).
# Output: ../../t18.bin (PRAM part, loaded by the stub) and ../../t18x.bin (flash part, at T18_XIP_OFF).
set -e
cd "$(dirname "$0")"
E=../../../emu/src/emu
CC=${CC:-arm-none-eabi-gcc}
SRC="main.c t18app.h link.ld $E/hw.c $E/ask.c $E/ask.h $E/flash.c $E/libc.c $E/paraclock.h ../core/t18cpu.c ../core/t18cpu.h ../core/t18soc.c ../core/t18soc.h ../core/t18jit.c ../core/t18hle.c ../core/t2enc.h"
BUILD=$(cat $SRC | cksum | cut -d' ' -f1)
# 1.6.6: the switches that proved themselves are the default; T18_TEST=1 keeps the code screens and the speed display
REL="-DT18_HOTWIN -DT18_ROWSUM_RAM20 -DT18_JHDR -DT18_JH_SPLIT=0x20000100u -DT18_PRESENT_IDLE -DT18_PRESENT_STABLE -DT18_SUM_FNV -DT18_ROW_RR -DT18_PRES_FIRST -DT18_WAKE_ASYNC -DWAKE_ASYNC -DT18_SF_FAST -DT18_HOLE_FAST -DT18_TRY_SEQ -DT18_MEM_HELPER -DT18_FLUSH_IDLE -DT18_FF_FAST -DT18_IDLE_RUN -DT18_COMPACT_ON=40000000u -DT18_COMPACT_OFF=200000000u"
# 1.6.8: the switches of the test builds 1.6.7-test10..13 (measured on the device: egg 45 -> 63 %, call 56 -> 73 %)
REL="$REL -DT18_STM_SPLIT -DT18_SF_ASM -DT18_CHK_FLASH -DT18_CHK_HOLE -DT18_GFAIL_SHARED -DT18_SEQ_FAST -DT18_JT2 -DT18_SPCHK_LD -DT18_CYC32 -DT18_OVERSHOOT"
# 1.6.8 (test40): switches measured in the M3 test bed (egg -7 %, call -11 %, pet -5 %; same results as the reference)
REL="$REL -DT18_IO_FAST -DT18_SPCHK_MOD -DT18_TIERUP -DT18_IDLE_CAP=256 -DT18_IDLE_DISARM=32 -DT18_IDLE_PASS -DT18_XRET -DT18_CLOCK_AFTER -DPARA_BACK -DPARA_MB_KEEP -DPARA_FLASH -DPARA_FLASH_LATE -DPARA_CLEAN_CLK -DT18_CLK_DISC -DT18_MB_FIRST -DT18_LCD_FAST -DT18_PREWAKE -DT18_WAKE_KEEP -DT18_DARK_PEEK -DT18_PRES_SWEEP -DT18_NOTE_REL -DT18_CARE_TOOTH -DAUTO_CARE -DCARE_WIN -DT18_CARE_ALL -DT18_CARE_BATH -DASK_EX4 -DT18_MENU_QUIET -DHW_WAKE_ABORT -DT18_RADIO -DBL_PWM -DBL_MR3RST -DT18_TONE_Q -DT18_TONE_ISR -DT18_TONE_UNDER -DT18_TONE_EV -DHW_TONE_IRQSAFE -DT18_IDLE_MEMO -DT18_IDLE_BACKOFF=13 -DT18_JH_PROBE=16 -DT18_JT_MUL -DT18_SEC_SPARE -DT18_GROW -DT18_GROW2 -DT18_WAKE_START -DT18_DAY_FIX -DT18_LINK -DT18_LINK_AWAKE -DT18_LINK_PEND -DT18_LINK_IRSEQ -DASK_EXTRA -DBAT_SHOW -DCLK_ECO -DECO_LAG=120 -DT18_WHEEL_WAKE -DT18_POOL_RECLAIM -DT18_CARE -DASK_NUM -DT18_PW -DT18_WHEEL_RAW -DT18_LOOP_XIP -DT18_KNOWN -DT18_SPEC -DT18_PW_RTCWAIT -DT18_PRESENT_CONFIRM -DT18_RAW_LABEL -DT18_CATCHUP_SMOOTH -DT18_PRESENT_S32 -DT18_CPU_SLOW=5 -DT18_CPU_ADAPT -DT18_IO_DIRECT -DT18_IO_FASTW -DT18_BL_STRICT -DASK_DIM -DASK_NEVER -DT18_DIM -DT18_CALL_LIGHT -DT18_HOLE_IX -DT18_FATAL_FLUSH -DT18_HLE_K2VIS -DT18_HLE_HOLEREC -DBAT_SMOOTH -DASK_LANG -DT18_LANG -DT18_ON_FULL -DT18_KEY_NOIDLE -DT18_KEY_FRESH=300 -DT18_KEY_OFFFF -DT18_KEY_LATCH -DT18_SWALLOW_LIT -DT18_KEY_FRESH_LIT -DT18_S32_EMU -DT18_S32_MS=72u -DBAT_GUARD -DBAT_PIC"
# 1.7.4 test3: the firmware's picture fill natively (core/t18hle.c, T18_HLE_FILL; T18_HLE_OS: compiled small,
# more room for translated code). Its state is in the hole: the stack 0x5B0 -> 0x560 (HLE path about 900 bytes deep).
# 1.7.4 test4: T18_PRES_FILL (a finished fill goes out as a picture: the walk to the park no longer stands still) and the
# game CPU at its full clock again (T18_CPU_SLOW 5 -> 4; the fill no longer costs the Paradise much, CPU_ADAPT still
# slows it when the Paradise falls behind)
# 1.7.6 test1: two T18 connected need up to 125 hole pages: the translator's first table half becomes 48 more pages when
# the 93 are nearly full (T18_POOL_STEAL = NPOOL), back when the game restarts. Normal play does not reach it.
REL="$REL -DT18_POOL_STEAL=93"
[ -n "$T18_NO_HLE" ] || { REL="$(echo "$REL" | sed 's/-DT18_CPU_SLOW=5/-DT18_CPU_SLOW=4/') -DT18_HLE_FILL -DT18_HLE_KEYFAST -DT18_HLE_OS -DT18_PRES_FILL -DT18_MENU_FILL -DT18_WAKE_FILL -DT18_PEEK_RAW"; STACKSZ=${STACKSZ:-0x560}; }
[ -n "$T18_TEST" ] || REL="$REL -DT18_QUIET_FATAL -DT18_NO_SPEED"
[ -n "$T18_TEST" ] && REL="$REL -DT18_TEST_KEYS"
[ -n "$T18_PLAIN" ] && REL=""
JHB=${JHB:-9}; T18_XIP_MORE=${T18_XIP_MORE-1}; JTB=${JTB:-9}; JHOT=${JHOT:-4}   # 1.6.8: as in the test builds 10..13
CF="-mcpu=cortex-m3 -mthumb -ffreestanding -nostdlib -fno-common -ffunction-sections -fdata-sections -Wall -Wno-unused-function -DPARADISE -DT18_JIT -DT18_JC_LINKED -DT18_PRAM_WR -DT18_PRAM_WR_SRAM -DJH_BITS=${JHB:-8} -DJT_BITS=${JTB} -DJ_HOT=${JHOT} -DT18_BUILD=${BUILD}u -DFAST_LCD -DEXIT_KEY -DLCD_FASTCLK -DTONE_FIX -DHW_TONE_RESTART -DBL_SLEEP -DHW_OPTS -DSESS_ONCE -DSESS_AUTO -DOPT_MENU -DSESS_FLAG -I../core $REL $XCF"
O=""
for f in main.c $E/hw.c $E/ask.c $E/flash.c $E/libc.c ../core/t18cpu.c ../core/t18soc.c ../core/t18jit.c; do
  n=$(basename $f .c); OPT=-Os; [ "$n" = t18cpu ] && OPT=-O2; [ "$n" = libc ] && OPT="-Os -fno-builtin -fno-tree-loop-distribute-patterns"
  $CC $CF $OPT -c $f -o $n.o; O="$O $n.o"; done
# T18_XIP_MORE=1: rarely run code into the flash window as well (bigger code buffer)
# idle_try stays in the PRAM (1.6.6, T18_IDLE_RUN). 1.7.4 test3 (T18_ARM_PRAM=1 for the old place): the ARM interpreter
# (exec_arm, 5.4 KB) into the flash window: a few thousand ARM instructions a second are interpreted, the rest is
# translated; the PRAM gained is room for translated code (M3: room 61 -> 58 Minstr/s, with T18_HLE_FILL 42 -> 32)
[ -n "$T18_ARM_PRAM" ] && XM_DEF=.text.arm7_step || XM_DEF=".text.arm7_step .text.exec_arm"
XM_CPU=${XM_CPU:-$XM_DEF}
if [ -n "$T18_XIP_MORE" ]; then MORE='*ask.o(.text* .rodata*) *t18soc.o(.text.io_wr .text.io_rd .text.rq_push .text.rd32le .text.tg18_run_cycles .text.tmr_io_rd .text.tmr_io_wr) *t18cpu.o('"$XM_CPU"') *libgcc.a:_udivmoddi4.o(.text*)'; else MORE=''; fi
sed "s|XIPMORE|$MORE|;s|JTSIZE|$((8 << JTB))|;s|STACKSZ|${STACKSZ:-0x5B0}|" link.ld > link_gen.ld
$CC $CF -T link_gen.ld -Wl,--gc-sections -Wl,-Map=t18.map $O -lgcc -o t18.elf
# test43 fix: what runs before the flash window is set up (Reset_Handler up to hw_init) must be in the PRAM
for f in Reset_Handler para_clock para_mailbox para_leave_mark para_days hw_init; do
  a=$(arm-none-eabi-nm t18.elf | awk -v f=$f '$3==f || index($3, f".")==1 {print $1; exit}')
  [ -z "$a" ] || [ $((0x$a)) -lt $((0x10000000)) ] || { echo "build.sh: $f is in the flash window (0x$a), it runs before the window is set up"; exit 1; }
done
arm-none-eabi-objcopy -O binary -j .text -j .data -j .init t18.elf t18.bin
arm-none-eabi-objcopy -O binary -j .xip t18.elf t18x.bin
cp t18.bin ../../t18.bin; cp t18x.bin ../../t18x.bin; rm -f *.o t18.bin t18x.bin link_gen.ld; [ -n "$KEEPELF" ] || rm -f t18.elf t18.map
ls -l ../../t18.bin ../../t18x.bin
