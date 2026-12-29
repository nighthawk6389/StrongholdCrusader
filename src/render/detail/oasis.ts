import * as THREE from 'three';
import { Tile, type GameMap } from '../../sim/map';
import { hash2 } from '../../sim/rng';
import { NOISE_LOOKUP, noiseUniform } from '../noise';
import { detailMaterial, detailUniforms } from './detailMaterial';
import { LodField, type FieldItem, type LodView } from './lod';
import type { Models } from './models';
import { GRASSES } from './nature';
import { riverGrid } from '../terrain';
import { richKey } from '../rich/look';
import { addSky } from './sky';

const LEVEL = 0.18;
/** Water mesh cells per unit. */
const FINE = 4;

/** Smoothed depth of the water at a point, so the shoreline is a curve rather than the terrain's corners. */
function depthAt(map: GameMap, x: number, z: number, level: number): number {
  let sum = 2 * map.heightAt(x, z);
  let n = 2;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = i & 1 ? 0.45 : 0.85;
    sum += map.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
    n++;
  }
  return level - sum / n;
}

/** Clear at the edge, dark and green where it's deep; ripples catch the sky and the sun. */
function waterMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { tNoise: noiseUniform, uTime: detailUniforms.uTime });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float deep;\nvarying float vDeep;\nvarying vec2 vAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeep = deep;\nvAt = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${NOISE_LOOKUP}
uniform float uTime;
varying float vDeep;
varying vec2 vAt;
float ripple(vec2 p) {
  float t = uTime;
  return lookNoise(p * 1.9 + vec2(t * 0.28, t * 0.17)) + 0.55 * lookNoise(p * 3.7 - vec2(t * 0.31, -t * 0.36)) + 0.3 * lookNoise(p * 8.3 + vec2(-t * 0.5, t * 0.42)) + 0.14 * lookNoise(p * 17.0 + vec2(t * 0.8, t * 0.6));
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float edge = vDeep + (lookNoise(vAt * 2.3) - 0.5) * 0.07 + (lookNoise(vAt * 6.1) - 0.5) * 0.03 + sin(uTime * 0.7 + vAt.x * 0.8) * 0.006;
float body = 1.0 - exp(-max(edge, 0.0) * 5.5);
diffuseColor.rgb = mix(vec3(0.115, 0.125, 0.06), vec3(0.013, 0.072, 0.066), body);
// A thin bright line where the water laps at the mud.
float lap = smoothstep(0.0, 0.02, edge) * (1.0 - smoothstep(0.02, 0.055, edge));
diffuseColor.rgb += vec3(0.16, 0.15, 0.11) * lap;
diffuseColor.a = smoothstep(0.0, 0.05, edge) * mix(0.42, 0.95, body);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `#include <normal_fragment_begin>
{
  float fade = 1.0 / (1.0 + length(fwidth(vAt)) * 14.0);
  float w0 = ripple(vAt);
  vec2 g = vec2(ripple(vAt + vec2(0.05, 0.0)) - w0, ripple(vAt + vec2(0.0, 0.05)) - w0) / 0.05;
  normal = normalize(normal - (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz * 0.05 * fade);
}`,
      );
    addSky(shader, true, 2.2);
  };
  const program = `clear-water${richKey()}`;
  mat.customProgramCacheKey = () => program;
  return mat;
}

function waterMesh(map: GameMap, o: { x: number; z: number; r: number; level: number }, mat: THREE.Material): THREE.Mesh {
  const half = o.r + 3;
  const n = Math.ceil(half * 2 * FINE);
  const geo = new THREE.PlaneGeometry(half * 2, half * 2, n, n).rotateX(-Math.PI / 2).translate(o.x, 0, o.z);
  const p = geo.getAttribute('position');
  const deep = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) deep[i] = depthAt(map, p.getX(i), p.getZ(i), o.level - LEVEL);
  geo.setAttribute('deep', new THREE.BufferAttribute(deep, 1));
  // Leave out the squares that are dry all over.
  const from = geo.index!.array;
  const keep: number[] = [];
  for (let i = 0; i < from.length; i += 6) if (Math.max(deep[from[i]], deep[from[i + 1]], deep[from[i + 2]], deep[from[i + 4]]) > -0.06) for (let k = 0; k < 6; k++) keep.push(from[i + k]);
  geo.setIndex(keep);
  const m = new THREE.Mesh(geo, mat);
  m.position.y = o.level - LEVEL;
  m.receiveShadow = true;
  m.renderOrder = 1;
  return m;
}

