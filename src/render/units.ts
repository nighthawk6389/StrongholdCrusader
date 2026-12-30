import * as THREE from 'three';
import type { Sim } from '../sim/sim';
import { UNIT_TYPES, UnitKind } from '../sim/unitTypes';
import { CARRY_LOG, MAX_UNITS, Posture } from '../sim/units';
import { Res } from '../sim/structures';
import { box, cylinder, merge, sphere } from './geometry';
import { COLORS, COMMANDER_TINT, TEAM_COLORS } from './palette';
import { detailMaterial } from './detail/detailMaterial';
import { buildOf, IDLE_COLOR, LOOKS, lookOf, OPERATOR_SIDES, shirtOf } from './looks';
import { figureCivilian, FIGURE_TROUSERS, figureGear, figureLeg, figureLoad, figureRifle, figureTeam, sideTone } from './detail/figures';

const HIP_Y = 0.46;
const HIP_X = 0.085;

/** A special-forces operator but for the legs: lean, slim carrier and pack, cut-away helmet with the goggles swung up, short carbine. */
function operator({ look: o, helmet, owner }: (typeof OPERATOR_SIDES)[number]): THREE.BufferGeometry {
  const theirs = owner === 2;
  const kit = sideTone(o.carrier, owner, 0.35);
  const patch = sideTone(0x202020, owner, 0.85);
  const fit = theirs ? 0x1d1e20 : 0x8b7a55;
  return merge([
    box(0.27, 0.36, 0.16, 0, 0.66, 0, o.shirt),
    box(0.22, 0.24, 0.23, 0, 0.71, 0, kit),
    box(0.18, 0.09, 0.05, 0, 0.65, 0.13, o.pouch),
    box(0.16, 0.18, 0.05, 0, 0.72, -0.135, sideTone(o.pouch, owner, 0.3)),
    box(0.1, 0.05, 0.01, 0, 0.77, -0.165, patch),
    box(0.3, 0.06, 0.21, 0, 0.49, 0, o.strap),
    box(0.04, 0.13, 0.07, -0.16, 0.42, 0, o.hard), // pistol
    box(0.075, 0.08, 0.32, -0.155, 0.74, 0.13, o.cloth),
    box(0.075, 0.08, 0.29, 0.16, 0.73, 0.1, o.cloth),
    box(0.08, 0.05, 0.06, -0.157, 0.765, 0.04, patch),
    box(0.08, 0.05, 0.06, 0.162, 0.755, 0.02, patch),
    box(0.15, 0.17, 0.16, 0, 0.93, 0, theirs ? 0x18191b : o.skin),
    theirs ? box(0.13, 0.05, 0.03, 0, 0.945, 0.08, 0x4a130c) : box(0.155, 0.08, 0.1, 0, 0.88, 0.04, 0x261d17), // glasses, beard
    box(0.19, 0.09, 0.22, 0, 1.035, -0.005, helmet),
    box(0.17, 0.07, 0.05, 0, 0.97, -0.09, helmet),
    box(0.21, 0.07, 0.05, 0, 0.95, 0, o.hard), // headset
    box(0.07, 0.015, 0.14, 0, 1.085, -0.03, patch),
    box(0.03, 0.03, 0.06, 0, 1.075, 0.115, o.hard),
    box(0.09, 0.07, 0.04, 0, 1.115, 0.13, 0x1a1b1a, { rx: -0.5 }), // goggles
    box(0.04, 0.06, 0.4, 0.08, 0.76, 0.22, fit),
    box(0.03, 0.11, 0.05, 0.08, 0.69, 0.22, theirs ? 0x141416 : 0x2b2b29),
    box(0.035, 0.04, 0.1, 0.08, 0.81, 0.16, 0x151617),
    box(0.04, 0.04, 0.16, 0.08, 0.765, 0.5, theirs ? 0x141517 : 0x2b2b29),
  ]);
}

