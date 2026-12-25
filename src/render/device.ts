/** What we know about this machine, so the game never starts with more than it can draw. */

const WEAK_KEY = 'siege-weak-gpu';
const LOADING_KEY = 'siege-loading';

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null): void => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
};

/** High quality turned out to be too much here (until the player picks a quality themselves). */
export const isWeak = (): boolean => read(WEAK_KEY) === '1';
export const setWeak = (weak: boolean): void => write(WEAK_KEY, weak ? '1' : null);

/** A match has started loading; the note goes away when it's done, or when the page is left normally. */
export function loadStarted(quality: string): void {
  write(LOADING_KEY, quality);
  window.addEventListener('pagehide', loadDone, { once: true });
}
export function loadDone(): void {
  write(LOADING_KEY, null);
}
/** The last start at high quality never finished: the browser hung, crashed or was closed by force. */
export const lastLoadHung = (): boolean => read(LOADING_KEY) === 'high';

/** Names of "graphics cards" that are really the processor doing the drawing. */
export const isSoftware = (name: string): boolean => /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);

/** The browser has no graphics card to use (hardware acceleration switched off or blocked). */
export function noGraphicsCard(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
    if (!gl) return false;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSoftware(name);
  } catch {
    return false;
  }
}
