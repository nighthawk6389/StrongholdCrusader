# Garrison Zero: Game Design & Technical Plan

> **Status:** v0.2. Core decisions are locked (see [§0.1](#01-decision-log)).
> Still open: the asset budget (see [§9](#9-open-questions)).
>
> **Name:** **Garrison Zero** (decided in M7; see [§2.1](#21-name-ip-and-originality)).

---

## 0. TL;DR

A **single-player** browser 3D real-time strategy game, playable on **desktop
and phones** and deployed on Vercel. It keeps the core loop of the classic
castle-sim RTS genre: grow a population, keep it happy, run production chains,
arm your troops and build a fortress, then break the enemy's fortress. The
setting is **present-day military**, with fictional factions and places. On
top of that core loop it adds three pillars:

1. **Faster pacing.** Matches target **about 20 minutes**.
2. **Day/night with real stealth.** An **8-minute cycle**. Light, noise and
   sensors decide what each side can see. Night slows the economy unless you
   run powered night shifts.
3. **Take direct control.** Possess a unit and fight it yourself in an
   **over-the-shoulder** third-person view while the rest of your army keeps
   following orders.

**Stack:** TypeScript, Vite, React (HUD only), Three.js (WebGL2), and a
fixed-tick, command-driven simulation in plain TypeScript with flow-field
pathfinding. It's a static site on Vercel with no backend.

### 0.1 Decision log

| # | Topic | Decision |
|---|---|---|
| 1 | Setting | **Present day.** Fictional factions, places and commanders. Generic gear names (no real brands). |
| 2 | Art style | **Stylized low-poly 3D.** Procedural code-built placeholders now. Final asset source still open (Q-A). |
| 3 | Unit control | **Direct control, over-the-shoulder camera, single-player.** |
| 4 | Multiplayer | **None.** Single-player vs AI only. No servers, relay or accounts. |
| 5 | Economy | **Faithful but trimmed.** About 10 resources, workers physically haul, trucks help. |
| 6 | Match length | **About 20 minutes.** |
| 7 | Air | **Drones only.** No helicopters or aircraft. |
| 8 | Day/night | **8-minute full cycle.** Night slows the economy unless buildings are powered with night shifts on. |
| 9 | Platform | **Desktop and phones.** Touch is a first-class input, not an afterthought. |
| 10 | Budget/assets | Open. Free vs paid examples are in §4.1. |
| 11 | Process | **Claude drives end to end.** Each milestone is pushed to the branch, and Vercel preview URLs are used for playtesting. |

---

## 1. What made the original great (the pillars to keep)

| Pillar | Why it mattered | Our version |
|---|---|---|
| **Popularity economy** | Peasants arrive or leave based on popularity (rations, food variety, taxes, ale, religion, "fear factor"). Every decision trades happiness against output. | **Morale** with modern drivers (§3.2) |
| **Physical logistics** | Workers walk goods to the stockpile and processors. Base layout matters, and raiding supply lines works. | Kept, plus **haul trucks** and **forward depots** |
| **Equip-to-recruit** | Troops need produced weapons plus gold plus a peasant. Your industry decides your army. | Kept as is. It is the strategic heart. |
| **Fortifications with height** | Walkable walls and towers give range and protection. Gates, moats, pitch ditches, killing pits. | Concrete walls, towers, checkpoints, AT ditches, minefields, fuel trenches |
| **Siege as a puzzle** | Rams, trebuchets, siege towers, ladders and tunnellers each solve a different problem. | Modern equivalents (§3.4) |
| **The Lord dies, you lose** | Assassinations and last stands | **Commander** unit and HQ |
| **AI personalities** | Memorable rivals with distinct castles and taunts | **Original** characters (§3.8) |
| **Desert / oasis maps** | Scarce fertile land creates map control | Scarce water and fertile land, plus oil fields |

---

## 2. Concept & setting

### 2.1 Name, IP and originality

- The game needs **its own name, characters, art, audio and maps**.
  "Stronghold" is a trademark of its publisher. We share genre mechanics only,
  never its name, AI lords, assets or maps.
- The repo can keep its name while private. Rename it before any public launch.
- **Decided: Garrison Zero.** (Other candidates were Bastion Protocol, Nightwall,
  Hold the Line: Night Ops, Fortline and Iron Perimeter.) Before launch, run a
  trademark and app-store search on the name.

### 2.2 Setting (decided: present day)

- Present-day hardware (assault rifles, MBTs, quadcopter drones, NVGs,
  thermal optics) with **generic names**.
- **Fictional region and factions**: rival commanders holding fortified
  enclaves around oases, aquifers and oil fields in a lawless desert
  borderland. No real countries, conflicts or insignia.
- Tone: tense but not gory (T-rated feel), with dry humour in AI commander
  taunts.

---

## 3. Core gameplay design

### 3.1 Match flow & pacing (target ≈20 min)

| Phase | Time | What happens |
|---|---|---|
| Opening | 0–4 min (day 1) | Expand the economy from a pre-built core, claim fertile and oil tiles, first walls |
| Build-up | 4–8 min (night 1 ≈ 4:30–7:30) | First raids. Scouting with drones. Night shifts or rest. |
| Mid-game | 8–14 min (day 2 → night 2) | Armies clash. First real siege attempts. Night stealth raids on power and supply. |
| Climax | 14–20 min (day 3) | Decisive siege, or the Commander is killed |

| Lever | Change vs. the classic formula |
|---|---|
| Start state | A pre-built core: HQ, depot, ration store, 2 housing blocks, 8 civilians and starting stock |
| Population inflow | Civilians arrive in groups of 2–4. The rate scales with morale. |
| Chains | At most 2 steps (ore → steel mill → **steel**; steel → small-arms factory → **rifles**) |
| Hauling | Larger loads. **Haul trucks** for remote producers. Forward depots. |
| Timings | Build and recruit times are about 30–40% of the classic ones. Single-player speed control from 0.5× to 3×. |
| Scale | Smaller maps (≈128×128 tiles for 1v1, up to 192×192 for 4 players). Population caps around 120 per side. |
| QoL | Build queues, rally points, control groups, auto-repair, **wall blueprints** (save and stamp designs), auto-buy missing inputs |

### 3.2 Economy

> **Implemented in M1** (numbers live in `src/sim/structures.ts` and `src/sim/economy.ts`):
> - **Morale:** changes by (sum of factors) / 20 per second.
>   - Rations: −8 / −3 / +2 / +5 / +8.
>   - Food variety: +2 per extra food type.
>   - Taxes: +5 bribe … −9 extortionate.
>   - Overcrowding: −4.
> - **Arrivals:** every 10 s at morale 50, speeding up to every 3 s at 100.
> - **Daytime throughput** with a store nearby (`tests/balance.test.ts`), per building:
>   - Lumber camp: ~10 timber/min.
>   - Quarry: ~8 concrete/min.
>   - Orchard: ~7 produce/min.
>   - Goat ranch: ~4 meat/min.
> - **Consumption:** 24 people on normal rations eat 12 food/min.

**Population & housing.** Civilians arrive at the **Arrivals Hub** (the
campfire analog). Housing blocks raise the cap. Idle civilians become workers
or recruits.

**Morale (0–100).** Above 50, people arrive. Below 50, they leave.

| Driver | Mechanic |
|---|---|
| Rations | None / Half / Normal / Extra / Double. Each step up uses more food and gives more morale. |
| Food variety | +morale per distinct food type in the ration store (bread, meat, produce) |
| Taxes | Bribe … Normal … Extortionate. Funds versus morale. |
| Coffee (ale/inn analog) | Coffee farm → roastery → **canteen** coverage |
| Civic (religion analog) | Community hall and broadcast station coverage |
| **Security posture vs perks** (fear-factor analog) | **Strict** (CCTV, curfews, checkpoints): +productivity, −morale, −troop effectiveness. **Perks** (parks, gyms, memorials): +morale, +troop effectiveness, −productivity. A −5…+5 dial. |
| Night shifts | Powered and lit buildings keep producing at night, at a morale cost |
| Events | Fire, power outage, disease (clinic), raids on housing |

**Resources (≈10):**

| Category | Resources | Chain |
|---|---|---|
| Materials | Timber, Concrete, Steel, Fuel, Components | Lumber camp. Quarry → cement plant. Ore mine → steel mill. Oil derrick → refinery. Salvage yard / market (components). |
| Food | Bread, Meat, Produce | Grain farm → mill → bakery. Ranch. Orchard. Fertile land only near water. |
| Morale goods | Coffee | Coffee farm → roastery → canteen |
| Energy | **Power** (a flow) + batteries | Diesel generator (burns fuel), **solar (daytime only)**, battery bank, substations |
| Currency | Funds | Taxes, market |
| Gear | Rifles, MGs, Launchers, Body armor, NV kits, Explosives | §3.4 |

**Building mapping (classic → ours):** Keep → Command HQ. Campfire → Arrivals
Hub. Hovel → Housing block. Stockpile/Granary → Supply depot / Ration store.
Woodcutter/Quarry/Iron mine/Pitch rig → Lumber camp / Quarry + cement plant /
Ore mine + steel mill / Oil derrick + refinery. Hops/Brewery/Inn → Coffee
farm / Roastery / Canteen. Chapel → Community hall. Apothecary → Clinic.
Weapon workshops → Small-arms factory, Ordnance plant, Armor works,
Electronics lab, Vehicle plant. Armoury/Barracks → Armory/Barracks. Mercenary
post → **PMC Contracts Office**. Siege tent → Motor pool. Dog cage → K9
kennel. New: power plant, solar field, battery bank, substation, radar,
sensor posts, floodlights.

### 3.3 Fortifications

Everything sits on a **tile grid** with **height levels**.

- **Walls:**
  - Sandbag line (low, no walkway).
  - Concrete wall (walkable top).
  - Thick concrete wall.
  - HESCO line.
  - **Stairs / access towers** to reach wall tops.
- **Towers:**
  - Watchtower.
  - Bunker.
  - **Fortified tower** with an HMG, mortar, AT launcher or AA gun emplacement.
- **Gates:** small and large checkpoint gates. They auto-lock when enemies
  are near.
- **Obstacles:**
  - AT ditch (moat analog). Engineers dig it and enemy engineers can fill it.
  - Tank traps.
  - Razor wire.
- **Traps:**
  - Minefields (killing-pit analog). Hidden until detected.
  - **Fuel trench** (pitch-ditch analog). Ignite it with incendiaries or
    flares.
  - Claymores.
- **Detection & light:**
  - Floodlights.
  - **Rotating searchlights**, which reveal anything in the beam.
  - Motion sensors, thermal cameras, CCTV.
  - Radar (detects drones).
  - K9 kennel.
- **Powered defenses:** auto-turrets and counter-drone guns. A blackout
  disables them.

### 3.4 Military roster

Every unit needs **civilian + gear + funds**.

**Infantry (Barracks)**

| Unit | Role | Classic analog | Strong vs | Weak vs |
|---|---|---|---|---|
| Militia | Cheap filler, digs/fills ditches | Spearman / slave | — | Everything |
| Rifleman | Backbone | Archer / maceman | Infantry | MGs, armor |
| Machine gunner | **Suppression** | Archer volleys | Massed infantry | Snipers, mortars |
| Marksman | Long range, high damage | Crossbowman | Wall defenders | Rushes |
| AT specialist | Anti-vehicle, anti-structure | — | Tanks, gates, bunkers | Infantry |
| Grenadier | Area denial, clears wall tops | Fire thrower | Entrenched troops | Range |
| Heavy assault | Armored breacher | Swordsman / pikeman | Close quarters, gates | AT, snipers |
| Combat engineer | Ladders/breach charges, ditches, mines, repair | Engineer + ladderman + tunneller | Obstacles | Combat |
| Medic | Heals infantry | — | — | — |

**Special Forces (SF Compound, capped at about 6)**

The analog of the original's wall-climbing, hidden assassins.

| Unit | Role |
|---|---|
| **SF operator** | NVG, suppressed weapons (no noise ping). **Ropes over walls** (`sim/ropes.ts`; others can use the rope, guards cut it). Plants C4 on gates, generators and turrets. Stealthed in the dark. |
| **Ghillie sniper** | Invisible when stationary and unlit. Thermal optic. |
| **EW specialist** | Jams sensors, radar, drones and turrets in a radius |
| **K9 handler** | Detects stealth units and mines |
| **Drone operator** | Recon quadcopter (directly flyable) or a one-shot loitering munition. Countered by EW, radar, counter-drone guns and AA. |

**Vehicles (Motor pool, need steel + fuel)**

| Vehicle | Classic analog |
|---|---|
| Haul truck | — (logistics) |
| Armored recon car | Horse archer |
| APC | — (carries a squad) |
| **Breaching vehicle** (wall ramp, mine plow, ditch filler) | Siege tower |
| Main battle tank | Battering ram + knight |
| Mortar carrier | Catapult |
| Towed howitzer (must deploy) | Trebuchet |
| Armored dozer / shield team | Mantlet |
| Counter-drone / AA vehicle | — |

**No helicopters or aircraft.** Drones are the only air units, and they are
fragile and counterable, so walls stay meaningful.

**Commander.** A strong hero unit. If the Commander dies, you lose. Abilities:
rally, a flare barrage, and one off-map strike per match.

**PMC Contracts Office.** Instant hires for funds (the mercenary analog).

### 3.5 Combat model

- **Line of sight** on the grid. Walls block it, and height grants range and
  vision bonuses.
- **Cover:** sandbags, walls and rubble reduce damage. Wall tops give strong
  cover.
- **Suppression:** sustained fire lowers accuracy and speed, and pinned
  infantry can't advance.
- **Projectiles:** small arms resolve as near-instant traces. Mortars and
  howitzers are ballistic with travel time and scatter. Fire spreads on
  flammable tiles.
- **Morale in combat:** the security-posture dial modifies troop
  effectiveness.

#### Fireteams and radio

Automatic: there is no building, cost or menu for it, and both sides use the
same code (`sim/tactics.ts`, `sim/cover.ts`, `sim/radio.ts`).

- **Fireteams:** soldiers ordered together form teams of about four with a
  leader and a lasting callsign; two teams form a squad, and a larger group has
  one team in overall command. The next in rank takes over a fallen leader's team.
- **Moving:** in the open, half a squad runs to the next cover while the other
  half kneels and watches, then they swap (at most about 1.4 times the plain
  walk). Inside the base they just walk. A second click on the same spot, or
  **Run**, skips the bounds.
- **Under fire:** get low, dash to cover within three tiles, shoot back, stagger
  reloads. A squad that is strong enough pins the enemy with one half and sends
  the other round the flank; one that is badly outmatched pulls back in bounds.
  A plain move always goes on; **Hold position** rules out all moves of their own.
- **Effects:** a kneeling or prone soldier, or one behind something solid, is a
  smaller target (not from up on a wall) and shoots straighter; getting up costs
  a moment.
- **Radio:** `radio` events carry who, what kind, where and about whom; the words
  are made in `game/radioText.ts`. Cooldowns, priorities and merging keep it to
  a message every few seconds even with 80 soldiers in a battle.
- **Orders for a whole team:** the `teamOrder` command (attack, hold, cover) works
  on a team id, also while the player leads that team in person.

#### Two views that need each other

- **Calls for help** (`game/radioLog.ts`, `openCalls`): a team in a fight or in
  trouble gets a **Take over** button. You become its leader and they carry on
  with what they were doing.
- **Orders on foot** (`game/squad.ts`): attack, hold and "on me" go out as
  `teamOrder` commands to whole fireteams; vehicles get the plain command.
- **Next in line:** when the soldier you control falls, you become the next
  leader of the fireteam, else the nearest of the squad. Never the Commander.

#### Names, ranks and veterans

`sim/service.ts`. Ranks give small bonuses: each one 4% steadier aim, 2.5% quicker
fire and 8% faster recovery. Of the fights of four against four that were decided
(240 per rank), a team of rank 1, 2 and 4 won about 58, 65 and 83 in 100.
`game/veterans.ts` carries up to six survivors to the next Trail stage, where
they replace the starting riflemen.

#### Missions

`sim/missions/`, one file each. A mission is a scripted controller inside the simulation, so
it saves and replays like any battle. It lays out the ground, runs through its
stages, and emits a `mission` event for each one that says who you are and which
view it's played in. Night missions stop the clock (`Sim.holdClock`). A stage
going wrong changes the battle but rarely ends it: lose the operators in
Blackout and the assault still goes in, with the lights on.

What makes each one its own is on the map rather than in the script.
`sim/devices.ts` holds everything a soldier can work on: alarm boxes, breakers,
junctions, drums, cages, tunnels, rigged rock, lamps and cables, trucks, guns
with nobody at them. The other side uses them as well: somebody who has found you
runs for the alarm, and somebody has to walk over to put the lights back on.
Two numbers change what everybody can sense: `sim.haze` (the share of normal
sight left in blown sand) and `awareness.din` (until when nobody can hear a shot).


### 3.6 Day/night & stealth

**Cycle: 8 minutes.** Day 4:30 → dusk 0:30 → night 2:30 → dawn 0:30. A 20-minute
match therefore sees about 2.5 cycles and two full nights. Per-match options:
cycle on/off, start time, eternal night.

**Visibility model.** Grid-based, and the same rules for player and AI (no
cheating).

- Each tile has a **light level**: the sun plus floodlights, searchlight cones,
  fires, flares, muzzle flashes and headlights.
- Each unit has **sight**: full range by day, about 35% in darkness unless it
  has **NVG** or **thermal**.
- Each unit has **signatures**: visual (lit or unlit, moving or still, camo),
  thermal and noise.
- **Detection** is the observer's capability against the target's signature,
  given the light level and range. Special forces are the exception: suspicion
  of them builds up only while they're inside somebody's field of view
  (`vision.ts`), and light sets how fast. Guards also notice whoever comes too
  close, from any side and in any light: running carries furthest, then
  walking, then standing still, and crouching roughly halves it.
- **Noise pings:** unsuppressed fire and explosions reveal the shooter on the
  enemy minimap for a few seconds.
- **Flares and illumination rounds** light an area for about 30 s.

**Night economy.** Workers rest at night, so production drops to about 30%.
Powered and lit buildings with **night shifts** on keep working at a morale
cost. Solar produces nothing at night.

**Emergent play:**
- Cut the substation, and lights, turrets and sensors die. SF go over the wall
  on a rope and open the gate for the tanks.
- Searchlights become sniper priority targets.
- Defenders answer with dogs, flares and thermals.

**Rendering:** the simulation's tile light grid becomes a low-resolution
**light texture** that drives terrain and unit shading and the fog of war.
Only a handful of real dynamic lights are used (searchlights, the nearest
fires, the possessed unit's flashlight), which keeps it cheap on phones.

### 3.7 Direct control (over-the-shoulder)

- Select an eligible unit and press **F** (desktop), or tap **Take control**
  (phone). The camera swoops to an over-the-shoulder view.
- **Eligible units:** riflemen, marksmen, SF operators, **wall gun /
  searchlight emplacements**, tanks, recon drones, and the Commander.
- **Desktop controls:** WASD + mouse (pointer lock), LMB fire, RMB aim/zoom,
  N for night vision, Esc or Tab to return.
- **Phone controls:** left virtual stick to move, drag on the right half to
  aim, on-screen fire, aim, NVG and exit buttons.
- **The rest of the army keeps executing orders.** The possessed unit's
  squad follows you.
- **Hits resolve in the simulation**: a raycast against simplified hitboxes,
  so aim matters (headshots crit). There are no hidden stat buffs.
- Single-player, so time can optionally slow to 50% while you're in control
  (a setting).

### 3.8 AI opponents (original personalities)

The AI is layered:
- **Strategic:** build-order templates plus utility scoring.
- **Base layout:** hand-authored **fortress blueprints** per personality.
- **Tactical:** waves, siege plans, night-timed raids.
- **Unit:** cover, retreat, focus fire.

Difficulty comes from reaction time, efficiency and template quality, never
vision cheats.

| Name | Style |
|---|---|
| **Old Sarge** | Balanced infantry, beginner-friendly |
| **The Quartermaster** | Economic turtle, triple walls, late tank push |
| **Jackal** | Early rushes and raids on farms |
| **Nightshade** | SF night raids, EW, kills your power |
| **The Engineer** | Minefields, fuel trenches, howitzers |
| **Duchess Varga** | Armor-heavy, relentless breaching |
| **The Broker** | Trader who buys PMC armies |
| **Warden** | Searchlight-and-turret fortress |

### 3.9 Game modes (single-player)

1. **Skirmish** vs 1–5 AI commanders (teams, map, start resources, day/night
   options).
2. **Siege scenarios:** attack or defend a pre-built base.
3. **Commander's Trail:** an escalating ladder of AI challenges.
4. **Free build** sandbox.
5. _(later)_ Map editor and blueprint import/export as files.

---

## 4. Art, audio & UX

- **Style:** stylized low-poly 3D with flat-shaded materials and a limited
  palette. It reads well at RTS zoom and in the over-the-shoulder view, and it
  is cheap on phones. Bloom on lights at night.
- **Art Phase 1 (done, no assets):** the environment carries the realism.
  - Ground: per-tile surfaces in a small data texture, blended and broken up in
    a shader with world-space noise; procedural sand ripples, rock strata and
    cracks, grass clumps, oil sheen, damp sand at oases. Smooth normals, plus
    open desert past the map edge.
  - Living ground: paths wear in where units walk, packed earth around
    buildings and walls, scorch marks that fade over minutes. Night light pools
    come from the same shader, blurred so they're round.
  - High quality only: ambient occlusion (GTAO), bloom, colour grade and
    vignette (settings toggle). Phones keep the plain path.
  - Particles: smoke, dust, fire, sparks and bouncing debris (instanced
    billboards with painted-in-code textures); burning wrecks, smoking damaged
    buildings, factory chimneys, vehicle dust trails, muzzle flashes.
- **Art Phase 2, the detailed world (built, on the working branch):** a realistic look in every view on high
  quality, still with no asset files (`src/render/detail/`, settings toggle, `?closeup=0` to compare).
  - Buildings, gatehouses, towers, walls, ditches, trenches, wire, vehicles, drones, trees, rocks, bushes, reeds
    and oases: all generated in web workers at start-up, each as a full and a light model picked by its size on
    screen. Ten-odd baked surfaces (concrete, plaster, wood, steel, rust, canvas…) with wear and dust.
  - People: sculpted from distance fields with a 17-bone rig (planted feet, aiming, recoil, reloading, carrying);
    gear per infantry type; workers in the colour of their job. One draw call per model: everyone's bones share a
    texture (`crowd.ts`). Small on screen, simple shaped figures take over.
  - Battles leave traces: soldiers crumple from the pose they were hit in, burnt-out wrecks, buildings that cave
    in and leave rubble, brass, muzzle flames, tracers that travel.
  - Direct control adds wall dressing, pebbles, dry grass, footprints and tyre tracks, a lower warmer sun, light
    haze and background blur.
  - Speed: only lights that matter are compiled into the shaders (`lights.ts`), sky light from a formula, light
    materials in the distance, nearest-first drawing, shadows fitted to the view, adaptive resolution
    (`governor.ts`, "Keep it smooth" setting).
  - **Loading never holds up the browser.** New shaders are built in the background and whatever needs one is
    left out until it's ready (`gate.ts`); a loading screen with a real progress bar stays up until the
    detailed world can be drawn, and never gives the graphics card more work before it has finished the last
    piece (`GameRenderer.load`). Shadows use their own tiny shaders (`shadowShaders.ts`), surface textures are
    drawn in two simple passes (`relief.ts`). Machines without a graphics card, or far too slow for it, get low
    quality by themselves, and so does the next start after one that never finished (`device.ts`).
- **Next art phases (open):** hand-made or bought assets (Q-A) only if the generated look isn't enough.
- **Camera:** a high-angle RTS camera with rotation and zoom.
- **Desktop input:**
  - Classic RTS: left-click or drag to select, right-click to order.
  - WASD/edge pan, wheel zoom, Q/E rotate, middle-drag rotate.
  - Control groups 1–9.
- **Phone input (landscape):**
  - One-finger drag pans.
  - Pinch zooms, two-finger twist rotates.
  - Tap selects or orders.
  - A **Select** toggle turns drag into box-select.
  - Double-tap selects all of a type.
  - Long-press opens a context menu.
  - A bottom sheet holds build menus.
  - Large hit targets.
- **Audio:** positional SFX, a dynamic music layer (calm day → tense night →
  combat), short commander taunts.

### 4.1 Asset options: free vs paid (decision Q-A)

**Free:**

| Source | What you'd get | License notes |
|---|---|---|
| **Procedural, code-built** (what M0 uses now) | Clean minimalist soldiers, vehicles and buildings generated in TypeScript. Perfectly consistent, tiny download, ideal for phones. | Ours |
| **Quaternius:** Toon Shooter Game Kit, Universal Animation Library | Rigged soldiers with ~17 animations, guns, props. A large CC0 animation library. Cartoonier look. | CC0 |
| **Kenney** (City, Car, Tower Defense, Survival kits; audio packs) | Buildings, vehicles, props, UI and SFX. Little dedicated 3D military. | CC0 (optional $19.95 All-in-1 bundle) |
| **KayKit / Poly Pizza** | Misc low-poly props | KayKit CC0. Poly Pizza varies per model (CC0 or CC-BY). |
| **Mixamo** | Hundreds of humanoid animations to retarget onto soldiers | Royalty-free in games. Don't redistribute the raw files. |
| **Sonniss GDC bundle**, Kenney audio | Many GBs of pro SFX (some weapons and vehicles) | Royalty-free; check each year's terms |

**Paid:**

| Source | What you'd get | Typical cost | License notes |
|---|---|---|---|
| **Synty POLYGON Military / War / Battle Royale** | A large, consistent low-poly modern-military set: soldiers, vehicles, bases, walls, props. The best match for our style. | Roughly $50–150 per pack, often discounted (check current price) | Commercial games allowed, per-seat. Editing is OK, reselling assets isn't. **Confirm the EULA permits browser games**, where files are downloadable. |
| CGTrader / itch.io low-poly military packs | Individual soldiers and tanks to fill gaps | $5–50 each | Varies per item |
| Paid SFX libraries (e.g. Sonniss military/vehicle) | Authentic weapons and vehicles | $30–150 | Royalty-free |
| Commissioned artist | Bespoke hero units and a unique identity | Hundreds to thousands | Work-for-hire |

**Important if we go paid:** paid asset files **must not be committed to a
public repo**, because that counts as redistribution. Keep the repo private,
or store paid assets privately and pull them in at build time.

**Recommendation:**
1. Keep **procedural placeholders through M2**. They're free, consistent and
   don't block anything.
2. Then pick one of two looks:
   - **Free path:** procedural buildings plus Quaternius CC0 soldiers and
     Mixamo/UAL animations.
   - **Small-budget path:** about $100–200 one-off for a Synty military pack,
     once its EULA is confirmed for web.

---

## 5. Technical architecture

### 5.1 Stack

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript | One language for everything |
| Build | **Vite** (static output) | Fast dev. Static deploy to Vercel. |
| UI | **React** (HUD/menus only) + a small store | Rich menus. The 3D loop stays outside React. |
| 3D | **Three.js `WebGLRenderer` (WebGL2)** | The most robust choice across phones and desktops today. WebGPU can come later as an optional quality tier. |
| Simulation | Plain TypeScript, **fixed 20 Hz tick**, command-driven, seeded PRNG, typed-array unit store | Testable without a browser. Replays and saves stay deterministic on the same device. |
| Pathfinding | Tile grid + **flow fields** (cached per destination) + separation steering | Many units moving together cheaply. Hierarchical sectors later. |
| Threading | The sim runs on the main thread behind a `SimHost` interface | Simplest start. It can move into a Web Worker if profiling on phones demands it. |
| Animation | Procedural now. **Vertex animation textures** for crowds once skinned assets land. | Phone performance |
| Persistence | IndexedDB saves and settings. Replays = seed + command log. | No backend |
| Hosting | **Vercel static** + PWA manifest (installable, fullscreen, landscape) | No servers needed |
| Tests | Vitest (sim), Playwright (smoke + screenshots) | — |

**Dropped because there's no multiplayer:** lockstep netcode, fixed-point
math, relay servers, accounts and the database. That removes a large
complexity and risk budget.

### 5.2 Data flow

```
 Input (mouse/keys/touch) ──► Commands ──► Sim (fixed 20 Hz tick)
                                              │  map, units, flow fields,
                                              │  economy, AI, light/vision
                                              ▼
 React HUD ◄── UI store ◄── snapshots ──► Three.js renderer (interpolates, 60 fps)
```

- All actions are **commands** (`move`, `place`, `directControl`, …). The same
  path drives the player, the AI, replays and tests.
- The renderer interpolates between ticks and never mutates sim state.

### 5.3 World

- A tile map (128² for the small maps and missions, 192² or 256² for the big ones) with tile types (sand, rock, fertile, water, oil).
- A smooth visual heightfield (dunes). On the small maps gameplay height comes from structure
  levels only; on the big ones (`map.relief`) the ground itself counts.
- Multi-layer nav: ground plus wall-tops linked by stairs, ladders and ramps
  (M2).

### 5.4 Performance budgets

| Device | Target |
|---|---|
| Mid-range laptop (integrated GPU) | 60 fps, ~600 units visible, high preset |
| Mid-range phone (≈3 years old) | 30–60 fps, ~300 units visible, low/medium preset (no shadows, lower resolution scale) |
| Sim tick | < 4 ms at 20 Hz with 600 units and 3 AIs on desktop. < 10 ms on phones. |
| Download | < 8 MB to first playable frame. Assets streamed. |

Techniques: instancing, merged static geometry, LOD, adaptive resolution
scale, quality auto-detect.

### 5.5 Repository layout

```
src/
  sim/        Pure TS simulation (no DOM/three): map, units, pathing, economy, AI, clock
  render/     Three.js scene, terrain, instanced units, lights, cameras (RTS + OTS)
  input/      Mouse/keyboard/touch → commands; virtual joystick
  ui/         React HUD and menus
  content/    Data definitions: units, buildings, chains, AI personalities, maps
  game/       Wires sim + render + input + UI; main loop
tests/        Vitest specs for sim
docs/
```

### 5.6 Engineering practices

- Sim unit tests, including **determinism tests** (same seed + commands ⇒
  same state hash).
- Debug overlays (`?debug=1`): flow fields, tile types, light grid, FPS, sim
  ms.
- Playwright screenshots at desktop and phone-landscape sizes for each
  milestone.
- Vercel Git integration gives every push a preview URL.

---

## 6. Roadmap

| # | Milestone | Playable result |
|---|---|---|
| **M0** | **Foundations + spikes** ✅ | A procedural desert map (dunes, oases, rock ridges, oil) and walled outposts. RTS camera with mouse and touch. Select squads and move them with flow-field pathing and formations. Live 8-minute day/night with floodlights and lit windows. Basic auto-engage combat. Over-the-shoulder take-control with a phone joystick. |
| **M1** | **Economy slice** ✅ | Arrivals hub, housing, depots and ration stores. Lumber camps fell depletable trees. Quarries must touch rock, orchards need fertile ground, plus goat ranches. Civilians physically haul goods to the nearest store. Rations, food variety and taxes drive morale, which drives arrivals and departures. Night slows work to ~35%. Build menu and placement ghost (mouse + touch confirm), building panel (status, pause, demolish), morale panel. |
| **M2** | **Fortifications & combat** ✅ | Wall lines (drag), watchtowers, gatehouses (only your troops pass, rotatable), stairs. Two-layer navigation (ground + wall tops) with a height range bonus and 50% cover. Scrap yard → steel → arms factory (selectable recipes) → armory → barracks recruiting (civilian + weapon + funds). Riflemen, machine gunners (suppression), marksmen, combat engineers (breach charges). Attack orders, building damage and destruction. "Hold the Line": 6 waves with breach-and-raid AI, victory/defeat, start menu. |
| **M3** | **Skirmish AI v1** ✅ | 1v1 on a mirrored map against **Old Sarge**: a personality-driven build order with automatic rebuilding and resource-aware placement. He builds a blueprint fortress (front wall first, then the full ring with towers, gatehouses and stairs). He manages morale (food capacity, moderate taxes) and trades surplus at a new **Trade Post**. He picks weapons to match his army mix, recruits, garrisons the front wall, defends his base and launches growing assaults with engineers. He sends radio taunts. Easy/Normal/Hard. Against a passive player Normal wins in ~12 min; Hard in ~10. |
| **M4** | **Night & stealth** ✅ | Per-team detection with the same rules for the AI. By day lookouts see the whole map. At night sight shrinks unless the target is lit, or the observer has night vision. Unseen enemies are hidden and can't be targeted. A sim light grid (floodlight cones you aim, sweeping searchlights, HQ lamps, burning buildings, $15 flares) drives smooth light pools on the ground. A power grid: the HQ plus staffed generators feed lights and sensors, oldest first, shown in a power gauge. Motion sensors catch movers; K9 kennels catch everyone. Unsilenced fire gives the shooter away for 3 s. Night shifts keep work at full speed for a morale cost. SF operators need a night-ops kit from the arms factory: night vision, stealth (harder still to spot when still), silenced rifles, wall climbing and a fast demolition charge. Night-vision optics when you take control of one. Old Sarge builds a night kit (floodlights, a searchlight, a sensor) and fires flares at intruders, and Hold the Line's night waves bring operators. |
| **M5** | **Direct control, full** ✅ | Aimed fire is a 3D ray from the camera through the crosshair, against body and head hitboxes. Head hits ×2 (×3 through a scope). Walls, rocks and buildings stop rounds by height, so parapets cover bodies but not heads. Magazines and reloads, aim bloom, and a moving penalty. Charges planted by hand; operators throw a rope over a wall and climb it hand over hand; anyone takes stairs both ways. The rest of the selection follows as a squad. **Gun Tower**: a crewed HMG that fires on its own and can be aimed by hand. Searchlights can be swept by hand. **Drone Bay**: recon drones (thermal, fly over walls) and strike drones (dive and explode) on batteries that recharge at the bay. HUD: hit, headshot and kill markers, damage direction, ammo, reload, battery, scope, optional slow motion; phone buttons for every action. Old Sarge builds gun towers and a drone bay and sends strike drones during assaults. |
| **M6a** | **Siege depth** ✅ | Fuel from oil derricks. A Motor Pool builds armored cars, battle tanks and howitzers (crewed by idle civilians). Armor vs armor-piercing damage, splash, and siege guns that knock down walls. Howitzers deploy and lob shells with flight time and scatter. AT specialists. Ground-only flow fields for vehicles. Line-placed minefields (hidden until engineers or dogs find them; engineers defuse them), anti-tank ditches (block everyone, shots pass, engineers fill them), fuel trenches (lit by command, flares or blasts; spread and burn), razor wire (slows infantry, flattened by vehicles). Tank and howitzer direct control. Old Sarge fields armor; Hold the Line's late waves bring a car, tanks and a howitzer. |
| — | **Playtest round 1** ✅ | Crowds no longer jam (formation slots never collide; stalled units near their goal settle; head-on walkers slide past). Mixed selections split by type. Normal and Hard think faster and attack earlier and harder. Recon drones see through stealth; strike drones hit harder and need no breach kit. Gun towers weaker and pricier; heavy weapons do +75% to them. Darker unlit nights. Flares limited to 3 (+1 a minute). Building upgrades (levels; watchtower → gun tower). Generator workers now stay at their post. |
| **M6b** | **Variety** ✅ | Four new AI commanders on a data-driven personality system (tempo, armor wants, build order, upgrade priorities): **Jackal** (farm raids, cars, early attacks), **The Engineer** (wire, mines, ditches and fuel trenches outside the walls, lit under the enemy; howitzers and a Breacher), **The Broker** (taxes, trading, PMC hires), **Warden** (gun towers on every wall, searchlights, big garrison, late tank assaults). Four mirrored skirmish maps (Oasis Basin, Dune Sea, Rocky Pass, Oil Fields) with tinted terrain. Commander's Trail: six stages, progress in localStorage, "Next stage" on victory. Contracts Office (instant PMC teams for cash, one a minute). Breacher vehicle: mine plow, fast ditch filling, assault ramps that let infantry over walls. Skirmish setup menu (opponent, map, difficulty); saves remember the match. Fixes: the AI no longer builds against doorways; workers who can't reach a store try another. |
| — | **Playtest round 2** ✅ | Howitzer range cut to 30 (a little beyond gun towers); new **Mortar Pit** with counter-battery radar (fires back at any gun that shelled within reach, seen or not). Map variety: random layout every skirmish, two new maps (Ruined Town with cover-giving, salvageable ruins; Salt Flats with resources on the edges), guaranteed outcrops and a connectivity guarantee. No build radius for farms, work sites and stores. A crafty, bolder AI: scouting and intel-based army estimates, flank attacks on the weakest side with a feint at the gate, opportunistic attacks when it clearly outnumbers you, reinforcing winning assaults and pulling back broken ones, night sabotage by special forces (generators, gun towers), hunting an exposed Commander (strike drones too), mortar pits when shelled, extra producers for idle hands, and a rations/taxes planner that maximizes income within morale targets. Hard attacks earlier and more often. |
| **M7a** | **Sound, settings, offline** ✅ | Procedural WebAudio (no files): per-weapon gunfire, explosions, shell whistles, mortars, build, fire, radio, alerts; stereo + distance falloff from the camera; voice cap; adaptive music (day/night pad, combat pulse, plucks). Settings screen (volumes, quality, camera speeds, edge pan, look sensitivity/invert, help card) saved in localStorage. Service worker (network-first pages, cache-first hashed assets, offline play), PNG + maskable icons, manifest polish. |
| **M7b** | **Onboarding & rivals** ✅ | Guided 14-step tutorial mode (own scenario with a quiet walled outpost; steps complete from game state; skip; completion remembered). Nightshade (night-only main attacks, operators first, two sabotage raids a night), Duchess Varga (early motor pool, tanks/cars/Breachers), The Quartermaster (second ring of walls, big economy, late push). Trail grows to 8 stages. Small-phone tuning (tutorial card placement, building panels below the top bars, 4-column recruit grid). Combat fix: units give up on targets their shots can't reach (wall corners) instead of firing forever. |
| **Art P1** | **Environment & atmosphere** ✅ | Shader-blended terrain with procedural detail (no tile grid), open desert beyond the map, worn paths and building aprons, scorch marks, smoother night light pools, varied boulders with strata, animated oasis water. High quality: GTAO, bloom, colour grade, vignette (toggle in Settings). Particle system for smoke, dust, fire, sparks and debris. |
| **Art P2** | **Detailed world** ✅ | High quality: generated detailed models for every building, defence, vehicle, tree, rock and oasis, sculpted animated people in every view, fallen soldiers, wrecks and rubble, travelling tracers, finer fitted shadows. Faster than Art P1 in the normal view: managed lights, formula sky light, distance materials, one draw call per crowd model, adaptive resolution. |
| **M8a** | **Commander's toolkit & smarter sieges** ✅ | Minimap (terrain, buildings, seen units, camera view, alert pings; click/drag/tap to look). "Under attack" alerts with sound, per-area throttling and Tab / ⚠ to jump there. Rally points (barracks, motor pool, contracts office). Attack-move, patrol and hold fire. Control groups on phones (1–4 under the map). AI sieges: weak-point breach planner (cover, traps, wall damage, depth, seen defenders, past failures; path length a minor factor), wide flanking march out of tower range, feint at the front gate, focused breach then storm, two prongs on Hard. |
| **M7c** | **Launch** ✅ | Name (Garrison Zero), emblem and wordmark, regenerated app icons, loading splash, link-preview image and social meta. Sky dome (gradient, sun, moon, stars) and lamp halos at night; softer flashlight. Release hardening: crash screen, About (version, build id, privacy, credits, reset progress), vendor chunks for caching, 3× faster flow-field builds and no path invalidation for mines, wire and trenches. Release checklist in docs/RELEASE.md. |

---

## 7. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Scope | Vertical slices, data-driven content, strict milestone gates |
| **Phone performance** | Low-poly + instancing, a light texture instead of many lights, adaptive resolution, quality presets. Test phone viewports every milestone. |
| **RTS on a touchscreen** | Dedicated touch scheme (§4), larger hit targets, a select-mode toggle, smart double-tap, and generous auto-behaviours (auto-repair, auto-buy) |
| Over-the-shoulder exposes a low-fidelity sim | Higher-detail interpolation and animation for the possessed unit, plus a limited eligible list |
| Art inconsistency | One style family, procedural placeholders until the asset decision |
| IP / trademark | Original name, characters, art, audio and maps |
| Sensitive themes | Fictional factions and places, no gore |

---

## 8. Next steps

1. ~~**M0**: scaffold, map, camera, selection and movement, day/night,
   the take-control spike.~~ Done.
2. ~~**M1** economy slice.~~ Done.
3. **You:** import the repo into Vercel (Add New → Project → pick the repo →
   Framework "Vite" is auto-detected). From then on, every push gets a preview
   URL.
4. ~~**M2** fortifications & combat.~~ Done.
5. ~~**M3** skirmish AI.~~ Done.
6. ~~**M4** night & stealth.~~ Done.
7. ~~**M5** full direct control.~~ Done.
8. ~~**M6a** siege depth.~~ Done.
9. ~~**M6b** variety.~~ Done.
10. ~~**M7a** sound, settings, offline.~~ Done.
11. ~~**M7b** onboarding and rivals.~~ Done.
12. ~~**M7c** launch build.~~ Done. Remaining steps need account access (see docs/RELEASE.md): name
    check, repository rename, Vercel project and domain, a live smoke test.
13. ~~**Art Phase 1** (environment and atmosphere).~~ Done. Phase 2 waits on the asset decision (Q-A).
14. ~~**M8a** commander's toolkit (minimap, alerts, rally points, attack-move/patrol/hold fire, phone groups) and
    smarter AI sieges.~~ Done.
15. ~~**Fireteams, recorded movement, names and ranks, leading on foot, missions.**~~ Done. Recorded movement:
    see [ANIMATION.md](ANIMATION.md).
16. ~~**Enemies that notice, react and search; stealth by line of sight; ropes; guns with their own rate, recoil and
    sound; things on the map to use; four more missions.**~~ Done.
17. ~~**Quiet work without a gun** (takedowns, moving bodies, stones), **guards as sharp as the difficulty**, **mission
    checkpoints** and **full briefings with a map**; a round fired under direct control does what it does otherwise.~~
    Done.
18. ~~**Campaign: Seven Days East**~~ Done. The seven missions in story order (relief, convoy, homecoming, storm,
    blackout, longshot, turncoat). Rules and storage in `src/game/campaign.ts`, words in `src/game/story.ts`, screens in
    `src/ui/CampaignScreen.tsx`. A mission gets its named soldiers, gear and earlier wins as `CampaignOrders`
    (`src/sim/missions/orders.ts`); without them it is the single mission it always was.
19. ~~**Guards with more life**~~ Done (`src/sim/habits.ts`). Sentries with nothing to do smoke, talk in pairs and, at
    night, nod off; every 110 s or so a whistle sends those on the ground to each other's posts. Meanwhile their eyes,
    reach and ears are dulled (`DULLED`), and a sleeper can be taken from any side. `slack` in `WITS` sets how much of it
    there is per difficulty. Whoever mans a gun or a lookout (`Post.strict`) does none of it, and any alarm ends it.
    It runs off the clock and unit numbers, not `sim.rng`, so it never changes how a battle's dice fall.
20. ~~**The first ten minutes**~~ Done. A main menu with the game itself on film behind it and one button for what comes
    next (`src/ui/MainMenu.tsx`, `menuPages.ts`, `MenuBackdrop.tsx`); a short card before each battle, a field manual and
    tips that come once, when they help (`src/ui/Guide.tsx`, `src/game/tips.ts`), in place of a page of text; training
    that puts you in a soldier in the first minute. One set of drawn icons instead of emoji (`src/ui/icons.tsx`), two
    typefaces, and panels that hang off the measured height of the top bar (`--under`), so they no longer cover each
    other on any screen. Civilians differ in clothes, hats, skin and build (`src/render/looks.ts`) and spend their free
    time all over the base, some in pairs, instead of in a heap by the hub.
21. ~~**Recorded sound and music**~~ Done (`src/audio/`, `src/game/soundscape.ts`). Real recordings, all public domain (FSD50K's CC0 clips), cut and mixed by
    `tools/sound/cut.py`: every gun near and far, blasts, mortars, collapsing walls, glass, reloads, empty cases on hard
    ground, footsteps on sand and decks (each boot as it lands, softer when you go slowly), engines that pull and tick
    over, generators, burning fuel, wind, crickets, and guard dogs that bark at whoever they smell. Orchestral music by
    Scott Buckley (CC BY 4.0) for the menu, day, night and missions, with pauses, and two pieces that take over while there's
    a fight. Everything loads after the game is on screen; the old generated sounds remain as stand-ins.
    Next on the way to a studio look: a playtest with strangers, an artist for the key pieces.
22. ~~**Big maps**~~ Done. Seven kinds of country at 192² or 256² tiles, laid out from a seed: `src/sim/country.ts` has the
    recipes, `src/sim/land.ts` the tools (hills, mesas, rivers, roads, houses with steps, walls, trenches, things to hide
    behind). They set `map.relief`, which turns on the ground rules: `clearLine` for sight and shots (terrain, `map.top`
    for whatever stands on a tile, roofs through `deck`/`deckH`/`stairs`), long grass (`map.brush`, `BRUSH_SIGHT`), and
    reach, plunging fire and pace from height, roads and grass. Small maps, missions and older saves don't set it and play
    exactly as before. Saves keep the seed, not the ground. Drawing: `props.ts` and `detail/scenery.ts` (models), `brush.ts`,
    `sight.ts` (what your side can see, as a texture every material reads), rivers in `terrain.ts` and `detail/oasis.ts`.
    The menu lays the chosen map out in a worker (`mapPreview.ts`, `MapPicker.tsx`). The campaign and the missions stay on
    their own hand-made ground, apart from the first of the next item.
23. **Missions on real ground**, one at a time. Done: **The Long Shot** (`src/sim/missions/longshotGround.ts`, laid by hand
    with the tools in `land.ts` and `field`/`home`/`scatter` from `country.ts`). A script's `map()` may now return a finished
    `GameMap` instead of a recipe. Also for all missions: chance (`MatchOptions.luck`, kept in the save) decides anew each
    time one is started. Before, the seed was fixed, so the colonel was always the same man and the captured officer always
    in the same camp. `sim.vision.glass` lets a marksman make people out on lit ground as far as the rifle reaches; a shot
    under cover of the guns no longer gives the shooter away; officers wear caps. Next, if this one is liked: Blackout,
    Eye of the Storm and Turncoat Guns gain most from it, then Homecoming, Dead Man's Road and Hold for Relief.
24. **Each campaign chapter a siege**, one at a time, for the user to judge before the rest follow. Done: chapter one, in
    two missions on one piece of ground (`src/sim/missions/fortGround.ts`, `fort.ts`; `info.chapter` keeps them out of the
    list of single missions). `eve` is the night inside the fort; `fort` sets `battle`, which makes it a normal battle
    against an `AiCommander` that happens to have a script beside it (`sim.scripted` is false: the rules of a battle apply).
    What the night did travels as campaign edges (`dark`, `charge`, `burnt`) and `CampaignOrders.night` (guards taken
    down, alarm). A lost night still leads to the siege. Campaigns saved before this move along by a day (`v: 2`).
25. **One castle for the whole campaign** (now **Nine Days East**), so that what you build matters later. `src/sim/castle.ts`
    writes a castle down (`recordCastle`: everything both sides built, with level and damage, stores, civilians, soldiers
    who aren't in the squad), puts it back (`rebuildCastle`) and lets a day go by (`restCastle`: damage is mended, people
    work, what's gone stays gone). `settleDay` keeps it in the campaign after `fort`, `hold` and `vigil`; `ordersFor` hands
    it to `hold` and `vigil`. `src/game/castleReport.ts` says what it means, with a plan, on the campaign screen. Without a
    recorded castle (campaigns saved before `v: 3`) there is a plain camp. Two new missions on the same ground: `hold`, the
    day after the siege, and `vigil`, a night some days later. They set `siege`: a battle's rules, but the attackers are led
    by the mission (`besiege.ts`): each group looks for the weakest way in when it sets out (`weakness`, `planBreaches`),
    softens gun towers with howitzers if it has any, breaches, takes the fort building by building and stays in it. How many
    come goes by how many soldiers you have, never by your walls. `camp.ts` moves you in and shows where they would get
    in. In every battle, soldiers looking for a way through a wall now take a hole next to it (`flowfield.ts`).
    If this is liked: the missions in between draw on the castle's stores, and the finale is fought at your own castle.
26. **The campaign begins with building** (`src/sim/missions/founding.ts`, key `founding`, "Breaking Ground"): the day
    before the night in the fort. An HQ, a few crates and nine people; the card always says which link of the chain is
    missing (timber, food, scrap, arms factory set to night-ops kits, armory, barracks). Two operators trained there have
    to lie in one of three hiding places (`SPOTS` in `fortGround.ts`) before the night is too far gone. Three small raids
    come at set hours, or sooner once the operators are in place; when all are seen off the day can be ended early. Hiding
    places are real (`MissionScript.hides`, `HIDE_R` in `vision.ts`): nobody notices whoever keeps still in one. What comes of
    it: `CampaignOrders.spot` is where `eve` starts and ends; those you trained join the squad, which starts without any
    operators; the camp is written down (`recordCastle(..., own)`) and `fort` is fought from it, with a few truckloads on top
    so that a poor one can still win. Bonus goals: `early`, `unseen` (both on `eve`), `volunteers` (on `fort`). Campaigns are
    `v: 4` now; older ones carry on where they were. Found on the way: buildings put close together could shut in each
    other's doors, so that recruits never got to the barracks. Doors now move to a side people can reach, and nothing can be
    put where it would shut another building in (`economy.ts`: `pocket`, `open`, `shutsIn`). And somebody trained the moment
    an attacker fell could take that attacker's place in the mission's lists (`Mission.onSpawn`).
    **The "Best" look (showcase, `src/render/rich/`):** a third quality setting for strong computers, `?quality=best`; auto
    never picks it, and Low and High draw exactly as before (`RICH.on` switches shaders). Light from every lamp, window and
    fire is baked into a map over the ground together with how open each spot is to the sky (`lampField.ts`), and lights
    ground, buildings and people alike. Five hours of the day have their own colours (`palette.ts`), with a sky, distant
    hills and haze that sunlight and lamplight show up in (`sky.ts`, `air.ts`). Roads, wheel marks and worn paths are drawn
    on the ground (`ruts.ts`), and camps fill with crates, drums, cables, banners and fires (`clutter.ts`), laid out clear
    of doors. All of it is drawing only: the sim does not know about it. In software rendering it costs about 1.8 times as
    much per frame as High; not yet measured on a real graphics card. Still open: nights are brighter to look at than
    guards find them, and roofs and rocks are plain from above at sunset.

27. **After the user played it** (spots, siege, convoy, Homecoming, story). *Places to be:* whatever a mission wants people
    to stand in is a `Spot` (`common.ts`, `Mission.check`), and the same object draws the ring, sign and ticks
    (`render/spots.ts`) and decides whether it counts. *Quick bang:* in `eve` the stores go up as soon as both are back.
    *Siege:* the trucks only top up what you kept (`TRUCKS`), and `readiness()` in `fort.ts` turns what you've saved
    (`means`: money, steel, fuel, weapons, vehicles) into rocket soldiers, riflemen, mines and up to three tanks. They are
    `AiCommander.homeGuard`: they defend the fort and never join an attack. Before, an all-in rush from a rich camp won 18
    of 18 played by script; now 1 of 18, and a modest camp meets the same fort as ever. In `hold` and `vigil` attacks
    bring rockets for your tanks (`rockets`), and savings count towards the size of the crowd. *Convoy:* trucks never halt
    when hit; each breaks down for good at 40% (the command truck at 65%, and then it's `Combat.spared`), its men get out,
    and the nearest armor stays with it. Standing next to the command truck with nobody guarding it is enough to take it.
    By script on Normal, any ambush beside the road usually wins and an empty road always loses; Hard takes real
    preparation. *Homecoming:* the team starts in groves of its own (`TREES`), about 30 tiles from the camp. *Story:* the
    header of `src/game/story.ts` holds what every text leans on (Port Merrin, Major Quill, Colonel Haldric, Old Sarge,
    Captain Vale, the food running out); briefings, radio lines and rewards were rewritten to match.
28. **Start again at any time, and a fair Eye of the Storm.** `src/ui/StartAgain.tsx` (round arrow in the top bar, or
    Backspace): from the checkpoint, from the beginning, or in the campaign back to the squad. *Eye of the Storm*: a
    scripted player who followed the old briefing lost every time on every difficulty, so the mission was rebuilt around
    one plan that works: over to a drain in the wind, up a lane behind the houses, breaker, charge, back out through the
    drain before it blows, away in the storm. (That first version was far too easy inside; see 29.) `sim.devices.slow` gives a structure a slow fuse: a charge on it burns instead of going off at once, and always
    finishes it. In such a mission a charge can't be wasted on a wall or a shed. Followers no longer rope over a wall
    you only walk along (`follow()` in `sim.ts`). Saves of this mission from before start over (`REWRITTEN`).
29. **Somebody to avoid.** *Eye of the Storm*: one man walks the lane inside on a steady round (`habits.steady`), stops at
    the far end, comes to look at the breaker (always from there, so there's time to leave), and is looked for if he
    goes missing. Sheds with room behind them to wait, a gap the yard can look through, an alley beside the radar. The
    other two operators wait at the hatch by themselves. Measured by script: somebody who goes when he has just turned
    the corner wins about 9 of 10 on Easy, 3 of 4 on Normal, 2 of 5 on Hard; somebody who walks from marker to marker
    never does.
30. **Shooting everybody in the dark is a bad plan.** `Awareness.tally`: a man shot without a sound counts if somebody saw
    him drop or was on his guard nearby (a volley counts once). From the second (third on Easy) they work out roughly
    where it comes from, closer with every man, alarm those around, put a flare up over it and never quite calm down
    again (`shaken`); from the third nobody goes out to look, they stay behind something. A lone man nobody is looking at
    is still free. True for every mission. *Blackout*: no Commander standing about to be shot (the story has him gone
    already), the HQ has to come down; the siren brings help from outside in the first half too (55/40/28 s); once it's
    dark they flare whoever they can make out; one or two riflemen more on the north wall. The pairs north of the wall and
    in the yard walk a little differently, so that watching them pays. Measured by script on Normal: a patient sneaker
    always gets in unseen, a careless one about 1 in 4; somebody who shoots from the wall after the lights are out gets
    five to seven and loses both operators (used to end the mission in seconds); the assault by one plain order loses
    about 10 of 29.
31. **Houses you can go into, and two missions in them.** `Land.hall` builds a house from a small plan (rooms, doors,
    windows, steps); floor and roof are the two layers people walk on already. `src/sim/rooms.ts` has the rules: lining
    up at a door, flashbangs (everybody near is dazed, those who threw it hardly), which rooms have been looked at, and
    where people stand afterwards: windows with a view of the street or the roof's edge, taken over when somebody falls.
    Told to attack from in there, they look for a window or an edge they can hit the target from (`vantage`) before they
    leave; without that, a player who told the rockets to go for the tank lost every time. Nothing on wheels drives into
    a house. *House to House* (`quarter`): their operators, in pairs, slip from house to house towards the fort; five
    minutes, then they all run for it. By script: doing nothing or standing in a line loses on Normal and Hard; going
    where they were seen wins 6 of 6 on Easy and Normal, 5 of 6 on Hard. *Long Street* (`market`): twenty people hidden
    in the houses, a column with a tank in it, two charges to shut the street, then out on foot with the district after
    you. The tank clears the wreckage if it's left alone (34/27/27 s). By script (8 battles each): doing nothing loses
    always; any sound ambush wins on Easy and Normal, with 2 to 19 lost; on Hard about half with the rockets on the tank,
    none with them in the wrong place. Both stand alone for now, outside the campaign. The names of the houses are on the
    briefing map and over the houses. Enter presses the button on the card (after calls for help, unless it can't wait).
32. **Special forces that behave like it, bigger houses, grenades.** Asked for: homes that feel real, an enemy that hides,
    ambushes and moves quietly, and no more "send everyone to clear a house and move on".
    *Houses*: ten plans (`missions/townHouses.ts`) of 11 to 19 tiles a side with 4 to 11 rooms, furniture, courtyards, two
    or more ways out; both towns laid out anew. *Hearing* (`ears.ts`, only on maps with houses): steps at 3/7/11.5 tiles
    (low, walking, running), half that for a listener on the move, less through a wall. *Search* (`search.ts`): up to four
    people line up at every door, listen, go in a corner each and look into what they haven't seen; about half a minute
    to a minute a house, and it only finds what somebody lays eyes on. *Grenades* (`grenades.ts`): real arcs and bounces,
    2.5 s, kill within about 2 tiles and hurt within 3.6, walls stop them; whoever sees one runs. On foot the path is drawn
    while the key is held. *The enemy* (`missions/shadows.ts`, `quarter.ts`): pairs know only what they've seen or heard.
    They lie in wait where the player is likely to come next, inside or outside, never at a window; follow teams and hit
    them from behind; open up on the same man together, throw a grenade where people bunch up and one behind them when they
    leave; are somewhere else a few seconds later; and work east out of sight. One pair has a marksman. If you wait outside
    the town, they wait for the dark and then rush from every side at once.
    By script (8 battles each, Easy/Normal/Hard): each team going house by house wins 7/3/2, holding a line outside 8/5/4,
    a careful player who listens and covers 7/4/4, most wins on Normal with 2 to 8 of 10 soldiers lost. *Long Street*: a
    sound ambush with grenades wins 8/8/5; rockets in the wrong place 8/4/2; doing nothing never.
    *Operators* have bodies of their own (`render/detail/operatorModel.ts`): slim plate carriers, headsets, raised night
    vision that comes down at dusk, short suppressed carbines, three looks a side by soldier; green and tan for ours,
    charcoal and deep red for theirs. Fewer triangles than before.
33. **House to House: a town to fight for.** Asked for: an enemy that stands and fights or takes cover instead of running,
    more time, houses that aren't all alike, some of them tall, marksmen on overwatch, and cover in the streets.
    *Floors*: tall houses have layers of their own (`Layer.Upper` and up; 0 is the ground, 1 any roof), with stairs, sight,
    shots, grenades, doors, hearing and searching on each; nothing changes on maps without them. *Houses*
    (`missions/design.ts`): fifteen recipes for small ones and three for tall ones, drawn at random (outline, passage,
    courtyard, rooms by use, stairs, furniture) and thrown away unless every room can be reached. *Town*
    (`missions/quarterGround.ts`): nine houses, one with three or four floors, about half the rest with two; streets, market
    square, locked homes, ruins, and cars, stalls, skips, planters and barricades so that cover is never more than about
    three tiles off. `MissionScript.anew`: another town for every game and every "from the beginning"; checkpoints and
    saves keep theirs. *Seen from above*: a floor at a time, by buttons or Page Up/Down; clicks and orders go to that floor.
    *The enemy* (`missions/shadows.ts`, `quarter.ts`): teams of two or three, 8/11/12 of them. In a fight they stay: one
    shoots while the other looks for a better place within a few steps, behind something solid, with a line to one or two of
    yours and not to all. Badly hurt or overrun, they give ground one after the other, to the next room, rather up than down,
    and turn round there (once, twice, three times). One or two other teams come round the side without being seen. Their
    marksman (none on Easy, two on Hard) shoots from roofs and upstairs windows and goes indoors when somebody shoots back.
    *Dark* comes after 15/13/11 minutes: for every team still in the town two (Easy) or three more come through, and all
    of them run for the fort. The same happens at once when both of your teams are down. *Your marksmen* start on a roof at
    the near end, each watching another side, call out whoever they see and where, and now and then something that moved.
    By script (8 battles each, Easy/Normal/Hard): each team going house by house wins 8/1/1, a careful player who covers
    8/4/2, a line outside the town 3/2/1 (it was 8/5/4).

---

## 9. Open questions

- **Q-A, asset budget:** free path or small-budget path (§4.1)? This isn't
  needed until after M2.
- ~~**Q-B, name:**~~ Decided: **Garrison Zero**.

---

## 10. Research sources

- Vercel WebSockets beta & limits (why multiplayer would need another host):
  [Vercel KB](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections),
  [Ably: WebSockets on Vercel](https://ably.com/vercel/websockets-on-vercel)
- Three.js status:
  [What's new in Three.js (2026)](https://www.utsubo.com/blog/threejs-2026-what-changed)
- Original mechanics:
  [Stronghold Wiki: Fear Factor](https://stronghold.fandom.com/wiki/Fear_Factor)
- Flow fields / large-unit RTS:
  [RTS devlog: 1000 units](https://www.construct.net/en/blogs/ashleys-blog-2/rts-devlog-units-bandwidth-1603)
- Assets:
  [Quaternius Toon Shooter (GameWorldObserver)](https://gameworldobserver.com/2023/01/20/free-game-assets-tutorials-quaternius-indie-developers),
  [Toon Shooter on GDevelop (CC0)](https://gdevelop.io/asset-store/free/toon-shooter-3d-toon-shooter),
  [Kenney All-in-1](https://kenney.itch.io/kenney-game-assets),
  [Synty POLYGON Military Pack](https://syntystore.com/products/polygon-military-pack),
  [Synty FAQ](https://syntystore.com/community/faq),
  [Synty one-time purchase licence](https://syntystore.com/pages/one-time-purchase-licence),
  [Mixamo licensing FAQ (Adobe community)](https://community.adobe.com/t5/mixamo-discussions/mixamo-faq-licensing-royalties-ownership-eula-and-tos/td-p/13234775),
  [Sonniss GDC 2026 bundle](https://rekkerd.org/sonniss-releases-gdc-2026-game-audio-bundle/)
