#!/bin/sh
# Build V3Emu for the Paradise (clang/lld, Cortex-M3). Output: ../../v3.bin
set -e
cd "$(dirname "$0")"
E=../../../emu/src/emu
CF="--target=thumbv7m-none-eabi -mcpu=cortex-m3 -mthumb -ffreestanding -nostdlib -fno-common -Wall -Wno-unused-function -Wno-unused-variable -fno-builtin-memset -DFAST_LCD -DEXIT_KEY -DLCD_FASTCLK -DTONE_FIX -DHW_TONE_RESTART -DWAKE_WHEEL -DBL_SLEEP -DWAKE_FRESH -DSESS_ONCE -DPARA_BACK -DPARA_MB_KEEP -DBL_PWM -DBL_MR3RST -DBAT_SHOW -DV3_FREESTANDING -DV3_ICONS -DV3_LINK -DV3_CLOCK -DCLK_ECO -DECO_RTC -DV3_SETX -DV3_CARE -DAUTO_CARE -DCARE_WIN -DV3_CARE_ALL -DV3_CALL_CARE -DASK_NUM -DV3_CLK_RETRY -DPARA_FLASH -DPARA_FLASH_LATE -DPARA_CLEAN_CLK -DV3_TMFAST -DV3_PW -DBAT_SMOOTH -DHW_OPTS -DV3_VOL -DV3_TONE_Q -DV3_CALL_WAKE -DTONE_SAFE -DV3_EE2 -DBAT_GUARD -DBAT_PIC -DSESS_FLAG -DV3_TQ_KEEP -DV3_CARE_FIX -DV3_IRQ_CLD -I../core -DKEY_DEB=30u $XCF"
O=""
for f in main.c $E/hw.c $E/ask.c $E/flash.c $E/libc.c ../core/v3cpu.c; do
  n=$(basename $f .c); OPT=-Os; [ "$n" = v3cpu ] && OPT=-O2; clang $CF $OPT -c $f -o $n.o; O="$O $n.o"; done
ld.lld -T link.ld --no-rosegment $O -o v3.elf
llvm-objcopy -O binary -j .text -j .data -j .init v3.elf v3.bin
cp v3.bin ../../v3.bin; rm -f *.o v3.bin; [ -n "$KEEPELF" ] || rm -f v3.elf; ls -l ../../v3.bin
