#!/usr/bin/env python3
"""Turn exported animation clips into an Ikemen GO character's sprites (.sff) and animations (.air).

Put one clip per move in your art folder, named after the move:

    art/idle/            a folder of PNG frames (001.png, 002.png ...), or
    art/idle.mp4         a video (MP4/MOV), or
    art/idle.gif         a GIF
    art/portrait.png     (optional) a still picture for the character select screen

Then run:

    python3 fighter_import.py art chars/mychar mychar

It splits the clips into frames, removes a plain background (or keeps your transparency),
scales everything the same amount, stands the character on the ground line, works out
hurt boxes and hit boxes, and writes chars/mychar/mychar.sff and mychar.air.

Draw on a square canvas, character facing RIGHT, feet on a line 10% up from the bottom.
Moves you don't draw are filled in from ones you did (no walk_back? walk plays backwards).

Optional settings go in art/fighter.ini:

    [character]
    fps = 12            ; frame rate of PNG folders (videos and GIFs use their own)
    ground = 0.9        ; where the feet are, as a fraction of the canvas height
    height = 540        ; how tall the whole canvas becomes in the game, in pixels

    [light_punch]
    fps = 15
    hit_frames = 2,3    ; frames that can hit (counted from 1); otherwise found automatically
    launch_frame = 4    ; (special) the frame the projectile flies out on
"""
import configparser
import io
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageSequence

# ---------------------------------------------------------------- the moves
# move name -> how it plays: loop (repeats), hold (stops on its last frame), once (plays and ends)
MOVES = {
    "idle": "loop", "walk": "loop", "walk_back": "loop", "run": "loop", "hop_back": "hold",
    "crouch_start": "once", "crouch": "loop", "crouch_end": "once", "turn": "once", "crouch_turn": "once",
    "jump_start": "once", "jump": "hold", "fall": "hold", "land": "once",
    "light_punch": "once", "heavy_punch": "once", "light_kick": "once", "heavy_kick": "once",
    "crouch_punch": "once", "crouch_kick": "once", "jump_punch": "once", "jump_kick": "once",
    "special": "once", "special2": "loop", "projectile": "loop", "projectile_hit": "once",
    "hit": "once", "hit_low": "once", "hit_air": "hold", "tumble": "loop", "bounce": "once", "lie": "hold",
    "get_up": "once", "ko": "hold", "guard": "hold", "guard_hit": "once", "crouch_guard": "hold",
    "win": "loop", "lose": "hold", "intro": "once", "taunt": "once",
}
ATTACKS = {"light_punch", "heavy_punch", "light_kick", "heavy_kick", "crouch_punch", "crouch_kick",
           "jump_punch", "jump_kick"}
HIT_ALL = {"special2", "projectile"}  # every frame can hit, the whole drawing
CENTRED = {"projectile", "projectile_hit"}  # drawn round the middle of the canvas, not standing on the ground

# Ikemen GO / MUGEN action numbers: action -> (sources to try in order, how it plays)
# a source is "move", "move:first", "move:last", "move:rev" or "move:N-M" (frames, counted from 1)
A = {}


def act(n, sources, mode=None):
    A[n] = (sources, mode)


act(0, ["idle"])
act(5, ["turn", "idle:first"], "once")
act(6, ["crouch_turn", "crouch:first", "idle:first"], "once")
act(10, ["crouch_start", "crouch:first"], "once")
act(11, ["crouch", "idle"])
act(12, ["crouch_end", "crouch_start:rev", "idle:first"], "once")
act(20, ["walk", "idle"])
act(21, ["walk_back", "walk:rev", "idle"])
for n in (40,):
    act(n, ["jump_start", "land", "crouch:first", "idle:first"], "once")
for n in (41, 42, 43):
    act(n, ["jump", "idle:first"], "hold")
for n in (44, 45, 46):
    act(n, ["fall", "jump:last", "idle:first"], "hold")
act(47, ["land", "jump_start", "crouch:first", "idle:first"], "once")
act(100, ["run", "walk", "idle"])
act(105, ["hop_back", "jump", "idle:first"], "hold")
for n in (120, 130, 140):
    act(n, ["guard", "crouch:first", "idle:first"], "hold" if n != 140 else "once")
for n in (121, 131, 141):
    act(n, ["crouch_guard", "guard", "crouch:first"], "hold" if n != 141 else "once")