/** Procedural low-poly soldier, split so team colour and walk cycle can be applied per instance. */
function soldierParts(): { team: THREE.BufferGeometry; gear: THREE.BufferGeometry[]; leg: THREE.BufferGeometry } {
  const team = merge([
    box(0.36, 0.4, 0.22, 0, 0.66, 0, 0xffffff), // vest
    box(0.25, 0.11, 0.26, 0, 1.04, 0.01, 0xd6d6d6), // helmet
    box(0.09, 0.09, 0.34, -0.16, 0.74, 0.14, 0xe8e8e8), // left arm
    box(0.09, 0.09, 0.3, 0.17, 0.72, 0.1, 0xe8e8e8), // right arm
  ]);
  const head = (): THREE.BufferGeometry => box(0.18, 0.18, 0.18, 0, 0.94, 0, COLORS.skin);
  const band = (): THREE.BufferGeometry => box(0.2, 0.05, 0.02, 0, 0.97, 0.1, 0x1c1c1c);
  // One gear set per soldier type (see GEAR_VARIANT).
  const gear = [
    merge([head(), box(0.26, 0.28, 0.12, 0, 0.68, -0.17, COLORS.pack), box(0.05, 0.07, 0.62, 0.08, 0.76, 0.32, COLORS.rifle), band()]),
    merge([
      head(),
      box(0.3, 0.3, 0.14, 0, 0.66, -0.18, 0x3f4a34),
      box(0.09, 0.11, 0.78, 0.1, 0.74, 0.36, 0x1a1a1a),
      box(0.14, 0.12, 0.12, 0.1, 0.62, 0.22, 0x3a3f2a),
      band(),
    ]),
    merge([
      head(),
      box(0.22, 0.24, 0.1, 0, 0.68, -0.16, 0x4a5a32),
      box(0.04, 0.05, 0.92, 0.08, 0.78, 0.4, 0x2b2620),
      box(0.05, 0.06, 0.22, 0.08, 0.84, 0.3, 0x111111),
      box(0.27, 0.06, 0.27, 0, 1.06, 0.01, 0x55673a),
    ]),
    merge([
      head(),
      box(0.3, 0.32, 0.16, 0, 0.67, -0.18, 0xc86a2a),
      box(0.12, 0.12, 0.12, -0.12, 0.88, -0.2, 0xd8b04a),
      box(0.05, 0.07, 0.46, 0.08, 0.76, 0.26, COLORS.rifle),
      band(),
    ]),
    operator(OPERATOR_SIDES[0]),
    // AT specialist: launcher tube over the shoulder, spare rocket on the back.
    merge([
      head(),
      box(0.28, 0.3, 0.14, 0, 0.66, -0.17, 0x4f5a3a),
      box(0.1, 0.1, 0.95, 0.15, 0.95, 0.05, 0x3d4a2c),
      box(0.13, 0.13, 0.12, 0.15, 0.95, 0.5, 0x2a2a28),
      box(0.07, 0.07, 0.5, -0.06, 0.78, -0.26, 0x6a5a3a),
      band(),
    ]),
    // Commander: a rifleman's kit and an officer's cap.
    merge([
      head(),
      box(0.26, 0.28, 0.12, 0, 0.68, -0.17, COLORS.pack),
      box(0.05, 0.07, 0.62, 0.08, 0.76, 0.32, COLORS.rifle),
      box(0.28, 0.05, 0.29, 0, 1.075, 0.01, 0x5c211b),
      box(0.38, 0.07, 0.38, 0, 1.13, 0.01, 0xd3bf8c),
      box(0.22, 0.02, 0.1, 0, 1.045, 0.18, 0x17171a),
    ]),
    operator(OPERATOR_SIDES[1]),
  ];
  const leg = merge([
    box(0.13, 0.4, 0.15, 0, -0.2, 0, COLORS.pants),
    box(0.14, 0.08, 0.21, 0, -0.42, 0.03, COLORS.boots),
  ]);
  return { team, gear, leg };
}

/** Drones: [recon quadcopter, strike "dart"]; the white parts take the team tint. Plus rotor discs. */
function droneParts(): { bodies: THREE.BufferGeometry[]; rotors: THREE.BufferGeometry[] } {
  const arm = (a: number): THREE.BufferGeometry => box(0.62, 0.035, 0.05, 0, 0, 0, 0x5a5a56, { ry: a });
  const motor = (x: number, z: number): THREE.BufferGeometry => cylinder(0.04, 0.045, 0.07, x, 0.03, z, 0x1c1c1c, 6);
  const d = 0.22;
  const recon = merge([
    box(0.26, 0.09, 0.3, 0, 0, 0, 0xffffff),
    box(0.2, 0.05, 0.22, 0, 0.06, -0.02, 0xd8d8d8),
    arm(Math.PI / 4),
    arm(-Math.PI / 4),
    motor(d, d),
    motor(-d, d),
    motor(d, -d),
    motor(-d, -d),
    sphere(0.06, 0, -0.07, 0.12, 0x151515),
    box(0.03, 0.03, 0.02, 0, -0.07, 0.18, 0x7ad0ff),
  ]);
  const strike = merge([
    box(0.1, 0.1, 0.62, 0, 0, 0, 0x4a4f3c),
    box(0.11, 0.11, 0.12, 0, 0, 0.34, 0xffffff),
    box(0.06, 0.06, 0.06, 0, 0, 0.43, 0xd04030),
    box(0.86, 0.02, 0.13, 0, 0.02, 0.02, 0x3c4030),
    box(0.3, 0.02, 0.08, 0, 0.02, -0.28, 0x3c4030),
    box(0.02, 0.16, 0.08, 0, 0.06, -0.28, 0x3c4030),
  ]);
  const disc = (x: number, y: number, z: number, r: number, rot?: { rx?: number }): THREE.BufferGeometry =>
    cylinder(r, r, 0.006, x, y, z, 0xffffff, 12, rot);
  const reconRotors = merge([disc(d, 0.075, d, 0.15), disc(-d, 0.075, d, 0.15), disc(d, 0.075, -d, 0.15), disc(-d, 0.075, -d, 0.15)]);
  const strikeRotor = merge([disc(0, 0, -0.33, 0.13, { rx: Math.PI / 2 })]);
  return { bodies: [recon, strike], rotors: [reconRotors, strikeRotor] };
}

