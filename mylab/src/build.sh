#!/bin/sh
# Builds the board adapter for the My Lab firmware on the Paradise into ../pdx.bin.
# Needs clang, ld.lld and llvm-objcopy. Position independent (-fropi).
set -e
cd "$(dirname "$0")"
F="--target=thumbv7em-none-eabi -mcpu=cortex-m4 -mthumb -ffreestanding -nostdlib -Os -fno-common -fropi -fno-jump-tables"
clang $F -c pdx.c -o /tmp/pdx.o
clang $F -c entry.S -o /tmp/pdx_entry.o
ld.lld -T link.ld --no-rosegment /tmp/pdx_entry.o /tmp/pdx.o -o /tmp/pdx.elf
llvm-objcopy -O binary /tmp/pdx.elf ../pdx.bin
echo "done: pdx.bin"
