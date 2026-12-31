import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { audio } from './audio/AudioEngine';
import { menuMusic } from './audio/menuMusic';
import { Game } from './game/Game';
import { agoText, clearCheckpoint, clearGame, metaSetup, readCheckpoint, readGame, readMeta } from './game/saveSlot';
import { campaignSetup, checkPicks, isToday, loadCampaign, newCampaign, ordersFor, saveCampaign } from './game/campaign';
import { MATCH_PARAMS, sameMatch, setupFromParams, setupQuery, trailCleared, type MatchSetup } from './game/setup';
import { Hud } from './ui/Hud';
import { useHud } from './ui/store';
import { CampaignScreen } from './ui/CampaignScreen';
import { MainMenu, savedText } from './ui/MainMenu';
import type { Difficulty } from './sim/ai';
import './ui/fonts.css';
import './ui/hud.css';
import './ui/menu.css';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;
const inputOverlay = document.getElementById('input-overlay') as HTMLElement;

// We're up, so whatever went wrong while loading is over (see the script in index.html).
try {
  sessionStorage.removeItem('siege-again');
} catch {
  // No storage, nothing to forget.
}

/**
 * Something threw that nobody caught: say so plainly and offer a way out, instead of a frozen screen.
 * (The game autosaves every 30 seconds, so a reload lands close to where you were.)
 */
let crashed = false;
function showCrash(detail: string): void {
  if (crashed) return;
  crashed = true;
  document.getElementById('boot')?.remove();
  const box = document.createElement('div');
  box.className = 'crash';
  box.innerHTML = `<div class="panel modal">
    <h2>Something went wrong</h2>
    <p>Garrison Zero hit an unexpected error. Your game saves itself every 30 seconds, so reloading should put
    you back close to where you were.</p>
    <pre class="crash-detail"></pre>
    <div class="row end">
      <button type="button" class="btn" data-act="menu">Main menu</button>
      <button type="button" class="btn primary" data-act="reload">Reload</button>
    </div>
  </div>`;
  (box.querySelector('.crash-detail') as HTMLElement).textContent = `${detail}\nv${__APP_VERSION__} · ${__BUILD_ID__}`;
  box.querySelector('[data-act="reload"]')!.addEventListener('click', () => location.reload());
  box.querySelector('[data-act="menu"]')!.addEventListener('click', () => {
    location.search = '';
  });
  document.body.appendChild(box);
}
window.addEventListener('error', (e) => {
  // Only our own code: browser extensions and cross-origin scripts aren't our business.
  if (e.filename && !e.filename.startsWith(location.origin)) return;
  showCrash(e.message || 'Unknown error');
});

/** Fade out the loading splash once the first frame is on screen. */
function hideBoot(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const boot = document.getElementById('boot');
      if (!boot) return;
      boot.classList.add('gone');
      setTimeout(() => boot.remove(), 400);
    }),
  );
}

let shown = 0.03;
/** The loading screen's bar and caption, until the game is ready to be seen. */
function showProgress(progress: number, step: string): void {
  const boot = document.getElementById('boot');
  if (!boot) return;
  const bar = boot.querySelector<HTMLElement>('.boot-bar div')!;
  boot.classList.add('known');
  shown = Math.max(shown, Math.min(1, progress));
  bar.style.transform = `scaleX(${shown})`;
  if (step) boot.querySelector('.boot-step')!.textContent = step;
  if (progress >= 1) hideBoot();
}

// Offline play and installing to the home screen (production builds only).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

const params = new URLSearchParams(location.search);
const setup = setupFromParams(params);
const root = createRoot(hudRoot);

/** Keep unrelated URL flags (debug, quality, …) when switching matches. */
function go(query: string): void {
  const keep = new URLSearchParams(location.search);
  for (const k of MATCH_PARAMS) keep.delete(k);
  const next = new URLSearchParams(query);
  keep.forEach((v, k) => next.set(k, v));
  const q = next.toString();
  // (Not `location.search`: that would keep which page of the menu was open, #skirmish and so on.)
  location.assign(location.pathname + (q ? `?${q}` : ''));
}

/**
 * Back to the menu with the browser's back button or gesture: browsers often show the copy of this page they kept from
 * before, with an out-of-date Continue card. Load it afresh instead.
 */
function watchHistory(): void {
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
}

/** Begin a campaign: anything left of the one before goes. */
function beginCampaign(difficulty: Difficulty): void {
  if (readMeta()?.campaign) clearGame();
  clearCheckpoint();
  if (saveCampaign(newCampaign(1 + Math.floor(Math.random() * 0x7ffffffe), difficulty))) go('campaign=1');
  else alert("The campaign can't start: this browser isn't letting the game store data.");
}

/** Out of today's mission, to the squad. */
function openCampaign(): boolean {
  const c = loadCampaign();
  if (!c) return false;
  const meta = readMeta();
  const today = campaignSetup(c);
  const saved = meta && today && meta.campaign && sameMatch(metaSetup(meta), today) ? meta : null;
  // Keep what's chosen as it's chosen; what's on screen is the latest.
  let now = c;
  const setOut = (): void => {
    now = { ...now, picks: checkPicks(now, now.picks) };
    saveCampaign(now);
    // The checkpoint of an earlier go is only good for the same people and gear.
    const cp = readCheckpoint(today!);
    if (cp && JSON.stringify(cp.save.opts?.campaign) !== JSON.stringify(ordersFor(now))) clearCheckpoint();
    clearGame();
    go(setupQuery(today!));
  };
  root.render(
    <StrictMode>
      <CampaignScreen
        campaign={c}
        saved={saved && agoText(saved.savedAt)}
        replaces={meta && !saved ? savedText(meta) : null}
        onPicks={(picks) => {
          now = { ...now, picks };
          saveCampaign(now);
        }}
        onGo={setOut}
        onResume={() => go(setupQuery(today!))}
        onNew={() => beginCampaign(c.difficulty)}
        onMenu={() => go('')}
      />
    </StrictMode>,
  );
  return true;
}

// A day of the campaign that isn't today's (already won, or an old link): back to the squad.
const stale = !!setup?.campaign && !isToday(setup);

if (setup && !stale) {
  // Coming back to the same game (reload, or the browser dropped the tab while you were away): resume it.
  const meta = readMeta();
  const resume = meta && sameMatch(metaSetup(meta), setup) ? readGame() : null;
  const game = new Game(canvas, inputOverlay, setup, resume);
  game.start(showProgress);
  root.render(
    <StrictMode>
      <Hud game={game} />
    </StrictMode>,
  );
  // Expose for debugging in the console during development.
  (window as unknown as { game: Game; audio: typeof audio }).game = game;
  (window as unknown as { audio: typeof audio }).audio = audio;
  (window as unknown as { __hud: typeof useHud }).__hud = useHud;
} else if (params.get('campaign') === '1' && openCampaign()) {
  // (Shown.)
  watchHistory();
  menuMusic();
  hideBoot();
} else {
  const start = (s: MatchSetup): void => {
    clearGame(); // a new game replaces the saved one
    go(setupQuery(s));
  };
  const saved = readMeta();
  // Read the slot again on Continue: it may have changed since this menu was drawn.
  const resume = (): void => {
    const now = readMeta();
    if (now) go(setupQuery(metaSetup(now)));
  };
  watchHistory();
  menuMusic();
  root.render(
    <StrictMode>
      <MainMenu onStart={start} saved={saved} onContinue={resume} trailDone={trailCleared()} campaign={loadCampaign()} onCampaign={() => go('campaign=1')} onNewCampaign={beginCampaign} />
    </StrictMode>,
  );
  hideBoot();
}
