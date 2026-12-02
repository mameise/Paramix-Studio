#!/bin/sh
# Builds the flash app (Cortex-M4, Thumb) into ../flashapp.bin.
# Needs clang, ld.lld and llvm-objcopy. The result is byte-identical to the
# flashapp.bin shipped in this folder.
set -e
cd "$(dirname "$0")"
# 1.7.7 FW_M3: the Paradise is a Cortex-M3. Built for M4 the compiler may use M4-only instructions (FW_IDLE did:
# SMLABB, the device stopped at start). Like all other parts now for M3.
clang --target=thumbv7m-none-eabi -mcpu=cortex-m3 -mthumb -ffreestanding -nostdlib -Os -fno-common -DFW_PRECHECK -DFAST_UART -DFW_IDLE -DFW_BAUD -DFW_BATCH_READ -c fw.c -o /tmp/fw.o
ld.lld -T link.ld --no-rosegment /tmp/fw.o -o /tmp/fw.elf
llvm-objcopy -O binary /tmp/fw.elf ../flashapp.bin
# FW_M3: refuse a build that still holds instructions the Cortex-M3 does not have (DSP, saturating, packing, FPU)
if command -v llvm-objdump >/dev/null; then
  bad=$(llvm-objdump -d --triple=thumbv7em /tmp/fw.elf | grep -cE "\s(smul|smla|smlal|smus|smuad|smusd|smlsd|smmul|smmla|qadd|qsub|qdadd|qdsub|ssat16|usat16|pkhbt|pkhtb|uadd|usub|sadd|ssub|uqadd|uqsub|shadd|uhadd|sel|usad|uxtab16|sxtab16|uxtb16|sxtb16|vldr|vstr|vmov|vadd|vmul)" || true)
  if [ "$bad" != "0" ]; then echo "flashapp.bin has $bad instructions the Paradise (Cortex-M3) does not know"; exit 1; fi
fi
echo "done: flashapp.bin"
