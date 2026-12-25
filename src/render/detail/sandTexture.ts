import * as THREE from 'three';

/** World units covered by one repeat of the texture. */
export const SAND_TILE = 3;

/**
 * Close-up sand, drawn once on the graphics card into a repeating texture: clods, wind ripples, coarse
 * grains and half-buried grit. rg = slope, b = height, a = colour variation. Being a texture (with
 * mipmaps) it stays sharp underfoot and calm in the distance, which per-pixel noise can't do.
 */
export function bakeSand(renderer: THREE.WebGLRenderer): THREE.Texture {
  const SIZE = 1024;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    depthBuffer: false,
  });
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      vec2 h2(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.xx + q.yz) * q.zy);
      }
      // Everything repeats after n cells, so the texture tiles without a seam.
      float noise(vec2 uv, float n) {
        vec2 p = uv * n;
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        float a = h2(mod(i, n)).x;
        float b = h2(mod(i + vec2(1.0, 0.0), n)).x;
        float c = h2(mod(i + vec2(0.0, 1.0), n)).x;
        float d = h2(mod(i + vec2(1.0, 1.0), n)).x;
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      /** Rounded grains: height of the tallest grain here, and its random shade. */
      vec2 grains(vec2 uv, float n, float density) {
        vec2 p = uv * n;
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 best = vec2(0.0, 0.5);
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(float(x), float(y));
            vec2 c = mod(i + o, n);
            vec2 r = h2(c + 17.0);
            vec2 s = h2(c + 71.0);
            if (s.x > density) continue;
            vec2 d = o + 0.15 + 0.7 * r - f;
            d *= mat2(cos(s.y * 6.0), -sin(s.y * 6.0), sin(s.y * 6.0), cos(s.y * 6.0));
            d.x *= 1.35;
            float rad = 0.2 + 0.3 * fract(s.x * 37.0);
            float hh = 1.0 - dot(d, d) / (rad * rad);
            if (hh > 0.0) {
              hh = sqrt(hh) * rad;
              if (hh > best.x) best = vec2(hh, fract(s.y * 91.0));
            }
          }
        }
        return best;
      }
      /** Height in world units, and colour variation around 0.5. */
      vec2 sand(vec2 uv) {
        float n4 = noise(uv, 4.0);
        float clods = noise(uv + 0.3, 11.0) * 0.5 + noise(uv, 23.0) * 0.3 + noise(uv, 51.0) * 0.2;
        float h = clods * 0.034 + n4 * 0.03;
        float wave = uv.y * 21.0 + uv.x * 5.0 + noise(uv, 3.0) * 2.6 + noise(uv, 9.0) * 0.5;
        float rip = pow(0.5 + 0.5 * sin(wave * 6.28318), 1.4);
        h += rip * 0.0075 * smoothstep(0.35, 0.65, noise(uv + 0.6, 3.0));
        h += noise(uv, 120.0) * 0.0035 + noise(uv, 300.0) * 0.0018;
        // Grit: dense fine grains, sparser coarse ones, gathered in patches.
        float patchy = smoothstep(0.3, 0.75, noise(uv + 0.17, 5.0));
        vec2 g1 = grains(uv, 210.0, 0.55);
        vec2 g2 = grains(uv + 0.37, 92.0, 0.1 + 0.4 * patchy);
        vec2 g3 = grains(uv + 0.71, 36.0, 0.05 + 0.14 * patchy);
        float c = 0.42 + 0.2 * (clods - 0.5) + 0.14 * (noise(uv, 300.0) - 0.5);
        h += g1.x * 0.004;
        c += (g1.y - 0.5) * 0.24 * step(0.02, g1.x);
        h += g2.x * 0.013;
        c = mix(c, 0.2 + 0.65 * g2.y, step(0.03, g2.x) * 0.75);
        h += g3.x * 0.034;
        c = mix(c, 0.16 + 0.62 * g3.y, step(0.03, g3.x) * 0.85);
        return vec2(h, c);
      }
      void main() {
        float e = 1.0 / ${SIZE}.0;
        vec2 s = sand(vUv);
        float hx = sand(vUv + vec2(e, 0.0)).x;
        float hy = sand(vUv + vec2(0.0, e)).x;
        vec2 slope = vec2(hx - s.x, hy - s.x) / (e * ${SAND_TILE}.0);
        gl_FragColor = vec4(clamp(slope * 0.4 + 0.5, 0.0, 1.0), clamp(s.x * 9.0, 0.0, 1.0), clamp(s.y, 0.0, 1.0));
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(before);
  quad.geometry.dispose();
  mat.dispose();
  return target.texture;
}
