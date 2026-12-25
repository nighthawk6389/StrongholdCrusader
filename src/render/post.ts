import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FLAG_WAVE, fortTime } from './detail/materials';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/**
 * Final look on high quality: soft ambient occlusion where things meet the ground and each other,
 * glow around lamps, muzzle flashes, fireballs and the sun, then a gentle colour grade and vignette.
 * The scene renders into an HDR, multisampled target; tone mapping happens in the output pass.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    vignette: { value: 0.55 },
    night: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float vignette;
    uniform float night;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // A touch more contrast and colour.
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.07 - night * 0.12);
      // Warm highlights, slightly cool shadows (cooler still at night).
      c += vec3(0.025, 0.01, -0.02) * smoothstep(0.45, 1.0, l);
      c += vec3(-0.012, -0.002, 0.018 + night * 0.02) * (1.0 - smoothstep(0.0, 0.35, l));
      vec2 d = vUv - 0.5;
      c *= 1.0 - dot(d, d) * vignette;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

/**
 * Close-up only: a gentle depth of field (distance goes soft; your own shoulder too when you aim) and
 * dusty air that glows toward the sun. Works on the HDR image, so highlights blur into soft discs.
 */
const LensShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    near: { value: 0.1 },
    far: { value: 400 },
    texel: { value: new THREE.Vector2() },
    amount: { value: 0 },
    aim: { value: 0 },
    haze: { value: 0 },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunColor: { value: new THREE.Color() },
    invProj: { value: new THREE.Matrix4() },
    camWorld: { value: new THREE.Matrix4() },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float near;
    uniform float far;
    uniform vec2 texel;
    uniform float amount;
    uniform float aim;
    uniform float haze;
    uniform vec3 sunDir;
    uniform vec3 sunColor;
    uniform mat4 invProj;
    uniform mat4 camWorld;
    varying vec2 vUv;
    float dist(vec2 uv) {
      float d = texture2D(tDepth, uv).x;
      return near * far / (far - d * (far - near));
    }
    /** Blur radius 0..1 at a distance. */
    float soft(float z) {
      // The sky stays crisp (stars would turn into discs).
      float bg = smoothstep(16.0, 85.0, z) * 0.75 * step(z, far * 0.97);
      float fg = (1.0 - smoothstep(0.7, 1.9, z)) * aim;
      return max(bg, fg);
    }
    void main() {
      vec4 mid = texture2D(tDiffuse, vUv);
      float z = dist(vUv);
      float r = soft(z) * amount;
      vec3 sum = mid.rgb;
      float w = 1.0;
      if (r > 0.04) {
        // Radius in pixels of a 720-line picture.
        float px = r * 4.2 / (720.0 * texel.y);
        for (int i = 1; i < 20; i++) {
          float a = float(i) * 2.39996;
          vec2 o = vec2(cos(a), sin(a)) * sqrt(float(i) / 19.0) * px * texel;
          float sz = dist(vUv + o);
          // Sharp things in front must not smear into the background.
          float k = sz < z * 0.8 ? soft(sz) * amount : 1.0;
          sum += min(texture2D(tDiffuse, vUv + o).rgb, vec3(12.0)) * k;
          w += k;
        }
      }
      vec3 c = sum / w;
      vec4 v = invProj * vec4(vUv * 2.0 - 1.0, 0.5, 1.0);
      vec3 dir = normalize(mat3(camWorld) * (v.xyz / v.w));
      float s = max(dot(dir, sunDir), 0.0);
      float air = 1.0 - exp(-min(z, 160.0) * 0.011);
      // (The sky has its own glow round the sun. Keep this subtle: enemies out there must stay visible.)
      c += sunColor * air * haze * (0.015 + 0.05 * pow(s, 4.0) + 0.06 * pow(s, 24.0)) * step(z, far * 0.97);
      gl_FragColor = vec4(c, mid.a);
    }`,
};

/** How strongly the close-up lens applies, and the light it catches. */
export interface Lens {
  amount: number;
  aim: number;
  /** Dusty glow (0 at night). */
  haze: number;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
}

export class PostFx {
  private composer: EffectComposer;
  private ao: GTAOPass;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private lens: ShaderPass;
  /** AO resolution relative to the drawing buffer (half on high-DPI screens: it's soft anyway). */
  private aoScale: number;
  private size = new THREE.Vector2();

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));

    this.aoScale = renderer.getPixelRatio() > 1.2 ? 0.5 : 1;
    this.ao = new GTAOPass(scene, camera, 1, 1);
    this.ao.blendIntensity = 0.85;
    this.ao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.3, thickness: 1.8, scale: 1.25, samples: 12 });
    this.ao.updatePdMaterial({ radius: 6, rings: 2, samples: 12 });
    // Billboards and see-through effects (beams, halos, smoke, water, ghosts) must not cast AO.
    const pass = this.ao as unknown as { _overrideVisibility: () => void; _visibilityCache: THREE.Object3D[] };
    pass._overrideVisibility = () => {
      const cache = pass._visibilityCache;
      scene.traverseVisible((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        const hide =
          (o as THREE.Points).isPoints ||
          (o as THREE.Line).isLine ||
          (o as THREE.Sprite).isSprite ||
          (m && !Array.isArray(m) && (m.transparent || m.blending === THREE.AdditiveBlending)) ||
          o.userData.noAO === true;
        if (hide) cache.push(o);
      });
      for (const o of cache) o.visible = false;
    };
    const baseSetSize = this.ao.setSize.bind(this.ao);
    this.ao.setSize = (w: number, h: number) => baseSetSize(Math.max(1, Math.round(w * this.aoScale)), Math.max(1, Math.round(h * this.aoScale)));
    // This pass also provides the depth for the close-up blur: draw both sides of thin things (canvas,
    // sheet metal) and wave the flags exactly like the visible picture does.
    const normals = (this.ao as unknown as { normalMaterial: THREE.MeshNormalMaterial }).normalMaterial;
    normals.side = THREE.DoubleSide;
    normals.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = fortTime;
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', `attribute vec2 aMat;\nuniform float uTime;\nvoid main() {`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + FLAG_WAVE);
    };
    this.composer.addPass(this.ao);

    this.lens = new ShaderPass(LensShader);
    this.lens.enabled = false;
    this.composer.addPass(this.lens);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.45, 1.25);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
  }

  setSize(w: number, h: number): void {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  /** `night` 0..1: lights glow more after dark, when they're the brightest things around. */
  render(dt: number, night: number, lens?: Lens): void {
    this.lens.enabled = !!lens && lens.amount > 0;
    if (lens && this.lens.enabled) {
      const u = this.lens.uniforms;
      const cam = this.camera;
      u.tDepth.value = (this.ao as unknown as { depthTexture: THREE.Texture }).depthTexture;
      u.near.value = cam.near;
      u.far.value = cam.far;
      const size = this.renderer.getDrawingBufferSize(this.size);
      (u.texel.value as THREE.Vector2).set(1 / size.x, 1 / size.y);
      u.amount.value = lens.amount;
      u.aim.value = lens.aim;
      u.haze.value = lens.haze * lens.amount;
      (u.sunDir.value as THREE.Vector3).copy(lens.sunDir);
      (u.sunColor.value as THREE.Color).copy(lens.sunColor);
      (u.invProj.value as THREE.Matrix4).copy(cam.projectionMatrixInverse);
      (u.camWorld.value as THREE.Matrix4).copy(cam.matrixWorld);
    }
    this.bloom.threshold = 1.25 - 0.45 * night;
    this.bloom.strength = 0.3 + 0.22 * night;
    this.ao.blendIntensity = 1 - 0.4 * night;
    this.grade.uniforms.night.value = night;
    this.composer.render(dt);
  }
}
