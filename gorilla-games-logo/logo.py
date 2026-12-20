from PIL import Image, ImageDraw, ImageFilter
import numpy as np
G = {
 'G': ["01110","10001","10000","10111","10001","10001","01111"],
 'R': ["11110","10001","10001","11110","10100","10010","10001"],
 'I': ["11111","00100","00100","00100","00100","00100","11111"],
 'L': ["10000","10000","10000","10000","10000","10000","11111"],
 'A': ["01110","10001","10001","11111","10001","10001","10001"],
 'M': ["10001","11011","10101","10101","10001","10001","10001"],
 'E': ["11111","10000","10000","11110","10000","10000","11111"],
 'S': ["01111","10000","10000","01110","00001","00001","11110"],
}
P = 26          # size of one font pixel
GAP = 1         # columns between letters
head = Image.open('/tmp/av/head.png').convert('RGBA')
head = head.crop(head.getbbox())

def word_mask(word, head_at=None):
    cols = 0; items = []
    for i, ch in enumerate(word):
        if i == head_at:
            items.append(('HEAD', cols)); cols += 8 + GAP
        else:
            items.append((ch, cols)); cols += 5 + GAP
    cols -= GAP
    m = np.zeros((7, cols), bool)
    for ch, c0 in items:
        if ch == 'HEAD': continue
        for y, row in enumerate(G[ch]):
            for x, b in enumerate(row):
                if b == '1': m[y, c0 + x] = True
    return m, items

def render(mask, top, bottom):
    h, w = mask.shape
    img = Image.new('RGBA', (w * P, h * P), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / (h - 1)
        col = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        hi = tuple(min(255, c + 70) for c in col)
        for x in range(w):
            if mask[y, x]:
                x0, y0 = x * P, y * P
                d.rectangle([x0, y0, x0 + P - 1, y0 + P - 1], fill=col + (255,))
                if y == 0 or not mask[y - 1, x]:
                    d.rectangle([x0, y0, x0 + P - 1, y0 + 5], fill=hi + (255,))        # bevel highlight
                if y == h - 1 or not mask[y + 1, x]:
                    d.rectangle([x0, y0 + P - 6, x0 + P - 1, y0 + P - 1], fill=tuple(int(c * 0.6) for c in col) + (255,))
                if x == 0 or not mask[y, x - 1]:
                    d.rectangle([x0, y0, x0 + 4, y0 + P - 1], fill=hi + (255,))
    return img

GREEN, CYAN, BLUE = (40, 255, 140), (0, 230, 255), (40, 110, 255)
m1, items1 = word_mask("GORILLA", head_at=1)
m2, _ = word_mask("GAMES")
t1 = render(m1, GREEN, CYAN)
t2 = render(m2, CYAN, BLUE)

pad = 90
W = max(t1.width, t2.width) + pad * 2
H = t1.height + t2.height + P * 3 + pad * 2
layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
x1 = (W - t1.width) // 2; y1 = pad
x2 = (W - t2.width) // 2; y2 = y1 + t1.height + P * 3
# pixel drop shadow / outline
def outline(t, x, y):
    a = t.split()[3]
    sh = Image.new('RGBA', t.size, (6, 20, 40, 255)); sh.putalpha(a)
    for dx, dy in [(-8,0),(8,0),(0,-8),(0,8),(-8,-8),(8,8),(-8,8),(8,-8)]:
        layer.alpha_composite(sh, (x + dx, y + dy))
    deep = Image.new('RGBA', t.size, (10, 60, 90, 255)); deep.putalpha(a)
    for k in range(1, 5):
        layer.alpha_composite(deep, (x + k * 4, y + k * 4))
outline(t1, x1, y1); outline(t2, x2, y2)
layer.alpha_composite(t1, (x1, y1)); layer.alpha_composite(t2, (x2, y2))
# head as the O
hc = [c for ch, c in items1 if ch == 'HEAD'][0]
hs = int(P * 8.0)
hd = head.resize((hs, int(hs * head.height / head.width)), Image.LANCZOS)
layer.alpha_composite(hd, (x1 + hc * P + (8 * P - hs) // 2, y1 + (7 * P - hd.height) // 2))

# glow
alpha = layer.split()[3]
glow = Image.new('RGBA', layer.size, (0, 220, 200, 0)); glow.putalpha(alpha.filter(ImageFilter.GaussianBlur(28)).point(lambda v: int(v * 0.7)))
out_t = Image.new('RGBA', layer.size, (0, 0, 0, 0)); out_t.alpha_composite(glow); out_t.alpha_composite(layer)
out_t.save('/tmp/av/logo_transparent.png')

# dark tech background version
bg = Image.new('RGBA', layer.size, (5, 12, 26, 255))
d = ImageDraw.Draw(bg)
for x in range(0, W, 40): d.line([(x, 0), (x, H)], fill=(12, 34, 58, 255), width=2)
for y in range(0, H, 40): d.line([(0, y), (W, y)], fill=(12, 34, 58, 255), width=2)
bg.alpha_composite(out_t)
sl = Image.new('RGBA', layer.size, (0, 0, 0, 0)); ds = ImageDraw.Draw(sl)
for y in range(0, H, 6): ds.line([(0, y), (W, y)], fill=(0, 0, 0, 40), width=2)
bg.alpha_composite(sl)
bg.convert('RGB').save('/tmp/av/logo_dark.png')
print(W, H)
