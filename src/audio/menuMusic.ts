import { getSettings, onSettings } from '../game/settings';
import { audio } from './AudioEngine';

/** Music for the pages outside a battle. Browsers want a tap or a key first, unless you've just come from another page of the game. */
export function menuMusic(): void {
  audio.setVolumes(getSettings());
  onSettings((s) => audio.setVolumes(s));
  const unlock = (): void => audio.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  document.addEventListener('visibilitychange', () => audio.setSuspended(document.hidden));
  if (document.referrer.startsWith(location.origin)) unlock();
  const STEP = 0.2;
  setInterval(() => audio.update(STEP, { place: 'menu', daylight: 0, mission: false, paused: false, over: false }), STEP * 1000);
}
