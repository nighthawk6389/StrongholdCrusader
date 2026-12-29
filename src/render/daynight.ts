import * as THREE from 'three';
import type { CycleInfo } from '../sim/clock';
import { SAND_SKY } from './storm';
import type { StructureRenderer } from './structures';
import { glowUniforms, RICH } from './rich/look';
import { Palette } from './rich/palette';
import { RichSky } from './rich/sky';
import { skyUniforms } from './detail/sky';

const DAY_SKY = new THREE.Color(0xdcccab);
const DUSK_SKY = new THREE.Color(0xd98a5c);
const NIGHT_SKY = new THREE.Color(0x05070f);
/** Zenith colours for the sky dome (the horizon matches the fog). */
const DAY_ZENITH = new THREE.Color(0x86a9cc);
const DUSK_ZENITH = new THREE.Color(0x3c4a7a);
const NIGHT_ZENITH = new THREE.Color(0x010207);

/**
 * Sky dome: horizon (= fog colour) blending up to a zenith colour, a sun disc with a soft glow by day,
 * and a moon and a sprinkle of stars at night. Follows the camera so it's always all the way out.
 */
function makeSky(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      horizon: { value: new THREE.Color() },
      zenith: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color(0xfff2d0) },
      moonDir: { value: new THREE.Vector3(-0.38, 0.85, -0.32).normalize() },
      day: { value: 1 },
      night: { value: 0 },
      close: { value: 0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform vec3 horizon;
      uniform vec3 zenith;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform vec3 moonDir;
      uniform float day;
      uniform float night;
      uniform float close;
      varying vec3 vDir;
      float n2(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        #define H2(q) fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453)
        return mix(mix(H2(i), H2(i + vec2(1.0, 0.0)), f.x), mix(H2(i + vec2(0.0, 1.0)), H2(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.55, h));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * (pow(s, 900.0) * 2.5 + pow(s, 12.0) * 0.22) * day;
        if (close > 0.01 && d.y > 0.0) {
          // Thin, wind-drawn high cloud, lit from the sun's side.
          vec2 q = d.xz / (d.y + 0.16);
          q = vec2(q.x * 0.8 + q.y * 0.6, q.y * 0.8 - q.x * 0.6) * vec2(0.55, 1.5);
          vec2 w = q + vec2(n2(q * 1.3), n2(q * 1.3 + 7.0)) * 0.7;
          float cl = n2(w * 1.1) * 0.5 + n2(w * 2.4 + 3.0) * 0.27 + n2(w * 5.3) * 0.14 + n2(w * 11.0) * 0.09;
          cl = smoothstep(0.46, 0.82, cl) * smoothstep(0.02, 0.22, d.y) * close * day;
          col = mix(col, mix(horizon, vec3(1.0), 0.45) + sunColor * pow(s, 5.0) * 0.5, cl * 0.6);
        }
        float m = max(dot(d, normalize(moonDir)), 0.0);
        col += vec3(0.92, 0.94, 1.0) * (smoothstep(0.9993, 0.9996, m) * 1.4 + pow(m, 60.0) * 0.08) * night;
        vec3 cell = floor(d * 380.0);
        float star = step(0.9975, hash(cell)) * smoothstep(0.05, 0.3, h);
        col += vec3(star) * 0.9 * night;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(340, 32, 16), mat);
  // After everything solid, so only the sky you can see is worked out.
  sky.renderOrder = 2;
  sky.frustumCulled = false;
  return sky;
}
const HEMI_SKY_DAY = new THREE.Color(0xc9dcff);
const HEMI_GROUND_DAY = new THREE.Color(0xb08a5a);
const HEMI_SKY_NIGHT = new THREE.Color(0x24325a);
const HEMI_GROUND_NIGHT = new THREE.Color(0x0b0907);
const SUN_LOW = new THREE.Color(0xffa25e);
const SUN_HIGH = new THREE.Color(0xfff4e2);
const SUN_CLOSE = new THREE.Color(0xffddb2);

/** Drives sun/moon/ambient/fog/background and artificial lights from the sim clock. */
export class DayNight {
  readonly sun: THREE.DirectionalLight;
  readonly moon: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  /** Flashlight on the possessed unit (on at night). */
  readonly flashlight: THREE.SpotLight;
  /** Night-vision optics on: lift the ambient light (the HUD adds the green phosphor tint). */
  nvg = false;
  /** 0 = full day, 1 = full night (smoothed). */
  night = 0;
  /** 0..1: direct control up close: the sun sits lower and warmer, and shadows get much finer. */
  close = 0;
  /** How far from the focus shadows are needed when looking from above: less when zoomed in, so they come out finer. */
  reach = 40;
  /** 0..1: artificial lights fade in as daylight fades. */
  lightsOn = 0;
  private sky = new THREE.Color();
  private zenith = new THREE.Color();
  private dome = makeSky();
  /** Direction to the sun, for effects that need it. */
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  private shadowHalf = 40;
  private right = new THREE.Vector3();
  private over = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private structures: StructureRenderer,
    shadows: boolean,
  ) {
    this.hemi = new THREE.HemisphereLight(HEMI_SKY_DAY, HEMI_GROUND_DAY, 1.2);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.sun.castShadow = shadows;
    if (shadows) {
      if (RICH.on) this.sun.shadow.mapSize.set(4096, 4096);
      else this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -40;
      c.right = c.top = 40;
      c.near = 1;
      c.far = 200;
      this.sun.shadow.bias = -0.0008;
      this.sun.shadow.normalBias = 0.03;
    }
    this.moon = new THREE.DirectionalLight(0x8aa4ff, 0);
    this.moon.position.set(-40, 80, -20);
    this.flashlight = new THREE.SpotLight(0xf4f0ff, 0, 22, 0.42, 0.5, 1.2);
    scene.add(this.hemi, this.sun, this.sun.target, this.moon, this.moon.target, this.flashlight, this.flashlight.target);
    scene.fog = new THREE.Fog(DAY_SKY.getHex(), 60, 160);
    this.rich = RICH.on ? { palette: new Palette(), sky: new RichSky() } : null;
    scene.add(this.rich?.sky.mesh ?? this.dome);
  }

  /** The "Best" setting's own light and sky. */
  readonly rich: { palette: Palette; sky: RichSky } | null;
  private time = 0;

  /** Keep the sky centred on the camera. */
  followCamera(pos: THREE.Vector3): void {
    (this.rich?.sky.mesh ?? this.dome).position.copy(pos);
  }

  private readonly sandSky = new THREE.Color();
  /** How thick the air is with blowing sand, 0..1. */
  sand = 0;

  update(info: CycleInfo, focus: THREE.Vector3, dt = 0.016): void {
    if (this.rich) return this.richly(info, focus, dt);
    const daylight = info.daylight;
    // Ease so dusk/dawn feel like a quick fade rather than linear.
    const d = daylight * daylight * (3 - 2 * daylight);
    this.night = 1 - d;

    // Sun arc: rises ~06:00 in the east (+x), sets ~20:00 in the west.
    const t = (info.hour - 6) / 14;
    const high = Math.sin(Math.PI * Math.min(Math.max(t, 0), 1)) * 1.15 + 0.08;
    const c = this.close;
    const elev = high + (Math.min(high, 0.2 + 0.24 * high) - high) * c;
    const az = Math.PI * t;
    const dir = new THREE.Vector3(Math.cos(az) * Math.cos(elev), Math.sin(elev), 0.45);
    this.sunDir.copy(dir.normalize());
    this.aimShadows(focus);
    this.sun.position.copy(this.sun.target.position).addScaledVector(dir, 90);
    this.sun.color.copy(SUN_LOW).lerp(SUN_HIGH, Math.min(1, high / 0.8)).lerp(SUN_CLOSE, c * 0.85);
    this.sun.intensity = (2.7 + 1.3 * c) * d;

    this.moon.target.position.copy(focus);
    this.moon.position.copy(focus).add(new THREE.Vector3(-30, 70, -25));
    this.moon.intensity = 0.22 * this.night;

    this.hemi.color.copy(HEMI_SKY_DAY).lerp(HEMI_SKY_NIGHT, this.night);
    this.hemi.groundColor.copy(HEMI_GROUND_DAY).lerp(HEMI_GROUND_NIGHT, this.night);
    // Unlit ground at night should be properly dark: that's what makes lights and surprise attacks matter.
    this.hemi.intensity = (1.25 - this.night * 1.13) * (1 - 0.3 * c * d);
    if (this.nvg) {
      // Image intensifier: amplify the starlight into a flat, bright (green-tinted in CSS) picture.
      this.hemi.intensity = Math.max(this.hemi.intensity, 1.1);
      this.hemi.color.copy(HEMI_SKY_DAY);
      this.hemi.groundColor.copy(HEMI_GROUND_DAY);
      this.moon.intensity = Math.max(this.moon.intensity, 0.9);
    }

    // Sky/fog: day → warm dusk tint → night.
    const duskAmount = info.phase === 'dusk' || info.phase === 'dawn' ? Math.sin(Math.PI * info.phaseT) : 0;
    this.sky.copy(DAY_SKY).lerp(NIGHT_SKY, this.night).lerp(DUSK_SKY, duskAmount * 0.55);
    this.zenith.copy(DAY_ZENITH).lerp(NIGHT_ZENITH, this.night).lerp(DUSK_ZENITH, duskAmount * 0.6);
    if (this.sand > 0) {
      // Sand in the air: the sun goes dull and everything takes its colour.
      const k = this.sand;
      this.sandSky.copy(SAND_SKY).multiplyScalar(0.12 + 0.88 * d);
      this.sky.lerp(this.sandSky, 0.92 * k);
      this.zenith.lerp(this.sandSky, 0.85 * k);
      this.sun.intensity *= 1 - 0.72 * k;
      this.hemi.color.lerp(this.sandSky, 0.6 * k);
      this.hemi.intensity *= 1 + 0.25 * k * d;
    }
    const u = this.dome.material.uniforms;
    (u.horizon.value as THREE.Color).copy(this.sky);
    (u.zenith.value as THREE.Color).copy(this.nvg ? this.sky : this.zenith);
    (u.sunDir.value as THREE.Vector3).copy(dir);
    (u.sunColor.value as THREE.Color).copy(this.sun.color);
    u.day.value = d;
    u.close.value = this.close;
    u.night.value = this.nvg ? 0 : this.night;
    (this.scene.background as THREE.Color | null)?.copy(this.sky);
    if (!this.scene.background) this.scene.background = this.sky.clone();
    (this.scene.fog as THREE.Fog).color.copy(this.sky);

    // Artificial lights switch on as daylight fades.
    const lightsOn = Math.min(1, Math.max(0, (0.65 - daylight) / 0.4));
    this.structures.update(lightsOn, focus, dt);
    this.lightsOn = lightsOn;
    this.structures.lampMaterial.emissiveIntensity = 2.2 * lightsOn;
    this.structures.windowMaterial.emissiveIntensity = 0.9 * lightsOn;
  }

  /** The same for the "Best" setting: colours from its palette, and at night the moon takes over from the sun. */
  private richly(info: CycleInfo, focus: THREE.Vector3, dt: number): void {
    const { palette: p, sky } = this.rich!;
    this.time += dt;
    p.set(info);
    const daylight = info.daylight;
    const d = daylight * daylight * (3 - 2 * daylight);
    this.night = 1 - d;
    const c = this.close;
    const elev = p.high + (p.low - p.high) * c;
    // The sun goes round as ever; the moon stands high in the south-west.
    const az = p.moon ? 2.5 : Math.PI * Math.min(1, Math.max(0, (info.hour - 6) / 14));
    const flat = Math.cos(elev);
    const tilt = p.moon ? -0.75 : 0.42;
    const len = Math.hypot(Math.cos(az), tilt);
    const dir = this.sunDir.set((Math.cos(az) / len) * flat, Math.sin(elev), (tilt / len) * flat).normalize();
    const k = this.sand;
    this.aimShadows(focus);
    this.sun.position.copy(this.sun.target.position).addScaledVector(dir, 90);
    this.sun.color.copy(p.sun);
    this.sun.intensity = p.power * (1 - 0.72 * k);
    this.moon.target.position.copy(focus);
    this.moon.position.copy(focus).add(new THREE.Vector3(-30, 70, -25));
    this.moon.intensity = 0;
    this.hemi.color.copy(p.sky);
    this.hemi.groundColor.copy(p.ground);
    this.hemi.intensity = p.fill;
    if (k > 0) {
      this.sandSky.copy(SAND_SKY).multiplyScalar(0.12 + 0.88 * d);
      for (const q of [p.haze, p.middle, p.zenith]) q.lerp(this.sandSky, 0.92 * k);
      p.glow.multiplyScalar(1 - 0.8 * k);
      this.hemi.color.lerp(this.sandSky, 0.6 * k);
    }
    if (this.nvg) {
      this.hemi.intensity = Math.max(this.hemi.intensity, 1.1);
      this.hemi.color.copy(HEMI_SKY_DAY);
      this.hemi.groundColor.copy(HEMI_GROUND_DAY);
      this.moon.intensity = 0.9;
    }
    sky.update(p, dir, this.time, this.nvg || k > 0.3);
    skyUniforms.uSky.value.setScalar(this.nvg ? 0.2 : 0.85);
    skyUniforms.uSkyTop.value.copy(p.middle).lerp(p.zenith, 0.45);
    skyUniforms.uSkyShine.value.copy(p.sun).multiplyScalar(p.power * 0.8);
    (this.scene.background as THREE.Color | null)?.copy(p.haze);
    (this.scene.fog as THREE.Fog).color.copy(p.haze);
    this.structures.update(p.lamps, focus, dt);
    this.lightsOn = p.lamps;
    glowUniforms.uGlowMap.value.z = p.lamps * (this.nvg ? 0.3 : 0.74);
    glowUniforms.uGlowMap.value.w = this.time;
    this.structures.lampMaterial.emissiveIntensity = 3.2 * p.lamps;
    this.structures.windowMaterial.emissiveIntensity = 1.4 * p.lamps;
  }

  /** Centre the shadow map on `focus`; the less ground it covers, the finer the shadows. */
  private aimShadows(focus: THREE.Vector3): void {
    const target = this.sun.target.position.copy(focus);
    if (!this.sun.castShadow) return;
    const shadow = this.sun.shadow;
    const half = this.reach + (19 - this.reach) * this.close;
    if (half !== this.shadowHalf) {
      this.shadowHalf = half;
      const cam = shadow.camera;
      cam.left = cam.bottom = -half;
      cam.right = cam.top = half;
      cam.updateProjectionMatrix();
      // Finer shadows can sit closer to what casts them, so they reach all the way to the feet.
      const wide = Math.max(0, half - 19) / 21;
      shadow.radius = 1 + 1.2 * this.close;
      shadow.normalBias = 0.012 + 0.018 * wide;
      shadow.bias = -0.0003 - 0.0005 * wide;
    }
    // Move in whole shadow-map texels, or edges crawl as the view moves.
    const texel = (half * 2) / shadow.mapSize.x;
    this.right.set(0, 1, 0).cross(this.sunDir).normalize();
    this.over.copy(this.sunDir).cross(this.right);
    const a = target.dot(this.right);
    const b = target.dot(this.over);
    target.addScaledVector(this.right, Math.round(a / texel) * texel - a).addScaledVector(this.over, Math.round(b / texel) * texel - b);
  }

  setFlashlight(on: boolean, pos: THREE.Vector3, target: THREE.Vector3): void {
    this.flashlight.intensity = on ? 26 * this.night : 0;
    this.flashlight.position.copy(pos);
    this.flashlight.target.position.copy(target);
  }
}