/** Vehicles: [armored car, battle tank, howitzer]. White parts take the team tint. */
function vehicleParts(): THREE.BufferGeometry[] {
  const OLIVE = 0x5c6446;
  const DARK = 0x2b2d26;
  const wheel = (x: number, z: number): THREE.BufferGeometry => cylinder(0.2, 0.2, 0.14, x, 0.2, z, 0x1c1c1c, 8, { rz: Math.PI / 2 });
  const car = merge([
    box(0.9, 0.42, 1.55, 0, 0.5, 0, OLIVE),
    box(0.8, 0.26, 0.7, 0, 0.84, -0.1, 0x6a7252),
    box(0.5, 0.12, 0.05, 0, 0.88, 0.26, 0x1e2a30),
    cylinder(0.16, 0.18, 0.14, 0, 1.03, -0.1, DARK, 8),
    box(0.05, 0.05, 0.5, 0, 1.06, 0.18, 0x151515),
    wheel(-0.47, 0.52),
    wheel(0.47, 0.52),
    wheel(-0.47, -0.52),
    wheel(0.47, -0.52),
  ]);
  const tank = merge([
    // Tracks and hull
    box(0.32, 0.36, 2.0, -0.62, 0.2, 0, 0x262622),
    box(0.32, 0.36, 2.0, 0.62, 0.2, 0, 0x262622),
    box(1.0, 0.36, 1.85, 0, 0.42, 0, OLIVE),
    box(1.28, 0.08, 1.95, 0, 0.62, 0, 0x4e563a),
    // Turret, mantlet and main gun
    box(0.82, 0.32, 0.92, 0, 0.82, -0.12, 0x656d4d),
    box(0.3, 0.24, 0.16, 0, 0.82, 0.38, DARK),
    cylinder(0.055, 0.065, 1.35, 0, 0.84, 1.08, 0x2a2b25, 8, { rx: Math.PI / 2 }),
    cylinder(0.09, 0.09, 0.16, 0, 0.84, 1.72, 0x2a2b25, 8, { rx: Math.PI / 2 }),
    box(0.22, 0.12, 0.22, 0.24, 1.04, -0.3, DARK),
  ]);
  const howitzer = merge([
    cylinder(0.32, 0.32, 0.12, -0.5, 0.32, 0.1, 0x1c1c1c, 10, { rz: Math.PI / 2 }),
    cylinder(0.32, 0.32, 0.12, 0.5, 0.32, 0.1, 0x1c1c1c, 10, { rz: Math.PI / 2 }),
    box(0.9, 0.1, 0.3, 0, 0.36, 0.1, OLIVE),
    box(0.5, 0.42, 0.06, 0, 0.6, 0.3, 0x6a7252),
    box(0.3, 0.26, 0.45, 0, 0.52, 0.05, OLIVE),
    // Split trail
    box(0.08, 0.08, 1.1, -0.22, 0.14, -0.55, OLIVE, { ry: 0.18 }),
    box(0.08, 0.08, 1.1, 0.22, 0.14, -0.55, OLIVE, { ry: -0.18 }),
    // Long barrel raised for a lob
    cylinder(0.06, 0.075, 1.9, 0, 1.0, 0.75, 0x2a2b25, 8, { rx: Math.PI / 2 - 0.55 }),
  ]);
  const breacher = merge([
    // Tracks and a boxy hull
    box(0.3, 0.34, 1.8, -0.6, 0.19, -0.05, 0x262622),
    box(0.3, 0.34, 1.8, 0.6, 0.19, -0.05, 0x262622),
    box(1.0, 0.5, 1.6, 0, 0.5, -0.1, OLIVE),
    box(0.62, 0.36, 0.6, -0.12, 0.93, -0.35, 0x6a7252),
    box(0.4, 0.1, 0.04, -0.12, 0.98, -0.04, 0x1e2a30),
    // Dozer blade on push arms
    box(1.45, 0.48, 0.1, 0, 0.3, 1.0, 0x8a7a3a, { rx: -0.2 }),
    box(1.45, 0.06, 0.16, 0, 0.06, 1.04, 0x3a3a34),
    box(0.08, 0.08, 0.5, -0.45, 0.32, 0.74, DARK),
    box(0.08, 0.08, 0.5, 0.45, 0.32, 0.74, DARK),
    // Crane arm folded over the back deck, and a roof gun
    box(0.1, 0.1, 1.1, 0.32, 1.0, -0.25, 0xc9a23a, { rx: 0.25 }),
    box(0.04, 0.04, 0.4, -0.12, 1.16, -0.2, 0x151515),
  ]);
  const truck = merge([
    box(0.92, 0.14, 2.3, 0, 0.36, -0.03, DARK),
    box(0.6, 0.36, 0.6, 0, 0.56, 0.86, OLIVE),
    box(0.8, 0.72, 0.5, 0, 0.74, 0.33, OLIVE),
    box(0.68, 0.2, 0.04, 0, 0.94, 0.58, 0x1e2a30),
    box(0.94, 0.26, 1.24, 0, 0.54, -0.58, 0x7d6242),
    box(0.92, 0.6, 1.22, 0, 0.95, -0.58, 0x857a54),
    ...[0.86, -0.42, -0.86].flatMap((z) => [wheel(-0.42, z), wheel(0.42, z)]),
  ]);
  return [car, tank, howitzer, breacher, truck];
}

