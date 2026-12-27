import * as THREE from 'three';
import { Tile, type GameMap } from '../sim/map';
import { COLORS } from './palette';

/** What the ground on one tile looks like from far up. */
function ground(map: GameMap, tx: number, tz: number, c: THREE.Color): void {
  const tint = (hex: number): THREE.Color => c.setHex(hex).offsetHSL(map.tint.hue, map.tint.sat, map.tint.light);
  switch (map.tileAt(tx, tz)) {
    case Tile.Rock:
      tint(COLORS.rockMesh);
      break;
    case Tile.Cliff:
      tint(0x7d5f47);
      break;
    case Tile.Fertile:
      c.setHex(0x6f8f3c);
      break;
    case Tile.Water:
      c.setHex(COLORS.water);
      break;
    case Tile.Oil:
      tint(0x2f2924);
      break;
    case Tile.Ruin:
      tint(0xa19b8e);
      break;
    case Tile.Road:
      if (map.paved) c.setHex(0x77706a);
      else tint(0xe6cb95);
      break;
    case Tile.Yard:
      tint(0xb39a78);
      break;
    default:
      tint(0xd2b177);
  }
}

/** The ground from above: one pixel (red, green, blue, opaque) per tile, coloured like the terrain, with hills shaded. */
export function minimapPixels(map: GameMap): Uint8ClampedArray<ArrayBuffer> {
  const data = new Uint8ClampedArray(map.width * map.height * 4);
  const c = new THREE.Color();
  const roof = new THREE.Color(0xf2e3c2);
  const wall = new THREE.Color(0x6d5a45);
  const grass = new THREE.Color(0x8d8a45);
  for (let tz = 0; tz < map.height; tz++) {
    for (let tx = 0; tx < map.width; tx++) {
      ground(map, tx, tz, c);
      const i = map.idx(tx, tz);
      // Light from the north-west: slopes facing it are brighter.
      const h = map.vertexHeight(tx, tz);
      let shade = 1 + (h - map.vertexHeight(tx + 1, tz + 1)) * 0.12;
      if (map.relief) {
        if (map.deck[i] && map.structAt[i] === 0) {
          c.copy(roof);
          shade = 1;
        } else if (map.top[i] && map.tiles[i] !== Tile.Rock) c.lerp(wall, 0.75);
        else if (map.brush[i]) c.lerp(grass, 0.6);
      }
      const k = i * 4;
      data[k] = Math.min(255, c.r * 255 * shade);
      data[k + 1] = Math.min(255, c.g * 255 * shade);
      data[k + 2] = Math.min(255, c.b * 255 * shade);
      data[k + 3] = 255;
    }
  }
  return data;
}
