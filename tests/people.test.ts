import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Crowd, CROWD } from '../src/render/detail/crowd';
import { Crumple, LYING, lyingPose, poseMatrices, type Pose } from '../src/render/detail/fallen';
import { buildModel, PEOPLE } from '../src/render/detail/models';
import { Bone, BONES, REST } from '../src/render/detail/soldierModel';
import { SoldierRig, type SoldierPose } from '../src/render/detail/soldierRig';

const STAND: SoldierPose = { x: 0, y: 0, z: 0, heading: 0, scale: 1, vx: 0, vz: 0, aim: 1, pitch: 0, sinceShot: 9, reload: -1, crouch: 0, hands: 'rifle', ground: null };

const LIMBS: [number, number][] = [
  [Bone.ArmR, Bone.ForeR], [Bone.ForeR, Bone.HandR], [Bone.ArmL, Bone.ForeL], [Bone.ForeL, Bone.HandL],
  [Bone.ThighR, Bone.ShinR], [Bone.ShinR, Bone.FootR], [Bone.ThighL, Bone.ShinL], [Bone.ShinL, Bone.FootL], [Bone.Chest, Bone.Head],
];

function expectWhole(p: Pose, slack = 1e-3): void {
  for (const [a, b] of LIMBS) {
    const rest = new THREE.Vector3(...REST[a]).distanceTo(new THREE.Vector3(...REST[b]));
    expect(Math.abs(p.pos[a].distanceTo(p.pos[b]) - rest)).toBeLessThan(slack);
  }
}

describe('the fallen', () => {
  it('lie on the ground in one piece', () => {
    for (let v = 0; v < LYING; v++) {
      const p = lyingPose(v);
      expectWhole(p);
      p.pos.forEach((j, b) => {
        expect(j.y, `pose ${v} bone ${b}`).toBeGreaterThan(0);
        expect(j.y, `pose ${v} bone ${b}`).toBeLessThan(0.6);
      });
    }
  });

  it('go down from the pose they were hit in without sinking into the ground', () => {
    const rig = new SoldierRig(3);
    rig.update(STAND, 100, 0);
    for (let v = 0; v < LYING; v++) {
      const c = new Crumple(rig, v, 5, 1, 7, 0.4, 1);
      const joint = (b: number): THREE.Vector3 => new THREE.Vector3(...REST[b]).applyMatrix4(new THREE.Matrix4().fromArray(c.matrices, b * 16));
      const start = joint(Bone.Head).y;
      expect(start).toBeGreaterThan(1.8);
      let frames = 0;
      while (c.update(1 / 60)) {
        frames++;
        for (let b = 0; b < BONES; b++) expect(joint(b).y, `pose ${v} bone ${b} frame ${frames}`).toBeGreaterThan(1);
      }
      expect(frames).toBeGreaterThan(20);
      expect(joint(Bone.Head).y).toBeLessThan(1.35);
      expect(Math.hypot(joint(Bone.Hips).x - 5, joint(Bone.Hips).z - 7)).toBeLessThan(0.5);
    }
  });
});

describe('people', () => {
  it('swing free arms, or hold a load in front, without a rifle', () => {
    for (const hands of ['free', 'load'] as const) {
      const rig = new SoldierRig(1);
      let front = -9;
      let back = 9;
      for (let i = 0; i < 120; i++) {
        rig.update({ ...STAND, aim: 0, hands, vz: 1.2 }, 1 / 60);
        for (const b of [Bone.HandL, Bone.HandR]) {
          front = Math.max(front, rig.pos[b].z - rig.pos[Bone.Chest].z);
          back = Math.min(back, rig.pos[b].z - rig.pos[Bone.Chest].z);
        }
      }
      if (hands === 'load') expect(back).toBeGreaterThan(0.2);
      else expect(front - back).toBeGreaterThan(0.2);
    }
  });

  it('come in lighter versions for the distance, all with bones', () => {
    const size: Record<string, number> = {};
    for (const n of PEOPLE.filter((n) => n !== 'soldierHero')) {
      const g = buildModel(n);
      size[n] = g.index!.count / 3;
      expect(g.getAttribute('skinIndex').count).toBe(g.getAttribute('position').count);
      g.computeBoundingBox();
      expect(g.boundingBox!.max.y).toBeGreaterThan(1.7);
    }
    expect(size.soldierFar).toBeLessThan(9000);
    expect(size.soldierFar).toBeLessThan(size.soldierNear * 0.4);
    expect(size.civilianFar).toBeLessThan(size.civilianNear * 0.6);
  });

  it('share one bone texture, a row each, and never overflow it', () => {
    const box = new THREE.BoxGeometry();
    const crowd = new Crowd(new Map([['a', box], ['gear', box]]), ['a', 'gear']);
    const M = new Float32Array(BONES * 16);
    poseMatrices(lyingPose(0), new THREE.Matrix4().makeTranslation(3, 4, 5), M);
    crowd.begin();
    for (let i = 0; i < CROWD + 20; i++) crowd.add(['a', i % 2 ? 'gear' : null], M, new THREE.Color(1, 0, 0), 1);
    crowd.end();
    const [a, gear] = crowd.group.children.map((m) => (m as THREE.Mesh).geometry as THREE.InstancedBufferGeometry);
    expect(a.instanceCount).toBe(CROWD);
    expect(gear.instanceCount).toBe(CROWD / 2);
    expect(gear.getAttribute('aRow').getX(3)).toBe(7);
  });

  it('are cheap enough to pose by the dozen', () => {
    const rigs = Array.from({ length: 120 }, (_, i) => new SoldierRig(i));
    const t = performance.now();
    for (let f = 0; f < 30; f++) for (const r of rigs) r.update({ ...STAND, vz: 1.5 }, 1 / 60);
    // Generous: about 1 ms a frame on an ordinary computer.
    expect((performance.now() - t) / 30).toBeLessThan(8);
  });
});