/** Team-coloured markings for each vehicle (tinted per instance; the rest keeps its paint). */
function vehicleTeamParts(): THREE.BufferGeometry[] {
  return [
    merge([box(0.82, 0.08, 0.2, 0, 0.62, 0.8, 0xffffff), box(0.06, 0.2, 0.8, -0.46, 0.55, 0, 0xffffff), box(0.06, 0.2, 0.8, 0.46, 0.55, 0, 0xffffff)]),
    merge([box(1.0, 0.1, 0.2, 0, 0.5, 0.95, 0xffffff), box(0.6, 0.1, 0.05, 0, 0.9, -0.59, 0xffffff), box(0.06, 0.12, 0.6, -0.42, 0.84, -0.12, 0xffffff), box(0.06, 0.12, 0.6, 0.42, 0.84, -0.12, 0xffffff)]),
    merge([box(0.46, 0.06, 0.06, 0, 0.82, 0.32, 0xffffff), box(0.3, 0.05, 0.3, 0, 0.66, 0.05, 0xffffff)]),
    merge([box(0.06, 0.18, 1.2, -0.51, 0.55, -0.1, 0xffffff), box(0.06, 0.18, 1.2, 0.51, 0.55, -0.1, 0xffffff), box(0.64, 0.06, 0.2, -0.12, 1.12, -0.55, 0xffffff)]),
    merge([box(0.84, 0.16, 0.26, 0, 0.62, 0.3, 0xffffff), box(0.3, 0.03, 0.2, 0, 0.76, 0.86, 0xffffff)]),
  ];
}

/** Half the looks are plenty for the simple figures: one of each hat. */
const SIMPLE_LOOKS = LOOKS.slice(0, 4);

const VEHICLE_VARIANT: Record<number, number> = { [UnitKind.ArmoredCar]: 0, [UnitKind.Tank]: 1, [UnitKind.Howitzer]: 2, [UnitKind.Breacher]: 3, [UnitKind.Truck]: 4 };

/** Civilians: shirt (tinted per job or person) and a head for each of the looks. Legs are shared with soldiers. */
function civilianParts(): { shirt: THREE.BufferGeometry; heads: THREE.BufferGeometry[] } {
  const shirt = merge([
    box(0.32, 0.38, 0.2, 0, 0.64, 0, 0xffffff),
    box(0.08, 0.32, 0.09, -0.2, 0.62, 0.02, 0xf0f0f0),
    box(0.08, 0.32, 0.09, 0.2, 0.62, 0.02, 0xf0f0f0),
  ]);
  const heads = SIMPLE_LOOKS.map((l) =>
    merge([
      box(0.17, 0.17, 0.17, 0, 0.92, 0, l.skin),
      ...(l.beard ? [box(0.172, 0.06, 0.05, 0, 0.865, 0.064, l.hair)] : []),
      ...(l.hat === 'none' ? [] : [box(0.18, 0.09, 0.06, 0, 0.95, -0.07, l.hair)]),
      l.hat === 'wide' ? box(0.34, 0.03, 0.34, 0, 1.01, 0, l.hatColor) : box(0.19, 0.06, 0.19, 0, 1.02, -0.01, l.hatColor),
      ...(l.hat === 'wide' ? [box(0.17, 0.08, 0.17, 0, 1.05, 0, l.hatColor)] : []),
      ...(l.hat === 'scarf' ? [box(0.19, 0.2, 0.06, 0, 0.9, -0.09, l.hatColor)] : []),
      ...(l.hat === 'cap' ? [box(0.15, 0.02, 0.08, 0, 1.0, 0.11, l.hatColor)] : []),
    ]),
  );
  return { shirt, heads };
}

/** Which gear mesh each unit kind wears. (Operators are 4, theirs 7: a model of their own rather than something worn.) */
const GEAR_VARIANT: Record<number, number> = {
  [UnitKind.Rifleman]: 0,
  [UnitKind.Commander]: 6,
  [UnitKind.Gunner]: 1,
  [UnitKind.Marksman]: 2,
  [UnitKind.Engineer]: 3,
  [UnitKind.AT]: 5,
};

const CARGO_COLORS: Record<number, number> = {
  [Res.Timber]: 0xc8a06a,
  [Res.Concrete]: 0xb9b4a8,
  [Res.Produce]: 0xe08a2c,
  [Res.Meat]: 0xb5524a,
  [CARRY_LOG]: 0x6b4a2b,
};

const towards = (from: number, to: number, by: number): number => (from < to ? Math.min(to, from + by) : Math.max(to, from - by));

/** Turn the triangles round after mirroring a model. */
function flip(g: THREE.BufferGeometry): void {
  const a = g.index!.array;
  for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]];
}

export interface UnitDrawState {
  alpha: number;
  dt: number;
  selected: ReadonlySet<number>;
  cameraQuat: THREE.Quaternion;
  cameraPos: THREE.Vector3;
  /** False for enemy units your side can't currently see. */
  visible: (id: number) => boolean;
  /** Units whose body is drawn elsewhere (the detailed close-up model); rings and health bars stay. */
  skipBody?: (id: number) => boolean;
  /** Draws vehicles and drones in detail instead of the plain models here. */
  motor?: {
    vehicle(id: number, x: number, y: number, z: number, heading: number): void;
    drone(kind: number, owner: number, m: THREE.Matrix4): void;
  } | null;
}

