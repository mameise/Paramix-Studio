#!/bin/sh
# Build V1Emu for the Paradise (clang/lld, Cortex-M3). Output: ../../v1.bin
set -e
cd "$(dirname "$0")"
E=../../../emu/src/emu
CF="--target=thumbv7m-none-eabi -mcpu=cortex-m3 -mthumb -ffreestanding -nostdlib -fno-common -Wall -Wno-unused-function -Wno-unused-variable -Wno-initializer-overrides -fno-builtin-memset -DFAST_LCD -DEXIT_KEY -DLCD_FASTCLK -DTONE_FIX -DHW_TONE_RESTART -DWAKE_WHEEL -DBL_SLEEP -DWAKE_FRESH -DSESS_ONCE -DPARA_BACK -DPARA_MB_KEEP -DBL_PWM -DBL_MR3RST -DV1_CLK_CHECK -DV1_CLK_DISC -DV1_CARE -DAUTO_CARE -DV1_CARE_ALL -DV1_CALL_CARE -DV1_ANGEL_HAP -DCARE_WIN -DV1_DIRECT -DV1_ICONSEG -DV1_REGB -DBAT_SHOW -DV1_LINK -DCLK_ECO -DECO_RTC -DBAT_SMOOTH -DHW_OPTS -DV1_VOL -DV1_TONE_Q -DV1_CALL_WAKE -DV1_PW -DTONE_SAFE -DBAT_GUARD -DBAT_PIC -DPARA_FLASH -DPARA_FLASH_LATE -DPARA_CLEAN_CLK -DSESS_FLAG -DV1_STALL -DV1_VT_ABS -DV1_TS_EXACT -DV1_CLK12 -DV1_KMASK_ALL -DV1_BZ_HW -DV1_TQ_KEEP -DV1_K1_PULL -DV1_GENJIN_CARE -I../core -DKEY_DEB=30u $XCF"
O=""
for f in main.c $E/hw.c $E/ask.c $E/flash.c $E/libc.c ../core/cpu.c ../core/hw.c ../core/tamalib.c; do
  n=$(basename $f .c); [ "$f" = ../core/hw.c ] && n=thw; OPT=-Os; [ "$n" = cpu ] && OPT=-O2; clang $CF $OPT -c $f -o $n.o; O="$O $n.o"; done
ld.lld -T link.ld --no-rosegment $O -o v1.elf
llvm-objcopy -O binary -j .text -j .data -j .init v1.elf v1.bin
cp v1.bin ../../v1.bin; rm -f *.o v1.bin; [ -n "$KEEPELF" ] || rm -f v1.elf; ls -l ../../v1.bin
