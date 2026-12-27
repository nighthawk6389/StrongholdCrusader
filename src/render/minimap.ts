import type { GameMap } from '../sim/map';
import { minimapPixels } from './minimapPixels';

/** The ground for the minimap. */
export function minimapTerrain(map: GameMap): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = map.width;
  cv.height = map.height;
  cv.getContext('2d')!.putImageData(new ImageData(minimapPixels(map), map.width, map.height), 0, 0);
  return cv;
}

/** A veil over the ground nobody on your side has in view, drawn on top of the minimap. */
export class MinimapShade {
  private cv = document.createElement('canvas');
  private img: ImageData;
  private g: CanvasRenderingContext2D;

  constructor(
    w: number,
    h: number,
    private step = 2,
  ) {
    this.cv.width = Math.ceil(w / step);
    this.cv.height = Math.ceil(h / step);
    this.g = this.cv.getContext('2d')!;
    this.img = this.g.createImageData(this.cv.width, this.cv.height);
  }

  draw(ctx: CanvasRenderingContext2D, seen: Uint8Array, mapWidth: number, w: number, h: number): void {
    const { width, height, data } = this.img;
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        const k = (z * width + x) * 4;
        data[k] = 20;
        data[k + 1] = 18;
        data[k + 2] = 30;
        data[k + 3] = (255 - seen[z * this.step * mapWidth + x * this.step]) * 0.36;
      }
    }
    this.g.putImageData(this.img, 0, 0);
    ctx.drawImage(this.cv, 0, 0, w, h);
  }
}
