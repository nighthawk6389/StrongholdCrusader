import * as THREE from 'three';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/**
 * Draws repeating surface textures (slopes, height, tone) on the graphics card, in two passes: first the
 * height and tone of every point, then the slopes, by comparing neighbours. (Working the height out
 * again for each neighbour in a single pass makes a shader so long that some computers need many seconds to
 * build it.)
 */
export class Relief {
  private height: THREE.WebGLRenderTarget;
  private first: THREE.ShaderMaterial;
  private second: THREE.ShaderMaterial;
  private quad: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private cam = new THREE.Camera();
  private asked = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    size: number,
    /** Defines `vec2 surface(vec2 uv)`: height and tone. */
    surface: string,
    /** Sets `gl_FragColor` from `s` (here), `sx`/`sl` (right/left) and `sy`/`sd` (up/down), `e` apart. */
    shade: string,
    private uniforms: Record<string, THREE.IUniform> = {},
  ) {
    const exact = renderer.extensions.has('EXT_color_buffer_float');
    this.height = new THREE.WebGLRenderTarget(size, size, {
      type: exact ? THREE.FloatType : THREE.HalfFloatType,
      format: THREE.RGFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    const pass = (fragmentShader: string, own: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial => {
      const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, vertexShader: VERTEX, fragmentShader, uniforms: { ...uniforms, ...own } });
      m.userData.direct = true; // we wait for it ourselves
      return m;
    };
    this.first = pass(`precision highp float;\nvarying vec2 vUv;\n${surface}\nvoid main() { gl_FragColor = vec4(surface(vUv), 0.0, 1.0); }`);
    this.second = pass(
      /* glsl */ `precision highp float;
      uniform highp sampler2D tHeight;
      ${Object.keys(uniforms).includes('tile') ? 'uniform float tile;' : ''}
      vec2 at(ivec2 p) { return texelFetch(tHeight, (p + ${size}) % ${size}, 0).rg; }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy);
        const float e = 1.0 / ${size}.0;
        vec2 s = at(p);
        vec2 sx = at(p + ivec2(1, 0));
        vec2 sy = at(p + ivec2(0, 1));
        vec2 sl = at(p - ivec2(1, 0));
        vec2 sd = at(p - ivec2(0, 1));
        ${shade}
      }`,
      { tHeight: { value: this.height.texture } },
    );
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2) as THREE.BufferGeometry, this.first as THREE.Material);
    this.quad.frustumCulled = false;
  }

  /** Start building the shaders; true once they can be used without a wait. */
  ready(target: THREE.WebGLRenderTarget): boolean {
    const r = this.renderer;
    if (!this.asked) {
      this.asked = performance.now();
      const before = r.getRenderTarget();
      for (const [m, to] of [[this.first, this.height], [this.second, target]] as const) {
        this.quad.material = m;
        r.setRenderTarget(to);
        r.compile(this.quad, this.cam);
      }
      r.setRenderTarget(before);
    }
    if (performance.now() - this.asked > 20_000) return true;
    for (const m of [this.first, this.second]) {
      const programs = (r.properties.get(m) as { programs?: Map<string, { isReady?: () => boolean }> }).programs;
      for (const p of programs?.values() ?? []) if (p.isReady && !p.isReady()) return false;
    }
    return true;
  }

  draw(target: THREE.WebGLRenderTarget, layer = 0, values: Record<string, unknown> = {}): void {
    const r = this.renderer;
    for (const [k, v] of Object.entries(values)) this.uniforms[k].value = v;
    const before = r.getRenderTarget();
    this.quad.material = this.first;
    r.setRenderTarget(this.height);
    r.render(this.quad, this.cam);
    this.quad.material = this.second;
    r.setRenderTarget(target, layer);
    r.render(this.quad, this.cam);
    r.setRenderTarget(before);
  }

  dispose(): void {
    this.quad.geometry.dispose();
    this.first.dispose();
    this.second.dispose();
    this.height.dispose();
  }
}
