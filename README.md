# Comet Cove Kart Cup

[![make.fun bounty](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/888chunfeng168/best-kart-racer-game-20261222-1600-entry/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/888chunfeng168/best-kart-racer-game-20261222-1600-entry/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

![Comet Cove Kart Cup](screenshots/2-play.jpg)

Eight karts, three laps of a harbour circuit at dusk. Lantern Rise, the
Gullwing Drop, Palm Coast, the Hairpin of the Comet — every corner is
named, and the minimap is the real silhouette of the lap. Grab item
boxes, ride the teal boost pads, hold a drift through the hairpin and
release it for a boost, and cross the finish line first.

## How to play

| Input | Action |
| --- | --- |
| `W A S D` / arrow keys | accelerate, steer, brake |
| `Shift` / `Space` (hold, while steering) | drift — release to cash in a boost |
| `E` / tap ITEM | use the item in your slot |
| `P` / `Esc` | pause |
| `M` | sound on/off |
| `R` | reset kart to the racing line |
| Touch buttons | appear on touch devices |

Drift sparks tell you the charge: white, then amber, then cyan for the
full boost. Items are dealt by race position: leaders get Bubble Shields and Ink
Slicks to defend with, the back of the pack gets Comet Boosts and the
Aurora Star. Rivals use theirs too — watch for ink on the racing line
when you tail someone, and remember a shield eats one slick.

## Run it

Static files, no build step, no network requests:

```sh
node serve.ts          # serves game/ on http://localhost:8080
```

or open `game/index.html` through any static file server. The hand-in
program copies `game/` and `screenshots/` to the output directory and
writes the dossier:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## What's inside

- `game/src/track.js` — the circuit: segment-built road with hills,
  named corners, scenery placement, item rows, boost pads, minimap.
- `game/src/main.js` — simulation and rendering: pseudo-3D road
  projection, seven AI rivals with rubber-banding and item use, drift
  physics, particles, HUD, menu / countdown / pause / results screens.
  Every kart, palm, lantern and grandstand is drawn with canvas paths.
- `game/src/audio.js` — all sound synthesised with WebAudio: engine,
  drift screech, pickups, countdown, fanfare and a marimba race loop.
  No audio files.
- `vendor/makefun-game.ts` — the make.fun kit library, unchanged.

An original entry for the
[best kart racer game bounty](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
on make.fun. MIT licensed.