export class UnitRenderer {
  readonly group = new THREE.Group();
  private team: THREE.InstancedMesh;
  private gear: THREE.InstancedMesh[];
  private legL: THREE.InstancedMesh;
  private legR: THREE.InstancedMesh;
  private civShirt: THREE.InstancedMesh;
  private civHeads: THREE.InstancedMesh[];
  private cargo: THREE.InstancedMesh;
  private rings: THREE.InstancedMesh;
  private barBg: THREE.InstancedMesh;
  private barFg: THREE.InstancedMesh;
  private droneBody: THREE.InstancedMesh[];
  private vehicleBody: THREE.InstancedMesh[];
  private vehicleTeam: THREE.InstancedMesh[];
  private droneRotor: THREE.InstancedMesh[];
  private shadows: THREE.InstancedMesh;
  /** What dyes the legs: everyone's, our operators', theirs. */
  private trousers = [new THREE.Color(1, 1, 1), new THREE.Color(), new THREE.Color()];
  private phase = new Float32Array(MAX_UNITS);
  /** Rifles of people lying down (the one they wear would point into the ground). */
  private rifles: THREE.InstancedMesh;
  /** 0 = standing, 1 = on a knee, 2 = lying, and on the way in between. */
  private low = new Float32Array(MAX_UNITS);
  /** People have the shaped models (high quality). */
  private shaped = false;

  private m = new THREE.Matrix4();
  private trunk = new THREE.Matrix4();
  private local = new THREE.Matrix4();
  private tmp = new THREE.Matrix4();
  private pos = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private scl = new THREE.Vector3();
  private col = new THREE.Color();
  private yAxis = new THREE.Vector3(0, 1, 0);
  private euler = new THREE.Euler();

  constructor(
    private sim: Sim,
    castShadows: boolean,
  ) {
    const parts = soldierParts();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const cap = MAX_UNITS;
    this.team = new THREE.InstancedMesh(parts.team, mat, cap);
    this.gear = parts.gear.map((g) => new THREE.InstancedMesh(g, mat, cap));
    this.legL = new THREE.InstancedMesh(parts.leg, mat, cap);
    this.legR = new THREE.InstancedMesh(parts.leg, mat, cap);
    for (const im of [this.team, ...this.gear, this.legL, this.legR]) {
      im.frustumCulled = false;
      im.castShadow = castShadows;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }
    // Instance colours for team tint (initialise so the attribute exists).
    for (let i = 0; i < cap; i++) for (const im of [this.team, this.legL, this.legR]) im.setColorAt(i, this.col.setHex(0xffffff));
    this.dye(COLORS.pants);

    const civ = civilianParts();
    this.civShirt = new THREE.InstancedMesh(civ.shirt, mat, cap);
    this.civHeads = civ.heads.map((h) => new THREE.InstancedMesh(h, mat, cap));
    const cargoGeo = new THREE.BoxGeometry(0.3, 0.22, 0.24);
    this.cargo = new THREE.InstancedMesh(cargoGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), cap);
    for (const im of [this.civShirt, ...this.civHeads, this.cargo]) {
      im.frustumCulled = false;
      im.castShadow = castShadows;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }
    for (let i = 0; i < cap; i++) {
      this.civShirt.setColorAt(i, this.col.setHex(IDLE_COLOR));
      this.cargo.setColorAt(i, this.col.setHex(0xffffff));
    }