for n in (122, 132, 142):
    act(n, ["guard", "fall", "jump:last"], "hold" if n != 142 else "once")
act(150, ["guard_hit", "guard", "hit"], "once")
act(151, ["crouch_guard", "guard_hit", "hit_low", "hit"], "once")
act(152, ["guard_hit", "guard", "hit"], "once")
act(170, ["lose", "idle:first"], "hold")
act(180, ["win", "taunt", "idle"])
act(181, ["win", "taunt", "idle"])
act(190, ["intro", "idle"], "once")
act(195, ["taunt", "win", "idle"], "once")
act(200, ["light_punch"])
act(210, ["heavy_punch", "light_punch"])
act(230, ["light_kick", "light_punch"])
act(240, ["heavy_kick", "light_kick", "heavy_punch"])
act(400, ["crouch_punch", "light_punch"])
act(430, ["crouch_kick", "light_kick"])
act(600, ["jump_punch", "light_punch"])
act(630, ["jump_kick", "light_kick"])
act(1000, ["special", "heavy_punch"])
act(1005, ["projectile"])
act(1006, ["projectile_hit", "projectile:last"])
act(1100, ["special2", "heavy_kick"])
for n in (5000, 5001, 5002, 5010, 5011, 5012):
    act(n, ["hit:1-2", "hit"], "once")
for n in (5005, 5006, 5007, 5015, 5016, 5017):
    act(n, ["hit:3-", "hit:last"], "once")
for n in (5020, 5021, 5022):
    act(n, ["hit_low:1-2", "hit_low", "hit:1-2"], "once")
for n in (5025, 5026, 5027):
    act(n, ["hit_low:3-", "hit_low:last", "hit:last"], "once")
act(5030, ["hit_air", "hit:first"], "hold")
act(5035, ["hit_air:first", "hit:first"], "once")
act(5040, ["fall", "jump:last"], "hold")
act(5050, ["tumble", "hit_air", "hit"])
act(5060, ["tumble", "hit_air", "hit"])
act(5070, ["tumble", "hit_air", "hit"], "once")
act(5080, ["lie", "ko:last"], "hold")
act(5100, ["bounce", "lie", "ko:last"], "once")
act(5101, ["bounce", "tumble", "hit_air"], "hold")
act(5110, ["lie", "ko:last"], "hold")
act(5120, ["get_up", "lie:rev", "crouch:first"], "once")
act(5140, ["ko:last", "lie"], "hold")
act(5150, ["ko:last", "lie"], "hold")
act(5160, ["bounce", "lie", "ko:last"], "once")
act(5170, ["lie", "ko:last"], "hold")
act(5200, ["fall", "jump:last"], "hold")
act(5210, ["jump", "fall"], "once")

# the moves to draw first, the ones everything else is made from
MUST = ["idle", "walk", "jump", "crouch", "light_punch", "heavy_punch", "light_kick", "heavy_kick", "special",
        "projectile", "hit", "ko"]


# ---------------------------------------------------------------- reading clips
def ffmpeg_exe():
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        sys.exit("Videos need ffmpeg: install it (sudo apt install ffmpeg) or run: pip install imageio-ffmpeg")


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def read_video(path):
    exe = ffmpeg_exe()
    probe = subprocess.run([exe, "-i", path], capture_output=True, text=True).stderr
    m = re.search(r"(\d+(?:\.\d+)?) fps", probe)
    fps = float(m.group(1)) if m else 12.0
    with tempfile.TemporaryDirectory() as td:
        subprocess.run([exe, "-v", "error", "-i", path, "-vsync", "0", os.path.join(td, "%05d.png")], check=True)
        frames = [Image.open(os.path.join(td, f)).convert("RGBA") for f in sorted(os.listdir(td))]
        for f in frames:
            f.load()
    return frames, fps


def read_gif(path):
    im = Image.open(path)
    frames, durs = [], []
    for fr in ImageSequence.Iterator(im):
        frames.append(fr.convert("RGBA"))
        durs.append(fr.info.get("duration", 83) or 83)
    fps = 1000.0 / (sum(durs) / len(durs))
    return frames, fps


