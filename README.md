# Garrison Zero

An original, single-player, browser-based 3D castle-siege RTS with a present-day
military setting. It plays on desktop and phones. It is inspired by the classic
castle-builder RTS genre and adds faster ~20-minute matches, an 8-minute
day/night cycle with stealth, and over-the-shoulder direct control of your
soldiers.

> The game is called **Garrison Zero**. The repository keeps its old working name
> (StrongholdCrusader) for now; rename it on GitHub before any public launch.

- **Design & technical plan:** [docs/PLAN.md](docs/PLAN.md)
- **Release checklist (0.9.0 launch candidate):** [docs/RELEASE.md](docs/RELEASE.md)
- **Status:** 0.9.0 launch candidate. Every milestone from M0 (foundations) to M7c (branding, polish,
  release hardening) is done; what's left before going public is on the release checklist (name check,
  repository rename, Vercel and domain).

## Play locally

```bash
npm install
npm run dev        # http://localhost:5173
```

URL options: `?debug=1` shows FPS and sim timing. `?quality=low|high|best` forces
the render preset, `?post=0|1` switches the high-quality lighting effects, and `?closeup=0|1` the detailed
world (high quality only). `?scale=1` turns off the adaptive resolution. `?seed=123` reshuffles the map's details.

## Game modes

- **Tutorial:** sixteen short guided steps. In the first minute you step into a soldier and blow something up; then
  you build an economy, wall in, man the walls, train a soldier, set rations and taxes, light up for the night and
  storm an enemy outpost. Each step completes when you do it (or skip it). A card shows the current step; on small
  phones it tucks away while a panel is open.
- **Campaign, Nine Days East:** one story, with one squad of named soldiers and one castle. Port Merrin, a town on the
  coast, has food for nine more days, and Colonel Haldric has closed the only road there. Major Quill follows with a
  hundred and twenty trucks of it, and you open the road. It starts in three parts. First you build a camp from nothing (timber, food, steel, an arms factory, an armory, a barracks) while people
  from Old Sarge's fort come to see where the smoke is from, train two operators in it, and hide them in one of three
  places near the fort. That night they set out from there, break in and choose what to spoil (the generator, the west
  gate, the stores). The next day you lay siege to that same fort from the camp you built, with whatever they broke still
  broken, every guard they took down missing, and more men on the walls if the alarm went off. Old Sarge watches what you put by:
  save up for a tank rush, and there are rockets, mines and tanks of his own at his gate. From then on both are
  yours, and they stay the way you leave them: your camp and the captured fort, every wall, hole, upgrade and sack of food in
  it, and whoever is still standing. The day after, they come to take the road back, wherever you are weakest. Some days
  later they come again at night, for your lights and your gate, with howitzers out in the dark. The missions in between
  follow in story order. Before each day you
  hear how things stand, pick who goes and what they carry; soldiers from other units fill the places left over. Whoever
  falls is gone, whoever is badly hurt sits a day out, survivors from other units ask to join, and people lost far from
  home may turn up again. Bonus goals change later days: take the convoy's command truck and you know where their
  patrols walk, keep the fort and no tank can reach you at night, down the radar and its mortar and the helicopters come early. A lost day costs nothing: play it again.
- **Commander's Trail:** eight stages against tougher and tougher commanders, each on its own map: Boot Camp
  (Old Sarge, Easy), Open Sands (Jackal), Black Gold (The Broker), The Pass (The Engineer), Lights Out
  (Nightshade), Iron Duchess (Duchess Varga, Hard), The Long Siege (The Quartermaster, Hard) and The Fortress
  (Warden, Hard). Win a stage to unlock the next; progress is kept in your browser. Your best soldiers (up to six)
  come along to the next stage.
