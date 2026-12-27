"""Renders Dino's fighting moves with Amazing Dino's own 3D renderer (dino3d from the game's
m3d.h, built as test/fighter_frames.c) and lays them out like FlipaClip exports: one folder per
move, 1080x1080 transparent PNGs, feet on the ground line (y = 972), facing right.

    python3 dino_game_frames.py <path to fighter_frames binary> <out folder>
"""
import math
import os
import struct
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

S = 14                 # the game's model units -> pixels (he is about 640 px tall on the canvas)
YAW = 0.78             # turned toward the right like when he runs in the game
CANVAS, GX, GY = 1080, 540, 972

D = dict(sq=1.0, tilt=0.0, bob=0.0, lx=(0.0, 0.0), ly=(0.0, 0.0), spk=0.0, eye=1.0, mouth=0.0, mood=0, air=0,
         gear=0, yaw=YAW, snap=False, dx=0.0)
NORMAL, HURT, ANGRY, HAPPY, SAD = 0, 2, 3, 4, 5


def P(**k):
    d = dict(D)
    d.update(k)
    return d


def lerp(a, b, t):
    o = dict(b if t >= 0.5 else a)
    for k in ("sq", "tilt", "bob", "spk", "eye", "mouth", "yaw", "dx"):
        o[k] = a[k] + (b[k] - a[k]) * t
    for k in ("lx", "ly"):
        o[k] = tuple(a[k][i] + (b[k][i] - a[k][i]) * t for i in range(2))
    return o


def tween(keys, n):
    out = []
    for i in range(n):
        u = i / (n - 1) * (len(keys) - 1)
        j = min(int(u), len(keys) - 2)
        t = u - j
        out.append(lerp(keys[j], keys[j + 1], t * t * (3 - 2 * t)))
    return out


sin, cos, TAU = math.sin, math.cos, 2 * math.pi
M = {}


def walk(t, speed=1.0, back=False):
    a = TAU * t * (-1 if back else 1)
    lx = tuple(sin(a + i * math.pi) * 5.0 * speed + (2.0 if i else -2.0) * 0 for i in range(2))
    ly = tuple(max(0.0, cos(a + i * math.pi)) * 3.5 * speed for i in range(2))
    return P(lx=lx, ly=ly, bob=1.0 * abs(cos(a)), tilt=0.06 if not back else -0.04, sq=1 + 0.025 * sin(2 * a),
             spk=sin(2 * a + 1) * 0.08)


def run(t):
    a = TAU * t
    lx = tuple(sin(a + i * math.pi) * 7.5 + (-2.8 if i else 2.8) for i in range(2))
    ly = tuple(max(0.0, cos(a + i * math.pi)) * 5.5 for i in range(2))
    return P(lx=lx, ly=ly, bob=1.6 * abs(cos(a)), tilt=0.15, sq=1 + 0.035 * sin(2 * a), spk=sin(2 * a + 1) * 0.12 - 0.05)


M["idle"] = [P(sq=1 + 0.025 * sin(TAU * i / 8), spk=sin(TAU * i / 8) * 0.06, eye=0.3 if i == 6 else 1) for i in range(8)]
M["walk"] = [walk(i / 8) for i in range(8)]
M["walk_back"] = [walk(i / 8, 0.8, True) for i in range(8)]
M["run"] = [run(i / 6) for i in range(6)]
CR = dict(sq=0.72, bob=-2.5)
M["crouch_start"] = tween([P(), P(**CR)], 3)[1:]
M["crouch"] = [P(sq=0.72 + 0.012 * sin(TAU * i / 4), bob=-2.5) for i in range(4)]
M["crouch_end"] = tween([P(**CR), P()], 3)[1:]
M["turn"] = [P(yaw=0.0)]
M["crouch_turn"] = [P(yaw=0.0, **CR)]
M["jump_start"] = [P(sq=0.85), P(sq=0.8)]
M["jump"] = [P(air=1, sq=1.14, tilt=-0.07, lx=(-2.5, 1.5), ly=(2.5, 4.2), mouth=1, spk=-0.4),
             P(air=1, sq=1.1, tilt=-0.05, lx=(-2.5, 1.5), ly=(2.5, 4.2), mouth=0.7, spk=-0.25),
             P(air=1, sq=1.06, tilt=0.0, lx=(-2, 2), ly=(2, 3.5), mouth=0.4, spk=-0.1)]
