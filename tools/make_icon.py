#!/usr/bin/env python3
"""Draws Starweave's app icon (original artwork): woven thread through four stars on an indigo night."""
import math, pathlib
from PIL import Image, ImageDraw, ImageFilter

S = 1024
out = pathlib.Path(__file__).resolve().parent.parent / "Starweave/Assets.xcassets/AppIcon.appiconset/icon-1024.png"
img = Image.new("RGB", (S, S))
px = img.load()
for y in range(S):
    for x in range(S):
        t = y / S
        d = math.hypot(x - S * 0.7, y - S * 0.25) / S
        glow = max(0, 0.35 - d) * 0.6
        px[x, y] = (int(18 + 10 * (1 - t) + 255 * glow * 0.5), int(20 + 12 * (1 - t) + 190 * glow * 0.4), int(52 + 40 * (1 - t) + 90 * glow * 0.3))
# faint background stars
import random
random.seed(7)
d = ImageDraw.Draw(img)
for _ in range(140):
    x, y, r = random.randint(0, S), random.randint(0, S), random.choice([1, 1, 2, 2, 3])
    c = random.randint(120, 220)
    d.ellipse([x - r, y - r, x + r, y + r], fill=(c, c, min(255, c + 25)))
stars = [(250, 700), (430, 460), (640, 560), (790, 300)]
# woven thread: two interlacing sine-modulated strands through the stars
layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ld = ImageDraw.Draw(layer)
def strand(offset, color, width):
    pts = []
    for i in range(len(stars) - 1):
        (x0, y0), (x1, y1) = stars[i], stars[i + 1]
        nx, ny = -(y1 - y0), (x1 - x0)
        n = math.hypot(nx, ny); nx, ny = nx / n, ny / n
        for k in range(41):
            t = k / 40
            w = math.sin(t * math.pi) * offset
            pts.append((x0 + (x1 - x0) * t + nx * w, y0 + (y1 - y0) * t + ny * w))
    ld.line(pts, fill=color, width=width, joint="curve")
strand(38, (115, 217, 209, 200), 14)
strand(-38, (255, 189, 97, 235), 14)
glow = layer.filter(ImageFilter.GaussianBlur(14))
img = Image.alpha_composite(Image.alpha_composite(img.convert("RGBA"), glow), layer)
d = ImageDraw.Draw(img)
for i, (x, y) in enumerate(stars):
    r = 34 if i == 3 else 24
    halo = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(halo).ellipse([x - r * 3, y - r * 3, x + r * 3, y + r * 3], fill=(255, 220, 160, 110))
    img = Image.alpha_composite(img, halo.filter(ImageFilter.GaussianBlur(28)))
    d = ImageDraw.Draw(img)
    # four-point sparkle
    pts = []
    for k in range(8):
        a = k * math.pi / 4 - math.pi / 2
        rr = r * 1.6 if k % 2 == 0 else r * 0.45
        pts.append((x + rr * math.cos(a), y + rr * math.sin(a)))
    d.polygon(pts, fill=(255, 246, 226))
img.convert("RGB").save(out)
print(out)
