# Battlegrounds (working title)

## Open it (Vinegar / Roblox Studio)
1. Open `Battlegrounds.rbxlx` in Studio (File > Open from File).
2. Press Play (F5). You spawn with no arms or legs, just floating gloves and shoes.
3. Walk with WASD, hold **Left Shift** to run, Space to jump. On mobile there's a Run button.

## What's where
- `ReplicatedStorage/Shared/FloatyRig` - removes arms, legs, hats and hair; adds square floating hands, chunky feet and rigged swoopy hair (R6 and R15). Colours and sizes at the top.
- `ServerScriptService/Server/Characters` - applies the rig to everyone on spawn.
- `StarterPlayer/StarterPlayerScripts/FloatyAnimator` - procedural idle / walk / run / jump / land animation, hand trails and dust puffs. Runs on every client so everyone sees it, no animation uploads needed.
- `StarterPlayer/StarterCharacterScripts/Animate` - replaces the default Roblox animations and handles sprinting + FOV kick.

Shift lock is turned off because Shift is the run key.

## Tweaking
- Hair colour, hand and foot sizes: top of `FloatyRig`. Hair spikes: the `TUFTS` table.
- Walk/run speeds: `WALK_SPEED` / `RUN_SPEED` in both `Animate` and `FloatyAnimator`.
- Stride length, swing size, lean: `footTarget`, `handTarget` and the body section in `FloatyAnimator`.

Source is a Rojo project (`default.project.json`) if you ever want to sync from files.

## Using your own hair
Put an **Accessory** named `FloatyHairAccessory` in **ReplicatedStorage** (for example a hair you made or imported, with a `Handle` and a `HairAttachment`). Every floaty fighter will wear it instead of the built-in hair, and it bounces and leans as you move.
