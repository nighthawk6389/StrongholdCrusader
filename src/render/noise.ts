import * as THREE from 'three';

const N = 256;

/**
 * Random numbers for all shaders, in one small texture. Reading smooth noise from it takes a single
 * lookup, where working it out per pixel takes dozens of operations; the ground alone needs it a dozen
 * times for every pixel on screen. g holds r shifted by (37, 17), so one lookup also gives two
 * neighbouring slices of 3D noise.
 */
function build(): THREE.DataTexture {
  const v = new Uint8Array(N * N);
  let s = 0x2545f491;
  for (let i = 0; i < v.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    v[i] = (s >>> 11) & 255;
  }
  const d = new Uint8Array(N * N * 2);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      d[(y * N + x) * 2] = v[y * N + x];
      d[(y * N + x) * 2 + 1] = v[((y + 17) % N) * N + ((x + 37) % N)];
    }
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 2;
  t.needsUpdate = true;
  return t;
}

/** Give this uniform to every shader that includes NOISE_LOOKUP. */
export const noiseUniform: { value: THREE.Texture } = { value: build() };

export const NOISE_LOOKUP = /* glsl */ `
#ifndef NOISE_LOOKUP
#define NOISE_LOOKUP
uniform sampler2D tNoise;
/** Smooth value noise, 0..1, one cell per unit. */
float lookNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  return textureLod(tNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / ${N}.0, 0.0).r;
}
float lookNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 rg = textureLod(tNoise, (i.xy + vec2(37.0, 17.0) * mod(i.z, ${N}.0) + f.xy + 0.5) / ${N}.0, 0.0).rg;
  return mix(rg.x, rg.y, f.z);
}
#endif
`;