def read_clip(art, move):
    """returns (frames, fps or None) for a move, or None if there's nothing for it."""
    d = os.path.join(art, move)
    if os.path.isdir(d):
        files = sorted((f for f in os.listdir(d) if not f.startswith(".")), key=natural_key)
        pics = [f for f in files if f.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))]
        vids = [f for f in files if f.lower().endswith((".mp4", ".mov", ".m4v", ".webm"))]
        gifs = [f for f in files if f.lower().endswith(".gif")]
        if pics:
            return [Image.open(os.path.join(d, f)).convert("RGBA") for f in pics], None
        if vids:
            return read_video(os.path.join(d, vids[0]))
        if gifs:
            return read_gif(os.path.join(d, gifs[0]))
        return None
    for ext in (".mp4", ".mov", ".m4v", ".webm"):
        if os.path.exists(os.path.join(art, move + ext)):
            return read_video(os.path.join(art, move + ext))
    if os.path.exists(os.path.join(art, move + ".gif")):
        return read_gif(os.path.join(art, move + ".gif"))
    for ext in (".png", ".jpg"):
        if os.path.exists(os.path.join(art, move + ext)):
            return [Image.open(os.path.join(art, move + ext)).convert("RGBA")], None
    return None


# ---------------------------------------------------------------- background
def remove_background(im, tol=48):
    """keep real transparency; otherwise make the plain colour touching the edges see-through."""
    a = np.asarray(im)
    if (a[..., 3] < 250).mean() > 0.01:
        return im
    rgb = a[..., :3].astype(np.int16)
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
    bg = np.median(border, axis=0)
    near = (np.abs(rgb - bg).max(axis=2) < tol)
    mask = Image.fromarray(np.where(near, 255, 0).astype(np.uint8), "L")
    h, w = near.shape
    seeds = [(x, 0) for x in range(0, w, 4)] + [(x, h - 1) for x in range(0, w, 4)] + \
            [(0, y) for y in range(0, h, 4)] + [(w - 1, y) for y in range(0, h, 4)]
    for s in seeds:
        if mask.getpixel(s) == 255:
            ImageDraw.floodfill(mask, s, 128)
    m = np.asarray(mask)
    alpha = np.where(m == 128, 0, 255).astype(np.uint8)
    # soften the cut edge by one pixel
    al = Image.fromarray(alpha, "L")
    from PIL import ImageFilter
    al = al.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    out = a.copy()
    out[..., 3] = np.asarray(al)
    return Image.fromarray(out, "RGBA")


# ---------------------------------------------------------------- sprites
class Sprite:
    def __init__(self, group, number, img, ax, ay):
        self.group, self.number, self.img, self.ax, self.ay = group, number, img, ax, ay


def prepare(frame, scale, ground_frac, centred):
    """scale a canvas frame and crop it to the drawing; returns (image, axis x, axis y, box)."""
    W, H = frame.size
    w, h = max(1, round(W * scale)), max(1, round(H * scale))
    im = frame.resize((w, h), Image.LANCZOS)
    cx, cy = w / 2, (h / 2 if centred else h * ground_frac)
    bb = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    if bb is None:
        return Image.new("RGBA", (1, 1)), 0, 0, None
    im = im.crop(bb)
    ax, ay = round(cx - bb[0]), round(cy - bb[1])
    return im, ax, ay, (bb[0] - cx, bb[1] - cy, bb[2] - cx, bb[3] - cy)


def write_sff(path, sprites):
    """SFF v2.01, every sprite a 32-bit PNG (format 12)."""
    pal_data = b"".join(struct.pack("<BBBB", i, i, i, 0) for i in range(256))
    datas = []
    for s in sprites:
        buf = io.BytesIO()
        s.img.save(buf, "PNG")
        png = buf.getvalue()
        datas.append(struct.pack("<I", s.img.width * s.img.height * 4) + png)
    hdr_size = 512
    pal_ofs = hdr_size
    spr_ofs = pal_ofs + 16
    ldata_ofs = spr_ofs + 28 * len(sprites)
    ldata = pal_data + b"".join(datas)
    out = bytearray()
    out += b"ElecbyteSpr\x00" + bytes([0, 1, 0, 2]) + b"\x00" * 4 + b"\x00" * 16
    out += struct.pack("<IIIIIIII", spr_ofs, len(sprites), pal_ofs, 1, ldata_ofs, len(ldata), ldata_ofs + len(ldata), 0)
    out += b"\x00" * (hdr_size - len(out))
    out += struct.pack("<HHHHII", 1, 1, 0, 0, 0, len(pal_data))  # palette 1,1
    o = len(pal_data)
    for s, d in zip(sprites, datas):
        out += struct.pack("<HHHHhhHBBIIHH", s.group, s.number, s.img.width, s.img.height, s.ax, s.ay,
                           0, 12, 32, o, len(d), 0, 0)
        o += len(d)
    out += ldata
    with open(path, "wb") as f:
        f.write(out)


