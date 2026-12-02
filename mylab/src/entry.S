/* My Lab on the Paradise: entry table. The block sits in a free gap of the
 * My Lab flash and is reached through both XIP mappings (loader and game), so
 * everything here is position independent. Patched sites branch to these
 * entries with b.w. Author: mameise. License: GPL-3.0-or-later. */
  .syntax unified
  .thumb
  .section .entry, "ax"
  .global _entry
_entry:
  b.w pdx_lcd             /* +0: replaces the panel init (loader and game) */
  b.w boot_main           /* +4: replaces the loader's main (start check) */
  b.w boot_uart           /* +8: after the loader's UART setup: Paradise pulls */
  .ascii "PXML"           /* +12: marker */
  .word  2                /* +16: version */
  b.w pdx_present         /* +20: replaces the game's frame push */
  b.w sound_hook          /* +24: the game's PWM start */

/* the loader's main, after the start check: init, run (both absolute in the
 * loader's XIP mapping) */
  .thumb_func
boot_main:
  push {r4, lr}
  bl pdx_start_check
  ldr r3, =0x10010dd9
  blx r3
  ldr r3, =0x10011175
  blx r3
  movs r0, #0
  pop {r4, pc}
  .ltorg

/* the loader's UART setup (PRAM 0x4b28, behind its veneer), then the Paradise pulls */
  .thumb_func
boot_uart:
  push {r4, lr}
  ldr r3, =0x4b29
  blx r3
  bl pdx_pulls
  pop {r4, pc}
  .ltorg

/* the game's PWM start (0x1001A75C): nothing for the sound timer while the sound is off */
  .thumb_func
sound_hook:
  push {r0, r1, r2, lr}
  bl pdx_sound_off
  mov r12, r0
  pop {r0, r1, r2, r3}
  mov lr, r3
  cmp r12, #0
  bne 1f
  push {r7, lr}
  sub sp, #8
  ldr r12, =0x1001a761
  bx r12
1:
  bx lr
  .ltorg
