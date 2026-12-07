#!/bin/sh
# Build the Paramix field switch (feld.bin, runs from PRAM 0)
set -e
cd "$(dirname "$0")"
CF="--target=thumbv7m-none-eabi -mcpu=cortex-m3 -mthumb -ffreestanding -nostdlib -Os -fno-common -Wall -Wno-initializer-overrides -Wno-unused-const-variable -fno-builtin-memset -DTONE_FIX -DDISP_PACK -DNEON_TRAVEL -DTOY_ONE -DBL_BLACK -DBL_OFFFIX -DBL_SLEEP -DFAST_LCD -DLCD_FASTCLK -DCLEAN -DPARA_BACK -DPARA_MB_KEEP -DPARA_FLASH -DPARA_FLASH_LATE -DFELD_AUTO -DFELD_BFALL -DFELD_BFALL_NOA -DCLEAN_AUTO -DBAT_SHOW -DBAG_DEL -DFELD_PW -DFELD_TAMA_ANY -DFELD_NOCLK -DFELD_BSETTLE -DFELD_SEEN -DFELD_RING -DFELD_LOOK -DFELD_NOFILE -DCARE_SHORT -DFELD_CARE -DCARE_WIN ${MENU7--DFELD_MENU7} $XCF"   # 1.7.6 FELD_MENU7: Pull Request 41 (batch items, slot copy/clear, save link, exit prompt); MENU7= sh build.sh gives the 1.7.5 menu
O=""
for f in main.c hw.c libc.c flash.c; do n=$(basename $f .c); OPT=; [ "$n" = main ] && OPT=-Oz; case "$CF" in *-DCARE_WIN*) [ "$n" = libc ] && OPT=-Oz; [ "$n" = flash ] && OPT=-Oz;; esac; clang $CF $OPT -c $f -o $n.o; O="$O $n.o"; done   # 1.6.8: main with -Oz (menu code, size before speed)
N=${OUT:-feld}
ld.lld -T link.ld --no-rosegment $O -o $N.elf
llvm-objcopy -O binary -j .text $N.elf $N.bin
llvm-size $N.elf; ls -l $N.bin
# 1.7.2 CLEAN_ROM: a second build for ROMs without the Paradise (own clock); the start device keeps the build above
if [ -z "$XCF" ]; then XCF=-DFELD_CLEAN OUT=feldc sh ./build.sh --inner
  # 1.7.7 CARE_AUTO: the care hook in the game (by ZW Cai, ParaLab), placed by the Studio in the stub page
  work=$(mktemp -d)
  clang --target=thumbv7m-none-eabi -mcpu=cortex-m3 -mthumb -ffreestanding -fropi -Oz -DCARE_WIN -c paradise_care_game.c -o "$work/game.o"
  clang --target=thumbv7m-none-eabi -c ../stub/paradise_care.S -o "$work/entry.o"
  printf 'SECTIONS { .text 0 : { *(.text.care_entry) *(.text*) *(.rodata*) } /DISCARD/ : { *(.ARM.exidx*) } }\n' > "$work/link.ld"
  ld.lld --entry=care_entry -T "$work/link.ld" "$work/entry.o" "$work/game.o" -o "$work/game.elf"
  llvm-objcopy -O binary -j .text "$work/game.elf" ../../paradise-care.bin
  rm -rf "$work"; ls -l ../../paradise-care.bin
fi
