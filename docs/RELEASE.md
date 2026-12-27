# Garrison Zero: release checklist

Status of the 0.9.0 launch candidate. Items marked **You** need someone with access to the accounts
(GitHub, Vercel, a domain registrar); everything else is done in the repo.

## Done in the build

| Area | State |
| --- | --- |
| Name and branding | Garrison Zero everywhere players see it: title screen wordmark, browser tab, installed-app name, emblem icon (SVG, 192/512 PNG, maskable, Apple touch icon), loading splash, link-preview image (`public/og-image.jpg`, 1200×630). |
| Modes | Tutorial (16 steps), Commander's Trail (8 stages), Skirmish (8 commanders × 13 maps × 3 difficulties, random layouts; seven of the maps big, in two sizes), Hold the Line, Sandbox. |
| Saving | Autosave every 30 s and when you leave; resume on return; one slot per browser, owned by the copy of the game played last (stale tabs and cached pages can't overwrite it). Trail, tutorial and settings progress kept locally. |
| Offline / install | Service worker caches the game after the first visit; installable to phone home screens. |
| Settings | Volumes, graphics quality, camera speeds, edge scrolling, look sensitivity and invert, tips. |
| Sound | Recorded effects (public domain) and orchestral music (Scott Buckley, CC BY 4.0: the credit on the About page must stay). 1 MB of effects after the game is on screen, 10 MB of music piece by piece as needed; generated stand-ins offline and with data saver. |
| Errors | Any uncaught error shows a "Something went wrong" screen with Reload / Main menu and the build id, instead of a frozen page. |
| About | Version and build id, privacy note (no accounts, ads or tracking), credits, "Reset all progress". |
| Caching | Hashed assets cached for a year; three.js and React in their own files, so game updates don't re-download them. The service worker is never cached by the CDN. |
| Tests | 500+ automated tests (simulation, AI, maps, saves, tutorial, settings); browser checks on desktop, iPhone SE and iPhone 13 (landscape). |

## Performance (measured)

- Simulation: about 2.4 ms per 50 ms tick on average over a full 20-minute Hard match between two AI
  commanders (120+ units, 200+ structures).
- Pathfinding rebuilds are three times faster than before M7c. Rare ticks still take 40–60 ms when many
  units need fresh paths at once (about 30 times in that 20-minute match): at most a dropped frame or two.
- Download: about 290 KB of JavaScript gzipped in total (three.js with post-processing 150 KB, React 69 KB, game 118 KB), 6 KB
  of CSS.
- Phones default to the low-quality preset (no shadows, fewer dynamic lights, no post-processing, a lighter
  ground shader and smaller particle pools).
- Big maps: laying one out takes 0.1 to 0.3 s on a desktop, in a worker for the menu's picture. The simulation costs
  0.3 to 0.6 ms a tick in a 15-minute match. On the low preset the densest view found (a village on a Huge map, at eye
  level) is 340,000 triangles and 200 draw calls, against 95,000 and 45 on Oasis Basin; from above 130,000 to 215,000.
  Not yet measured on real phones.
- New effects, CPU side: particles about 0.3 ms per frame in a heavy fight; ground wear and scorch updates
  about 0.5 ms twice a second; night light pools about 1 ms four times a second.

## Balance snapshot (Normal, a player who does nothing)

How long each commander takes to win against an idle player on Oasis Basin, which shows tempo:
Jackal about 5 minutes; The Engineer, The Broker, Duchess Varga, Nightshade and Old Sarge 7 to 11; The
Quartermaster and Warden 10 to 11. On Hard, against an AI defender of Old Sarge on Normal, Jackal, Old Sarge
and Duchess Varga break through on most maps; Nightshade, The Broker and The Quartermaster are the softest.

## Before going public: **You**

1. **Name check.** Run a trademark search and an app-store/web search on "Garrison Zero".
2. **Rename the repository** on GitHub (Settings → General → Repository name), e.g. to `garrison-zero`.
   Vercel follows the rename automatically.
3. **Vercel project.** Import the repo if you haven't (framework "Vite" is detected; build `npm run build`,
   output `dist`). Production deploys come from `main`.
4. **Domain (optional).** Add one in Vercel → Project → Domains. Then make the link-preview image URL
   absolute in `index.html` (`og:image` and `twitter:image`, e.g. `https://your-domain/og-image.jpg`): some
   sites (Facebook, LinkedIn) ignore relative image URLs.
5. **Smoke test the live site** on a desktop browser and a phone: start the tutorial, finish one step, reload
   (it should resume), toggle airplane mode and reload (it should still load).
6. **Optional:** add Vercel Web Analytics if you want visitor counts (cookie-free). The About screen says "no
   tracking", so update that text if you turn analytics on.

## Known limitations

- Single player only (by design).
- All models are generated in code; no hand-made models yet (asset budget, plan §4.1, is still open). The
  detailed world is for high quality only; low quality (the default on phones) keeps the simple low-poly look.
  For the first seconds of a match the simple models show while the detailed ones are being made.
- Occasional short hitches when many units re-path at once (see Performance).
- One save slot per browser; saves don't sync between devices.