    this.rifles = new THREE.InstancedMesh(box(0.05, 0.07, 0.62, 0, 0, 0.31, COLORS.rifle), mat, cap);
    this.rifles.frustumCulled = false;
    this.rifles.count = 0;
    this.rifles.visible = false;
    this.rifles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.rifles);

    const ringGeo = new THREE.RingGeometry(0.34, 0.44, 24);
    ringGeo.rotateX(-Math.PI / 2);
    this.rings = new THREE.InstancedMesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: COLORS.selection, transparent: true, opacity: 0.9, depthWrite: false }),
      cap,
    );
    this.rings.frustumCulled = false;
    this.rings.count = 0;
    this.rings.renderOrder = 2;
    this.group.add(this.rings);

    const barGeo = new THREE.PlaneGeometry(0.6, 0.07);
    this.barBg = new THREE.InstancedMesh(
      barGeo,
      new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.7, depthWrite: false }),
      cap,
    );
    const fgGeo = new THREE.PlaneGeometry(0.6, 0.07);
    fgGeo.translate(0.3, 0, 0.001); // anchor at the left edge so x-scale shrinks rightwards
    this.barFg = new THREE.InstancedMesh(fgGeo, new THREE.MeshBasicMaterial({ depthWrite: false }), cap);
    for (const b of [this.barBg, this.barFg]) {
      b.frustumCulled = false;
      b.count = 0;
      b.renderOrder = 3;
      this.group.add(b);
    }
    for (let i = 0; i < cap; i++) this.barFg.setColorAt(i, this.col.setHex(0x55dd55));

    const drones = droneParts();
    const DCAP = 64;
    this.droneBody = drones.bodies.map((g) => new THREE.InstancedMesh(g, mat, DCAP));
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0xc8c8c8, transparent: true, opacity: 0.22, depthWrite: false });
    this.droneRotor = drones.rotors.map((g) => new THREE.InstancedMesh(g, rotorMat, DCAP));
    for (const im of [...this.droneBody, ...this.droneRotor]) {
      im.frustumCulled = false;
      im.castShadow = castShadows;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }
    for (const im of this.droneBody) for (let i = 0; i < DCAP; i++) im.setColorAt(i, this.col.setHex(0xffffff));
    // Soft shadow blob under each drone so you can judge its height.
    const blob = new THREE.CircleGeometry(0.32, 12);
    blob.rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(
      blob,
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
      DCAP,
    );
    this.shadows.frustumCulled = false;
    this.shadows.count = 0;
    this.shadows.renderOrder = 1;
    this.group.add(this.shadows);

    const vmesh = (g: THREE.BufferGeometry): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(g, mat, 128);
      im.frustumCulled = false;
      im.castShadow = castShadows;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < 128; i++) im.setColorAt(i, this.col.setHex(0xffffff));
      this.group.add(im);
      return im;
    };
    this.vehicleBody = vehicleParts().map(vmesh);
    this.vehicleTeam = vehicleTeamParts().map(vmesh);
  }

  /** Work out what turns trousers of this colour into the operators'. */
  private dye(from: number): void {
    this.col.setHex(from);
    OPERATOR_SIDES.forEach(({ look }, i) => {
      const c = this.trousers[i + 1].setHex(look.cloth);
      c.setRGB(c.r / this.col.r, c.g / this.col.g, c.b / this.col.b);
    });
  }

  /** Swap the blocky people for shaped ones. */
  dress(): void {
    this.shaped = true;
    const mat = detailMaterial({ local: true, far: true });
    const set = (im: THREE.InstancedMesh, g: THREE.BufferGeometry): void => {
      im.geometry = g;
      im.material = mat;
      im.receiveShadow = true;
    };
    const civ = figureCivilian(SIMPLE_LOOKS);
    const leg = figureLeg();
    set(this.team, figureTeam());
    figureGear().forEach((g, i) => set(this.gear[i], g));
    set(this.legL, leg);
    set(this.legR, leg.clone().scale(-1, 1, 1));
    flip(this.legR.geometry);
    set(this.civShirt, civ.shirt);
    this.dye(FIGURE_TROUSERS);
    this.civHeads.forEach((im, i) => set(im, civ.heads[i]));
    set(this.cargo, figureLoad());
    set(this.rifles, figureRifle());
  }

  /** Draw a drone; returns false when this unit isn't one. */
  private drawDrone(i: number, x: number, y: number, z: number, heading: number, dt: number, counts: number[], motor: UnitDrawState['motor']): boolean {
    const u = this.sim.units;
    const kind = u.kind[i];
    const v = kind === UnitKind.ReconDrone ? 0 : kind === UnitKind.StrikeDrone ? 1 : -1;
    if (v < 0) return false;
    const k = counts[v];
    if (k >= 64) return true;
    // Bank into the direction of travel.
    const vx = (u.x[i] - u.px[i]) * 20;
    const vz = (u.z[i] - u.pz[i]) * 20;
    const fwd = vx * Math.sin(heading) + vz * Math.cos(heading);
    const side = vx * Math.cos(heading) - vz * Math.sin(heading);
    this.phase[i] += dt;
    const hover = Math.sin(this.phase[i] * 3 + i) * 0.04;
    this.euler.set(v === 0 ? Math.min(0.35, fwd * 0.05) : 0, heading, v === 0 ? Math.max(-0.35, Math.min(0.35, -side * 0.05)) : side * 0.03, 'YXZ');
    this.quat.setFromEuler(this.euler);
    this.pos.set(x, y + hover, z);
    this.scl.set(1.3, 1.3, 1.3);
    this.m.compose(this.pos, this.quat, this.scl);
    if (motor) motor.drone(v, u.owner[i], this.m);
    else {
      this.droneBody[v].setMatrixAt(k, this.m);
      this.droneBody[v].setColorAt(k, this.col.setHex(TEAM_COLORS[u.owner[i]] ?? 0xffffff));
    }
    this.droneRotor[v].setMatrixAt(k, this.m);
    this.pos.set(x, this.sim.map.heightAt(x, z) + 0.04, z);
    const s = Math.max(0.5, 1.3 - (y - this.sim.map.heightAt(x, z)) * 0.08);
    this.m.compose(this.pos, this.quat.identity(), this.scl.set(s, 1, s));
    this.shadows.setMatrixAt(counts[0] + counts[1], this.m);
    counts[v]++;
    return true;
  }

  /** Interpolated world position of a unit, including wall-top elevation (for cameras / FX). */
  unitPosition(id: number, alpha: number, out: THREE.Vector3): THREE.Vector3 {
    const u = this.sim.units;
    const x = u.px[id] + (u.x[id] - u.px[id]) * alpha;
    const z = u.pz[id] + (u.z[id] - u.pz[id]) * alpha;
    const elev = u.pelev[id] + (u.elev[id] - u.pelev[id]) * alpha;
    return out.set(x, this.sim.map.heightAt(x, z) + elev, z);
  }

  update(s: UnitDrawState): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const gearN = this.gear.map(() => 0);
    let n = 0; // soldiers
    let c = 0; // civilians
    const heads = SIMPLE_LOOKS.map(() => 0);
    let legs = 0;
    let cargo = 0;
    let rings = 0;
    let bars = 0;
    let rifles = 0;
    const drones = [0, 0];
    const vehicles = [0, 0, 0, 0, 0];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || !s.visible(i)) continue;
      const x = u.px[i] + (u.x[i] - u.px[i]) * s.alpha;
      const z = u.pz[i] + (u.z[i] - u.pz[i]) * s.alpha;
      const y = map.heightAt(x, z) + u.pelev[i] + (u.elev[i] - u.pelev[i]) * s.alpha;
      let dh = u.heading[i] - u.pheading[i];
      if (dh > Math.PI) dh -= Math.PI * 2;
      if (dh < -Math.PI) dh += Math.PI * 2;
      const heading = u.pheading[i] + dh * s.alpha;

      const speed = Math.hypot(u.x[i] - u.px[i], u.z[i] - u.pz[i]) * 20; // tiles/sec
      const moving = Math.min(1, speed / 1.5);
      this.phase[i] += s.dt * (4 + speed * 3.2) * (moving > 0.05 ? 1 : 0);
      const swing = Math.sin(this.phase[i]) * 0.65 * moving;
      const bob = Math.abs(Math.cos(this.phase[i])) * 0.035 * moving;

      const kind = u.kind[i];
      const isCiv = kind === UnitKind.Civilian;
      const isCmd = kind === UnitKind.Commander;
      const k = isCmd ? 1.15 : isCiv ? buildOf(i) : 1;
      if (UNIT_TYPES[kind].vehicle) {
        const v = VEHICLE_VARIANT[kind] ?? 0;
        if (s.motor) s.motor.vehicle(i, x, y, z, heading);
        else if (vehicles[v] < 128) {
          this.pos.set(x, y, z);
          this.quat.setFromAxisAngle(this.yAxis, heading);
          this.m.compose(this.pos, this.quat, this.scl.set(1, 1, 1));
          this.vehicleBody[v].setMatrixAt(vehicles[v], this.m);
          this.vehicleTeam[v].setMatrixAt(vehicles[v], this.m);
          this.vehicleTeam[v].setColorAt(vehicles[v], this.col.setHex(TEAM_COLORS[u.owner[i]] ?? 0xffffff));
          vehicles[v]++;
        }
        const selected = s.selected.has(i);
        const k2 = v === 1 || v === 3 ? 2.6 : 2.1;
        if (selected) {
          this.pos.set(x, y + 0.06, z);
          this.m.compose(this.pos, this.quat.identity(), this.scl.set(k2, 1, k2));
          this.rings.setMatrixAt(rings++, this.m);
        }
        const frac = u.hp[i] / UNIT_TYPES[kind].hp;
        if (selected || frac < 0.999) {
          this.pos.set(x, y + 1.55, z);
          this.m.compose(this.pos, s.cameraQuat, this.scl.set(1.6, 1.4, 1));
          this.barBg.setMatrixAt(bars, this.m);
          this.local.makeTranslation(-0.3, 0, 0).scale(this.scl.set(Math.max(frac, 0.001), 1, 1));
          this.barFg.setMatrixAt(bars, this.tmp.multiplyMatrices(this.m, this.local));
          this.barFg.setColorAt(bars, this.col.setHSL(0.33 * frac, 0.75, 0.5));
          bars++;
        }
        continue;
      }
      if (UNIT_TYPES[kind].fly) {
        this.drawDrone(i, x, y, z, heading, s.dt, drones, s.motor);
        const selected = s.selected.has(i);
        const ground = map.heightAt(x, z);
        if (selected) {
          this.pos.set(x, ground + 0.06, z);
          this.m.compose(this.pos, this.quat.identity(), this.scl.set(1.2, 1, 1.2));
          this.rings.setMatrixAt(rings++, this.m);
        }
        const frac = u.hp[i] / UNIT_TYPES[kind].hp;
        if (selected || frac < 0.999) {
          this.pos.set(x, y + 0.45, z);
          this.m.compose(this.pos, s.cameraQuat, this.scl.set(1, 1, 1));
          this.barBg.setMatrixAt(bars, this.m);
          this.local.makeTranslation(-0.3, 0, 0).scale(this.scl.set(Math.max(frac, 0.001), 1, 1));
          this.barFg.setMatrixAt(bars, this.tmp.multiplyMatrices(this.m, this.local));
          this.barFg.setColorAt(bars, this.col.setHSL(0.33 * frac, 0.75, 0.5));
          bars++;
        }
        continue;
      }
      this.pos.set(x, y + bob, z);
      this.quat.setFromAxisAngle(this.yAxis, heading);
      this.scl.set(k, k, k);
      this.m.compose(this.pos, this.quat, this.scl);

      const owner = u.owner[i];
      const body = !s.skipBody?.(i);
      // Down on a knee or on his belly: the body sinks and tips forward about the hips, the legs take it from there.
      const posture = u.plantTimer[i] > 0 ? Posture.Kneel : u.posture[i];
      const low = (this.low[i] = this.low[i] === posture ? posture : towards(this.low[i], posture, s.dt * 3.2));
      const flat = Math.max(0, low - 1);
      const knee = Math.min(1, low) - flat;
      let hip = HIP_Y;
      let [left, right] = [swing, -swing];
      if (low > 0 && body) {
        // Kneeling people who move go bent over instead.
        const still = knee * (1 - moving);
        hip -= 0.2 * still + 0.07 * knee * moving + 0.35 * flat;
        left = left * (1 - 0.7 * flat) + 1.1 * still + 1.5 * flat;
        right = right * (1 - 0.7 * flat) - 1.0 * still + 1.5 * flat;
        this.m.multiply(this.local.makeTranslation(0, hip, 0));
        if (flat > 0.5 && !isCiv) {
          this.local.makeRotationY(0.05).setPosition(0.05, 0.06, 0.38);
          this.rifles.setMatrixAt(rifles++, this.tmp.multiplyMatrices(this.m, this.local));
        }
        this.trunk.copy(this.m).multiply(this.local.makeRotationX(0.1 * still + 0.4 * knee * moving + 1.36 * flat)).multiply(this.local.makeTranslation(0, -HIP_Y, 0));
        this.m.multiply(this.local.makeTranslation(0, -hip, 0));
      } else this.trunk.copy(this.m);
      if (isCiv) {
        if (body) {
          this.civShirt.setMatrixAt(c, this.trunk);
          const h = lookOf(i) % SIMPLE_LOOKS.length;
          this.civHeads[h].setMatrixAt(heads[h]++, this.trunk);
          const job = u.job[i] >= 0 ? this.sim.structureById(u.job[i]) : undefined;
          this.civShirt.setColorAt(c, this.col.setHex(shirtOf(i, job?.kind ?? null)));
          c++;
        }
        const carry = u.carry[i];
        if (carry >= 0) {
          const log = carry === CARRY_LOG;
          this.local.makeTranslation(0, 0.62, 0.2);
          if (log) this.local.multiply(this.tmp.makeScale(0.6, 0.8, 2.6));
          this.cargo.setMatrixAt(cargo, this.tmp.multiplyMatrices(this.m, this.local));
          this.cargo.setColorAt(cargo, this.col.setHex(CARGO_COLORS[carry] ?? 0xffffff));
          cargo++;
        }
      } else if (body && kind === UnitKind.Operator) {
        const g = owner === 2 ? 7 : 4;
        this.gear[g].setMatrixAt(gearN[g]++, this.trunk);
      } else if (body) {
        this.team.setMatrixAt(n, this.trunk);
        const g = GEAR_VARIANT[kind] ?? 0;
        this.gear[g].setMatrixAt(gearN[g]++, this.trunk);
        this.col.setHex(isCmd ? COMMANDER_TINT[owner] : TEAM_COLORS[owner] ?? 0xffffff);
        // As muted as the sculpted soldiers, so nobody stands out where one turns into the other.
        this.team.setColorAt(n, this.shaped ? this.col.multiplyScalar(0.72) : this.col);
        n++;
      }

      if (body) {
        this.local.makeRotationX(left).setPosition(-HIP_X, hip, 0);
        this.tmp.multiplyMatrices(this.m, this.local);
        this.legL.setMatrixAt(legs, this.tmp);
        this.local.makeRotationX(right).setPosition(HIP_X, hip, 0);
        this.tmp.multiplyMatrices(this.m, this.local);
        this.legR.setMatrixAt(legs, this.tmp);
        const dyed = this.trousers[kind === UnitKind.Operator ? (owner === 2 ? 2 : 1) : 0];
        this.legL.setColorAt(legs, dyed);
        this.legR.setColorAt(legs, dyed);
        legs++;
      }

      const selected = s.selected.has(i);
      if (selected) {
        this.pos.set(x, y + 0.06, z);
        this.quat.identity();
        this.scl.set(k, 1, k);
        this.m.compose(this.pos, this.quat, this.scl);
        this.rings.setMatrixAt(rings++, this.m);
      }

      const maxHp = UNIT_TYPES[kind].hp;
      const frac = u.hp[i] / maxHp;
      if (selected || frac < 0.999) {
        this.pos.set(x, y + (1.32 - 0.22 * knee - 0.72 * flat) * k, z);
        // Right in front of the camera (on foot, with the squad around you) it would fill the screen.
        this.scl.setScalar(Math.min(1, Math.max(0.05, (this.pos.distanceTo(s.cameraPos) - 1) / 5)));
        this.m.compose(this.pos, s.cameraQuat, this.scl);
        this.barBg.setMatrixAt(bars, this.m);
        this.local.makeTranslation(-0.3, 0, 0).scale(this.scl.set(Math.max(frac, 0.001), 1, 1));
        this.tmp.multiplyMatrices(this.m, this.local);
        this.barFg.setMatrixAt(bars, this.tmp);
        this.barFg.setColorAt(bars, this.col.setHSL(0.33 * frac, 0.75, 0.5));
        bars++;
      }
    }
    this.team.count = n;
    this.gear.forEach((im, k) => (im.count = gearN[k]));
    this.civShirt.count = c;
    this.civHeads.forEach((im, k) => (im.count = heads[k]));
    this.legL.count = this.legR.count = legs;
    this.cargo.count = cargo;
    this.rifles.count = rifles;
    this.rifles.visible = rifles > 0;
    this.rifles.instanceMatrix.needsUpdate = rifles > 0;
    for (const im of [this.team, ...this.gear, this.legL, this.legR, this.civShirt, ...this.civHeads, this.cargo]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    for (const set of [this.vehicleBody, this.vehicleTeam]) {
      set.forEach((im, v) => {
        im.count = vehicles[v];
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      });
    }
    this.droneBody.forEach((im, v) => {
      im.count = s.motor ? 0 : drones[v];
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    });
    this.droneRotor.forEach((im, v) => {
      im.count = drones[v];
      im.instanceMatrix.needsUpdate = true;
    });
    this.shadows.count = drones[0] + drones[1];
    this.shadows.instanceMatrix.needsUpdate = true;
    this.rings.count = rings;
    this.rings.instanceMatrix.needsUpdate = true;
    this.barBg.count = this.barFg.count = bars;
    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFg.instanceMatrix.needsUpdate = true;
    if (this.barFg.instanceColor) this.barFg.instanceColor.needsUpdate = true;
  }
}
