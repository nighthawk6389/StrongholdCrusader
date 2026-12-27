import type { MapSize } from '../sim/country';
import { groundFor, type GroundKey } from '../sim/maps';
import { minimapPixels } from './minimapPixels';

/** Which ground to draw. */
export interface MapAsk {
  key: GroundKey;
  seed: number;
  size: MapSize;
}

/** A map seen from above, a pixel a tile, and where the two sides start. */
export interface MapPicture {
  width: number;
  height: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
  bases: [{ x: number; z: number }, { x: number; z: number }];
}

export function pictureOf({ key, seed, size }: MapAsk): MapPicture {
  const { map, bases } = groundFor(key, seed, size);
  return { width: map.width, height: map.height, pixels: minimapPixels(map), bases };
}

/**
 * Lays maps out away from the page, so the menu never stutters. Only the last one asked for is delivered; a browser
 * without workers does it on the spot.
 */
export class MapPainter {
  private worker: Worker | null = null;
  private asked = 0;
  private waiting: { ask: MapAsk; done: (p: MapPicture) => void } | null = null;

  constructor() {
    try {
      this.worker = new Worker(new URL('./mapWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ id: number; picture: MapPicture }>) => {
        if (e.data.id !== this.asked) return;
        this.waiting?.done(e.data.picture);
        this.waiting = null;
      };
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
        this.here();
      };
    } catch {
      this.worker = null;
    }
  }

  draw(ask: MapAsk, done: (p: MapPicture) => void): void {
    this.waiting = { ask, done };
    const id = ++this.asked;
    if (this.worker) this.worker.postMessage({ id, ask });
    else setTimeout(() => id === this.asked && this.here(), 30);
  }

  private here(): void {
    const w = this.waiting;
    this.waiting = null;
    if (w) w.done(pictureOf(w.ask));
  }

  dispose(): void {
    this.waiting = null;
    this.asked++;
    this.worker?.terminate();
    this.worker = null;
  }
}
