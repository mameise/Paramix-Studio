#!/bin/sh
# Build six.bin (one 4 KB page, linked for XIP 0x100FE000 = flash 0x10F000) and the Tama File helpers.
# 1.7.7 SIX_PL: six.s, book.s and book_profiles.inc from ParaLab by ZW Cai (GPLv3), based on our six.s.
# The helper of 1.7.6 stays as six_176.s / six_176.bin (build.js switch SIX_PL).
set -e
cd "$(dirname "$0")"
clang --target=thumbv7m-none-eabi -mcpu=cortex-m3 -c six.s -o six.o
ld.lld -Ttext=0x100FE000 -e _start six.o -o six.elf
llvm-objcopy -O binary -j .text six.elf ../six.bin
ls -l ../six.bin
# Native Tama File helper, linked at zero so it can lie anywhere in the launcher page.
for book in book book-gen1 book-jade; do   # 1.7.7: BOOK_JADE_SKY on (default in book.s)
  case "$book" in book) profile=0 ;; book-gen1) profile=1 ;; book-jade) profile=2 ;; esac
  clang --target=thumbv7m-none-eabi -mcpu=cortex-m3 -x assembler-with-cpp -DBOOK_PLATFORM=$profile -c book.s -o book.o
  ld.lld -Ttext=0 -e _start book.o -o book.elf
  llvm-objcopy -O binary -j .text book.elf "../$book.bin"
done
rm -f six.o six.elf book.o book.elf