/** Oases up close: clear water with a natural shore, reeds in the shallows, and tufts of grass around. */
export class OasisDetail {
  readonly group = new THREE.Group();
  private field: LodField;
  private items: FieldItem[] = [];
  private built = -1;

  constructor(
    private map: GameMap,
    models: Models,
  ) {
    const mat = waterMaterial();
    for (const o of map.oases) this.group.add(waterMesh(map, o, mat));
    for (const r of map.rivers) {
      const mesh = new THREE.Mesh(riverGrid(map, r, 2, (d) => ['deep', d]), mat);
      mesh.position.y = r.level - LEVEL;
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      this.group.add(mesh);
    }
    // The water nearest to a spot.
    const waters = [...map.oases.map((o) => ({ pts: [{ x: o.x, z: o.z }], level: o.level })), ...map.rivers];
    const nearest = (x: number, z: number): { level: number; d: number } => {
      let best = { level: 0, d: Infinity };
      for (const w of waters) for (const p of w.pts) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < best.d) best = { level: w.level, d };
      }
      return best;
    };
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const add = (variant: number, x: number, z: number, y: number, size: number, h: number): void => {
      m.compose(p.set(x, y, z), q.setFromEuler(e.set((h - 0.5) * 0.2, h * 40, 0)), s.set(size, size * (0.8 + 0.5 * ((h * 13) % 1)), size));
      const dry = (h * 29) % 1;
      this.items.push({ variant, r: 0.5, matrix: m.clone(), color: new THREE.Color(0.85 + dry * 0.55, 0.88 + dry * 0.3, 0.8 + dry * 0.25) });
    };
    for (let tz = 0; tz < map.height; tz++) {
      for (let tx = 0; tx < map.width; tx++) {
        const t = map.tileAt(tx, tz);
        if (t !== Tile.Fertile && t !== Tile.Water) continue;
        const o = nearest(tx, tz);
        // Fields far from any water have what grows on them drawn by themselves.
        const dry = o.d > 24;
        if (map.relief && (dry || map.brush[map.idx(tx, tz)])) {
          if (map.brush[map.idx(tx, tz)] || hash2(tx, tz, 899) > 0.3) continue;
        }
        for (let k = 0; k < 5; k++) {
          const h = hash2(tx, tz, 900 + k);
          const x = tx + hash2(tx, tz, 920 + k);
          const z = tz + hash2(tx, tz, 940 + k);
          const d = dry ? -1 : depthAt(map, x, z, o.level - LEVEL);
          if (d > 0.14) continue;
          if (d > -0.1) {
            if (k < 3 && h > 0.35) add(GRASSES, x, z, map.heightAt(x, z) - 0.02, 0.75 + 0.6 * h, h);
          } else if (t === Tile.Fertile && h > 0.25 + 0.12 * k) add(Math.floor(h * 71) % GRASSES, x, z, map.heightAt(x, z) - 0.01, 0.7 + 0.8 * h, h);
        }
      }
    }
    const one = (name: string): [THREE.BufferGeometry, THREE.BufferGeometry] => [models.get(`${name}:0`)!, models.get(`${name}:1`)!];
    this.field = new LodField([...Array.from({ length: GRASSES }, (_, i) => one(`grass${i}`)), one('reeds')], [detailMaterial({}), detailMaterial({ far: true })], 60, { cast: false, least: 13 });
    this.field.set(this.items);
    this.group.add(this.field.group);
  }

  /** `structures` = how many there are: grass is cleared where something gets built. */
  lod(view: LodView, structures: number): void {
    if (structures !== this.built) {
      this.built = structures;
      for (const it of this.items) {
        const e = it.matrix.elements;
        it.hidden = this.map.structAt[this.map.idx(Math.floor(e[12]), Math.floor(e[14]))] > 0;
      }
      this.field.touch();
    }
    this.field.update(view);
  }
}
