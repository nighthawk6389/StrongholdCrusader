import * as THREE from 'three';
import type { CycleInfo } from '../../sim/clock';

/** The colours of one time of day. */
interface Hour {
  /** Sun or moon: colour, strength, and how high it stands (radians) seen from above and from the ground. */
  sun: number;
  power: number;
  high: number;
  low: number;
  /** Light from the sky and back up from the ground. */
  sky: number;
  ground: number;
  fill: number;
  /** The sky from the horizon up. */
  haze: number;
  middle: number;
  zenith: number;
  /** Glow round the sun along the horizon. */
  glow: number;
  glowing: number;
  /** Clouds: the side in the light and the side in the shade. */
  lit: number;
  shade: number;
  cover: number;
  /** Strength of reflections of the sky. */
  mirror: number;
  exposure: number;
  /** How thick the haze is. */
  air: number;
  lamps: number;
  stars: number;
}

// prettier-ignore
const HOURS: Hour[] = [
  // Day.
  { sun: 0xfff0d6, power: 4.1, high: 0.86, low: 0.6, sky: 0xb4cdf2, ground: 0xb8905c, fill: 0.95, haze: 0xd9cdb4, middle: 0x8fb4d8, zenith: 0x3f78b8, glow: 0xffe9c0, glowing: 0.35, lit: 0xfffaf0, shade: 0xa9b8cc, cover: 0.42, mirror: 1, exposure: 0.92, air: 0.35, lamps: 0, stars: 0 },
  // The last hour of sun.
  { sun: 0xffcb92, power: 4.0, high: 0.46, low: 0.3, sky: 0x93abe8, ground: 0x9c8064, fill: 1.15, haze: 0xeec08a, middle: 0xa9b3cc, zenith: 0x4a71ad, glow: 0xffb45c, glowing: 0.8, lit: 0xffe2b4, shade: 0x9a92b4, cover: 0.5, mirror: 0.95, exposure: 1.0, air: 0.75, lamps: 0.12, stars: 0 },
  // Sunset.
  { sun: 0xffa566, power: 3.0, high: 0.32, low: 0.19, sky: 0x748ee2, ground: 0x6e6468, fill: 1.42, haze: 0xef9560, middle: 0x9f8db4, zenith: 0x33508f, glow: 0xff8240, glowing: 1.1, lit: 0xffb283, shade: 0x6b679c, cover: 0.62, mirror: 0.85, exposure: 1.2, air: 0.72, lamps: 0.52, stars: 0 },
  // The blue hour.
  { sun: 0x8f8fe0, power: 0.05, high: 0.55, low: 0.4, sky: 0x6678cc, ground: 0x3f3a52, fill: 1.0, haze: 0x86678e, middle: 0x4c5596, zenith: 0x1b2a60, glow: 0xe0705a, glowing: 0.55, lit: 0xa87a96, shade: 0x3d4176, cover: 0.52, mirror: 0.5, exposure: 1.42, air: 0.95, lamps: 0.95, stars: 0.35 },
  // Night, by the light of the moon.
  { sun: 0x9dbcff, power: 1.0, high: 0.92, low: 0.7, sky: 0x4a66b4, ground: 0x1c2234, fill: 0.36, haze: 0x24365e, middle: 0x14204a, zenith: 0x070d26, glow: 0x6f8fd0, glowing: 0.2, lit: 0x5b75ad, shade: 0x151f42, cover: 0.44, mirror: 0.24, exposure: 1.26, air: 0.8, lamps: 1, stars: 1 },
];
const [DAY, GOLD, SUNSET, BLUE, NIGHT] = [0, 1, 2, 3, 4];

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Where in the row of hours above a time of day falls. */
export function hourAt(c: Pick<CycleInfo, 'phase' | 'phaseT' | 'hour'>): number {
  const fall = (t: number): number => (t < 0.4 ? GOLD + t / 0.4 : t < 0.75 ? SUNSET + (t - 0.4) / 0.35 : BLUE + smooth(0.75, 1, t));
  if (c.phase === 'dusk') return fall(c.phaseT);
  if (c.phase === 'dawn') return fall(1 - c.phaseT);
  if (c.phase === 'night') return NIGHT;
  return DAY + Math.max(smooth(16, 19, c.hour), 1 - smooth(7, 9.5, c.hour));
}

/** The light and the sky right now. */
export class Palette {
  readonly sun = new THREE.Color();
  readonly sky = new THREE.Color();
  readonly ground = new THREE.Color();
  readonly haze = new THREE.Color();
  readonly middle = new THREE.Color();
  readonly zenith = new THREE.Color();
  readonly glow = new THREE.Color();
  readonly lit = new THREE.Color();
  readonly shade = new THREE.Color();
  /** Reflections and light from the sky for shiny things. */
  readonly mirror = new THREE.Color();
  power = 1;
  fill = 1;
  cover = 0.5;
  exposure = 1;
  air = 1;
  lamps = 0;
  stars = 0;
  /** The moon is what shines now, not the sun. */
  moon = false;
  /** How high it stands. */
  high = 1;
  low = 1;
  private b = new THREE.Color();

  set(c: Pick<CycleInfo, 'phase' | 'phaseT' | 'hour'>): void {
    const at = hourAt(c);
    const i = Math.min(HOURS.length - 2, Math.floor(at));
    const k = at - i;
    const [p, q] = [HOURS[i], HOURS[i + 1]];
    const mix = (key: 'power' | 'fill' | 'cover' | 'exposure' | 'air' | 'lamps' | 'stars' | 'high' | 'low'): number => p[key] + (q[key] - p[key]) * k;
    const blend = (to: THREE.Color, key: 'sun' | 'sky' | 'ground' | 'haze' | 'middle' | 'zenith' | 'glow' | 'lit' | 'shade', gain = 1): void => void to.setHex(p[key]).lerp(this.b.setHex(q[key]), k).multiplyScalar(gain);
    blend(this.sun, 'sun');
    blend(this.sky, 'sky');
    blend(this.ground, 'ground');
    blend(this.haze, 'haze');
    blend(this.middle, 'middle');
    blend(this.zenith, 'zenith');
    blend(this.glow, 'glow', p.glowing + (q.glowing - p.glowing) * k);
    blend(this.lit, 'lit');
    blend(this.shade, 'shade');
    this.mirror.copy(this.middle).lerp(this.haze, 0.5).lerp(this.b.setRGB(0.5, 0.5, 0.5), 0.35).multiplyScalar(0.72 * (p.mirror + (q.mirror - p.mirror) * k));
    this.power = mix('power');
    this.fill = mix('fill');
    this.cover = mix('cover');
    this.exposure = mix('exposure');
    this.air = mix('air');
    this.lamps = mix('lamps');
    this.stars = mix('stars');
    this.moon = at >= BLUE;
    this.high = mix('high');
    this.low = mix('low');
  }
}
