# My Lab on the Paradise

Board adapter for the My Lab firmware (v1.0.00) on the Tamagotchi Paradise. The
Studio (src/mylab.js) puts it twice into free gaps of the user's own My Lab ROM
(0x40000 for the loader, 0x1F0000 for the game) and changes the places listed
there. Nothing of the My Lab firmware is part of this repository.

- `pdx.bin`: the adapter (position independent).
- `src/pdx.c`, `src/entry.S`: source.
  - panel init of the Paradise, turned by 90 degrees, window 128x128,
  - Paradise pins (SPI0 pin group, buttons, panel power, pulls),
  - C held for a second at switching on starts the flash app of the rescue
    start (0xFF0000), so the device can always be written over UART,
  - the frame push: wheel button opens the settings (picture CROP or FIT,
    battery, sound, flash screen), kept in the sector 0xE00000 with the
    game's own flash routines; sound off stops the game's sound timer (7).
  - PROGRAMS (switch PDX_APPS): the Paramix emulators the Studio placed in the
    free flash, listed at 0x1FF000 ("PXAP", count, per program flash offset
    and name). Starting one copies its 64 KB image into the PRAM and restarts,
    as the Paramix stub does; a program goes back with a restart (My Lab).

## Build

```
sh src/build.sh     # clang, ld.lld, llvm-objcopy -> pdx.bin
```

License: GNU GPL version 3 or later.
