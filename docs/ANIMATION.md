# How people move

Soldiers and civilians seen up close move by recorded human motion. The recordings are cut, cleaned and packed by
a tool in `tools/animation`, and the game loads the result, one file: `src/render/detail/people.motion.bin`
(29 clips, 167 KB). It is fetched the first time detailed people are shown. If that fails, or until it arrives,
people move the old way, worked out step by step in code.

- [Where the clips come from](#where-the-clips-come-from)
- [Adding clips from Mixamo](#adding-clips-from-mixamo)
- [The tool](#the-tool)
- [What is recorded and what is worked out](#what-is-recorded-and-what-is-worked-out)

## Where the clips come from

| Source | Licence | Checked |
|---|---|---|
| **CMU** Graphics Lab Motion Capture Database, mocap.cs.cmu.edu, in Bruce Hahne's 2010 BVH conversion, from [this mirror](https://github.com/una-dinosauria/cmu-mocap) | "This data is free for use in research and commercial projects worldwide." No restrictions, none added by the conversion. They ask for a credit, which is in the About panel. | in the conversion's `READMEFIRST.txt`; the CMU site itself couldn't be reached |
| **UAL**, Universal Animation Library (Standard) by Quaternius, from [this copy](https://github.com/J-Ponzo/gltf-universal-animation-library) | CC0 1.0 (public domain) | in the copy's `LICENSE` |

The tool downloads both from fixed versions, so the file can always be rebuilt as it is.

| Clip | Source and take | Used for |
|---|---|---|
| `walk` | CMU 35_01 | walking |
| `jog` | CMU 35_17 | jogging |
| `run` | CMU 16_46 | running |
| `sprint` | CMU 102_10 | sprinting |
| `lowwalk` | CMU 136_09 | walking bent low |
| `lowrun` | CMU 35_17, bent over by the tool | running bent low |
| `idle1`, `idle2` | CMU 139_02, CMU 111_28 | standing: shifting weight, looking about |
| `idle3` | UAL Idle_Loop | standing: breathing |
| `ready` | CMU 140_07 | standing, ready to move or shoot |
| `kneelDown`, `kneel`, `kneelUp` | UAL Fixing_Kneeling, three parts | going down on a knee, kneeling (also: planting a charge, repairs), getting up |
| `getDown` | CMU 77_17, played backwards | standing to lying |
| `prone` | CMU 77_16, legs stretched out by the tool | lying |
| `crawl` | CMU 133_01, hands-and-knees crawl flattened by the tool | crawling |
| `getUp` | CMU 140_01 | lying to standing |
| `go` | CMU 14_25, mirrored | hand signal: move up |
| `halt` | CMU 143_25 | hand signal: hold |
| `radio` | CMU 80_25 | talking on the radio |
| `throw` | CMU 113_24 | throwing |
| `duck` | CMU 139_09 | flinching |
| `fallBack1` | UAL Death01 | killed: buckles, falls back |
| `fallBack2` | CMU 90_18 | killed: thrown on the back |
| `fallFront1`, `fallFront2` | CMU 77_17, CMU 140_02, backwards and re-timed | killed: down on the face |
| `fallSide1`, `fallSide2` | CMU 140_03, CMU 140_04, backwards and re-timed | killed: down on the side |
| `dig` | CMU 80_05 | civilians at work |

## Adding clips from Mixamo

> **Before you start.** This repository is public. Mixamo's clips are free to use in a game, but the files
> themselves may not be passed on.
> - **Never commit a downloaded file.** `motion-src/` and every `.fbx` are in `.gitignore`; don't force them in.
> - **The packed file is a grey area.** Once a Mixamo clip is in `people.motion.bin`, anyone can take the movement
>   out of it again with this tool. Read Adobe's current terms before committing such a file here. The safe ways are
>   to make the repository private first, or to build the file on your own machine and publish the site from there.

1. Sign in at mixamo.com with your own Adobe account.
2. Pick any character and keep the same one for all clips. The game uses only the movement, not the character.
3. Find a clip for a movement you want to replace (table below) and download it with these settings:

   | Setting | Value |
   |---|---|
   | Format | FBX Binary (.fbx) |
   | Skin | **With Skin** (it holds the arms-out pose that everything is measured from) |
   | Frames per second | 30 |
   | Keyframe reduction | none |
   | In Place | **off** for everything that travels: `walk`, `jog`, `run`, `sprint`, `lowwalk`, `lowrun`, `crawl` |

4. Put the file into `motion-src/mixamo/`, named after the clip it replaces: `motion-src/mixamo/run.fbx`.
5. Run `node tools/animation/run.mjs build`. All clips without a file of yours stay exactly as they are; you don't
   need the original recordings.
6. Start the game, look at it, and run `npx vitest run tests/animation.test.ts`. It checks, among other things, that
   feet stay on the ground, loops close and gaits are in order from slow to fast.

To go back, take the file away and run `git checkout src/render/detail/people.motion.bin`.

Mixamo's library changes and couldn't be opened while this was written, so these are things to search for rather than
exact titles:

| Clip | Search for | Mind |
|---|---|---|
| `walk`, `jog`, `run`, `sprint` | rifle walk, rifle jog, rifle run, sprint | forwards, in a straight line; slower to faster in this order |
| `lowwalk`, `lowrun` | crouch walk, crouch run | |
| `idle1`, `idle2`, `idle3` | rifle idle, idle, looking around | three different ones; must be a loop |
| `ready` | rifle aiming idle | |
| `kneelDown`, `kneel`, `kneelUp` | stand to kneel, kneeling idle, kneel to stand | right knee on the ground |
| `getDown`, `prone`, `crawl`, `getUp` | stand to prone, prone idle, prone forward, prone to stand | on the belly |
| `go`, `halt`, `radio` | point forward, stop signal, talking on phone | with the **left** arm; the right stays on the rifle. If it's the right, see `mirror` below |
| `throw` | toss grenade | right arm |
| `duck` | flinch, hit reaction | only the trunk is used |
| `fallBack1/2`, `fallFront1/2`, `fallSide1/2` | death backward, death forward, death from the side | has to end lying still |
| `dig` | digging, working | must be a loop |

**Fine-tuning.** Put a `.json` file next to the clip, for example `motion-src/mixamo/radio.json`:

```json
{ "span": [0.5, 2.8], "mirror": true }
```

| Setting | Meaning |
|---|---|
| `span` | use only this part, in seconds |
| `cycle` | loops: look for one round of this length, in seconds, for example `[0.9, 1.4]`. Gaits are cut to one stride by themselves; use this if that picks badly |
| `mirror` | swap left and right |
| `rate` | playback speed: 1.2 is a fifth faster |
| `yaw`, `nod` | turn him to the left, tip his head down, in radians |
| `reverse` | play it backwards |
| `fall` | re-time it as a fall that takes this many seconds |

**Not tested with a real Mixamo file.** Nobody could sign in while this was built. The tests make an FBX file the same
way (its bone names, centimetres, arms out, joints with their own axes, a skin) and get the movement back exactly. If
a real one is refused, `node tools/animation/run.mjs list <file>` shows what the tool sees, and the bone names are in
`tools/animation/skeletons.ts`.

## The tool

```
node tools/animation/run.mjs build [clip...]   make the game's file, or only renew the clips named
node tools/animation/run.mjs fetch             download the open recordings into motion-src/ (about 20 MB)
node tools/animation/run.mjs list <file...>    what's in a .fbx, .bvh, .gltf or .glb
node tools/animation/run.mjs clips             every clip and where it comes from now
```

It needs nothing installed beyond the project itself. `motion-src/` is never committed. With `MOTION_SRC` and
`MOTION_OUT` you can point it at another raw folder and another file to write.

What it does with a clip, by the entry in `recipes.ts`:

1. `load.ts` reads the file, `skeletons.ts` finds the joints by name (Mixamo, CMU, and two others).
2. `retarget.ts` puts the movement on our 17-bone body, whose limbs have other lengths, measured from the arms-out pose.
3. `clean.ts` finds a loop and closes it, takes out jitter, pins the feet while they carry weight, and keeps lying bodies
   out of the ground.
4. `pack.ts` writes 51 numbers of 16 bits per frame.

## What is recorded and what is worked out

| Recorded | Worked out on top of it |
|---|---|
| legs, hips and spine for all gaits, standing, kneeling, lying, crawling and the changes between them | arms on a rifle: both hands locked to it; it points where the soldier aims |
| the left arm for signals and radio, the right arm and trunk for a throw, trunk and head for a flinch | recoil, breathing, reloading, leaning into the shot |
| all falls | feet on slopes, body along the slope when lying, small steps when turning on the spot |
| civilians: standing, walking, working | arms of someone carrying a load; the rifle dropping from a dead soldier's hand |

- **Gaits** are mixed by the real speed over the ground and moved on by the distance covered, so feet don't slide. A
  foot always comes down at the same point of every gait clip, which is why a clip must hold exactly one stride.
- **What to play** comes from the simulation, which knows nothing of all this: `units.posture`, `units.act` and
  `units.actTick`, speed, target, `lastShot`, `reload`. The renderer only reads it.
- **Far away or at low quality** people are simple figures. They kneel, lie down and crouch too, without any clips.
- **Cost.** Animating 120 people takes less time than the old way did (0.67 against 0.87 ms per frame, measured on one
  machine). People who are small on screen are updated every other frame.

The code: `motion.ts` (reading and mixing), `animator.ts` (what to play), `soldierRig.ts` (everything on top),
`fallen.ts` (falls), `moves.ts` (loading), all in `src/render/detail/`.