- **Missions:** nine battles played partly on foot and partly from above, each with something of its own to use and
  three bonus goals. Stars are kept in your browser. Each starts with a briefing: how things stand, what you have,
  what to watch for, and a map with everything known (tap the mission's name or press **M** to read it again). Every new
  stage is a checkpoint: lose, and you can start again from there. You don't have to lose first: the round arrow at the
  top (or **Backspace**) starts again from the checkpoint or from the beginning, in every battle. Their guards have
  lives of their own: they smoke, talk, nod off at night and change shifts at the whistle. Watch them for a while, and
  move when they aren't looking.
  Who is the colonel, and which camp holds the officer, is different every time you start.
  - **Blackout**: over the wall by rope at night, kill the power, then lead the assault through the dark. Pick off one man too
    many and they put a flare up over you.
  - **Hold for Relief**: dig in, man the gun tower while three attacks break on your wall, then go for their guns.
  - **Homecoming**: find the captured Captain Vale by drone, break the lock on foot, and cover the way home from above.
  - **The Long Shot**: three men dressed as one colonel. Find a roof to shoot from (three good ones, or any other with a
    view), creep round behind the camp to learn which man is real, take one shot while their own battery drowns it out, and
    get away before the search party finds you. The first mission on the same kind of ground as the big maps: a village,
    a river bed, crops, a bluff.
  - **Turncoat Guns**: free eight prisoners inside a fort, turn its gun towers round and hold it until morning.
  - **Eye of the Storm**: cross open desert by day while the sand blows, crawl in through a drain, time the guard who
    walks the lane inside, blind the cameras, put a slow charge on the radar and be gone before it blows.
  - **Dead Man's Road**: a convoy that stops for nobody, and two passes. Bring the rock down on one, mine the other, and
    shoot the trucks to a standstill before they're past you.
  - **House to House**: your special forces against theirs in the old quarter, a different town every time. They hold the
    houses, floor by floor, and stand and fight; whoever holds out until dark lets more of them through to the fort. You
    have two teams, and two marksmen on a roof who tell you what they see.
  - **Long Street**: an ambush. Hide twenty people in the houses of a market town, let the column drive in, shut the street
    at both ends and finish it before the tank clears the way. Then get everybody out, with the whole district after you.
- **Skirmish:** a 1v1 against an AI commander of your choice, on a map of your choice. Every commander runs a
  real economy, builds a walled fortress, mans the walls and attacks. Destroy their HQ or kill their Commander,
  and protect yours. Easy, Normal and Hard differ in reaction speed, attack timing and size, and a small
  starting bonus. They never cheat on vision.
  - **Old Sarge** (balanced veteran): walls up early, steady infantry pushes, a tank or two.
  - **Jackal** (raider): light walls, armored cars, raiding parties on your farms and work camps from the
    first minutes, early and frequent attacks.
  - **The Engineer** (sapper): razor wire, a minefield, anti-tank ditches and a fuel trench outside the front
    wall (lit when you walk into it), howitzers and a Breacher.
  - **The Broker** (trader): high taxes, sells everything, hires PMC teams when the cash piles up.
  - **Warden** (fortress): gun towers on every wall, extra searchlights, a big garrison, late heavy assaults
    with tanks.
  - **Nightshade** (night raider): special forces. Twice a night they slip over your walls to blow up your
    generators and gun towers, and the main attacks wait for darkness.
  - **Duchess Varga** (iron fist): the motor pool comes first: tanks, armored cars and Breachers, again and
    again. Her first tank is **Rosie**: she announces Rosie when she leads an attack, takes it personally when
    you knock her out, and rolls out Rosie the Second (Third, …) as soon as the next tank is ready.
  - **The Quartermaster** (economic turtle): the biggest economy on the map behind two rings of walls, upgrades
    everything, then a late push with tanks and guns.
  - Every commander talks (opening line, attacks, losses, hits on their HQ, win or lose) and has a few
    signature catchphrases ("Mind the wire, kid.", "Knock knock. It's breakfast.", "Lights out."…). What they
    say never affects how the match plays out.
- **Big maps** (skirmish, Hold the Line and Sandbox), in two sizes, Large (384 m across) and Huge (512 m): the menu shows
  the layout you will get and draws another when you ask. **Borderland** (a bit of everything), **Old Town** (alleys,
  courtyards and roofs), **Red Canyons** (flat-topped rock and dry river beds), **Green Valley** (a river with a few
  crossings, crops and orchards), **The Refinery** (tanks, pipes and containers), **The Quarry** (a stepped pit) and
  **Dead Airfield** (long runways, wrecks and trenches). On these the ground counts:
  - Hills, houses, walls and wrecks block sight and shots, for both sides. Ground nobody on your side can see is darker,
    on the map too.
  - **High ground**: roofs (up the outside steps), fuel tanks, lookouts and hills see over things and shoot up to a fifth
    further, and low cover helps less against them. Click a roof and soldiers climb it.
  - **Long grass and crops** hide people on foot until somebody is close: about 7 tiles standing still, 2 to 3 lying down,
    15 running. They stop no bullets.
  - **Cover**: low walls, barriers, crates, wrecks, craters and trenches. Roads are quicker; water is crossed at fords and
    causeways only.
  - **Houses you can go into** (so far in House to House and Long Street): rooms, doors, windows and roofs. Click a house and
    soldiers line up at the door, throw in a flashbang if they've heard or seen somebody inside, and go through it room by
    room; then they take the windows. From a roof, rockets hit vehicles where the armor is thinnest. Homes, a school, a
    guest house, a doctor's, flats and more, each with its own rooms, furniture and back door. In the old quarter they are
    drawn anew for every game and have up to four floors: Page Up and Page Down (or the floor buttons) choose the one you
    look at, and orders go to that floor.
  - **Listening**: near houses, soldiers who stand still hear steps and doors behind the walls. A pale blue ring shows about
    where. Running carries furthest; people who keep low are hardly heard.
  - **Grenades and flashbangs**: thrown in an arc, through doors and windows, over walls and onto roofs. They bounce, people
    who see one run for it, and they don't care whose side you're on.
  - Commanders use all of it: they post people on roofs, come up through dead ground and grass, and drive by road.
- **Small maps** (skirmish), all mirrored so both sides start alike, with a new layout every game: **Oasis Basin**
  (balanced), **Dune Sea** (open dunes, scarce timber), **Rocky Pass** (two ridges, three passes), **Oil Fields**
  (oil everywhere, little farmland), **Ruined Town** (a bombed-out town in the middle: broken walls block movement
  and bullets, and quarries can salvage their concrete) and **Salt Flats** (dead flat, with water, wood and stone
  out on the north and south edges).
- **How the AI plays** (Normal and up): it scouts your base and sizes up your army from what it has actually
  seen (no map hacks). When you're walled in it looks for the weakest point the way a person would: every
  stretch of your outer wall is weighed by the towers and gun towers covering it, traps it knows about in front
  of it, how battered it already is, whether there's another wall behind it, where it has seen your soldiers
  hanging about and where its last attack was beaten back; the walk there barely counts. The army then swings
  wide round your base out of tower range to a staging point off that side, a few soldiers feint at the front
  gate, engineers, Breachers and tanks open the chosen wall while the rest cover them, and everyone pours
  through the hole. On Hard a big army splits and breaks in at two places at once. Beyond that it attacks
  early when it clearly outnumbers you, keeps feeding a winning assault and pulls a broken one back to regroup, sends special forces over your walls at night to blow up your generators
  and gun towers, hunts your Commander if it catches it in the open (with strike drones too), answers your
  artillery with mortar pits, puts idle hands to work on more scrap yards and factories, and juggles taxes and
  rations to squeeze the most money out of its people without letting morale crash. Hard attacks earlier, more
  often and harder.
- **Hold the Line:** six escalating waves attack from the east over about 15 minutes, two of them at night.
  Waves with combat engineers blow holes in your walls and gates, and the night waves bring special forces.
  The later waves bring armor: an armored car, then a tank, and finally two tanks and a howitzer. Lose your HQ
  or your Commander and it's over.
- **Sandbox:** no waves. Build at your own pace and skirmish with the hostile patrol.

The main menu has one big button for what you most likely want next (the training the first time, later the campaign
or your saved game), and a page for each mode. Every battle opens on a short card: who you're up against, how you win
and three things to do first. After that, tips come up one at a time, each once, at the moment they help; the **field
manual** (the book in the top bar) has everything else. Reading pauses the game. You can also link straight to a match: `?mode=skirmish&ai=jackal&map=pass&difficulty=hard`
(`ai`: sarge, jackal, engineer, broker, nightshade, varga, quartermaster, warden; `map`: basin, dunes, pass, oilfields, ruins, flats, or borderland, oldtown, canyons, valley, refinery, quarry, airfield with `&size=huge`), a trail stage with
`?mode=skirmish&trail=0` (0–7), a mission with
`?mode=mission&mission=blackout` (or `relief`, `homecoming`, `quarter`, `market` and so on), the campaign's screen with `?campaign=1`, the tutorial with `?mode=tutorial`, `?mode=hold` or `?mode=sandbox`.

## Sound, settings and offline play

- **Sound:** recordings of real guns (each weapon its own, near and far), explosions, mortars, footsteps on sand and on
  decks, engines, generators, burning fuel, desert wind, crickets and dogs; radio static, sirens, shell whistles and
  interface sounds are synthesized in the browser. Sounds are placed in stereo and fade with distance from where the
  camera is looking (or from the soldier you're controlling).
- **Music:** orchestral pieces for the menu, the day, the night and missions, with long quiet stretches in between; when
  fighting breaks out, battle music takes over until it calms down. Sound starts on your first click or tap (browsers
  require it).
- **No waiting for it:** the sounds (1 MB) arrive after the game is on screen and music (about 2 MB a piece) when it's
  first needed. Until then, without a network, or with the browser's data saver on, generated sounds and music stand in.
- **Credits:** every recording is public domain (CC0, through [FSD50K](https://doi.org/10.5281/zenodo.4060432)); the music is
  by [Scott Buckley](https://www.scottbuckley.com.au), released under CC BY 4.0, shortened for the game. The full list is
  in `src/audio/credits.json` and on the About page. `tools/sound/` cuts and mixes the files from the originals.
- **Settings** (in the main menu, and the gear in game): master, effects and music volume; radio chatter (all, important only, off); graphics quality
  (auto, low, high, and best for computers with a strong graphics card; auto never picks best) and, on high, lighting effects (ambient occlusion, glow, colour grading), the detailed world
  (buildings, vehicles, people, nature), and "Keep it smooth", which draws a little less sharply while the game
  runs slowly; camera pan and rotate speed; edge scrolling; look sensitivity and inverted look for direct
  control; and whether tips show while you play (or all of them once more). Settings are saved in your browser.
- **Offline and install:** after one visit the game is cached and loads without a network. On phones, use "Add
  to Home Screen" (or the browser's install option) to get a full-screen app icon.

## Saving

The game saves itself to your browser when you switch away from it (another tab or app, the lock screen, closing
the tab), when you reload the page, and every 30 seconds while you play. Open the same game link again, or press
**Continue** on the start screen, and you're back where you left off, paused. Starting a new game replaces the
save, and a finished match (win or lose) clears it. There's one save slot, kept per browser and device, and it
always holds the game you played last: an older game still open in another tab or window, or an old game link,
won't overwrite it unless you go back and actually play that one.

## How to play

Grow your outpost:
- **Arrivals:** civilians arrive while **morale** is above 50 and there's free housing. Those without work stand about
  the homes and stores in their own clothes; workers wear the colour of their trade.
- **Production:** build lumber camps (near trees), a quarry (touching rock), orchards (on fertile ground by
  oases) and goat ranches.
- **Where to build:** farms, work sites (lumber camps, quarries, scrap yards, oil derricks) and stores (depots,
  ration stores) can go anywhere on the map, however far the resources are. Everything else must stay within
  40 tiles of your HQ.
- **Hauling:** workers physically carry goods to the nearest depot or ration store, so build stores near your
  producers. A worker who can't reach a store tries the next nearest one.
- **Morale:** set **rations** and **taxes** from the morale panel. Food variety boosts morale, and running out
  of food or taxing hard drives people away.
- **Night:** work slows to about a third. Turn on **night shifts** in the morale panel to keep working at
  full speed, at a morale cost.
- **Fortify:**
  - Drag to draw **concrete walls**, add **watchtowers** and **gatehouses** (R rotates), and **stairs** so troops
    can climb up.
  - Troops on walls get extra range and take half damage.
  - Gatehouses open for your troops only.
- **Trade:** a **Trade Post** buys anything at full price and sells your surplus for half.
- **Arm:** a **Scrap Yard** makes steel, and an **Arms Factory** turns it into rifles, machine guns, scoped rifles
  or breach kits for the **Armory**. The **Barracks** trains idle civilians with those weapons plus funds.
- **Fireteams:** soldiers sent out together form teams of about four, each with a leader and a callsign. In the
  open they leapfrog from cover to cover, one half kneeling and watching while the other runs; at home they just
  walk. Under fire they get down or behind something, fire back and work round a flank, and pull back when they
  are badly outmatched. Order them to the same spot twice, or press **Run**, to go straight there.
- **Radio:** team leaders report what they are doing, who they have met and what they need. Click a message to
  look there, or press **Take over** (**Enter** for the latest call) to step in as that team's leader.
- **Names and ranks:** every soldier has a name. Kills, damage and surviving a battle earn experience: Private,
  Corporal, Sergeant, Staff Sergeant, Sergeant Major. Each rank aims a little better, reloads a little faster and
  recovers sooner under fire, and higher ranks lead their team. The result screen names your best soldier and the
  ranked soldiers you lost.
- **Troop types:**
  - Rifleman: all-rounder.
  - Machine Gunner: suppresses, so targets move and shoot worse.
  - Marksman: long range.
  - Combat Engineer: two breach charges for walls and gates (enough for a stretch of
    wall; a gate takes two engineers). Also finds and clears enemy mines and fills ditches.
  - AT Specialist: anti-tank rockets (launchers from the Arms Factory). The answer to armor; also dents walls
    and gates.
  - SF Operator: needs a night-ops kit. Has night vision, a silenced rifle and one demolition charge, is hard
    to spot in the dark, and throws ropes over walls (anyone can use a rope that's up; guards who find one cut it).

Fight at night:
- **Vision:** in daylight your lookouts see the whole map (on the big maps only what isn't hidden behind something). At night you only see enemies near your troops and
  towers, or standing in light. Enemies you can't see aren't drawn and can't be targeted.
- **Light:**
  - **Floodlights** light a cone (R aims them).
  - **Searchlight towers** sweep a long beam.
  - Burning buildings light up their surroundings.
  - **Flares** ($15) light an area for 30 seconds: select soldiers, press **V** or **Flare**, then click. You
    hold up to 3 and get another one every minute (the count is on the Flare button).
- **Power:** lights and sensors need power. The HQ gives a little; a staffed **Generator** gives 12. The power
  gauge sits next to the resources.
- **Being seen:** special forces are hidden until somebody looks their way: a soldier, a gun tower or a camera, within
  their field of view and close enough for the light there is. Standing in a lamp's light makes them easier to make
  out, but nobody notices from afar without eyes on them. The eye over an operator fills while that happens and empties
  when they get out of view. Crouching helps, sand in the air helps a lot. Hidden operators hold their fire until you
  shoot, they're shot at or they're spotted.
- **Too close:** a guard notices anybody near them, whichever way they face and however dark it is. From behind, that's
  about four tiles for someone running, three walking and one creeping at a crouch; standing still two tiles away is too
  near as well. In front they make you out from further off, and movement beside them catches their eye. The pale shape
  round each guard shows it, and grows as you speed up. Your squad creeps when you do, and near enemies.
- **Without a shot** (on foot): from right behind a guard who suspects nothing, **Space** takes them down silently.
  Operators need about a second, others nearly two. **Space** again drags the body: tucked away in the dark by a wall
  or a rock it stays hidden, out in the open whoever finds it raises the others. **Q** throws a stone, and the nearest
  guard goes to look; they fall for that only so often.
- **How sharp they are** follows the difficulty. On Easy guards are fewer and slow to believe their eyes; on Normal they
  come over to look at what they half see or hear; on Hard there are more of them, they see further, and the briefing
  doesn't show their rounds.
- **Detection:**
  - **Motion sensors** pick up anything that moves nearby, lit or not; creep past slowly and it takes them longer.
  - **K9 kennels** sniff out everyone close by, even operators lying still, sooner the closer they come.
  - Unsilenced gunfire gives the shooter away for a few seconds.
- **Night vision:** take control of an SF Operator or a Marksman at night to see through their optics.

Enemy soldiers have jobs: they man walls and gates, walk rounds and watch from cover. Shoot at one and those nearby take
cover, call out, and go looking for you where they think the shot came from.

Things to use, on foot (**Space** or the prompt) or by sending soldiers (right-click or tap; twice to shoot at it instead):
- **Alarm boxes**: a guard who finds you runs for one. Stop them, or cut the box first.
- **Breakers** put a base's lights out until somebody walks over to put them on. Lamps and cameras can be shot out too.
- **Fuel drums** burn and set each other off: a fuse, or one round.
- **Tunnels**, **cages**, **telephone junctions**, **rigged rock faces**, trucks standing still, and any enemy gun tower
  or mortar pit with nobody left at it.

**Night raids.** A gate opens from the inside, and both sides know it:
- Select operators only and right-click (or tap) an enemy gate. One of them picks a way round that nobody watches, waits
  for patrols to pass, goes over the wall and opens it. The army you left outside pours in; the enemy sends somebody to shut it.
- Every castle has a **breaker** by its HQ (lights and guns that need power go dead until somebody switches it back on)
  and theirs has an **alarm box**, which can be cut. Build alarm boxes of your own: they ring when one of yours sees an
  enemy near one, and half the idle soldiers nearby come to meet them behind the wall while the rest keep their posts.
- On Normal and Hard the commanders raid you too: operators over a quiet wall to your breaker, alarm or gate, with an
  army waiting outside in the dark. Lamps, dogs, sensors and a soldier by each gate stop them.

Upgrades: select a building and press **⬆** to improve it (a gold chevron marks each level).
- Housing → Apartment block (+6 housing). Depots, ration stores and the armory store 80% more.
- Lumber camps, quarries, scrap yards, orchards, ranches, arms factories and derricks work 30% faster (some
  have a second level).
- Generators get a turbine (+8 power); floodlights and searchlights reach further.
- Gatehouses get steel doors and gun towers get armor plating; a watchtower can be turned into a gun tower.
- The HQ can be fortified (tougher, more storage, more power).

Siege warfare:
- **Fuel:** an **Oil Derrick** on an oil seep (the dark patches) pumps fuel for vehicles and fuel trenches.
- **Motor Pool:** builds vehicles from steel, fuel and funds, each crewed by an idle civilian.
  - **Armored Car:** fast, armored scout with a machine gun.
  - **Battle Tank:** heavy armor and a main gun that knocks down walls and gates.
  - **Howitzer:** stop it to deploy, then it lobs shells over walls at anything your side can see, from a little
    beyond gun-tower range (30 tiles).
  - **Breacher:** an armored dozer. It plows through minefields (mines in front of the blade are shoved aside),
    fills an anti-tank ditch in a second or two, and pushes an **assault ramp** against an enemy wall (two per
    Breacher). Infantry climb the ramp onto the wall top and down the defenders' own stairs. Order it to attack
    a wall, or drive it there yourself and press **G**. Destroy an enemy ramp to close the way.
- **Mortar Pit:** the answer to artillery. It fires on its own: first at any enemy gun that has shelled within
  its reach (its radar plots the gun from its shells, even in the dark), then at enemies your side can see.
  It outranges a howitzer a little. Upgrade it with a second tube to fire faster.
- **Contracts Office:** hire a ready-made PMC team for cash: a fire team, machine gunners, snipers, sappers,
  an AT team or an armored car. They turn up at once and need no civilians or weapons, but cost two to three
  times as much, and you can sign one contract a minute.
- **Armor:** rifles and machine guns barely scratch vehicles. AT rockets, tank guns, mines, charges and strike
  drones hurt them.
- **Traps and obstacles** (drag a line, like walls):
  - **Minefield:** hidden from the enemy; goes off under the first enemy to step on it.
  - **Anti-Tank Ditch:** nobody crosses it, but shots fly over. Enemy engineers and Breachers can fill
    it in; tanks need a long time to blast a way across.
  - **Fuel Trench:** select it and **Ignite** (or hit it with a flare or an explosion). It burns anyone standing
    in it and lights up the night.
  - **Razor Wire:** slows enemy infantry to a crawl; vehicles flatten it.
- AI commanders (Normal and up) build a Motor Pool and bring armor, and train AT teams once you field yours.

Take direct control:
- **Any soldier:** press **F** (or tap **Take control**) and the rest of your selection follows you as a squad.
  Shots go where the crosshair is, and the marks around it show how far they can stray. Automatic weapons cycle
  at their real rate and climb while you hold the trigger; fire in bursts, aim or crouch (**C**) to steady them, or
  switch to single shots (**B**). Engineers carry a pump shotgun, marksmen a bolt-action, operators a suppressed
  carbine. A head hit usually kills, and wall
  parapets cover a defender's body but not their head. Magazines run dry, so reload (**R**). Engineers and
  operators plant charges by hand (**G**), operators throw a rope over the wall in front of them (**Space**) and climb it hand over hand, and anyone can take the
  stairs up and down.
- **Leading on foot:** **1** sends your squad to attack what the crosshair is on (an enemy, a building or a place),
  **2** has them hold it, **3** calls them back to cover you; vehicles that came along obey too. **E** makes you the
  next soldier of the squad. If the soldier you control is killed, you carry on as the next in line; only when
  nobody is left do you go back above the map.
- **Gun Tower:** a watchtower with a heavy machine gun. It fires on its own while one of your soldiers is up top.
  Select it and take control to aim it yourself. To crack one: snipe its crew, or hit it with AT rockets, tank
  shells, artillery, charges or strike drones (all do 75% extra damage to gun emplacements).
- **Searchlight:** take control to sweep the beam by hand.
- **Drone Bay** (up to 4 drones): launches **recon drones** (thermal camera that sees through
  darkness, and picks out operators right below it; they fly over walls and spot for your troops) and **strike drones** (dive onto a unit, building or
  wherever you point and explode). Drones run on batteries: they fly home to recharge when low, and crash if
  they run flat. A lone soldier struggles to hit one; a squad or a gun tower will bring it down.
- AI commanders build gun towers by their gate (Warden: on every wall) and a drone bay. On Normal and Hard they
  send strike drones at your gun towers and wall defenders.

## Controls

| | Desktop | Phone (landscape) |
|---|---|---|
| Build | **B** or **Build**, pick a building, click to place (repeats), right-click/Esc to stop | **Build**, pick, tap the ground to position, **✓ Place** |
| Buildings | Click one for status, pause/resume, demolish (50% refund) | Tap one (with no soldiers selected) |
| Morale | Click the **Morale** pill: breakdown, rations, taxes | Tap the morale number |
| Walls | Drag along the ground | Tap the start, tap the end, **✓ Place** |
| Orders | Right-click: ground = move, **wall top = man it**, enemy = attack | With soldiers selected, tap the ground, a wall top or an enemy |
| Recruit | Click the **Barracks** | Tap the **Barracks** |
| Select | Click, or drag a box. Double-click selects the same type. In a mixed selection, click a type chip to keep only those, or its **×** to drop them. | Tap. Double-tap selects the same type. **▢ Box** toggles drag-select. Type chips work the same. |
| Move | Right-click the ground (twice on the same spot: run) | Tap the ground (twice on the same spot: run) |
| Camera | WASD / screen edges pan, wheel zooms, Q/E or right/middle-drag rotate | Drag pans, pinch zooms, twist rotates |
| Take control | **F** on a soldier, drone, gun tower or searchlight: WASD + mouse, LMB fire (drone: dive), RMB aim/scope, R reload, G plant charge, V flare at the crosshair, N night vision, T slow motion, Esc/Tab exits | **Take control**, then left thumb moves, right thumb aims; **Fire**, **Aim**, **Reload**, **Charge** and **NVG** buttons |
| Lead your squad on foot | **1** attack that, **2** hold there, **3** on me, **E** switch soldier, **Enter** take over the team that called last | **Attack**, **Hold**, **On me**, **Swap**; **Take over** on a radio message |
| Flare | **V** or **Flare** with soldiers selected, then click (Esc cancels) | **Flare**, then tap |
| Advanced orders | **X** attack-move (fight anything on the way), **C** patrol (back and forth, fighting), **Z** hold fire (stay hidden until you order an attack), **J** run the rest of the way, **K** hold position (fight from where they stand), **L** keep low (slower, hard to hear) | **Advance**, **Patrol**, **Hold fire**, **Run**, **Stay put**, **Keep low** in the selection bar |
| Grenade, flashbang | **G** or **T**, then click where it should land; on foot hold **Z** or **X** to see where it goes, let go to throw | **Grenade**, **Flashbang** in the selection bar; on foot hold **Gren.** or **Flash** |
| Rally points | Select a Barracks, Motor Pool or Contracts Office, then right-click the ground (or **Y**) | Tap the building, **Set rally point**, tap the ground |
| Map and alerts | The map (top right): click or drag to look. An alarm and a ping when you're attacked; **Tab** jumps there (again for older ones) | Tap the map; tap the warning beside it to jump to the attack |
| Other | Ctrl+1–9 saves a group, 1–9 recalls it, Space centers, H returns to base, P pauses | **1–4** group buttons under the map (tap to recall, hold to save), **Base**, **All** |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck + production build to `dist/` |
| `npm test` | Simulation unit tests (Vitest): economy, fortifications, combat, waves, AI and its personalities, maps, night & stealth, direct control, drones, vehicles and traps, PMC hires, saves, determinism, perf |
| `HOLD_REPORT=1 npx vitest run tests/hold-report.test.ts --silent=false` | Prints a simulated Hold the Line match for balancing (add `GARRISON=1` to man the walls) |
| `AI_REPORT=1 DIFF=normal npx vitest run tests/ai-report.test.ts --silent=false` | Prints a 20-minute skirmish timeline of the AI against a passive player |
| `PERSONALITY_REPORT=1 [WHO=jackal,warden] [MAPS=basin,pass] [VS=sarge] npx vitest run tests/personality-report.test.ts --silent=false` | Each AI commander on each map against a passive player (or, with `VS`, an AI defender): result, first assault, losses, raids, hires, traps, gun towers, vehicles |
| `npm run preview` | Serve the production build |

## Deploying to Vercel

1. In Vercel: **Add New → Project →** import this GitHub repo.
2. Vercel detects **Vite** from `vercel.json`. Build is `npm run build`, output
   is `dist`.
3. Every push gets a preview URL, and the default branch is production.

## Code layout

```
src/sim/      Pure TypeScript simulation: map gen, layered flow fields, units, economy, combat, vision, drones, waves, AI (no DOM/three)
src/render/   Three.js renderer: shader-blended ground (ground.ts), terrain/water/rocks, structures,
              instanced soldiers, day/night and sky, particles, post-processing (post.ts), cameras
src/render/detail/  The detailed world of the high quality setting: buildings, defences, vehicles, trees, rocks and
              water, each as a full and a light model; sculpted people drawn as one crowd; wrecks, rubble and
              the fallen. Models are generated in web workers at start-up
src/render/rich/  The "Best" quality setting: light baked from every lamp and fire, hours of the day with their own colours,
              sky, distant hills and haze, roads and wheel marks, and the things lying about in camps. Drawing only: it
              never changes how a battle goes
src/input/    Mouse / keyboard / touch → camera and commands; virtual joystick
src/ui/       React HUD and menus (zustand store), icons, typefaces (Barlow Semi Condensed and Big Shoulders Stencil, both
              under the SIL Open Font License, see fonts/OFL.txt)
public/menu/  The film behind the main menu, recorded from the game itself, and its first frame
src/game/     Game loop wiring sim + render + input + HUD
tests/        Vitest specs
docs/         Plan and design docs
```
