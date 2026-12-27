# Dino in Ikemen GO

Ikemen GO is installed in `~/Games/IkemenGO`. Dino is in `chars/dino` and is on the character select screen.

## Dino's moves

| Move | Buttons |
|---|---|
| Bonk (quick headbutt) | X |
| Big Headbutt (lunges forward) | Y (or Z) |
| Stub Kick | A |
| Drop Kick (knocks down) | B (or C) |
| Low Bonk / Sweep | hold Down + X / Down + A |
| Air Headbutt / Air Kick | X / A while jumping |
| **Star Throw** (spikes go gold, throws a star) | Down, Down-Forward, Forward + X |
| **Egg Roll** (rolls into them) | Down, Down-Back, Back + A |
| Run / hop back | Forward, Forward / Back, Back |
| Taunt | Start |

Combos: Bonk or Stub Kick into Big Headbutt, Drop Kick, Star Throw or Egg Roll.

## Playing friends online

Ikemen GO has no servers: one person hosts and the other joins. You both need the same game folder (send your friend the whole `IkemenGO` folder, Dino included).

1. Host: Main menu, **Network**, **Host Game**, then wait.
2. Friend: **Network**, **Join Game**, **New Address**, type a name for you and your IP address.

The friend can only reach you if port **7500** gets through to your PC. The easy ways:
- Same house/Wi-Fi: use your PC's local IP (like 192.168.x.x).
- Over the internet: forward port 7500 (TCP) on your router to your PC, then give your friend your public IP. Or use a tunnel like playit.gg (you already have `~/playit`): make a TCP tunnel to local port 7500 and give your friend the playit address. Or both install Radmin VPN / Hamachi and use that IP.

## Drawing your own moves later (optional)

Dino's frames are in `dino-fighter/dino_art`, one folder per move. To use your own drawings instead, replace a move's folder with your frames (or a video or GIF named after the move, like `light_punch.mp4`), then run:

```
cd ~/Games/IkemenGO/dino-fighter/tools
python3 fighter_import.py ../dino_art ../../chars/dino dino
```

Rules for drawings: square canvas (1080x1080 is perfect), character facing **right**, feet on a line about 10% up from the bottom (keep it in the same place every frame), 12 frames per second, plain background or transparent. Moves you don't draw get filled in from ones you did. Move names: idle, walk, walk_back, run, crouch, jump, fall, land, light_punch, heavy_punch, light_kick, heavy_kick, crouch_punch, crouch_kick, jump_punch, jump_kick, special, projectile, special2, hit, hit_air, ko, lie, get_up, guard, win, intro, taunt. Add a `portrait.png` for the select screen.

Dino's frames are rendered with Amazing Dino's own 3D model (`tools/fighter_frames.c` from the game, poses in `tools/dino_game_frames.py`).

`tools/fighter_frames.c` builds against Amazing Dino's source (`wiiu-amazing-dino/test/`, it includes `../src/game.c`): `gcc -O2 -o fighter_frames test/fighter_frames.c -lm`, then `python3 dino_game_frames.py ./fighter_frames ../dino_art`.