# ---------------------------------------------------------------- boxes
def box_str(b):
    x0, y0, x1, y1 = (int(round(v)) for v in b)
    return "%d, %d, %d, %d" % (x0, y0, x1, y1)


def hurt_box(box):
    x0, y0, x1, y1 = box
    ix, iy = (x1 - x0) * 0.1, (y1 - y0) * 0.06
    return (x0 + ix, y0 + iy, x1 - ix, y1)


def hit_box(info, idle_front, force=False):
    """the part of the drawing reaching out in front of where the idle pose ends."""
    im, ax, ay, box = info
    if box is None:
        return None
    if force == "all":
        x0, y0, x1, y1 = box
        ix, iy = (x1 - x0) * 0.08, (y1 - y0) * 0.08
        return (x0 + ix, y0 + iy, x1 - ix, y1 - iy)
    front = box[2]
    reach = front - idle_front
    if reach < 12 and not force:
        return None
    start = idle_front - max(20, (front - idle_front) * 0.5) if reach >= 12 else front - (box[2] - box[0]) * 0.35
    a = np.asarray(im.getchannel("A")) > 8
    c0 = int(max(0, min(im.width - 1, start + ax)))
    rows = np.nonzero(a[:, c0:].any(axis=1))[0]
    if len(rows) == 0:
        return None
    return (start, rows[0] - ay, front, rows[-1] + 1 - ay)


# ---------------------------------------------------------------- main
def frames_for(source, clips):
    name, _, sel = source.partition(":")
    if name not in clips:
        return None
    fr = list(range(len(clips[name]["frames"])))
    if sel == "first":
        fr = fr[:1]
    elif sel == "last":
        fr = fr[-1:]
    elif sel == "rev":
        fr = fr[::-1]
    elif sel:
        a, _, b = sel.partition("-")
        a = int(a) - 1
        b = int(b) if b else len(fr)
        fr = fr[a:b] or fr[-1:]
    return name, fr


