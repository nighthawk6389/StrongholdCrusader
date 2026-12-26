import * as THREE from 'three';

const STREAKS = 700;
const SHEETS = 26;
/** Half size of the box of air around the camera that the sand blows through. */
const BOX = new THREE.Vector3(15, 5, 15);
export const SAND_SKY = new THREE.Color(0xc79b62);

const vert = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uK;
uniform vec3 uBox;
uniform vec3 uWind;
uniform vec2 uSize;
varying vec2 vUv;
varying float vA;
void main() {
  vUv = uv;
  float speed = 0.75 + 0.5 * aSeed.w;
  vec3 p = (aSeed.xyz * 2.0 - 1.0) * uBox + uWind * speed * uTime;
  p.y += sin(uTime * (2.0 + aSeed.w * 3.0) + aSeed.x * 40.0) * 0.25;
  // The same grains blow round and round a box that travels with the camera.
  vec3 d = mod(p - cameraPosition + uBox, uBox * 2.0) - uBox;
  vec3 at = cameraPosition + d;
  vec3 along = normalize(uWind);
  vec3 side = normalize(cross(along, normalize(d + vec3(0.0, 0.001, 0.0))));
  float edge = 1.0 - smoothstep(0.72, 1.0, max(abs(d.x) / uBox.x, abs(d.z) / uBox.z));
  vA = edge * smoothstep(0.6, 1.8, length(d)) * step(aSeed.w, uK * 1.15) * uK;
  at += along * position.x * uSize.x * (0.6 + aSeed.w) + side * position.y * uSize.y * (0.7 + aSeed.z * 0.6);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;

const frag = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
varying float vA;
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float a = (1.0 - q.x * q.x) * (1.0 - q.y * q.y);
  gl_FragColor = vec4(uColor, a * a * vA * uAlpha);
  #include <colorspace_fragment>
}`;

function blown(count: number, box: THREE.Vector3, size: [number, number], alpha: number, wind: THREE.Vector3): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  const plane = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = plane.index;
  g.setAttribute('position', plane.getAttribute('position'));
  g.setAttribute('uv', plane.getAttribute('uv'));
  const seed = new Float32Array(count * 4);
  // (Evenly spread without being regular.)
  for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) seed[i * 4 + k] = (0.5 + (i + 1) * [0.8191725134, 0.6710436067, 0.5497004779, 0.4502995221][k]) % 1;
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = count;
  const m = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uK: { value: 0 },
      uBox: { value: box },
      uWind: { value: wind },
      uSize: { value: new THREE.Vector2(...size) },
      uColor: { value: new THREE.Color(0xd9b27a) },
      uAlpha: { value: alpha },
    },
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  return mesh;
}

/** Blowing sand around the camera: fine streaks up close and big soft sheets of dust drifting through. */
export class Sandstorm {
  readonly group = new THREE.Group();
  /** 0 = clear air, 1 = you can't see your hand. Follows the game with a little give. */
  k = 0;
  private streaks = blown(STREAKS, BOX, [0.75, 0.014], 0.5, new THREE.Vector3(17, -0.6, 7));
  private sheets = blown(SHEETS, new THREE.Vector3(26, 6, 26), [13, 5], 0.16, new THREE.Vector3(9, 0, 3.6));

  constructor() {
    this.group.add(this.streaks, this.sheets);
    this.group.visible = false;
  }

  /** `haze` = share of normal sight left; `light` = how bright it is out there. */
  update(dt: number, haze: number, light: number): void {
    const want = Math.min(1, Math.max(0, (1 - haze) / 0.8));
    this.k += (want - this.k) * (1 - Math.exp(-1.6 * dt));
    if (want === 0 && this.k < 0.01) this.k = 0;
    this.group.visible = this.k > 0;
    if (!this.k) return;
    for (const m of [this.streaks, this.sheets]) {
      const u = m.material.uniforms;
      u.uTime.value = (u.uTime.value + dt) % 3600;
      u.uK.value = this.k;
      (u.uColor.value as THREE.Color).setHex(0xd9b27a).multiplyScalar(0.25 + 0.75 * light);
    }
  }
}
