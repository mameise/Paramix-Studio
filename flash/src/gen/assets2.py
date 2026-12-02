#!/usr/bin/env python3
# 1.7.7 FW_BAT / FW_EXIT: the background as runs (count, colour) instead of 32 KB of pixels, with the two new lines
# baked in ("Akku" and "C halten: zurück"), and the digit glyphs for the battery value (4 bit alpha).
# Reads the pixels of assets.h, writes assets2.h next to it. Needs Pillow and DejaVu Sans Bold.
import re, os
from PIL import Image, ImageDraw, ImageFont
here = os.path.dirname(os.path.abspath(__file__)) + '/..'
s = open(here + '/assets.h').read()
bg = [int(x, 16) for x in re.search(r'static_bg\[16384\]=\{([^}]*)\}', s).group(1).split(',')]
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
f9 = ImageFont.truetype(FONT, 9)
def rgb(c): return (((c >> 11) & 31) * 255 // 31, ((c >> 5) & 63) * 255 // 63, (c & 31) * 255 // 31)
def to565(r, g, b): return ((r * 31 + 127) // 255) << 11 | ((g * 63 + 127) // 255) << 5 | ((b * 31 + 127) // 255)
GREY = (140, 150, 165)
BAT_Y, HINT_Y, BAT_X = 98, 112, 16
im = Image.new('RGB', (128, 128))
im.putdata([rgb(c) for c in bg])
d = ImageDraw.Draw(im)
d.text((BAT_X, BAT_Y), 'Akku', font=f9, fill=GREY)
label_w = int(d.textlength('Akku ', font=f9))
hint = 'C halten: zurück'
d.text(((128 - d.textlength(hint, font=f9)) // 2, HINT_Y), hint, font=f9, fill=GREY)
px = [to565(*p) for p in im.getdata()]
runs = []
for c in px:
    if runs and runs[-1][1] == c and runs[-1][0] < 0xFFFF: runs[-1][0] += 1
    else: runs.append([1, c])
# digit glyphs: alpha masks 4 bit, height GH, own widths
CH = '0123456789.,%V?'
GH = 11
glyphs, widths, offs = [], [], []
for ch in CH:
    w = int(round(f9.getlength(ch)))
    g = Image.new('L', (w, GH)); ImageDraw.Draw(g).text((0, 0), ch, font=f9, fill=255)
    offs.append(len(glyphs)); widths.append(w)
    a = [v >> 4 for v in g.getdata()]
    if len(a) & 1: a.append(0)
    glyphs += [a[i] | (a[i + 1] << 4) for i in range(0, len(a), 2)]
o = ['/* made by gen/assets2.py from assets.h, do not edit */', '#ifndef ASSETS2_H', '#define ASSETS2_H']
o.append('#define BAT_TX %d\n#define BAT_TY %d\n#define GLYPH_H %d\n#define BG_RUNS %d' % (BAT_X + label_w, BAT_Y, GH, len(runs)))
o.append('static const u16 bg_rle[%d]={%s};' % (2 * len(runs), ','.join('%d,0x%04x' % (n, c) for n, c in runs)))
o.append('static const char glyph_ch[]="%s";' % CH)
o.append('static const u8 glyph_w[%d]={%s};' % (len(CH), ','.join(map(str, widths))))
o.append('static const u16 glyph_off[%d]={%s};' % (len(CH), ','.join(map(str, offs))))
o.append('static const u8 glyph_px[%d]={%s};' % (len(glyphs), ','.join(map(str, glyphs))))
o.append('#endif')
open(here + '/assets2.h', 'w').write('\n'.join(o) + '\n')
im.resize((256, 256), Image.NEAREST).save('/tmp/fw_bg2.png')
print('runs', len(runs), 'bytes', 4 * len(runs) + len(glyphs), 'label_w', label_w)