def main():
    if len(sys.argv) < 4:
        print(__doc__)
        sys.exit(1)
    art, out_dir, name = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(out_dir, exist_ok=True)
    cfg = configparser.ConfigParser(inline_comment_prefixes=(";", "#"))
    cfg.read(os.path.join(art, "fighter.ini"))
    ch = cfg["character"] if cfg.has_section("character") else {}
    default_fps = float(ch.get("fps", 12))
    ground = float(ch.get("ground", 0.9))
    game_h = float(ch.get("height", 540))

    clips = {}
    for move in MOVES:
        got = read_clip(art, move)
        if not got:
            continue
        frames, fps = got
        mc = cfg[move] if cfg.has_section(move) else {}
        fps = float(mc.get("fps", fps or default_fps))
        clips[move] = {"frames": [remove_background(f) for f in frames], "fps": fps}
        print("  %-15s %3d frames at %g fps" % (move, len(frames), fps))
    unknown = [f for f in os.listdir(art) if os.path.splitext(f)[0] not in MOVES
               and os.path.splitext(f)[0] not in ("portrait", "fighter") and not f.startswith(".")]
    if unknown:
        print("  (not a move name, skipped: %s)" % ", ".join(sorted(unknown)))
    missing = [m for m in MUST if m not in clips]
    if "idle" not in clips:
        sys.exit("There must be at least an idle clip (art/idle/ or art/idle.mp4).")
    if missing:
        print("  Not drawn yet (filled in from other moves for now): " + ", ".join(missing))

    canvas_h = clips["idle"]["frames"][0].height
    scale = game_h / canvas_h

    sprites, info = [], {}
    group_of = {}
    for gi, move in enumerate(MOVES):
        if move not in clips:
            continue
        group_of[move] = gi
        info[move] = []
        for k, fr in enumerate(clips[move]["frames"]):
            im, ax, ay, box = prepare(fr, scale, ground, move in CENTRED)
            info[move].append((im, ax, ay, box))
            sprites.append(Sprite(1000 + gi if move not in ("idle",) else 0, k, im, ax, ay))
    # the idle pose sets how far in front counts as "reaching out"
    idle_front = max(b[3][2] for b in info["idle"] if b[3])

    # portraits: 9000,0 small square face for the select grid, 9000,1 big one
    pp = os.path.join(art, "portrait.png")
    if os.path.exists(pp):
        por = remove_background(Image.open(pp).convert("RGBA"))
    else:
        por = clips["idle"]["frames"][0]
    bb = por.getchannel("A").getbbox() or (0, 0, por.width, por.height)
    por = por.crop(bb)
    big = por.copy()
    big.thumbnail((480, 560), Image.LANCZOS)
    canvas = Image.new("RGBA", (480, 560))
    canvas.alpha_composite(big, ((480 - big.width) // 2, 560 - big.height))
    sprites.append(Sprite(9000, 1, canvas, 0, 0))
    side = min(por.width, int(por.height * 0.75))
    top = int(por.height * 0.12)
    face = por.crop(((por.width - side) // 2, top, (por.width - side) // 2 + side, top + side)).resize((100, 100), Image.LANCZOS)
    sprites.append(Sprite(9000, 0, face, 0, 0))

    write_sff(os.path.join(out_dir, name + ".sff"), sprites)

    # animations
    lines = ["; Made by fighter_import.py from the clips in %s. Run it again after changing the art." % os.path.basename(os.path.abspath(art)), ""]
    used = {}
    for n in sorted(A):
        sources, mode = A[n]
        pick = None
        for s in sources:
            pick = frames_for(s, clips)
            if pick:
                break
        if not pick:
            continue
        move, fr = pick
        mode = mode or MOVES[move]
        mc = cfg[move] if cfg.has_section(move) else {}
        ticks = max(1, round(60 / clips[move]["fps"]))
        forced = None
        if "hit_frames" in mc:
            forced = {int(v) - 1 for v in mc["hit_frames"].split(",") if v.strip()}
        lines.append("[Begin Action %d]" % n)
        lines.append("; %s" % move)
        g = 0 if move == "idle" else 1000 + group_of[move]
        for j, k in enumerate(fr):
            item = info[move][k]
            box = item[3]
            if box:
                lines.append("Clsn2: 1")
                lines.append(" Clsn2[0] = " + box_str(hurt_box(box)))
                hb = None
                if n in (200, 210, 230, 240, 400, 430, 600, 630, 1100, 1005) and move in ATTACKS | HIT_ALL:
                    if move in HIT_ALL:
                        hb = hit_box(item, idle_front, "all")
                    elif forced is not None:
                        hb = hit_box(item, idle_front, True) if k in forced else None
                    else:
                        hb = hit_box(item, idle_front)
                if hb:
                    lines.append("Clsn1: 1")
                    lines.append(" Clsn1[0] = " + box_str(hb))
            t = ticks
            if mode == "hold" and j == len(fr) - 1:
                t = -1
            lines.append("%d,%d, 0,0, %d" % (g, k, t))
        lines.append("")
        used[n] = (move, len(fr))
    with open(os.path.join(out_dir, name + ".air"), "w") as f:
        f.write("\n".join(lines))

    # fill in frame numbers the states depend on (lines in the .cns marked ;@tag)
    cns = os.path.join(out_dir, name + ".cns")
    if os.path.exists(cns):
        tags = {}
        if "special" in clips:
            n = len(clips["special"]["frames"])
            mc = cfg["special"] if cfg.has_section("special") else {}
            tags["special_launch"] = int(mc.get("launch_frame", max(1, n // 2)))
        if "heavy_punch" in clips:
            reach = [k for k, it in enumerate(info["heavy_punch"]) if it[3] and it[3][2] - idle_front > 12]
            tags["heavy_punch_lunge"] = max(1, reach[0]) if reach else 1  # (the frame before it reaches out)
        src = open(cns).read()
        for tag, v in tags.items():
            src = re.sub(r"(AnimElem\s*=\s*)\d+(\s*;@%s)" % tag, r"\g<1>%d\g<2>" % v, src)
        open(cns, "w").write(src)
    print("Wrote %s.sff (%d sprites) and %s.air (%d animations) in %s" % (name, len(sprites), name, len(used), out_dir))


if __name__ == "__main__":
    main()