M["fall"] = [P(air=1, sq=1.05, tilt=0.1, lx=(-2.5, 2.5), mouth=0.5, spk=0.1),
             P(air=1, sq=1.05, tilt=0.1, lx=(-1, 1), mouth=0.5, spk=0.3)]
M["land"] = [P(sq=0.8), P(sq=0.95)]

# --- attacks: headbutts (his game move) and stubby kicks
HB = dict(mood=ANGRY, air=1, lx=(-4, -2), ly=(0.5, 1.5), spk=-0.35)
M["light_punch"] = [P(tilt=-0.12, mood=ANGRY), P(tilt=0.45, sq=1.08, dx=10, **HB), P(tilt=0.6, sq=1.1, dx=16, **HB),
                    P(tilt=0.3, dx=8, mood=ANGRY), P(tilt=0.05)]
M["heavy_punch"] = tween([P(), P(tilt=-0.35, sq=0.88, mood=ANGRY, spk=0.3)], 3) + [
    P(tilt=0.4, sq=1.1, dx=30, **HB), P(tilt=0.81, sq=1.12, dx=55, **HB), P(tilt=0.85, sq=1.12, dx=58, mouth=1, **HB),
    P(tilt=0.7, sq=1.08, dx=48, **HB)] + tween([P(tilt=0.35, dx=25, mood=ANGRY), P()], 3)
M["light_kick"] = [P(tilt=-0.08, lx=(2, 0)), P(tilt=-0.2, lx=(9, 0), ly=(5, 0), mood=ANGRY),
                   P(tilt=-0.25, lx=(13, -1), ly=(8, 0), mood=ANGRY), P(tilt=-0.12, lx=(7, 0), ly=(3, 0)), P(tilt=-0.03)]
DK = dict(air=1, mood=ANGRY, snap=True)
M["heavy_kick"] = [P(sq=0.82), P(tilt=-0.45, lx=(7, 6), ly=(5, 4), dx=8, **DK),
                   P(tilt=-0.85, lx=(10, 9), ly=(7, 6), dx=18, **DK), P(tilt=-0.95, lx=(12, 11), ly=(7, 6), dx=26, mouth=1, **DK),
                   P(tilt=-0.95, lx=(12, 11), ly=(7, 6), dx=26, mouth=1, **DK), P(tilt=-0.5, lx=(5, 5), ly=(3, 3), dx=12, **DK),
                   P(sq=0.85), P()]
M["crouch_punch"] = [P(tilt=-0.1, **CR), P(tilt=0.5, dx=12, mood=ANGRY, **CR), P(tilt=0.7, dx=20, mood=ANGRY, **CR),
                     P(tilt=0.3, dx=8, **CR), P(**CR)]
M["crouch_kick"] = [P(tilt=-0.1, **CR), P(tilt=-0.25, lx=(10, -1), ly=(1, 0), mood=ANGRY, sq=0.75, bob=-2),
                    P(tilt=-0.32, lx=(15, -2), ly=(1, 0), mood=ANGRY, sq=0.75, bob=-2),
                    P(tilt=-0.32, lx=(15, -2), ly=(1, 0), mood=ANGRY, sq=0.75, bob=-2),
                    P(tilt=-0.15, lx=(6, 0), sq=0.74, bob=-2.3), P(**CR)]
