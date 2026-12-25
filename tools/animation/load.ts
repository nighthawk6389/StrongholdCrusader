import * as THREE from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { JOINTS, mapSkeleton, type Joint } from './skeletons';

/** Where every joint of the body is, frame by frame, in the file's own units but with y up. */
export interface Take {
  kind: string;
  fps: number;
  frames: number;
  /** Per joint: x, y, z per frame. */
  pos: Record<Joint, Float64Array>;
  /** Per joint: world rotation (x, y, z, w) per frame. */
  rot: Record<Joint, Float64Array>;
  /** The same with arms out: what the rotations are measured from. */
  rest: { pos: Record<Joint, THREE.Vector3>; rot: Record<Joint, THREE.Quaternion> };
  has: Record<Joint, boolean>;
}

interface Scene {
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
  /** Name of the clip, or the frame, that shows the rest pose, if the file has one. */
  restFrame?: number;
  restClip?: string;
}

/** glTF as text plus its .bin, made into the single-file form the loader reads without a web server. */
function toGlb(json: ArrayBuffer, bin: ArrayBuffer): ArrayBuffer {
  const doc = JSON.parse(new TextDecoder().decode(json)) as { buffers: { uri?: string; byteLength: number }[]; images?: unknown; textures?: unknown; materials?: unknown; meshes?: { primitives: { material?: number }[] }[] };
  delete doc.buffers[0].uri;
  // Pictures aren't needed, and can't be read outside a browser.
  delete doc.images;
  delete doc.textures;
  delete doc.materials;
  for (const m of doc.meshes ?? []) for (const p of m.primitives) delete p.material;
  const text = new TextEncoder().encode(JSON.stringify(doc));
  const a = Math.ceil(text.length / 4) * 4;
  const b = Math.ceil(bin.byteLength / 4) * 4;
  const out = new Uint8Array(12 + 8 + a + 8 + b).fill(0x20, 20, 20 + a);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, a, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  v.setUint32(20 + a, b, true);
  v.setUint32(24 + a, 0x004e4942, true);
  out.set(new Uint8Array(bin), 28 + a);
  return out.buffer;
}

async function parse(name: string, data: ArrayBuffer, bin?: ArrayBuffer): Promise<Scene> {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'bvh') {
    const r = new BVHLoader().parse(new TextDecoder().decode(data));
    const root = new THREE.Group();
    root.add(r.skeleton.bones[0]);
    // The conversion we use put arms-out in the first frame.
    return { root, clips: [r.clip], restFrame: 0 };
  }
  if (ext === 'fbx') {
    const root = new FBXLoader().parse(data, '');
    return { root, clips: root.animations };
  }
  if (ext === 'gltf' || ext === 'glb') {
    const glb = ext === 'glb' ? data : toGlb(data, bin!);
    const g = await new GLTFLoader().parseAsync(glb, '');
    return { root: g.scene, clips: g.animations, restClip: g.animations.find((c) => /t-?pose/i.test(c.name))?.name };
  }
  throw new Error(`Can't read ${name}: only .bvh, .fbx, .gltf and .glb`);
}

/** A file opened once, from which several clips can be read. */
export class Source {
  private bones: THREE.Object3D[] = [];
  private mixer: THREE.AnimationMixer;
  private map: ReturnType<typeof mapSkeleton>;
  private rest: Take['rest'];

  private constructor(private scene: Scene) {
    scene.root.traverse((o) => void this.bones.push(o));
    this.map = mapSkeleton(this.bones.map((b) => b.name));
    this.mixer = new THREE.AnimationMixer(scene.root);
    this.rest = this.readRest();
  }

  static async open(name: string, data: ArrayBuffer, bin?: ArrayBuffer): Promise<Source> {
    return new Source(await parse(name, data, bin));
  }

  get kind(): string {
    return this.map.kind;
  }

  get clips(): { name: string; sec: number }[] {
    return this.scene.clips.map((c) => ({ name: c.name, sec: c.duration }));
  }

  private snap(): Take['rest'] {
    this.scene.root.updateWorldMatrix(true, true);
    const pos = {} as Record<Joint, THREE.Vector3>;
    const rot = {} as Record<Joint, THREE.Quaternion>;
    for (const j of JOINTS) {
      const b = this.bones[this.map.index[j]];
      pos[j] = new THREE.Vector3();
      rot[j] = new THREE.Quaternion();
      if (b) b.matrixWorld.decompose(pos[j], rot[j], new THREE.Vector3());
    }
    return { pos, rot };
  }

  private readRest(): Take['rest'] {
    const { restClip, restFrame, clips, root } = this.scene;
    const clip = restClip ? clips.find((c) => c.name === restClip)! : clips[0];
    if (restClip || restFrame !== undefined) {
      this.pose(clip, 0);
      return this.snap();
    }
    // The pose the skin was fitted in; failing that, the way the bones stand before any animation.
    let skin: THREE.SkinnedMesh | null = null;
    root.traverse((o) => void ((o as THREE.SkinnedMesh).isSkinnedMesh && (skin ??= o as THREE.SkinnedMesh)));
    if (skin) (skin as THREE.SkinnedMesh).skeleton.pose();
    const rest = this.snap();
    const reach = rest.pos.handL.clone().sub(rest.pos.armL);
    const wide = Math.hypot(reach.x, reach.z) / reach.length();
    const leg = rest.pos.footL.clone().sub(rest.pos.thighL);
    if (wide < 0.5 || -leg.y / leg.length() < 0.9) throw new Error('The rest pose has to be standing with the arms out. For Mixamo files, download them "With Skin".');
    return rest;
  }

  private pose(clip: THREE.AnimationClip, t: number): void {
    this.mixer.stopAllAction();
    const a = this.mixer.clipAction(clip);
    a.setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = true;
    a.play();
    this.mixer.setTime(Math.min(t, clip.duration));
  }

  /** Read one clip (the only one, unless named) between two times in seconds, resampled to `fps`. */
  read(opts: { clip?: string; from?: number; to?: number; fps: number }): Take {
    const clip = opts.clip ? this.scene.clips.find((c) => c.name === opts.clip || c.name.endsWith(`|${opts.clip}`)) : this.scene.clips[0];
    if (!clip) throw new Error(`No clip called ${opts.clip}. There are: ${this.scene.clips.map((c) => c.name).join(', ')}`);
    const from = opts.from ?? 0;
    const to = Math.min(opts.to ?? clip.duration, clip.duration);
    const frames = Math.max(1, Math.round((to - from) * opts.fps) + 1);
    const pos = {} as Record<Joint, Float64Array>;
    const rot = {} as Record<Joint, Float64Array>;
    const has = {} as Record<Joint, boolean>;
    for (const j of JOINTS) {
      pos[j] = new Float64Array(frames * 3);
      rot[j] = new Float64Array(frames * 4);
      has[j] = this.map.index[j] >= 0;
    }
    this.pose(clip, from);
    for (let f = 0; f < frames; f++) {
      this.mixer.setTime(Math.min(clip.duration - 1e-5, from + f / opts.fps));
      const s = this.snap();
      for (const j of JOINTS) {
        s.pos[j].toArray(pos[j], f * 3);
        s.rot[j].toArray(rot[j], f * 4);
      }
    }
    return { kind: this.map.kind, fps: opts.fps, frames, pos, rot, rest: this.rest, has };
  }
}
