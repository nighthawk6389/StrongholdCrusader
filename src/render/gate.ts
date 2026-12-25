import * as THREE from 'three';
import { SHADOW_INSTANCED, SHADOW_PLAIN } from './shadowShaders';

interface Program {
  isReady?: () => boolean;
}

/** One material on one kind of object: that combination is one shader (or a few, one per set of lights). */
interface Entry {
  material: THREE.Material;
  /** Stands in for the object when its shader is built. */
  object: THREE.Object3D;
  scene: THREE.Object3D;
  camera: THREE.Camera;
  target: THREE.WebGLRenderTarget | null;
  /** When it was sent off to be built (0 = not yet). */
  asked: number;
  /** The shaders it needs, and the one it draws with. */
  programs: Program[];
  program: Program | undefined;
  /** It has been drawn at least once. */
  used: boolean;
}

/** Give up waiting for a shader after this long and draw with it anyway (ms). */
const PATIENCE = 20_000;

/**
 * Keeps new shaders from freezing the page, or the whole browser, whose tabs share one connection to the
 * graphics card. A shader takes anything from a few to hundreds of milliseconds to build, and using one that
 * isn't finished makes everything wait for it. So whatever needs a new shader is left out of the picture
 * until its shader has been built in the background, and only a few are used for the first time in any one
 * frame (many graphics drivers do the last part of the work then).
 *
 * It sits between three.js and its drawing function, so it covers everything: the scene, shadows and
 * full-screen passes.
 */
