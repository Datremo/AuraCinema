"""
AuraCinema web asset pipeline.

Reads the untouched source pack in design/auracinema-originals/ and writes optimised
web derivatives to public/assets/auracinema/. Originals are never modified and are not
deployed (public/ is). Re-run:  python design/build_assets.py
"""
import os
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'auracinema-originals')
OUT = os.path.join(ROOT, '..', 'public', 'assets', 'auracinema')


def src(*p):
    return Image.open(os.path.join(SRC, *p))


def save(im, rel, q=80):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, 'WEBP', quality=q, method=6)
    print(f'{rel:42s} {im.size[0]}x{im.size[1]} {im.mode:4s} {os.path.getsize(path) // 1024} KB')


def fit_w(im, w):
    if im.width <= w:
        return im
    return im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)


def crop_frac(im, x0, y0, x1, y1):
    W, H = im.size
    return im.crop((round(W * x0), round(H * y0), round(W * x1), round(H * y1)))


def fringe_mask(rgb, y_max_frac, pad=6):
    """Alpha mask for a curtain valance: opaque above the lowest gold fringe in each column."""
    a = np.asarray(rgb).astype(np.int32)
    H, W, _ = a.shape
    ymax = int(H * y_max_frac)
    r, g, b = a[:ymax, :, 0], a[:ymax, :, 1], a[:ymax, :, 2]
    gold = (r > 150) & (g > 95) & (b < 140) & (g > r * 0.5)
    low = np.full(W, -1)
    for x in range(W):
        ys = np.nonzero(gold[:, x])[0]
        if len(ys):
            low[x] = ys.max()
    # fill gaps by interpolation, then smooth the scallop line
    xs = np.arange(W)
    good = low >= 0
    low = np.interp(xs, xs[good], low[good])
    k = max(3, W // 200)
    low = np.convolve(np.pad(low, k, mode='edge'), np.ones(2 * k + 1) / (2 * k + 1), mode='same')[k:-k]
    yy = np.arange(H)[:, None]
    m = (yy <= (low[None, :] + pad)).astype(np.uint8) * 255
    return Image.fromarray(m, 'L')


def polygon_mask(size, polys):
    from PIL import ImageDraw
    m = Image.new('L', size, 0)
    d = ImageDraw.Draw(m)
    W, H = size
    for poly in polys:
        d.polygon([(x * W, y * H) for x, y in poly], fill=255)
    return m


def clean_alpha(im, lo=40, hi=110):
    """Remove faint matte haze: alpha below `lo` → 0, ramp to full by `hi`."""
    a = np.asarray(im.getchannel('A')).astype(np.float32)
    a = np.clip((a - lo) / (hi - lo), 0, 1) * 255
    out = im.copy()
    out.putalpha(Image.fromarray(a.astype(np.uint8), 'L'))
    return out


def clean_dark_matte(im):
    """Sheets on a dark backdrop: fade semi-transparent *dark* haze, keep solid object pixels."""
    a = np.asarray(im).astype(np.float32)
    alpha, lum = a[..., 3], a[..., :3].mean(-1)
    soft = alpha < 235
    keep = np.clip((lum - 30) / 50, 0, 1)
    alpha = np.where(soft, alpha * keep, alpha)
    alpha = np.clip((alpha - 50) / 110, 0, 1) * 255
    out = im.copy()
    out.putalpha(Image.fromarray(alpha.astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(0.6)))
    return out


def flatten_on_black(im):
    bg = Image.new('RGBA', im.size, (0, 0, 0, 255))
    bg.alpha_composite(im.convert('RGBA'))
    return bg.convert('RGB')


# ───────────── 01 · Curtain intro ─────────────
closed = src('01_Phase_1_Grand_Curtain_Reveal', '01_Closed_Red_Velvet_Theatre_Curtains.png').convert('RGB')
# Moving halves: the centre velvet (between the tied-back side drapes, below the valance).
fabric = crop_frac(closed, 0.15, 0.14, 0.85, 0.955)
fw = fabric.width // 2
save(fabric.crop((0, 0, fw, fabric.height)), 'intro/curtain-left.webp', 82)
save(fabric.crop((fw, 0, fabric.width, fabric.height)), 'intro/curtain-right.webp', 82)

# Static frame: valance (masked under its gold fringe) + tied-back side drapes.
val = fringe_mask(closed, 0.2)
sides = polygon_mask(
    closed.size,
    [
        [(0, 0), (0.17, 0), (0.17, 0.14), (0.12, 0.25), (0.07, 0.38), (0.05, 0.47), (0.06, 0.6), (0.085, 0.8), (0.09, 0.96), (0, 0.96)],
        [(1, 0), (0.83, 0), (0.83, 0.14), (0.88, 0.25), (0.93, 0.38), (0.95, 0.47), (0.94, 0.6), (0.915, 0.8), (0.91, 0.96), (1, 0.96)],
    ],
)
mask = Image.fromarray(np.maximum(np.asarray(val), np.asarray(sides)), 'L').filter(ImageFilter.GaussianBlur(2.5))
frame = closed.copy().convert('RGBA')
frame.putalpha(mask)
save(frame, 'intro/frame.webp', 82)

# Mobile (portrait) curtain: its own taller velvet + valance.
mob = src('05_Phase_5_Mobile_and_Supporting_Artwork', '01_Mobile_Curtain_Composition.png').convert('RGB')
mfab = crop_frac(mob, 0.24, 0.27, 0.76, 0.845)
mw = mfab.width // 2
save(mfab.crop((0, 0, mw, mfab.height)), 'intro/curtain-left-m.webp', 82)
save(mfab.crop((mw, 0, mfab.width, mfab.height)), 'intro/curtain-right-m.webp', 82)
mval = fringe_mask(mob, 0.26)
mside = polygon_mask(mob.size, [[(0, 0), (0.07, 0), (0.07, 1), (0, 1)], [(1, 0), (0.93, 0), (0.93, 1), (1, 1)]])
mmask = Image.fromarray(np.maximum(np.asarray(mval), np.asarray(mside)), 'L').filter(ImageFilter.GaussianBlur(2.5))
mframe = mob.copy().convert('RGBA')
mframe.putalpha(mmask)
save(fit_w(mframe, 941), 'intro/frame-m.webp', 82)

# Spotlight: one cone from the overlay sheet, flattened on black (used with mix-blend-mode: screen,
# because the sheet has a semi-transparent dark matte everywhere — no truly clear pixels).
spot_sheet = src('01_Phase_1_Grand_Curtain_Reveal', '08_Golden_Spotlight_Atmosphere_Overlay_Sheet.png')
save(fit_w(flatten_on_black(crop_frac(spot_sheet, 0.0, 0.0, 0.34, 0.5)), 900), 'intro/spotlight.webp', 80)

# Tassels: clean the faint matte (35% of pixels sit at alpha 1–31).
tas = clean_alpha(src('01_Phase_1_Grand_Curtain_Reveal', '06_Golden_Curtain_Tassels_Asset_Sheet.png').convert('RGBA'))
bb = tas.getbbox()
tl = tas.crop((bb[0], bb[1], tas.width // 2, bb[3]))
save(fit_w(tl.crop(tl.getbbox()), 260), 'intro/tassel.webp', 85)

# ───────────── 02 · Theatre (only the front seat row; the scenes already contain the rest) ─────────────
seats = src('02_Phase_2_Theatre_Environment', '03_Foreground_Cinema_Seating.png').convert('RGBA')
seats = seats.crop(seats.getbbox())
save(fit_w(seats, 1920), 'theatre/seats-front.webp', 80)

# ───────────── 03 · Atmospheres (also the selector thumbnails, cropped with CSS) ─────────────
for i, name in enumerate(['morning', 'daytime', 'evening', 'night', 'custom'], 1):
    f = ['01_Morning_Chill', '02_Daytime_Binge', '03_Evening_Show', '04_Late_Night_Cinema', '05_Custom_Ambience'][i - 1]
    im = src('03_Phase_3_Atmosphere_Collection', f + '.png').convert('RGB')
    save(im, f'moods/{name}.webp', 78)

# ───────────── 05 · Mobile ─────────────
save(fit_w(src('05_Phase_5_Mobile_and_Supporting_Artwork', '02_Mobile_Theatre_Background.png').convert('RGB'), 941), 'mobile/theatre.webp', 78)
save(fit_w(src('05_Phase_5_Mobile_and_Supporting_Artwork', '08_Mobile_Ambient_Background.png').convert('RGB'), 941), 'mobile/ambient.webp', 76)

# ───────────── 04 · Decorative objects (isolated from Group 1) ─────────────
g1 = clean_dark_matte(src('04_Phase_4_Decorative_Asset_Sheets', '01_Cinema_Objects_Group_1.png').convert('RGBA'))
from scipy import ndimage

lab, n = ndimage.label(np.asarray(g1.getchannel('A')) > 110)
sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
# The objects share one floor shadow on the sheet, so they isolate as a single group —
# which is exactly the reel + popcorn + clapper + filmstrip cluster of the mobile Create/Join concept.
W1, H1 = g1.size
window = lab[int(H1 * 0.22) - 40 : int(H1 * 0.22) + 40, int(W1 * 0.14) - 40 : int(W1 * 0.14) + 40]
ids, counts = np.unique(window[window > 0], return_counts=True)
m = ndimage.binary_dilation(lab == ids[np.argmax(counts)], iterations=3)
piece = g1.copy()
piece.putalpha(Image.fromarray((np.asarray(piece.getchannel('A')).astype(np.float32) * m).astype(np.uint8), 'L'))
save(fit_w(piece.crop(piece.getbbox()), 900), 'deco/cinema-cluster.webp', 82)