M["jump_punch"] = [P(air=1, tilt=-0.2, lx=(-2, 2), ly=(2, 3)), P(air=1, tilt=0.6, sq=1.1, **{k: v for k, v in HB.items() if k != "air"}),
                   P(air=1, tilt=0.95, sq=1.12, mouth=1, **{k: v for k, v in HB.items() if k != "air"}),
                   P(air=1, tilt=0.95, sq=1.12, mouth=1, **{k: v for k, v in HB.items() if k != "air"})]
AK = dict(air=1, mood=ANGRY)
M["jump_kick"] = [P(air=1, tilt=-0.15, lx=(-2, 2), ly=(2, 3)), P(tilt=-0.5, lx=(8, 7), ly=(6, 5), **AK),
                  P(tilt=-0.6, lx=(11, 10), ly=(7, 6), mouth=1, **AK), P(tilt=-0.6, lx=(11, 10), ly=(7, 6), mouth=1, **AK)]

# --- specials: Star Throw (his star power: gold spikes, throws a star) and Egg Roll
GOLD = dict(gear=4)
M["special"] = tween([P(), P(tilt=-0.4, sq=1.06, mood=ANGRY, spk=0.4, **GOLD)], 3) + [
    P(tilt=0.25, dx=6, mood=ANGRY, mouth=1, spk=-0.2, **GOLD), P(tilt=0.55, dx=12, mood=ANGRY, mouth=1, spk=-0.4, **GOLD),
    P(tilt=0.55, dx=12, mood=HAPPY, mouth=1, spk=-0.4, **GOLD), P(tilt=0.35, dx=8, **GOLD)] + tween([P(tilt=0.15, **GOLD), P()], 3)[1:]
M["special2"] = [P(sq=0.82, mood=ANGRY)] + [P(tilt=a * TAU / 8, air=1, lx=(-2, 2), ly=(6, 6), sq=0.92, eye=0.0, mood=ANGRY,
                                              snap=True) for a in range(8)]
M["projectile"] = [P(gear=-1, yaw=a * TAU / 8, S=9) for a in range(8)]
M["projectile_hit"] = [P(gear=-1, yaw=0.3, S=s) for s in (10, 7, 4, 1.5)]

# --- getting hit
M["hit"] = [P(mood=HURT, tilt=-0.35, dx=-6, mouth=0.6), P(mood=HURT, tilt=-0.45, dx=-10, mouth=0.6), P(mood=HURT, tilt=-0.15, eye=0.5)]
M["hit_low"] = [P(mood=HURT, tilt=-0.3, **CR), P(mood=HURT, tilt=-0.4, **CR), P(tilt=-0.12, eye=0.5, **CR)]
M["hit_air"] = [P(mood=HURT, tilt=-0.6, air=1, lx=(3, 1), ly=(2, 1), snap=True), P(mood=HURT, tilt=-1.2, air=1, lx=(4, 2), ly=(2, 1), snap=True)]
M["tumble"] = [P(mood=HURT, tilt=-1.4 - 0.5 * i, air=1, lx=(3, 1), ly=(3, 1), snap=True) for i in range(3)]
LIE = dict(tilt=-1.57, air=1, lx=(2, 0), ly=(1, 0), snap=True, dx=-60)
M["lie"] = [P(eye=0.0, **LIE)]
M["bounce"] = [P(mood=HURT, sq=0.88, **LIE)]
M["get_up"] = tween([P(eye=0.0, **LIE), P(tilt=-0.8, air=1, eye=0.5, snap=True, dx=-25), P(sq=0.82), P()], 6)
M["ko"] = [P(mood=HURT, tilt=-0.4, mouth=0.7), P(mood=HURT, tilt=-1.0, air=1, snap=True, dx=-30, mouth=0.7),
           P(mood=HURT, sq=0.9, eye=0.0, mouth=0.7, **LIE), P(mood=SAD, eye=0.0, **LIE)]