export class ShaderGate {
  /** How many new shaders may be used for the first time in one frame. */
  budget = 2;
  /** Time to spend per frame on sending shaders off to be built (ms). */
  effort = 5;
  /** Draws left out of the current frame because their shader wasn't ready. */
  skipped = 0;
  /** Goes up with every new combination, so prepared sets of lights know they're out of date. */
  version = 0;
  private known = new Map<THREE.Material, (Entry | undefined)[]>();
  private queue: Entry[] = [];
  private left = 0;
  /** Shaders that have been drawn with. Many materials can share one. */
  private seen = new WeakSet<Program>();
  private sync: WebGLSync | null = null;
  private syncAt = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.Camera,
    /** What the scene is drawn into (that also decides which shader is needed). */
    private target: () => THREE.WebGLRenderTarget | null,
  ) {
    const draw = renderer.renderBufferDirect.bind(renderer);
    renderer.renderBufferDirect = (cam, scene, geometry, material, object, group) => {
      // Shadows: three.js builds a new shader for these whenever the lights change. Ours never need one.
      if ((material as THREE.MeshDepthMaterial).isMeshDepthMaterial) {
        const own = (object as THREE.InstancedMesh).isInstancedMesh ? SHADOW_INSTANCED : SHADOW_PLAIN;
        own.side = material.side;
        material = own;
      }
      if (this.admit(material, object, scene as unknown as THREE.Object3D | null, cam)) draw(cam, scene, geometry, material, object, group);
    };
  }

  /** Call before drawing a frame. */
  begin(): void {
    this.skipped = 0;
    this.left = this.budget;
  }

  /** Send the next few shaders off to be built. Call after drawing a frame (never in the middle of one). */
  work(): void {
    const until = performance.now() + this.effort;
    while (this.queue.length && performance.now() < until) {
      const e = this.queue.shift()!;
      this.compile(e);
      const p = this.props(e.material);
      e.asked = performance.now();
      e.programs = [...(p.programs?.values() ?? [])];
      e.program = p.currentProgram;
    }
  }

  /**
   * Get the shaders of these things built before they're shown. Resolves once they can be drawn (which
   * takes `work()` being called every frame).
   */
  async prime(things: readonly THREE.Object3D[]): Promise<void> {
    const mine: Entry[] = [];
    for (const t of things) {
      t.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (!m) return;
        for (const material of Array.isArray(m) ? m : [m]) mine.push(this.entry(material, o, this.scene, this.camera, this.target()));
        const shadow = (o as THREE.Mesh).customDepthMaterial;
        if (shadow) mine.push(this.entry(shadow, o, this.scene, this.camera, this.target()));
      });
    }
    await this.settled(mine);
  }

  /** The same for a full-screen pass. */
  primePass(material: THREE.Material, quad: THREE.Mesh, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null): void {
    this.entry(material, quad, quad, camera, target);
  }

  /**
   * Build the scene's shaders for another set of lights, a few at a time. `during` runs its argument with
   * those lights switched on.
   */
  async rebuild(during: (build: () => void) => void): Promise<void> {
    // One of each shader that has lights in it. (The others stay in use as they are: building them again
    // would put the new, unfinished version on screen.)
    const one = new Map<Program, Entry>();
    for (const list of this.known.values()) {
      for (const e of list) if (e?.program && e.scene === this.scene && this.props(e.material).needsLights) one.set(e.program, e);
    }
    const programs: Program[] = [];
    const all = [...one.values()];
    while (all.length) {
      during(() => {
        const until = performance.now() + this.effort;
        do {
          const e = all.pop()!;
          this.compile(e);
          programs.push(...(this.props(e.material).programs?.values() ?? []));
        } while (all.length && performance.now() < until);
      });
      await pause(8);
    }
    const since = performance.now();
    while (!programs.every(isReady) && performance.now() - since < PATIENCE) await pause(20);
  }

  /** Shaders still being built. */
  get waiting(): number {
    let n = 0;
    for (const list of this.known.values()) for (const e of list) if (e && !this.ready(e)) n++;
    return n;
  }

  /** How many different shaders are known. */
  get total(): number {
    let n = 0;
    for (const list of this.known.values()) for (const e of list) if (e) n++;
    return n;
  }

  /** Remember this point in the graphics card's work, for `idle`. */
  mark(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.sync) gl.deleteSync(this.sync);
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.syncAt = performance.now();
    gl.flush();
  }

  /** Has the graphics card finished everything up to the last `mark`? (Piling on more is what makes a computer hang.) */
  get idle(): boolean {
    if (!this.sync) return true;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl.getSyncParameter(this.sync, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - this.syncAt < 10_000 && !gl.isContextLost()) return false;
    gl.deleteSync(this.sync);
    this.sync = null;
    return true;
  }

  /** May this be drawn now? */
  private admit(material: THREE.Material, object: THREE.Object3D, scene: THREE.Object3D | null, camera: THREE.Camera): boolean {
    if (material.userData.direct) return true;
    const e = this.entry(material, object, scene ?? this.scene, scene ? camera : this.camera, this.renderer.getRenderTarget());
    if (e.used) return true;
    if (this.ready(e)) {
      const fresh = !!e.program && !this.seen.has(e.program);
      if (!fresh || this.left > 0) {
        if (fresh) this.left--;
        if (e.program) this.seen.add(e.program);
        e.used = true;
        return true;
      }
    }
    this.skipped++;
    return false;
  }

  private entry(material: THREE.Material, object: THREE.Object3D, scene: THREE.Object3D, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null): Entry {
    let list = this.known.get(material);
    if (!list) {
      this.known.set(material, (list = []));
      material.addEventListener('dispose', () => this.known.delete(material));
    }
    const im = object as THREE.InstancedMesh;
    const kind = im.isInstancedMesh ? (im.instanceColor ? 2 : 1) : 0;
    let e = list[kind];
    if (!e) {
      const stand = Object.create(object, { material: { value: material } }) as THREE.Object3D;
      e = list[kind] = { material, object: stand, scene, camera, target, asked: 0, programs: [], program: undefined, used: false };
      this.queue.push(e);
      this.version++;
    }
    return e;
  }

  private ready(e: Entry): boolean {
    return e.asked > 0 && (e.programs.every(isReady) || performance.now() - e.asked > PATIENCE);
  }

  private props(m: THREE.Material): { programs?: Map<string, Program>; currentProgram?: Program; needsLights?: boolean } {
    return this.renderer.properties.get(m) as ReturnType<ShaderGate['props']>;
  }

  private compile(e: Entry): void {
    const r = this.renderer;
    const before = r.getRenderTarget();
    const layer = r.getActiveCubeFace();
    r.setRenderTarget(e.target);
    // (It only ever walks through what it's given.)
    const only = { traverse: (f: (o: THREE.Object3D) => void) => f(e.object), traverseVisible: () => undefined };
    r.compile(only as unknown as THREE.Object3D, e.camera, e.scene as THREE.Scene);
    r.setRenderTarget(before, layer);
  }

  private async settled(list: readonly Entry[]): Promise<void> {
    while (!list.every((e) => this.ready(e))) await pause(20);
  }
}

const isReady = (p: Program): boolean => !p.isReady || p.isReady();
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
