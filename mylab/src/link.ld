ENTRY(_entry)
SECTIONS {
  .text 0x0 : {
    KEEP(*(.entry))
    *(.text*)
    *(.rodata*)
    . = ALIGN(4);
  }
  /DISCARD/ : { *(.data*) *(.bss*) *(COMMON) *(.comment) *(.ARM.*) *(.note*) }
}