M["guard"] = [P(tilt=-0.15, sq=0.94, eye=0.2, lx=(2, -2)), P(tilt=-0.18, sq=0.92, eye=0.0, lx=(2, -2))]
M["guard_hit"] = [P(tilt=-0.3, sq=0.9, eye=0.0, mouth=0.5, lx=(2, -2), dx=-6), P(tilt=-0.18, sq=0.92, eye=0.0, lx=(2, -2))]
M["crouch_guard"] = [P(tilt=-0.15, eye=0.0, **CR)]

# --- show-off
M["win"] = [P(mood=HAPPY, mouth=1, bob=8 * abs(sin(TAU * i / 16)), air=1 if abs(sin(TAU * i / 16)) > 0.1 else 0,
              ly=(2, 2) if abs(sin(TAU * i / 16)) > 0.1 else (0, 0), spk=sin(TAU * i / 8) * 0.2, yaw=YAW - 0.35) for i in range(8)]
M["lose"] = [P(mood=SAD, sq=0.92, tilt=0.15), P(mood=SAD, sq=0.9, tilt=0.18, eye=0.4)]
M["intro"] = [P(yaw=0.0, mood=HAPPY, mouth=1), P(yaw=0.2, mood=HAPPY, mouth=1, bob=5, air=1), P(yaw=0.45, mood=HAPPY, bob=3, air=1),
              P(yaw=0.65), P(mood=ANGRY, sq=0.95), P(mood=ANGRY)]
M["taunt"] = [P(mood=HAPPY, mouth=1, sq=1 + 0.07 * sin(TAU * i / 6), spk=sin(TAU * i / 6) * 0.3, yaw=YAW - 0.3) for i in range(6)]

PORTRAIT = P(yaw=0.35)


def main(exe, out):
    jobs = []
    for move, frames in M.items():
        os.makedirs(os.path.join(out, move), exist_ok=True)
        for f in os.listdir(os.path.join(out, move)):
            os.remove(os.path.join(out, move, f))
        for i, p in enumerate(frames):
            jobs.append((os.path.join(out, move, "%03d.png" % i), p))
    jobs.append((os.path.join(out, "portrait.png"), dict(PORTRAIT, S=20)))
    with tempfile.TemporaryDirectory() as td:
        lines = []
        for k, (dst, p) in enumerate(jobs):
            lines.append("%s %g %g %g %g %g %g %g %g %g %g %d %d %d %g %g" % (
                os.path.join(td, "%04d.rgba" % k), p["sq"], p["tilt"], p["bob"], p["lx"][0], p["lx"][1], p["ly"][0],
                p["ly"][1], p["spk"], p["eye"], p["mouth"], p["mood"], p["air"], p["gear"], p["yaw"], p.get("S", S)))
        subprocess.run([exe], input="\n".join(lines) + "\n", text=True, check=True)
        for k, (dst, p) in enumerate(jobs):
            d = open(os.path.join(td, "%04d.rgba" % k), "rb").read()
            w, h = struct.unpack("<ii", d[:8])
            im = Image.fromarray(np.frombuffer(d[8:], np.uint8).reshape(h, w, 4).copy(), "RGBA")
            if dst.endswith("portrait.png"):
                im.crop(im.getbbox()).save(dst)
                continue
            canvas = Image.new("RGBA", (CANVAS, CANVAS))
            sc = p.get("S", S)
            if p["gear"] < 0:  # the star: centred on the canvas
                canvas.alpha_composite(im, (CANVAS // 2 - w // 2, CANVAS // 2 - h // 2))
            else:
                ox, oy = GX - w // 2 + int(p["dx"]), GY - int(h * 0.6)  # feet sit at (w/2, 0.6h) in the picture
                if p["snap"]:  # rest the lowest point on the ground
                    bb = im.getchannel("A").point(lambda v: 255 if v > 40 else 0).getbbox()
                    if bb:
                        oy = GY - bb[3]
                canvas.alpha_composite(im, (int(ox), int(oy)))
            canvas.save(dst)
    print(len(jobs), "frames")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
