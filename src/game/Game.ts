import * as THREE from 'three';
import { TICK_SEC, formatHour, type PhaseName } from '../sim/clock';
import type { CampaignOrders, MissionKey } from '../sim/missions';
import { TAX_LEVELS, type Economy } from '../sim/economy';
import { createScenario, ENEMY, type GameMode, type Scenario } from '../sim/scenario';
import { loadSim, saveSim } from '../sim/save';
import { briefingMap, patrolRounds, type BriefingMap, type Route } from './briefings';
import { claimSlot, clearCheckpoint, clearGame, newInstanceId, ownsSlot, readCheckpoint, readMeta, writeCheckpoint, writeGame, type StageBegin, type StoredGame } from './saveSlot';
import type { Sim, SimEvent } from '../sim/sim';
import { PRICES, inText, RES_INFO, Res, STRUCTURE_DEFS, costText, footprint, maxHp, nextUpgrade, type ResId, type StructureKind } from '../sim/structures';
import type { Difficulty } from '../sim/ai';
import { DRONE_KINDS, RECRUITABLE, UNIT_TYPES, UnitKind, VEHICLES } from '../sim/unitTypes';
import { DRONE_COST } from '../sim/drones';
import { CONTRACTS } from '../sim/contracts';
import { audio, type Listener } from '../audio/AudioEngine';
import { DIR_X, DIR_Z } from '../sim/flowfield';
import type { Thrown } from '../sim/grenades';
import type { ThrowAim } from '../render/thrown';
import { gunOf } from '../sim/guns';
import type { ShotEvent } from '../render/rounds';
import { DeviceTags } from './deviceTags';
import { LeaderTags } from './leaderTags';
import { Overheads } from './overheads';
import { SpotTags } from './spotTags';
import { RadioLog, openCalls } from './radioLog';
import { Soundscape } from './soundscape';
import { aimedAt, nextInSquad, orderSquad, squadOf, successor, type GroundOrder } from './squad';
import { getSettings, onSettings } from './settings';
import { TUTORIAL_STEPS, Tutorial } from './tutorial';
import { Tips, type TipFacts } from './tips';
import { useHud } from '../ui/store';
import { mapInfo } from '../sim/maps';
import { clearMission, missionSetup, missionTitle } from './missionProgress';
import { DEFAULT_SEED, MATCH_PARAMS, TRAIL, clearTrailStage, setupQuery, trailSetup, type MatchSetup } from './setup';
import { castleRows } from './castleReport';
import { SPOTS } from '../sim/missions/fortGround';
import { recordCastle } from '../sim/castle';
import { dayLabel, DAYS, EDGE_INFO, edgeText, isToday, KIT_INFO, nightRows, loadCampaign, ROLES, missionOf, ordersFor, RECORDED, saveCampaign, settleDay, type Outcome } from './campaign';
import { keepVeterans, veteranRank, veteransFor } from './veterans';
import { RANKS, rankFor, rankedName, serves, type Veteran } from '../sim/service';
import { DOZER_FILL_SEC } from '../sim/combat';
import { Order, STANCE_HOLD_FIRE } from '../sim/units';
import { RALLY_KINDS } from '../sim/sim';
import { MinimapShade, minimapTerrain } from '../render/minimap';
import { GameRenderer, detectQuality, type FrameState } from '../render/GameRenderer';
import { floorIn } from '../render/houses';
import type { House } from '../sim/map';
import { lastLoadHung, loadDone, loadStarted, setWeak } from '../render/device';
import { InputController } from '../input/InputController';
import { setHud, type BuildingInfo, type ControlInfo as HudControl, type HudState, type MissionHud, type PlacingInfo, type RollCall, type RollEntry, type SoldierInfo } from '../ui/store';

const MAX_STEPS_PER_FRAME = 8;
/** A frame at full quality taking this long (ms) means even the lightest version of the detailed look would crawl. */
const TOO_SLOW = 300;
/** Guns that don't throw out empty cases. */
const CASELESS: ReadonlySet<string> = new Set(['cannon', 'rocket', 'shotgun', 'bolt']);
const NO_SELECTION: ReadonlySet<number> = new Set();
/** How far in from the edge of the screen a sign stays: left, top, right, bottom (clear of the bars and buttons). */
const EDGE = { above: [90, 130, 90, 150], foot: [90, 198, 90, 130], smallAbove: [90, 92, 90, 84], smallFoot: [90, 152, 90, 84] };
const SLOWMO_KEY = 'slowmo';
/** Real seconds between autosaves while playing. */
const AUTOSAVE_SEC = 30;
/** Structures you can take direct control of. */
const CONTROLLABLE_STRUCTURES: StructureKind[] = ['guntower', 'searchlight'];
/** Buildings whose facing matters (lights): auto-aimed away from the HQ, R turns them. */
/** Clicking the same spot again within this time means "just run there". */
const REPEAT_MS = 5000;

const AIMABLE: StructureKind[] = ['floodlight', 'searchlight'];

/** Public actions the HUD can call. */
export interface GameActions {
  setSpeed(speed: number): void;
  togglePause(): void;
  takeControl(): void;
  exitControl(): void;
  /** On foot: tell your squad to attack or hold what the crosshair is on, or to stay with you. */
  orderSquad(order: GroundOrder): void;
  /** On foot: become the next soldier of your squad. */
  switchSoldier(): void;
  /** Take over the fireteam that sent this radio message (default: the latest call for help). */
  answerCall(entry?: number): void;
  selectAll(): void;
  deselect(): void;
  setSelectMode(on: boolean): void;
  skipToPhase(phase: PhaseName): void;
  setFire(on: boolean): void;
  toggleAim(): void;
  toggleFullscreen(): void;
  dismissHelp(): void;
  showHelp(): void;
  openSettings(): void;
  closeSettings(): void;
  /** Ask whether (and from where) to start again. */
  openAgain(): void;
  closeAgain(): void;
  /** Off the start card and into it. */
  begin(): void;
  dismissTip(): void;
  requestPointerLock(): void;
  centerOnBase(): void;
  startPlacing(kind: StructureKind): void;
  cancelPlacing(): void;
  confirmPlacing(): void;
  rotatePlacement(): void;
  setRations(level: number): void;
  setTax(level: number): void;
  demolishSelected(): void;
  toggleSelectedActive(): void;
  deselectStructure(): void;
  setBuildOpen(open: boolean): void;
  setMoraleOpen(open: boolean): void;
  recruit(kind: number, count: number): void;
  hire(contract: number): void;
  setRecipe(index: number): void;
  trade(res: number, amount: number): void;
  setNightShift(on: boolean): void;
  startFlare(): void;
  cancelTargeting(): void;
  restart(mode?: GameMode): void;
  /** Leave for the main menu; the battle is kept, to continue later. */
  toMenu(): void;
  /** Start a Commander's Trail stage. */
  playTrail(stage: number): void;
  skipTutorialStep(): void;
  /** Missions: close the briefing and start; skip the time left to prepare; play one. */
  beginMission(): void;
  /** Read the briefing again, or put it away; start the latest stage again. */
  openBriefing(): void;
  retryStage(): void;
  briefingMap(): BriefingMap;
  drawGround(ctx: CanvasRenderingContext2D, view: { x: number; z: number; w: number; h: number }): void;
  missionReady(): void;
  goOn(): void;
  /** Campaign: back to the squad. */
  toCampaign(): void;
  playMission(key: MissionKey): void;
  reload(): void;
  plantCharge(): void;
  use(): void;
  toggleCrouch(): void;
  toss(): void;
  /** On foot: hold a grenade or a flashbang ready (you see where it would go), and let go of it. `false`: put it away. */
  readyThrow(kind: Thrown): void;
  letFly(go?: boolean): void;
  /** From above: pick where one of those selected throws it. */
  startThrow(kind: Thrown): void;
  toggleSneak(): void;
  /** From above: look at this floor of the house (0 = ground; one more than it has: the roof). */
  showFloor(n: number): void;
  toggleFireMode(): void;
  toggleNvg(): void;
  toggleSlowMo(): void;
  flareAtCrosshair(): void;
  launchDrone(kind: number): void;
  igniteSelected(): void;
  upgradeSelected(): void;
  /** Keep only this unit type in the selection / drop it from the selection. */
  selectKindOnly(kind: number): void;
  deselectKind(kind: number): void;
  /** Next tap/click on the ground sets a rally point (selected building) or sends the selection on patrol / attack-move. */
  startOrder(kind: 'rally' | 'patrol' | 'attackMove'): void;
  clearRally(): void;
  /** Hold fire on/off for the selected soldiers. */
  toggleHoldFire(): void;
  /** Hold position on/off: they fight from where they are, whatever happens. */
  toggleHoldPosition(): void;
  /** The selection stops bounding from cover to cover and runs the rest of the way. */
  runThere(): void;
  /** Camera to the place a radio message is about. */
  lookAtMessage(x: number, z: number): void;
  /** Camera to the most recent "under attack" alert (repeat to cycle back through them). */
  jumpToAlert(): void;
  /** Control groups 1–9 (shared by the number keys and the phone buttons). */
  groupSelect(n: number, additive?: boolean): void;
  groupAssign(n: number): void;
  drawMinimap(ctx: CanvasRenderingContext2D, w: number, h: number): void;
  /** Centre the camera on a minimap point (fractions of the map). */
  minimapJump(fx: number, fz: number): void;
}

export type Targeting = 'flare' | 'rally' | 'patrol' | 'attackMove' | Thrown;

function isTouchDevice(): boolean {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

/** Bresenham line between two tiles (inclusive). */
export function tileLine(x0: number, z0: number, x1: number, z1: number): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.abs(x1 - x0);
  const dz = -Math.abs(z1 - z0);
  const sx = x0 < x1 ? 1 : -1;
  const sz = z0 < z1 ? 1 : -1;
  let err = dx + dz;
  let x = x0;
  let z = z0;
  for (let guard = 0; guard < 512; guard++) {
    out.push([x, z]);
    if (x === x1 && z === z1) break;
    const e2 = 2 * err;
    if (e2 >= dz) {
      err += dz;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      z += sz;
    }
  }
  return out;
}

export class Game implements GameActions {
  readonly sim: Sim;
  readonly mode: GameMode;
  readonly player: number;
  readonly renderer: GameRenderer;
  readonly input: InputController;
  readonly selected = new Set<number>();
  controlled = -1;
  /** Gun tower or searchlight being aimed by hand (-1 = none). */
  controlledStruct = -1;
  /** Kind of the possessed unit (to tell a strike drone's hit from a death). */
  private controlledKind = -1;
  /** Squad members told to follow the possessed unit. */
  private followers: number[] = [];
  /** Who has been taking orders on the ground, what they were last told, and the possessed soldier's fireteam. */
  private squad: number[] = [];
  private squadOrder: GroundOrder | null = null;
  private controlledTeam = -1;
  private slowMo = false;
  private lastHit = { unit: -1, at: 0 };
  /** Tutorial mode: the step tracker and what it watches. */
  private tutorial: Tutorial | null = null;
  private tut = { recruited: 0, moved: false, camStart: { x: 0, z: 0, yaw: 0, dist: 0 }, refresh: 0, looked: false };
  /** The start card is up; the battle hasn't begun. */
  private starting = false;
  /** Paused only while the manual, the settings or the question whether to start again are open. */
  private hushed = false;
  private readonly tips = new Tips();
  private playedSec = 0;
  /** A saved game, not a fresh one. */
  private cameBack = false;
  readonly seed: number;
  /** Campaign: who and what came along on this mission. */
  private readonly orders: CampaignOrders | undefined;
  /** Missions: what chance decided this time (kept with the save, so going back a stage doesn't change it). */
  private readonly luck: number | undefined;
  private readonly dayInfo: MissionHud['campaign'];
  /** What this match is (mode, opponent, map, trail stage). */
  readonly setup: MatchSetup;
  readonly difficulty: Difficulty;
  /** Navigating away on purpose (restart / main menu): don't autosave over the cleared slot. */
  private leaving = false;
  /** This copy of the game (see claimSlot): only the one played last writes the save slot. */
  private readonly instanceId = newInstanceId();
  private autosaveTimer = 0;
  private pausedForAway = false;
  private warnedStorage = false;
  /** Building being placed, its rotation, and the footprint origin currently previewed. */
  placing: StructureKind | null = null;
  placeRot = 0;
  /** Extra quarter turns the player added to a light's automatic facing. */
  private aimTurns = 0;
  /** What's about to be thrown, and where to. */
  private throwAim: ThrowAim | null = null;
  /** Waiting for a click/tap to fire a flare. */
  targeting: Targeting | null = null;
  /** Control groups (number → unit ids). */
  readonly groups = new Map<number, number[]>();
  /** Recent "under attack" alerts (sim seconds), newest last. */
  private alerts: { x: number; z: number; at: number }[] = [];
  private alertCursor = -1;
  private lastAlertAt = -1e9;
  /** Per area (16-tile cells): when it last raised an alert. */
  private alertCells = new Map<number, number>();
  private miniTerrain: HTMLCanvasElement | null = null;
  private placeTile: { tx: number; tz: number } | null = null;
  /** Wall line: anchor tile and current end tile. */
  wallAnchor: { tx: number; tz: number } | null = null;
  private wallEnd: { tx: number; tz: number } | null = null;
  selectedStructure = -1;
  private lastVeteranToast = -1e9;
  /** Missions: the briefing is open; time until the card is refreshed. */
  private briefing = false;
  /** The stage that begins when the briefing is closed (coming back to a checkpoint), and the latest one to come back to. */
  private pending: StageBegin | null = null;
  private checkpoint: { stage: number; title: string } | null = null;
  private missionTimer = 0;
  private lastDepartToast = -1e9;

  private speed = 1;
  private paused = false;
  private acc = 0;
  private last = 0;
  private hudTimer = 0;
  /** The soldier you control is in a tunnel: nothing to see. */
  private underground = false;
  private frames = 0;
  private fpsTimer = 0;
  private simMsAcc = 0;
  private simSteps = 0;
  private toastTimer = 0;
  private tauntTimer = 0;
  private readonly radio = new RadioLog();
  private readonly leaderTags: LeaderTags;
  readonly deviceTags: DeviceTags;
  private readonly overheads: Overheads;
  private readonly spotTags: SpotTags;
  private cardAt: DOMRect | null = null;
  /** Last plain move order, to tell a second click on the same spot (= run). */
  private lastMove = { x: 0, z: 0, at: -1e9, ids: '' };
  private readonly basePos: { x: number; z: number };
  private readonly soundscape: Soundscape;

  constructor(canvas: HTMLCanvasElement, overlay: HTMLElement, setup: MatchSetup, resume: StoredGame | null = null) {
    const params = new URLSearchParams(location.search);
    const mode = setup.mode;
    let difficulty: Difficulty = setup.difficulty;
    let seed = setup.seed;
    let scenario: Scenario | null = null;
    let loadFailed = false;
    if (resume) {
      try {
        scenario = loadSim(resume.save);
        difficulty = resume.meta.difficulty;
        seed = resume.meta.seed;
      } catch {
        // An old or damaged save: start fresh rather than crash.
        clearGame();
        clearCheckpoint();
        scenario = null;
        loadFailed = true;
      }
    }
    // A day of the campaign: who and what you chose to take, or (resuming) what you set out with.
    const day = setup.campaign ? loadCampaign() : null;
    this.orders = (scenario && resume?.save.opts?.campaign) || (day ? ordersFor(day) : undefined);
    this.dayInfo = this.describeDay(this.orders, setup.mission);
    this.luck = scenario ? resume?.save.opts?.luck : mode !== 'mission' ? undefined : seed !== DEFAULT_SEED ? seed : 1 + Math.floor(Math.random() * 1e6);
    if (!scenario) {
      scenario = createScenario(mode, seed, difficulty, {
        opponent: setup.opponent,
        map: setup.map,
        size: setup.size,
        veterans: veteransFor(setup.trail),
        mission: setup.mission ?? undefined,
        campaign: this.orders,
        luck: this.luck,
      });
    }
    this.setup = { ...setup, difficulty, seed };
    this.seed = seed;
    this.difficulty = difficulty;
    this.sim = scenario.sim;
    this.mode = mode;
    this.player = scenario.player;
    this.basePos = scenario.playerBase;
    const hung = lastLoadHung();
    if (hung && getSettings().quality === 'auto') setWeak(true);
    const quality = detectQuality(hung);
    loadStarted(quality.name);
    this.renderer = new GameRenderer(canvas, this.sim, quality);
    this.renderer.floorWanted = (house) => this.floorWanted(house);
    this.soundscape = new Soundscape(this.sim, this.player);
    if (this.renderer.closeUp) this.renderer.closeUp.onFoot = (id, x, z, hard) => this.soundscape.foot(id, x, z, hard);
    this.renderer.rts.jumpTo(scenario.playerBase.x + 8, scenario.playerBase.z + 2);
    this.input = new InputController(canvas, overlay, this);
    this.leaderTags = new LeaderTags(overlay);
    this.deviceTags = new DeviceTags(overlay);
    this.overheads = new Overheads(overlay);
    this.spotTags = new SpotTags(overlay);
    this.renderer.rounds.heard = (e, offsets, every) => this.hearGun(e, offsets, every);

    const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    try {
      this.slowMo = localStorage.getItem(SLOWMO_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
    const label = { easy: 'Easy', normal: 'Normal', hard: 'Hard' }[difficulty];
    setHud({
      isTouch,
      houses: this.sim.map.houses.length > 0,
      tall: this.sim.map.upper.length > 0,
      gameMode: mode,
      country: this.sim.map.relief ? mapInfo(setup.map).name : null,
      opponent: scenario.ai
        ? {
            name: scenario.ai.personality.name,
            difficulty: label,
            title: scenario.ai.personality.title,
            blurb: scenario.ai.personality.blurb,
            map: mapInfo(setup.map).name,
          }
        : null,
      trail: setup.trail !== null ? { stage: setup.trail, title: TRAIL[setup.trail].title, next: null } : null,
      quality: quality.name,
      debug: params.has('debug'),
      slowMo: this.slowMo,
    });
    window.addEventListener('resize', () => this.renderer.resize());
    if (mode === 'tutorial') {
      this.tutorial = new Tutorial();
      const r = this.renderer.rts;
      this.tut.camStart = { x: r.target.x, z: r.target.z, yaw: r.yaw, dist: r.dist };
    }
    if (this.sim.mission) {
      const back = resume && !loadFailed ? resume : null;
      // (One from an earlier go is good too: the briefing offers to start from there.)
      const cp = readCheckpoint(this.setup);
      if (cp) this.checkpoint = this.stageOf(cp.begin.stage);
      // Back at the start of a stage: a look at the plan first, then straight into it.
      this.pending = back?.begin ?? null;
      this.briefing = !back || !!this.pending;
      if (this.briefing) {
        this.paused = true;
        setHud({ paused: true });
      }
      this.pushMission();
    }
    this.cameBack = !!resume && !loadFailed;
    // A fresh start waits for you behind a card that says what it's about.
    if (!this.cameBack && mode !== 'tutorial' && mode !== 'mission') {
      this.starting = true;
      this.paused = true;
      setHud({ start: true, paused: true });
    }
    if (resume && !loadFailed) this.resumeFrom(resume);
    // Starting on an empty slot or resuming the saved game makes this the game to save. An old link or tab
    // reopened while a different game is saved waits until you actually play it.
    if ((resume && !loadFailed) || !readMeta()) claimSlot(this.instanceId);
    if (hung) this.toast('The last start never finished, so this one uses simpler graphics. You can change that in Settings.', 8);
    if (loadFailed) this.toast("Couldn't load your saved game, so here's a fresh one", 4);

    // Leaving the screen (app switch, tab change, lock screen, closing): pause and save.
    // Sound: browsers only start audio after a gesture; volumes follow the settings.
    audio.setVolumes(getSettings());
    onSettings((s) => audio.setVolumes(s));
    const unlock = (): void => audio.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    // Touching the game makes it the one that gets saved.
    const claim = (): void => {
      if (!this.leaving) claimSlot(this.instanceId);
    };
    window.addEventListener('pointerdown', claim, { capture: true });
    window.addEventListener('keydown', claim, { capture: true });
    document.addEventListener('visibilitychange', () => audio.setSuspended(document.hidden));

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.onLeave();
      else if (this.pausedForAway) {
        this.pausedForAway = false;
        this.toast(isTouchDevice() ? 'Paused while you were away: tap the play button to carry on' : 'Paused while you were away: press P to carry on', 4);
      }
    });
    window.addEventListener('pagehide', () => this.onLeave());
  }

  /** Put the camera back, release anyone you were possessing, and wait paused for the player. */
  private resumeFrom(g: StoredGame): void {
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== this.player) continue;
      // (At the start of a stage you're about to be back in the boots, so whoever follows you still does.)
      if (u.order[i] === Order.Control || (u.order[i] === Order.Follow && !this.pending)) {
        u.order[i] = Order.Idle;
        u.vx[i] = u.vz[i] = 0;
        u.plantTimer[i] = 0;
      }
    }
    for (const [n, ids] of g.groups ?? []) this.groups.set(n, ids.filter((id) => u.isAlive(id) && u.owner[id] === this.player));
    this.renderer.rts.jumpTo(g.view.x, g.view.z);
    this.renderer.rts.setView(g.view.yaw, g.view.dist);
    this.speed = g.view.speed || 1;
    this.paused = true;
    setHud({ speed: this.speed, paused: true });
    if (!this.pending) this.toast(isTouchDevice() ? 'Welcome back! Paused: tap the play button to carry on' : 'Welcome back! Paused: press P to carry on', 5);
  }

  private onLeave(): void {
    if (this.leaving || this.sim.result) return;
    if (!this.paused) {
      this.paused = true;
      this.pausedForAway = true;
      setHud({ paused: true });
    }
    this.saveNow();
  }

  /** Write the autosave slot. Returns false if nothing was saved. */
  saveNow(): boolean {
    // Another copy of the game (a newer game, or this one continued elsewhere) owns the slot: leave it be.
    if (this.leaving || this.sim.result || !ownsSlot(this.instanceId)) return false;
    const ok = writeGame(this.snapshot());
    if (!ok && !this.warnedStorage) {
      this.warnedStorage = true;
      this.toast("Couldn't save: this browser isn't letting the game store data", 4);
    }
    return ok;
  }

  private snapshot(): StoredGame {
    const info = this.sim.cycle;
    const rts = this.renderer.rts;
    return {
      meta: {
        mode: this.mode,
        difficulty: this.difficulty,
        seed: this.seed,
        opponent: this.setup.opponent,
        map: this.setup.map,
        size: this.setup.size,
        trail: this.setup.trail,
        mission: this.setup.mission ?? null,
        campaign: this.setup.campaign,
        label: `Day ${info.day + 1} · ${formatHour(info.hour)}`,
        savedAt: Date.now(),
      },
      save: saveSim(this.sim, this.mode, this.seed, this.difficulty, { opponent: this.setup.opponent, map: this.setup.map, size: this.setup.size, mission: this.setup.mission ?? undefined, campaign: this.orders, luck: this.luck }),
      view: { x: rts.target.x, z: rts.target.z, yaw: rts.yaw, dist: rts.dist, speed: this.speed },
      groups: [...this.groups],
      begin: this.pending ?? undefined,
    };
  }

  // ------------------------------------------------------------------ mission checkpoints

  private stageOf(k: number): { stage: number; title: string } | null {
    const s = this.sim.mission?.plan[k];
    return s ? { stage: k, title: s.title } : null;
  }

  /** A new stage has just begun: from here on you can come back to this moment. */
  private saveCheckpoint(e: StageBegin): void {
    if (this.leaving || this.sim.result || !ownsSlot(this.instanceId)) return;
    // Some stages leave you where you were: in the same boots.
    const mine = e.units.length || this.controlled < 0 ? null : [this.controlled, ...this.followers];
    const begin: StageBegin = mine ? { ...e, view: 'foot', units: mine, x: this.sim.units.x[this.controlled], z: this.sim.units.z[this.controlled] } : e;
    if (!writeCheckpoint({ ...this.snapshot(), begin })) return;
    this.checkpoint = this.stageOf(e.stage);
    this.pushMission();
    this.toast('Checkpoint: you can start again from here', 3);
  }

  /** Start the latest stage again. */
  retryStage(): void {
    const g = readCheckpoint(this.setup);
    if (!g) return;
    this.leaving = true;
    if (!writeGame(g)) {
      this.leaving = false;
      this.toast("Couldn't go back: this browser isn't letting the game store data", 4);
      return;
    }
    claimSlot(this.instanceId);
    location.reload();
  }

  /** Still getting ready behind the loading screen; the battle hasn't begun. */
  loading = true;

  /** `onLoad` hears how far loading has come (0..1); at 1 the first picture is about to be drawn. */
  start(onLoad: (progress: number, step: string) => void = () => undefined): void {
    const loop = (now: number): void => {
      if (this.loading) this.load(now, onLoad);
      else this.frame(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private load(now: number, onLoad: (progress: number, step: string) => void): void {
    const l = this.renderer.load(this.view(1, 0, 0, []));
    if (l.done) {
      loadDone();
      // Far too slow even at the lowest sharpness: begin again with the simple look, before anything has happened.
      const auto = getSettings().quality === 'auto' && !new URLSearchParams(location.search).has('quality');
      if (auto && this.renderer.quality.name === 'high' && l.frameMs! > TOO_SLOW) {
        setWeak(true);
        location.reload();
        return;
      }
      this.loading = false;
      this.last = now;
      // The picture comes first; the recorded sounds follow while you read the briefing.
      audio.load();
    }
    onLoad(l.progress, l.step);
  }

  /** What the renderer needs to know to draw this moment. */
  private view(alpha: number, dt: number, gameDt: number, events: SimEvent[]): FrameState {
    const inControl = this.controlled >= 0 || this.controlledStruct >= 0;
    return { alpha, dt, gameDt, selected: inControl ? NO_SELECTION : this.selected, controlled: this.controlled, controlledStruct: this.controlledStruct, events };
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const slow = this.slowMo && (this.controlled >= 0 || this.controlledStruct >= 0) ? 0.5 : 1;
    if (!this.paused) this.acc += dt * this.speed * slow;
    if (!this.paused) {
      this.autosaveTimer += dt;
      if (this.autosaveTimer >= AUTOSAVE_SEC) {
        this.autosaveTimer = 0;
        this.saveNow();
      }
    }

    this.input.update(dt);
    this.steadyCamera(dt);

    const t0 = performance.now();
    let steps = 0;
    while (this.acc >= TICK_SEC && steps < MAX_STEPS_PER_FRAME) {
      if (this.controlled >= 0) {
        const c = this.input.controlIntent();
        const aim = this.renderer.aimRay();
        this.sim.enqueue({ type: 'control', owner: this.player, id: this.controlled, ...c, ...aim });
      } else if (this.controlledStruct >= 0) {
        const c = this.input.controlIntent();
        const aim = this.renderer.aimRay();
        this.sim.enqueue({
          type: 'controlStructure',
          owner: this.player,
          id: this.controlledStruct,
          ...aim,
          fire: c.fire,
          aim: c.aim,
          reload: c.reload,
        });
      }
      this.sim.step();
      this.acc -= TICK_SEC;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) this.acc = 0;
    if (steps > 0) {
      this.simMsAcc += performance.now() - t0;
      this.simSteps += steps;
    }

    // Drop dead units from selection / control.
    const u = this.sim.units;
    for (const id of this.selected) if (!u.isAlive(id) || u.owner[id] !== this.player) this.selected.delete(id);
    if (this.controlled >= 0 && !u.isAlive(this.controlled)) {
      this.onControlledLost();
    } else if (this.controlled >= 0) {
      this.controlledTeam = this.sim.tactics.team(this.controlled)?.id ?? this.controlledTeam;
    }
    if (this.controlledStruct >= 0 && !this.sim.structureById(this.controlledStruct)) this.exitControl();

    const events = this.sim.drainEvents();
    this.handleEvents(events);
    this.playSounds(events);
    if (this.tutorial) this.updateTutorial(dt, events);
    if (this.sim.mission && (this.missionTimer -= dt) <= 0) {
      this.missionTimer = 0.15;
      this.pushMission();
    }
    audio.update(dt, { place: 'field', daylight: this.sim.cycle.daylight, mission: this.sim.scripted, paused: this.paused, over: !!this.sim.result });
    audio.setWind(this.paused ? 0 : Math.max(0, 1 - this.sim.haze) * 0.4);
    const inControl = this.controlled >= 0 || this.controlledStruct >= 0;
    this.soundscape.update(dt, this.listener(), this.controlled, this.paused || this.sim.result ? 0 : this.speed * (this.slowMo && inControl ? 0.5 : 1));
    if (this.selectedStructure >= 0 && !this.sim.structureById(this.selectedStructure)) this.deselectStructure();
    const rs = this.selectedStructure >= 0 ? this.sim.structureById(this.selectedStructure) : undefined;
    this.renderer.setRallyMarker(rs && rs.owner === this.player && rs.rallyX !== undefined && rs.rallyZ !== undefined ? { x: rs.rallyX, z: rs.rallyZ } : null);
    const gameDt = this.paused || this.sim.result ? 0 : dt * this.speed * (this.slowMo && (this.controlled >= 0 || this.controlledStruct >= 0) ? 0.5 : 1);
    if (this.controlled >= 0 || this.controlledStruct >= 0) {
      this.hearReload();
      this.keepSights();
    }
    // Where the one you're holding would go.
    if (this.ready && this.controlled >= 0 && this.sim.units.isAlive(this.controlled)) this.renderer.throwAim = { kind: this.ready, path: this.sim.grenades.path(this.controlled, this.renderer.aimRay(), this.ready) };
    else this.renderer.throwAim = this.targeting === 'frag' || this.targeting === 'flash' ? this.throwAim : null;
    this.renderer.render(this.view(this.paused ? 1 : this.acc / TICK_SEC, dt, gameDt, events));

    this.showSpots();
    this.overheads.update(this.sim, this.player, this.renderer, this.paused ? 1 : this.acc / TICK_SEC, gameDt, this.controlled, this.spotTags.placed);
    this.leaderTags.update(this.sim, this.controlled >= 0 || this.controlledStruct >= 0 ? NO_SELECTION : this.selected, this.renderer, this.paused ? 1 : this.acc / TICK_SEC);

    this.deviceTags.update(this.sim, this.controlledStruct >= 0 || this.sim.result ? NO_SELECTION : this.selected, this.controlled, this.renderer);
    const under = this.controlled >= 0 && this.sim.devices.hidden(this.controlled);
    if (under !== this.underground) document.documentElement.classList.toggle('underground', (this.underground = under));

    this.frames++;
    this.fpsTimer += dt;
    this.hudTimer += dt;
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) setHud({ toast: null });
    }
    if (this.tauntTimer > 0) {
      this.tauntTimer -= dt;
      if (this.tauntTimer <= 0) setHud({ taunt: null });
    }
    if (this.hudTimer > 0.2) {
      this.hudTimer = 0;
      if (this.radio.prune(this.sim.timeSec) || (this.radio.entries.length > 0 && getSettings().radio === 'off' && this.radio.clear())) {
        setHud({ radio: this.radio.entries });
      }
      this.pushHud();
      this.updateTips(0.2);
    }
    if (this.fpsTimer >= 1) {
      setHud({
        fps: Math.round(this.frames / this.fpsTimer),
        simMs: this.simSteps ? +(this.simMsAcc / this.simSteps).toFixed(2) : 0,
      });
      this.frames = 0;
      this.fpsTimer = 0;
      this.simMsAcc = 0;
      this.simSteps = 0;
    }
  }

  /** The camera goes down with somebody who crouches, and turns to the wall with somebody who takes to a rope. */
  private steadyCamera(dt: number): void {
    const { ots } = this.renderer;
    ots.low += ((this.controlled >= 0 && this.input.crouched ? 1 : 0) - ots.low) * (1 - Math.exp(-9 * dt));
    const { ropes } = this.sim;
    const r = this.controlled >= 0 && ropes.on[this.controlled] ? ropes.byId(ropes.on[this.controlled]) : undefined;
    if (!r) {
      this.ropeTurn = 0.7;
      return;
    }
    if (this.ropeTurn <= 0) return;
    this.ropeTurn -= dt;
    const d = Math.atan2(DIR_X[r.dir], DIR_Z[r.dir]) - ots.yaw;
    ots.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-7 * dt));
  }
  /** Seconds left of turning to face the wall. */
  private ropeTurn = 0.7;

  private pushHud(): void {
    const info = this.sim.cycle;
    const u = this.sim.units;
    let mine = 0;
    let theirs = 0;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || !UNIT_TYPES[u.kind[i]].armed) continue;
      if (u.owner[i] === this.player) mine++;
      else if (u.owner[i] === ENEMY) theirs++;
    }
    const counts = new Map<string, number>();
    const byKind = new Map<number, number>();
    let canControl = false;
    for (const id of this.selected) {
      const t = UNIT_TYPES[u.kind[id]];
      counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
      byKind.set(t.id, (byKind.get(t.id) ?? 0) + 1);
      if (t.controllable) canControl = true;
    }
    const selectionGroups = [...byKind.entries()]
      .map(([kind, count]) => ({ kind, name: UNIT_TYPES[kind].name, count }))
      .sort((a, b) => b.count - a.count || a.kind - b.kind);
    const label = [...counts.entries()].map(([n, c]) => (c > 1 ? `${c}× ${n}` : n)).join(', ');
    const c = this.controlled;
    const p = this.sim.economy.player(this.player);
    const dir = this.sim.director;
    setHud({
      eco: {
        funds: p.funds,
        timber: p.stock[Res.Timber],
        concrete: p.stock[Res.Concrete],
        steel: p.stock[Res.Steel],
        fuel: p.stock[Res.Fuel],
        produce: p.stock[Res.Produce],
        meat: p.stock[Res.Meat],
        gear: [Res.Rifle, Res.MG, Res.Scoped, Res.Charges, Res.Launcher].map((r) => Math.floor(p.stock[r])),
        materialsCap: p.materialsCap,
        foodCap: p.foodCap,
        gearCap: p.gearCap,
        population: p.population,
        idle: p.idle,
        housing: p.housing,
        morale: p.morale,
        trend: p.moraleTrend / 20,
        factors: p.factors,
        rationLevel: p.rationLevel,
        taxLevel: p.taxLevel,
        foodSeconds: p.foodSeconds,
        taxPerMin: p.population * TAX_LEVELS[p.taxLevel].perMin,
      },
      wave: dir
        ? { index: dir.next, total: dir.total, nextIn: dir.nextIn(this.sim), attackers: dir.alive.size }
        : null,
      power: { supply: p.powerSupply, demand: p.powerDemand },
      nightShift: p.nightShift,
      flares: p.flares,
      nvg: this.renderer.nvg,
      targeting: this.targeting,
      placing: this.placingInfo(),
      building: this.buildingInfo(),
      clock: formatHour(info.hour),
      phase: info.phase,
      day: info.day + 1,
      selectionCount: this.selected.size,
      selectionLabel: label,
      selectionGroups,
      soldier: this.soldierInfo(),
      selectionTeams: this.selectedTeams(),
      canControl,
      playerUnits: mine,
      enemyUnits: theirs,
      controlledHp: c >= 0 ? u.hp[c] / UNIT_TYPES[u.kind[c]].hp : 1,
      controlledName: c >= 0 ? UNIT_TYPES[u.kind[c]].name : '',
      control: this.controlInfo(),
      aiming: this.renderer.ots.aiming,
      holdFire: this.selected.size > 0 && [...this.selected].every((id) => u.stance[id] === STANCE_HOLD_FIRE),
      searching: this.searching(),
      floors: this.floors(),
      sneaking: this.selected.size > 0 && [...this.selected].every((id) => this.sim.tactics.sneak[id] === 1),
      frags: [...this.selected].reduce((n, id) => n + this.sim.grenades.frag[id], 0),
      flashes: [...this.selected].reduce((n, id) => n + this.sim.grenades.flash[id], 0),
      holdPosition: this.selected.size > 0 && [...this.selected].every((id) => this.sim.tactics.hold[id] === 1),
      ...this.runState(),
      groups: [1, 2, 3, 4].map((n) => (this.groups.get(n) ?? []).filter((id) => u.isAlive(id) && u.owner[id] === this.player).length),
      simTime: this.sim.timeSec,
    });
  }

  /** The house with several floors that you're looking at: where your people are, or the nearest one you've been into. */
  private tallHouse(): House | null {
    const { map, units: u } = this.sim;
    if (!map.upper.length || this.controlled >= 0) return null;
    const { houses } = this.renderer;
    for (const i of this.selected) {
      const h = map.houses[map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] - 1];
      if (h && map.stacked(h) && houses.known(h.id)) return h;
    }
    const { x, z } = this.renderer.rts.target;
    let best: House | null = null;
    let bestD = 5;
    for (const h of map.houses) {
      if (!map.stacked(h) || !houses.known(h.id)) continue;
      const d = Math.hypot(Math.max(0, h.x0 - x, x - h.x0 - h.w), Math.max(0, h.z0 - z, z - h.z0 - h.h));
      if (d < bestD) [best, bestD] = [h, d];
    }
    return best;
  }

  /** Its floors, the ground floor first and the roof last: who's on each, as far as you know. */
  private floors(): HudState['floors'] {
    const h = this.tallHouse();
    if (!h) {
      this.renderer.houses.pick = null;
      return null;
    }
    const { map, units: u, vision } = this.sim;
    const n = h.plans.length;
    const on = Array.from({ length: n + 1 }, () => ({ mine: 0, theirs: 0 }));
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] !== h.id) continue;
      const f = on[floorIn(h, u.layer[i])];
      if (u.owner[i] === this.player) f.mine++;
      else if (vision.isSeen(this.player, i)) f.theirs++;
    }
    return { name: h.name, at: this.renderer.houses.floor(h.id), on };
  }

  /** Look at this floor of the house (0 = ground, one more than it has = its roof). */
  showFloor(n: number): void {
    this.renderer.houses.pick = n;
    this.pushHud();
  }

  /** One floor up or down. */
  stepFloor(by: number): void {
    const h = this.tallHouse();
    if (h) this.showFloor(Math.max(0, Math.min(h.plans.length, this.renderer.houses.floor(h.id) + by)));
  }

  /** The house the selected soldiers are going through, and how many of its rooms they've looked at. */
  private searching(): { name: string; rooms: number; of: number; clear: boolean } | null {
    const { map, rooms, units: u } = this.sim;
    if (!map.houses.length) return null;
    for (const i of this.selected) {
      const h = map.houses[map.indoors(u.x[i], u.z[i], u.layer[i]) - 1];
      const known = h && rooms.knows(this.player, h.id);
      if (!known) continue;
      const left = new Set(h.floor.filter((_, k) => !known.seen[k]).map((f) => f.room));
      return { name: h.name, rooms: h.rooms.length - left.size, of: h.rooms.length, clear: known.clear };
    }
    return null;
  }

  /** Name, rank and record when exactly one soldier is selected. */
  private soldierInfo(): SoldierInfo | null {
    if (this.selected.size !== 1) return null;
    const [i] = this.selected;
    const u = this.sim.units;
    if (!u.isAlive(i) || !u.who[i] || !serves(u.kind[i])) return null;
    const next = RANKS[u.rank[i] + 1];
    const from = RANKS[u.rank[i]].xp;
    return {
      name: rankedName(u.who[i], u.rank[i]),
      rank: u.rank[i],
      kills: u.kills[i],
      battles: u.battles[i],
      next: next ? { name: next.name, progress: Math.min(1, Math.max(0, (u.xp[i] - from) / (next.xp - from))) } : null,
    };
  }

  /** The people behind the result: the best soldier, who goes on to the next stage, and the ranked soldiers who fell. */
  /** Campaign: who set out, and what helps them (for the briefing). */
  private describeDay(o: CampaignOrders | undefined, key: MissionKey | null | undefined): MissionHud['campaign'] {
    const d = DAYS.findIndex((k) => k === key);
    if (!o || !key || d < 0) return null;
    const squad = ROLES.map((r) => ({ role: r.name, names: o.men.filter((v) => v.kind === r.kind).map((v) => rankedName(v.who, rankFor(v.xp))) })).filter((r) => r.names.length);
    return { day: dayLabel(d), squad, extras: [...o.kit.map((k) => KIT_INFO[k]), ...o.edge.filter((e) => EDGE_INFO[e].on.includes(key)).map((e) => ({ name: EDGE_INFO[e].name, text: edgeText(e, key) })), ...(o.night ? nightRows(o.night) : []), ...(key === 'eve' ? [{ name: SPOTS[o.spot ?? 0].name, text: SPOTS[o.spot ?? 0].good }] : []), ...(o.castle ? castleRows(o.castle, key !== 'fort') : [])] };
  }

  /** Campaign: the day is won (or the night is over, whoever came back). Write down what became of everybody, and what it has earned. */
  private closeDay(): void {
    const c = loadCampaign();
    const m = this.sim.mission!;
    if (!c || !isToday(this.setup)) return;
    const u = this.sim.units;
    const alive: Outcome['alive'] = [];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== this.player || !serves(u.kind[i]) || !u.who[i]) continue;
      alive.push({ who: u.who[i], kind: u.kind[i], xp: u.xp[i], kills: u.kills[i], battles: u.battles[i], hp: u.hp[i] / UNIT_TYPES[u.kind[i]].hp });
    }
    const next = settleDay(c, { key: m.key, stars: m.stars, alive, sent: m.sent, night: m.key === 'eve' ? { kills: m.vars.kills ?? 0, alarm: m.alarm && !m.vars.late } : undefined, castle: RECORDED.includes(m.key) ? recordCastle(this.sim, this.player, [...c.squad.map((s) => s.who), ...m.sent], m.key === 'founding') : undefined, spot: m.key === 'founding' ? (m.vars.spot ?? 0) : undefined });
    if (!saveCampaign(next)) this.toast("Couldn't save the campaign: this browser isn't letting the game store data", 6);
    const tomorrow = missionOf(next);
    setHud({ campaignDay: { report: next.last!, next: tomorrow && missionTitle(tomorrow) } });
  }

  /** Campaign: nobody came back from the night, but the morning comes all the same. */
  goOn(): void {
    clearCheckpoint();
    this.closeDay();
    this.toCampaign();
  }

  /** Campaign: back to the squad, to plan the day (again, or the next one). */
  toCampaign(): void {
    this.leaving = true;
    clearGame();
    const params = new URLSearchParams(location.search);
    for (const k of MATCH_PARAMS) params.delete(k);
    params.set('campaign', '1');
    location.search = params.toString();
  }

  private rollCall(going: Veteran[]): RollCall {
    const u = this.sim.units;
    const [top] = this.sim.service.best(this.player, 1);
    const line = (who: number, rank: number, kind: number, kills: number): RollEntry => ({
      name: rankedName(who, rank),
      role: UNIT_TYPES[kind].name,
      kills,
    });
    const fallen = this.sim.service.fallen.filter((f) => f.owner === this.player).sort((a, b) => b.rank - a.rank || b.kills - a.kills);
    return {
      best: top !== undefined && u.kills[top] > 0 ? line(u.who[top], u.rank[top], u.kind[top], u.kills[top]) : null,
      going: going.map((v) => line(v.who, veteranRank(v), v.kind, v.kills)),
      fallen: fallen.slice(0, 5).map((f) => line(f.who, f.rank, f.kind, f.kills)),
      fallenMore: Math.max(0, fallen.length - 5),
    };
  }

  /** Callsigns of the fireteams in the selection. */
  private selectedTeams(): string[] {
    const names = new Set<string>();
    for (const id of this.selected) {
      const name = this.sim.tactics.callsign(id);
      if (name) names.add(name);
    }
    return [...names];
  }

  private runState(): { canRun: boolean; running: boolean } {
    let canRun = false;
    let running = true;
    for (const id of this.selected) {
      if (!this.sim.tactics.canRun(id)) continue;
      canRun = true;
      if (!this.sim.tactics.isRunning(id)) running = false;
    }
    return { canRun, running: canRun && running };
  }

  private squadInfo(c: number): HudControl['orders'] {
    const squad = squadOf(this.sim, c, [...this.followers, ...this.squad]);
    if (!squad.length) return null;
    const teams = [...new Set(squad.map((i) => this.sim.tactics.callsign(i)).filter(Boolean))];
    return { count: squad.length, teams: teams.slice(0, 2).join(', ') + (teams.length > 2 ? ` +${teams.length - 2}` : ''), last: this.squadOrder };
  }

  private controlInfo(): HudControl | null {
    const u = this.sim.units;
    const c = this.controlled;
    const base = {
      deploy: null,
      artillery: false,
      ammo: 0,
      mag: 0,
      reload: null,
      charges: 0,
      dozer: false,
      plant: null,
      doing: null,
      battery: null,
      batterySec: 0,
      strike: false,
      diving: false,
      crewed: false,
      nvgAvailable: false,
      nvgOn: this.renderer.nvgEnabled,
      scope: false,
      use: null,
      gun: null,
      fireMode: null,
      toss: null,
      flash: 0,
      frag: 0,
      grenade: null,
      dazed: 0,
      hauling: false,
      roped: false,
      crouched: false,
      stealth: null,
      squad: 0,
      team: -1,
      orders: null,
    };
    if (c >= 0 && u.isAlive(c)) {
      const t = UNIT_TYPES[u.kind[c]];
      return {
        ...base,
        kind: t.fly ? 'drone' : t.vehicle ? 'vehicle' : 'soldier',
        deploy: t.artillery ? u.deploy[c] : null,
        artillery: !!t.artillery,
        name: serves(u.kind[c]) && u.who[c] ? `${rankedName(u.who[c], u.rank[c])} · ${t.name}` : t.name,
        hp: u.hp[c] / t.hp,
        ammo: u.ammo[c],
        mag: t.mag,
        reload: u.reload[c] > 0 ? Math.max(0, 1 - u.reload[c] / (t.reloadSec * this.sim.service.quick(c))) : null,
        charges: u.charges[c],
        dozer: t.dozer,
        plant:
          u.plantTimer[c] > 0
            ? 1 - u.plantTimer[c] / (t.dozer && this.sim.structureById(u.targetStruct[c])?.kind === 'ditch' ? DOZER_FILL_SEC : t.plantSec)
            : ((this.sim.hands.progress(c) ?? this.sim.devices.progress(c))?.k ?? null),
        doing:
          u.plantTimer[c] > 0
            ? t.dozer
              ? null
              : `Planting a charge: ${STRUCTURE_DEFS[this.sim.structureById(u.targetStruct[c])?.kind ?? 'wall'].name}`
            : ((this.sim.hands.progress(c) ?? this.sim.devices.progress(c))?.doing ?? null),
        battery: t.fly ? Math.max(0, u.battery[c] / t.battery) : null,
        batterySec: Math.max(0, Math.round(u.battery[c])),
        strike: !!t.blast,
        diving: u.order[c] === Order.Dive,
        nvgAvailable: t.nightVision >= 0.8,
        scope: t.zoom >= 3,
        use: this.sim.offer(c),
        gun: gunOf(u.kind[c])?.name ?? null,
        fireMode: gunOf(u.kind[c])?.auto ? (this.input.single ? 'single' : 'auto') : null,
        flash: this.sim.grenades.flash[c],
        frag: this.sim.grenades.frag[c],
        grenade: this.grenadeNear(c),
        dazed: Math.min(1, this.sim.rooms.dazed[c] / 50),
        toss: this.sim.vision.sneaks(c) && this.sim.tactics.eligible(c) ? Math.min(1, 1 - (this.sim.hands.next[c] - this.sim.tick) / 32) : null,
        hauling: this.sim.hands.drag[c] !== 0,
        roped: this.sim.ropes.busy(c),
        crouched: this.input.crouched && !t.fly && !t.vehicle,
        stealth: this.stealthInfo(c),
        squad: this.followers.filter((id) => u.isAlive(id) && u.order[id] === Order.Follow).length,
        team: this.controlledTeam,
        orders: t.fly ? null : this.squadInfo(c),
      };
    }
    const s = this.controlledStruct >= 0 ? this.sim.structureById(this.controlledStruct) : undefined;
    if (!s) return null;
    const def = STRUCTURE_DEFS[s.kind];
    const spec = def.turret;
    return {
      ...base,
      kind: spec ? 'turret' : 'light',
      name: def.name,
      hp: s.hp / def.hp,
      ammo: s.ammo,
      mag: spec?.mag ?? 0,
      reload: spec && s.reload > 0 ? 1 - s.reload / spec.reloadSec : null,
      crewed: spec ? this.sim.combat.crewed(s) : true,
    };
  }

  /** A gun goes off somewhere: one round for each of `offsets` (seconds of game time from now). */
  private hearGun(e: ShotEvent, offsets: number[], every: number): void {
    if (!audio.ready) return;
    const gun = gunOf(e.unit < 0 ? -1 : this.sim.units.kind[e.unit]);
    if (!gun) return;
    const L = this.listener();
    const mine = !!e.byHand;
    const pace = this.speed * (this.slowMo && (this.controlled >= 0 || this.controlledStruct >= 0) ? 0.5 : 1);
    // Gun towers have no soldier to go by: tell them apart by where they stand.
    const who = e.unit >= 0 ? e.unit : -1 - Math.floor(e.fromX) * 1000 - Math.floor(e.fromZ);
    audio.gun(gun.sound, { x: e.fromX, z: e.fromZ }, L, pace === 1 ? offsets : offsets.map((o) => o / pace), every / pace, who, mine);
    // Your empty cases, on anything harder than sand.
    if (mine && !CASELESS.has(gun.sound) && e.unit >= 0 && this.sim.units.elev[e.unit] > 0.05) window.setTimeout(() => audio.play('casing', undefined, undefined, 0.5), 420 / pace);
    if (mine && (gun.sound === 'bolt' || gun.sound === 'shotgun') && this.sim.units.ammo[e.unit] > 0) window.setTimeout(() => audio.play(gun.sound === 'bolt' ? 'bolt' : 'pump', undefined, undefined, 0.5), 330 / pace);
    // Close past your ear.
    if (!mine && this.controlled >= 0 && e.target !== this.controlled) {
      const u = this.sim.units;
      const [px, pz] = [u.x[this.controlled], u.z[this.controlled]];
      const len = Math.max(0.1, Math.hypot(e.toX - e.fromX, e.toZ - e.fromZ));
      const [dx, dz] = [(e.toX - e.fromX) / len, (e.toZ - e.fromZ) / len];
      const t = (px - e.fromX) * dx + (pz - e.fromZ) * dz;
      if (t < 1.5 || t > len + 3) return;
      const [nx, nz] = [e.fromX + dx * t, e.fromZ + dz * t];
      if (Math.hypot(nx - px, nz - pz) < 1.5) audio.play('whiz', { x: nx, z: nz }, { ...L, range: 3 }, 0.5);
    }
  }

  /** Handling the gun yourself: a magazine out, another in, the bolt; and the trigger on an empty chamber. */
  private hearReload(): void {
    const u = this.sim.units;
    const c = this.controlled;
    const s = this.controlledStruct >= 0 ? this.sim.structureById(this.controlledStruct) : undefined;
    const total = c >= 0 ? UNIT_TYPES[u.kind[c]].reloadSec * this.sim.service.quick(c) : s ? (STRUCTURE_DEFS[s.kind].turret?.reloadSec ?? 0) : 0;
    const left = c >= 0 ? u.reload[c] : (s?.reload ?? 0);
    const done = left > 0 && total > 0 ? 1 - left / total : 0;
    const at = left > 0 ? (done > 0.86 ? 3 : done > 0.55 ? 2 : 1) : 0;
    if (at === this.reloadStep) return;
    if (audio.ready && at > this.reloadStep) audio.play(at === 1 ? 'magOut' : at === 2 ? 'magIn' : 'bolt', undefined, undefined, 0.5);
    this.reloadStep = at;
  }
  private reloadStep = 0;

  toggleFireMode(): void {
    const c = this.controlled;
    if (c < 0 || !gunOf(this.sim.units.kind[c])?.auto) return;
    this.input.single = !this.input.single;
    audio.play('dry');
    this.pushHud();
  }

  /** The crosshair opens and closes with how far a round could stray, and the ammunition counts down as you fire. */
  private keepSights(): void {
    const c = this.controlled;
    const u = this.sim.units;
    let sigma = 0;
    if (c >= 0 && gunOf(u.kind[c])) sigma = this.sim.combat.handSpread(c, this.renderer.ots.aiming, Math.hypot(u.vx[c], u.vz[c]) > 0.2);
    else if (this.controlledStruct >= 0) sigma = 0.028;
    const gap = sigma > 0 ? Math.min(70, Math.max(3, this.renderer.spreadPixels(sigma, window.innerHeight))) : 4;
    this.sightGap += (gap - this.sightGap) * 0.35;
    const g = `${this.sightGap.toFixed(1)}px`;
    if (g !== this.sightSet) document.documentElement.style.setProperty('--gap', (this.sightSet = g));
    const ammo = c >= 0 ? u.ammo[c] : (this.sim.structureById(this.controlledStruct)?.ammo ?? 0);
    if (ammo === this.ammoShown || performance.now() - this.ammoAt < 70) return;
    this.ammoShown = ammo;
    this.ammoAt = performance.now();
    const h = useHud.getState().control;
    if (h) setHud({ control: { ...h, ammo } });
  }
  private sightGap = 6;
  private sightSet = '';
  private ammoShown = -1;
  private ammoAt = 0;

  /** How well hidden a special forces soldier under direct control is. */
  private stealthInfo(c: number): HudControl['stealth'] {
    const { vision, awareness, units: u, tick } = this.sim;
    if (!vision.sneaks(c)) return null;
    const eye = vision.eye[c];
    return {
      notice: Math.min(1, vision.suspicion(c)),
      bearing: eye === -2 ? null : this.renderer.ots.yaw - Math.atan2(vision.eyeX[c] - u.x[c], vision.eyeZ[c] - u.z[c]),
      gun: eye === -1,
      heard: vision.heard[c] === 1,
      lit: vision.lightAt(u.x[c], u.z[c]),
      tight: tick >= awareness.loose[c],
    };
  }

  private updateTutorial(dt: number, events: SimEvent[]): void {
    const t = this.tutorial!;
    const u = this.sim.units;
    for (const e of events) if (e.type === 'recruited' && e.owner === this.player) this.tut.recruited++;
    if (!this.tut.moved) {
      for (let i = 0; i < u.count && !this.tut.moved; i++) {
        if (u.alive[i] && u.owner[i] === this.player && UNIT_TYPES[u.kind[i]].armed && u.order[i] === Order.Move) this.tut.moved = true;
      }
    }
    const r = this.renderer.rts;
    const c0 = this.tut.camStart;
    const cameraMoved =
      Math.hypot(r.target.x - c0.x, r.target.z - c0.z) > 6 || Math.abs(r.yaw - c0.yaw) > 0.4 || Math.abs(r.dist / c0.dist - 1) > 0.2;
    let selectedSoldiers = 0;
    for (const id of this.selected) if (UNIT_TYPES[u.kind[id]].armed) selectedSoldiers++;
    const now = {
      sim: this.sim,
      player: this.player,
      cameraMoved,
      selectedSoldiers,
      controlling: this.controlled >= 0,
      moraleOpen: useHud.getState().moraleOpen,
      recruited: this.tut.recruited,
      moved: this.tut.moved,
    };
    if (!this.tut.looked) {
      this.tut.looked = true;
      if (this.cameBack) t.resume(now);
    }
    const changed = t.update(now, dt);
    this.tut.refresh -= dt;
    if (changed || this.tut.refresh <= 0) {
      this.tut.refresh = 0.5;
      this.pushTutorial();
    }
  }

  private pushTutorial(): void {
    const t = this.tutorial;
    if (!t) return;
    const step = t.step;
    setHud({
      tutorial: {
        index: Math.min(t.index, TUTORIAL_STEPS.length - 1),
        total: TUTORIAL_STEPS.length,
        title: step?.title ?? 'Training complete',
        text: step ? (isTouchDevice() ? step.touch : step.desktop) : "You're ready. The campaign is next: nine days, one squad, one castle.",
        done: t.celebrating,
        finished: t.finished,
      },
    });
  }

  // ------------------------------------------------------------------ missions

  /** Signs over the places the mission is about; a sound when somebody gets to where they should be. */
  private showSpots(): void {
    const small = window.innerHeight <= 500;
    const foot = this.controlled >= 0 || this.controlledStruct >= 0;
    if (this.sim.mission && this.frames % 15 === 0) this.cardAt = document.querySelector('.mission-card')?.getBoundingClientRect() ?? null;
    const news = this.spotTags.update(this.sim, this.controlled, this.renderer, !this.briefing && !this.sim.result, EDGE[small ? (foot ? 'smallFoot' : 'smallAbove') : foot ? 'foot' : 'above'], this.cardAt);
    if (news && !this.paused) audio.play(news === 'all' ? 'hire' : 'click', undefined, undefined, news === 'all' ? 0.6 : 1);
  }

  private pushMission(): void {
    const m = this.sim.mission;
    if (!m) return;
    const status = m.status(this.sim);
    const u = this.sim.units;
    const id = this.controlled;
    let distance: number | null = null;
    let bearing: number | null = null;
    if (status.marker) {
      const from = id >= 0 && u.isAlive(id) ? { x: u.x[id], z: u.z[id] } : this.renderer.rts.target;
      const dx = status.marker.x - from.x;
      const dz = status.marker.z - from.z;
      distance = Math.hypot(dx, dz);
      // Yaw grows anticlockwise seen from above, a screen angle clockwise.
      bearing = this.renderer.ots.yaw - Math.atan2(dx, dz);
    }
    setHud({ mission: { ...status, key: m.key, name: m.info.title, briefing: this.briefing, begun: m.stage >= 0 && !this.pending, difficulty: this.difficulty, plan: m.plan, checkpoint: this.checkpoint, campaign: this.dayInfo, distance, bearing } });
  }

  beginMission(): void {
    if (!this.briefing) return;
    this.briefing = false;
    this.paused = false;
    setHud({ paused: false });
    const { pending } = this;
    this.pending = null;
    if (pending) {
      // Another go: whoever was badly hurt has been seen to (except on Hard).
      const u = this.sim.units;
      if (this.difficulty !== 'hard') for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === this.player) u.hp[i] = Math.max(u.hp[i], 0.7 * UNIT_TYPES[u.kind[i]].hp);
      this.beginStage(pending);
    } else if (this.controlled >= 0 && !isTouchDevice()) this.input.lockPointer();
    this.pushMission();
  }

  /** Look at the briefing again (the battle waits). */
  openBriefing(): void {
    if (!this.sim.mission || this.sim.result || this.loading) return;
    if (this.briefing) {
      if (this.sim.mission.stage >= 0) this.beginMission();
      return;
    }
    this.briefing = true;
    this.paused = true;
    this.input.exitPointer();
    setHud({ paused: true });
    this.pushMission();
  }

  /** Everything known about the ground, from where you are now. */
  briefingMap(): BriefingMap {
    const u = this.sim.units;
    let you: { x: number; z: number } = this.pending ?? this.basePos;
    if (!this.pending && this.controlled >= 0) you = { x: u.x[this.controlled], z: u.z[this.controlled] };
    else if (this.sim.mission!.stage < 0) {
      // Whoever goes in first.
      const mine: number[] = [];
      for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === this.player && UNIT_TYPES[u.kind[i]].armed) mine.push(i);
      if (mine.length) you = { x: mine.reduce((a, i) => a + u.x[i], 0) / mine.length, z: mine.reduce((a, i) => a + u.z[i], 0) / mine.length };
    }
    return briefingMap(this.sim, this.sim.mission!.key, this.difficulty, this.player, you);
  }

  /** A part of the map (in tiles), drawn over the whole of a canvas. */
  drawGround(ctx: CanvasRenderingContext2D, view: { x: number; z: number; w: number; h: number }): void {
    this.miniTerrain ??= minimapTerrain(this.sim.map);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.miniTerrain, view.x, view.z, view.w, view.h, 0, 0, ctx.canvas.width, ctx.canvas.height);
  }

  /** The Enter key: whoever is calling for help comes first, then the button on the mission's card (or the other way round, if that can't wait). */
  enter(): void {
    const { mission } = useHud.getState();
    const button = mission && (mission.action || mission.skippable);
    if (button && (mission.urgent || !openCalls(this.radio.entries, this.controlled >= 0 ? this.controlledTeam : -1).length)) this.missionReady();
    else this.answerCall();
  }

  missionReady(): void {
    this.sim.enqueue({ type: 'missionReady', owner: this.player });
  }

  playMission(key: MissionKey): void {
    this.leaving = true;
    clearGame();
    const params = new URLSearchParams(location.search);
    for (const k of MATCH_PARAMS) params.delete(k);
    new URLSearchParams(setupQuery(missionSetup(key, this.difficulty))).forEach((v, k) => params.set(k, v));
    location.search = params.toString();
  }

  /** A stage begins: put the player where it's played, in the boots, at the stick or above the map. */
  private beginStage(e: Extract<SimEvent, { type: 'mission' }>): void {
    e.groups.forEach((g, k) => this.groups.set(k + 1, [...g]));
    // The time to lay things is over: put away the line being drawn.
    if (this.sim.mission?.status(this.sim).builds === null) {
      if (this.placing) this.cancelPlacing();
      setHud({ buildOpen: false });
    }
    if (e.view === 'command' && !e.units.length) {
      if (e.stage === 0) this.renderer.rts.jumpTo(e.x, e.z);
    } else {
      this.exitControl();
      if (this.placing) this.cancelPlacing();
      this.deselectStructure();
      this.selected.clear();
      for (const id of e.units) this.selected.add(id);
      this.renderer.rts.jumpTo(e.x, e.z);
      if (e.view !== 'command') this.takeControl();
      // Start out facing the job.
      const goal = this.sim.mission?.status(this.sim).marker;
      const u = this.sim.units;
      const c = this.controlled;
      if (goal && c >= 0) this.renderer.ots.yaw = Math.atan2(goal.x - u.x[c], goal.z - u.z[c]);
    }
    this.pushMission();
    this.pushHud();
  }

  skipTutorialStep(): void {
    this.tutorial?.skip();
    this.pushTutorial();
  }

  /** Where the "ears" are: the possessed unit, or the point the RTS camera looks at. */
  private listener(): Listener {
    const e = this.renderer.camera.matrixWorld.elements;
    const len = Math.hypot(e[0], e[2]) || 1;
    const u = this.sim.units;
    if (this.controlled >= 0 && u.isAlive(this.controlled)) {
      return { x: u.x[this.controlled], z: u.z[this.controlled], rx: e[0] / len, rz: e[2] / len, range: 10 };
    }
    const t = this.renderer.rts.target;
    return { x: t.x, z: t.z, rx: e[0] / len, rz: e[2] / len, range: Math.max(9, this.renderer.rts.dist * 0.45) };
  }

  private playSounds(events: SimEvent[]): void {
    if (events.length === 0) return;
    const L = this.listener();
    const lines = this.overheads.hear(this.sim, events, this.player, L.x, L.z);
    if (!audio.ready) return;
    for (const l of lines) audio.play(l.loud ? 'shout' : 'mutter', l, L, 0.6);
    const base = this.basePos;
    for (const e of events) {
      switch (e.type) {
        case 'shot': {
          // (The guns themselves are heard round by round: see hearGun.)
          if (Math.hypot(e.fromX - base.x, e.fromZ - base.z) < 45 || Math.hypot(e.fromX - L.x, e.fromZ - L.z) < L.range * 2) {
            // (Down there in the middle of it, even a few shots are a fight.)
            audio.intensity = Math.min(1, audio.intensity + (this.controlled >= 0 ? 0.035 : 0.02));
          }
          break;
        }
        case 'shift':
          audio.play('pea', e, { ...L, range: Math.max(30, L.range) }, 0.6);
          break;
        case 'habit':
          audio.play(e.what === 'light' ? 'lighter' : 'snore', e, { ...L, range: Math.min(12, L.range) }, 0.5);
          break;
        case 'explosion':
          audio.play('explosion', e, L);
          audio.intensity = Math.min(1, audio.intensity + 0.05);
          break;
        case 'shell':
          audio.play('mortar', { x: e.fromX, z: e.fromZ }, L, 0.8);
          if (Math.hypot(e.toX - L.x, e.toZ - L.z) < L.range * 2) audio.play('whistle', { x: e.toX, z: e.toZ }, L, 1, e.flight);
          break;
        case 'structureDestroyed':
          audio.play(e.kind === 'hq' ? 'bigExplosion' : 'crumble', e, L);
          break;
        case 'structureAdded': {
          const s = this.sim.structureById(e.id);
          if (s && s.owner === this.player && this.sim.elapsed > 1) audio.play('build', { x: s.tx + s.w / 2, z: s.tz + s.h / 2 }, L, 0.7);
          break;
        }
        case 'upgraded':
          if (e.owner === this.player) audio.play('build');
          break;
        case 'ignited':
          audio.play('whoosh', e, L);
          break;
        case 'siren':
          audio.play('siren', e, { ...L, range: 60 }, 0.7, 11);
          break;
        case 'device':
          this.hearDevice(e, L);
          break;
        case 'door':
          audio.play('door', e, { ...L, range: Math.max(18, L.range) }, 0.8);
          break;
        case 'flashbang':
          audio.play('flashbang', e, { ...L, range: Math.max(40, L.range) }, 1);
          break;
        case 'frag':
          audio.play('explosion', e, { ...L, range: Math.max(50, L.range) }, 1);
          audio.intensity = Math.min(1, audio.intensity + 0.15);
          break;
        case 'thrown':
          audio.play('cloth', e, L, 0.6);
          break;
        case 'clink':
          audio.play('clink', e, { ...L, range: Math.max(16, L.range) }, 0.8);
          break;
        case 'heard':
          // (Only what your own people hear, and from about where they think it was.)
          if (e.owner === this.player) audio.play(e.what === 'door' ? 'door' : e.what === 'clatter' ? 'clink' : 'stepHard', e, { ...L, range: Math.max(24, L.range) }, e.what === 'steps' ? 0.55 : 0.6);
          break;
        case 'cleared':
          if (e.owner === this.player) audio.play('squelch', undefined, undefined, 0.35);
          break;
        case 'stone':
          audio.play('cloth', { x: e.fromX, z: e.fromZ }, L, 0.6);
          break;
        case 'hands':
          audio.play(e.what === 'grab' ? 'scuffle' : e.what === 'down' ? 'thud' : e.what === 'clink' ? 'clink' : e.what === 'loose' ? 'shout' : 'cloth', e, { ...L, range: Math.max(14, L.range) }, e.what === 'clink' ? 0.9 : 0.7);
          break;
        case 'rope':
          audio.play(e.what === 'throw' ? 'rope' : e.what === 'cut' ? 'snap' : 'cloth', e, L, 0.7);
          break;
        case 'launched':
          if (e.owner === this.player) audio.play('drone', undefined, undefined, 0.6);
          break;
        case 'taunt':
          audio.play('radio', undefined, undefined, 0.7);
          break;
        case 'wave':
          audio.play('alert');
          break;
        case 'ramp':
          if (e.target === this.player) audio.play('alert');
          break;
        case 'hired':
          if (e.owner === this.player) audio.play('hire', undefined, undefined, 0.7);
          break;
        case 'result':
          audio.play(e.result === 'victory' ? 'victory' : 'defeat', undefined, undefined, 0.8);
          break;
      }
    }
  }

  private hearDevice(e: Extract<SimEvent, { type: 'device' }>, L: Listener): void {
    const near = { ...L, range: Math.max(14, L.range) };
    switch (e.what) {
      case 'fuse':
        audio.play('fuse', e, near, 0.9);
        break;
      case 'dark':
        audio.play('breaker', e, near);
        break;
      case 'light':
        audio.play('breaker', e, near, 0.6);
        break;
      case 'smash':
        audio.play(e.kind === 'generator' ? 'breaker' : 'glass', e, near, 0.8);
        break;
      case 'cut':
        audio.play(e.kind === 'generator' ? 'breaker' : 'cut', e, near, 0.8);
        break;
      case 'open':
        audio.play('lock', e, near);
        break;
      case 'gateOpen':
      case 'gateShut':
        audio.play('gate', e, { ...L, range: Math.max(24, L.range) }, 0.9);
        break;
      case 'tapped':
        audio.play('line', e, near);
        break;
      case 'rockfall':
        audio.play('rockfall', e, { ...L, range: 40 });
        break;
      case 'burst':
        audio.play('bigExplosion', e, { ...L, range: Math.max(20, L.range) });
        break;
      case 'truck':
        audio.play('starter', e, near);
        break;
      case 'captured':
        audio.play('lock', e, near, 0.8);
        break;
      case 'tunnel':
      case 'rigged':
        audio.play('lock', e, near, 0.4);
        break;
    }
  }

  /** In a battle: what raiders did to you, or yours to them. */
  private tellRaid(e: Extract<SimEvent, { type: 'device' }>): void {
    if (this.sim.scripted) return;
    const s = this.sim.structureById(e.id);
    if (!s) return;
    const [home, mine] = [s.owner === this.player, e.owner === this.player];
    switch (e.what) {
      case 'gateOpen':
        if (home) this.raiseAlert(e.x, e.z, 'Raiders opened your gate!', true);
        else if (mine) this.toast('Their gate is open: send everyone in!', 4);
        break;
      case 'gateShut':
        this.toast(home ? 'Your gate is shut again' : 'They shut their gate again');
        break;
      case 'dark':
        if (home) this.raiseAlert(e.x, e.z, 'Raiders cut your power!', true);
        else if (mine) this.toast('Their power is off, until somebody goes to put it back on', 4);
        break;
      case 'light':
        this.toast(home ? 'Your power is back on' : 'Their power is back on');
        break;
      case 'cut':
        if (mine && s.kind === 'alarm') this.toast('Alarm box cut: nobody can ring that one for a while', 4);
        break;
    }
  }

  private handleEvents(events: SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'device':
          this.tellRaid(e);
          break;
        case 'siren':
          if (this.sim.scripted) break;
          if (e.owner === this.player) this.raiseAlert(e.x, e.z, 'Alarm! Enemies at your walls');
          else this.toast('Their alarm is ringing');
          break;
        case 'buildFailed':
          if (e.owner === this.player) this.toast(e.reason);
          break;
        case 'departed':
          if (e.owner === this.player && this.sim.timeSec - this.lastDepartToast > 20) {
            this.lastDepartToast = this.sim.timeSec;
            this.toast('Morale is low: civilians are leaving');
          }
          break;
        case 'wave':
          if (e.owner !== this.player) this.toast(`Wave ${e.index}/${e.total} incoming from the east! (${e.size} troops)`, 4);
          break;
        case 'hired':
          if (e.owner === this.player) this.toast(`${e.name} hired: they're waiting outside the Contracts Office`);
          break;
        case 'ramp':
          if (e.owner === this.player) this.toast('Ramp in place: infantry can climb onto their wall');
          break;
        case 'upgraded':
          if (e.owner === this.player) this.toast(`${STRUCTURE_DEFS[e.kind].name} upgraded${e.level > 1 ? ` to level ${e.level}` : ''}`);
          break;
        case 'structureDestroyed':
          if (e.owner === this.player && !STRUCTURE_DEFS[e.kind].trap) this.toast(`Your ${STRUCTURE_DEFS[e.kind].name} was destroyed`);
          break;
        case 'structureDamaged': {
          const s = this.sim.structureById(e.id);
          if (s && s.owner === this.player && !STRUCTURE_DEFS[s.kind].trap) this.raiseAlert(e.x, e.z, `${STRUCTURE_DEFS[s.kind].name} under attack!`);
          break;
        }
        case 'death': {
          // Losses near home only: a fight you started out there isn't news.
          const hq = this.sim.economy.hqOf(this.player);
          const home = hq ? Math.hypot(e.x - (hq.tx + hq.w / 2), e.z - (hq.tz + hq.h / 2)) < 32 : true;
          if (e.owner === this.player && e.rank >= 2 && this.sim.timeSec - this.lastVeteranToast > 8) {
            this.lastVeteranToast = this.sim.timeSec;
            this.toast(`${rankedName(e.who, e.rank)} was killed${e.kills ? ` (${e.kills} ${e.kills === 1 ? 'kill' : 'kills'})` : ''}`);
          }
          if (e.owner === this.player && home) this.raiseAlert(e.x, e.z, UNIT_TYPES[e.kind]?.key === 'civilian' ? 'Civilians under attack!' : 'Troops under fire!');
          break;
        }
        case 'mission':
          this.beginStage(e);
          if (e.stage > 0) this.saveCheckpoint(e);
          break;
        case 'result': {
          if (ownsSlot(this.instanceId)) clearGame(); // a finished match isn't worth resuming (but don't wipe another game's save)
          const stage = this.setup.trail;
          const going = stage !== null && e.result === 'victory' && TRAIL[stage + 1] ? this.sim.service.veterans(this.player) : [];
          this.input.exitPointer(); // the mouse is needed for the buttons
          setHud({ result: { result: e.result, reason: e.reason, roll: this.rollCall(going) } });
          const m = this.sim.mission;
          if (m) {
            if (e.result === 'victory') {
              clearMission(m.key, m.stars);
              clearCheckpoint();
              this.checkpoint = null;
              if (this.setup.campaign) this.closeDay();
            }
            this.pushMission();
          }
          if (stage !== null) {
            if (e.result === 'victory') {
              clearTrailStage(stage);
              if (going.length) keepVeterans(stage, going);
            }
            const next = e.result === 'victory' && TRAIL[stage + 1] ? { stage: stage + 1, title: TRAIL[stage + 1].title } : null;
            setHud({ trail: { stage, title: TRAIL[stage].title, next } });
          }
          break;
        }
        case 'promoted':
          // Corporals are common; from Sergeant up it's worth a word.
          if (e.owner === this.player && e.rank >= 2) this.toast(`${rankedName(this.sim.units.who[e.unit], e.rank)} promoted to ${RANKS[e.rank].name}`);
          break;
        case 'taunt':
          setHud({ taunt: { name: e.name, text: e.text } });
          this.tauntTimer = 6;
          break;
        case 'radio':
          if (e.owner !== this.player) break;
          if (this.radio.push(e, this.sim.timeSec, getSettings().radio)) {
            audio.play(e.prio >= 3 ? 'squelchUrgent' : 'squelch', undefined, undefined, e.prio >= 3 ? 0.55 : 0.35);
          }
          setHud({ radio: this.radio.entries });
          break;
        case 'notice':
          if (e.owner === this.player) this.toast(e.text);
          break;
        case 'launched':
          if (e.owner === this.player) this.toast(`${UNIT_TYPES[e.kind].name} launched`);
          break;
        case 'hands':
          if (e.what === 'down' && e.unit === this.controlled) setHud({ hitMarker: { kind: 'kill', t: performance.now() } });
          else if (e.what === 'loose' && e.unit === this.controlled) this.toast('They got loose!');
          break;
        case 'shot':
          this.onShot(e);
          break;
        case 'death':
          if (e.unit === this.lastHit.unit && performance.now() - this.lastHit.at < 400) {
            setHud({ hitMarker: { kind: 'kill', t: performance.now() } });
          }
          break;
      }
    }
  }

  /** Hit markers for your own aimed shots; a damage indicator when you're the one hit. */
  private onShot(e: Extract<SimEvent, { type: 'shot' }>): void {
    const mine =
      (this.controlled >= 0 && e.unit === this.controlled) ||
      (this.controlledStruct >= 0 && e.unit === -1 && e.owner === this.player && this.nearControlledStruct(e.fromX, e.fromZ));
    if (mine && e.hit && e.target !== undefined && e.target >= 0) {
      this.lastHit = { unit: e.target, at: performance.now() };
      setHud({ hitMarker: { kind: e.head ? 'head' : 'hit', t: performance.now() } });
      audio.play(e.head ? 'headTick' : 'hitTick', undefined, undefined, 0.6);
    }
    if (this.controlled >= 0 && e.hit && e.target === this.controlled) {
      const u = this.sim.units;
      const from = Math.atan2(e.fromX - u.x[this.controlled], e.fromZ - u.z[this.controlled]);
      let rel = this.renderer.ots.yaw - from;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      setHud({ damage: { angle: rel, t: performance.now() } });
    }
  }

  private nearControlledStruct(x: number, z: number): boolean {
    const s = this.sim.structureById(this.controlledStruct);
    return !!s && Math.hypot(x - (s.tx + s.w / 2), z - (s.tz + s.h / 2)) < 1.6;
  }

  private placingInfo(): PlacingInfo | null {
    if (!this.placing) return null;
    const def = STRUCTURE_DEFS[this.placing];
    if (this.placingLine()) {
      const { tiles, reason } = this.linePlan();
      const valid = tiles.filter((t) => t.ok).length;
      return {
        kind: this.placing,
        name: def.name,
        cost: `${costText(def.cost)} per tile`,
        valid: valid > 0,
        reason,
        hasSpot: !!this.wallAnchor,
        rotatable: false,
        wall: { anchored: !!this.wallAnchor, ended: !!this.wallEnd, tiles: valid },
      };
    }
    const t = this.placeTile;
    const check = t ? this.sim.economy.canPlace(this.player, this.placing, t.tx, t.tz, this.placeRot) : null;
    return {
      kind: this.placing,
      name: def.name,
      cost: costText(def.cost),
      valid: !!check?.ok,
      reason: check && !check.ok ? (check.reason ?? null) : null,
      hasSpot: !!t,
      rotatable: !!def.rotatable,
      wall: null,
    };
  }

  private buildingInfo(): BuildingInfo | null {
    const s = this.selectedStructure >= 0 ? this.sim.structureById(this.selectedStructure) : undefined;
    if (!s) return null;
    const def = STRUCTURE_DEFS[s.kind];
    const p = this.sim.economy.player(s.owner);
    let storage: string | null = null;
    if (def.storage) {
      const kind = def.storage.kind;
      const label = kind === 'materials' ? 'Materials' : kind === 'food' ? 'Food' : 'Weapons';
      storage = `${label} ${Math.floor(p.stored(kind))} / ${p.cap(kind)} (all stores)`;
    } else if (def.housing) {
      storage = `Housing ${p.population} / ${p.housing} (all buildings)`;
    }
    if (def.power && def.power < 0) {
      storage = s.powered ? `Powered (uses ${-def.power})` : `No power: build a Generator (needs ${-def.power})`;
    } else if (def.power && def.power > 0 && s.kind === 'generator') {
      storage = `Supplying ${s.workers.length ? def.power : 0} power · grid ${p.powerDemand}/${p.powerSupply}`;
    }
    const half = (n?: number): number => Math.floor((n ?? 0) / 2);
    const refund = def.buildable
      ? costText({ timber: half(def.cost.timber), concrete: half(def.cost.concrete), steel: half(def.cost.steel), fuel: half(def.cost.fuel), funds: half(def.cost.funds) })
      : '';
    const mine = s.owner === this.player;
    return {
      id: s.id,
      kind: s.kind,
      name: def.name,
      description: def.description,
      rally: mine && RALLY_KINDS.has(s.kind) ? s.rallyX !== undefined : null,
      status: s.status,
      workers: s.workers.length,
      jobs: def.jobs ?? 0,
      active: s.active,
      canDemolish: def.buildable && mine,
      refund,
      storage,
      powered: !def.power || def.power > 0 || s.powered,
      hp: Math.max(0, Math.round(s.hp)),
      maxHp: Math.round(maxHp(s)),
      enemy: !mine,
      recipes: def.recipes
        ? { options: def.recipes.map((r) => `${RES_INFO[r.output].name} (${r.inputAmount} steel)`), selected: s.recipe }
        : null,
      trade:
        s.kind === 'market' && mine
          ? ([Res.Timber, Res.Concrete, Res.Steel, Res.Produce, Res.Meat, Res.Rifle, Res.MG, Res.Scoped, Res.Charges] as ResId[]).map(
              (r) => ({
                res: r,
                name: RES_INFO[r].name,
                stock: Math.floor(p.stock[r]),
                buy: PRICES[r],
                sell: Math.floor(PRICES[r] / 2),
              }),
            )
          : null,
      drones:
        s.kind === 'dronebay' && mine
          ? {
              options: DRONE_KINDS.map((k) => {
                const cost = DRONE_COST[k];
                const t = UNIT_TYPES[k];
                return {
                  kind: k,
                  name: t.name,
                  blurb: t.blurb,
                  cost: `$${cost.funds} · ${cost.steel} steel${cost.gear !== undefined ? ` · 1 ${inText(RES_INFO[cost.gear].name).replace(/s$/, '')}` : ''}`,
                  blocker: this.sim.drones.launchBlocker(this.player, s.id, k),
                };
              }),
              count: this.sim.drones.countAt(s),
              cap: def.bay?.capacity ?? 0,
            }
          : null,
      turret: def.turret && mine ? { crewed: this.sim.combat.crewed(s), ammo: s.ammo, mag: def.turret.mag } : null,
      controllable: mine && CONTROLLABLE_STRUCTURES.includes(s.kind),
      ignite: mine && s.kind === 'trench' && s.burn === 0,
      burning: s.burn > 0,
      level: s.level ?? 1,
      upgrade: (() => {
        const up = mine ? nextUpgrade(s) : null;
        return up
          ? { name: up.name, description: up.description, cost: costText(up.cost), blocker: this.sim.economy.upgradeBlocker(this.player, s.id) }
          : null;
      })(),
      contracts:
        s.kind === 'contracts' && mine
          ? CONTRACTS.map((ct, index) => ({
              index,
              name: ct.name,
              blurb: ct.blurb,
              cost: `$${ct.funds}`,
              blocker: this.sim.economy.hireBlocker(this.player, s.id, index),
            }))
          : null,
      recruit:
        s.kind === 'motorpool' && mine
          ? VEHICLES.map((k) => {
              const t = UNIT_TYPES[k];
              return {
                kind: k,
                name: t.name,
                blurb: t.blurb,
                cost: `${t.steel} steel · ${t.fuel} fuel · $${t.funds}`,
                stock: 0,
                note: 'crewed by an idle civilian',
                blocker: this.sim.economy.recruitBlocker(this.player, k),
                fiveBlocker: this.sim.economy.shortOf(this.player, k, 5),
              };
            })
          : s.kind === 'barracks' && mine
          ? RECRUITABLE.map((k) => {
              const t = UNIT_TYPES[k];
              return {
                kind: k,
                name: t.name,
                blurb: t.blurb,
                cost: `${RES_INFO[t.gear!].name.replace(/s$/, '')} + $${t.funds}`,
                stock: Math.floor(p.stock[t.gear!]),
                blocker: this.sim.economy.recruitBlocker(this.player, k),
                fiveBlocker: this.sim.economy.shortOf(this.player, k, 5),
              };
            })
          : null,
    };
  }

  /**
   * "Under attack" alert: a ping on the minimap, a warning sound and a message. At most one per area
   * every 25 s (and one every 5 s overall); not for fights you're already looking at.
   */
  private raiseAlert(x: number, z: number, msg: string, urgent = false): void {
    const now = this.sim.timeSec;
    const cell = Math.floor(z / 16) * 64 + Math.floor(x / 16);
    if (!urgent && (now - (this.alertCells.get(cell) ?? -1e9) < 25 || now - this.lastAlertAt < 5)) return;
    this.alertCells.set(cell, now);
    this.alerts.push({ x, z, at: now });
    if (this.alerts.length > 8) this.alerts.shift();
    this.alertCursor = -1;
    const t = this.renderer.rts.target;
    const watching = this.controlled < 0 && this.controlledStruct < 0 && Math.hypot(t.x - x, t.z - z) < 16;
    if (watching && !urgent) return;
    this.lastAlertAt = now;
    audio.play('alert');
    this.toast(watching ? msg : `${msg} ${isTouchDevice() ? '(tap the warning on the map)' : '(Tab to look)'}`, urgent ? 5 : 3);
    setHud({ alertAt: now });
  }

  jumpToAlert(): void {
    if (!this.alerts.length) {
      this.toast('No recent alerts');
      return;
    }
    this.alertCursor = this.alertCursor <= 0 ? this.alerts.length - 1 : this.alertCursor - 1;
    const a = this.alerts[this.alertCursor];
    if (this.controlled >= 0 || this.controlledStruct >= 0) this.exitControl();
    this.renderer.rts.lookAtSoft(a.x, a.z);
  }

  lookAtMessage(x: number, z: number): void {
    if (this.controlled >= 0 || this.controlledStruct >= 0) return;
    this.renderer.rts.lookAtSoft(x, z);
  }

  toast(msg: string, sec = 2.5): void {
    setHud({ toast: msg });
    this.toastTimer = sec;
  }

  // ---------------------------------------------------------------- orders / selection

  /** Right-click / tap command at a picked point: attack a unit, attack a structure, or move. */
  commandAt(point: { x: number; z: number; layer: number }, enemyUnit: number, enemyStructure: number): void {
    if (this.selected.size === 0) return;
    const ids = [...this.selected];
    if (enemyUnit >= 0) {
      this.sim.enqueue({ type: 'attack', owner: this.player, ids, target: enemyUnit });
      this.renderer.fx.moveMarker(this.sim.units.x[enemyUnit], this.sim.units.z[enemyUnit]);
      return;
    }
    if (enemyStructure >= 0) {
      const s = this.sim.structureById(enemyStructure);
      // Something to be worked on: whoever is nearest goes and does it. Asked for again, they shoot at it instead.
      if (s && this.sim.devices.meant(ids, s)) {
        const again = this.lastUse.id === s.id && performance.now() - this.lastUse.at < REPEAT_MS && s.owner !== this.player;
        this.lastUse = { id: s.id, at: performance.now() };
        this.renderer.fx.moveMarker(s.tx + s.w / 2, s.tz + s.h / 2);
        if (!again) {
          this.sim.enqueue({ type: 'useDevice', owner: this.player, ids, id: s.id });
          if (s.kind === 'gate' && s.owner !== this.player && !this.sim.scripted) this.toast('One of them sneaks in to open the gate', 3);
          return;
        }
      }
      if (s && s.owner === this.player) return this.commandAt(point, -1, -1);
      const canBreach = (id: number): boolean => {
        const t = UNIT_TYPES[this.sim.units.kind[id]];
        return this.sim.units.charges[id] > 0 || !!t.blast || t.siege || !!t.artillery || (s?.kind === 'ditch' && (t.charges > 0 || t.dozer));
      };
      if (s && STRUCTURE_DEFS[s.kind].armored && !ids.some(canBreach)) {
        this.toast('Walls and gates need engineers, operators, AT teams, tanks, howitzers, Breachers or strike drones');
        return;
      }
      this.sim.enqueue({ type: 'attackStructure', owner: this.player, ids, structure: enemyStructure });
      if (s) this.renderer.fx.moveMarker(s.tx + s.w / 2, s.tz + s.h / 2);
      return;
    }
    const { map } = this.sim;
    if (point.layer === 1 && map.relief) {
      const tile = map.idx(Math.floor(point.x), Math.floor(point.z));
      if (map.structAt[tile] === 0 && !map.climbable(tile)) {
        this.toast('That roof has no steps up to it');
        return;
      }
    }
    // A second click or tap on the same spot: never mind the cover, just run there.
    const key = ids.join();
    const now = performance.now();
    const m = this.lastMove;
    const run = m.ids === key && now - m.at < REPEAT_MS && Math.hypot(point.x - m.x, point.z - m.z) < (isTouchDevice() ? 2.4 : 1.6);
    this.lastMove = { x: point.x, z: point.z, at: now, ids: key };
    this.sim.enqueue({ type: 'move', owner: this.player, ids, x: point.x, z: point.z, layer: point.layer, run });
    this.renderer.fx.moveMarker(point.x, point.z, point.layer);
  }

  private lastUse = { id: -1, at: -1e9 };

  issueMove(x: number, z: number, layer = 0): void {
    this.commandAt({ x, z, layer }, -1, -1);
  }

  select(ids: number[], additive: boolean): void {
    // (Other people: back to whichever floor they're on.)
    this.renderer.houses.pick = null;
    if (!additive) this.selected.clear();
    if (ids.length && this.selectedStructure >= 0) {
      this.selectedStructure = -1;
      this.renderer.setSelectedStructure(undefined);
    }
    const u = this.sim.units;
    for (const id of ids) {
      if (u.isAlive(id) && u.owner[id] === this.player && UNIT_TYPES[u.kind[id]].selectable) this.selected.add(id);
    }
    this.pushHud();
  }

  selectAll(): void {
    const u = this.sim.units;
    const ids: number[] = [];
    for (let i = 0; i < u.count; i++) {
      if (u.alive[i] && u.owner[i] === this.player && UNIT_TYPES[u.kind[i]].selectable) ids.push(i);
    }
    this.select(ids, false);
  }

  deselect(): void {
    this.selected.clear();
    this.pushHud();
  }

  setSelectMode(on: boolean): void {
    setHud({ selectMode: on });
  }

  // ---------------------------------------------------------------- building

  startPlacing(kind: StructureKind): void {
    if (this.controlled >= 0) return;
    this.targeting = null;
    this.aimTurns = 0;
    this.placing = kind;
    this.placeTile = null;
    this.wallAnchor = null;
    this.wallEnd = null;
    this.deselectStructure();
    this.renderer.setGhost(null);
    this.renderer.setWallGhost([]);
    setHud({ buildOpen: false, moraleOpen: false });
    this.pushHud();
  }

  cancelPlacing(): void {
    this.placing = null;
    this.placeTile = null;
    this.wallAnchor = null;
    this.wallEnd = null;
    this.renderer.setGhost(null);
    this.renderer.setWallGhost([]);
    this.pushHud();
  }

  /** Lights face away from your HQ by default (snapped to a quarter turn). */
  private autoFacing(x: number, z: number): number {
    const hq = this.sim.economy.hqOf(this.player);
    if (!hq) return 0;
    const a = Math.atan2(x - (hq.tx + hq.w / 2), z - (hq.tz + hq.h / 2));
    return Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
  }

  rotatePlacement(): void {
    if (this.placing && AIMABLE.includes(this.placing)) {
      this.aimTurns = (this.aimTurns + 1) % 4;
      if (this.placeTile) this.previewPlacementAt(this.placeTile.tx + 0.5, this.placeTile.tz + 0.5);
      return;
    }
    if (!this.placing || !STRUCTURE_DEFS[this.placing].rotatable) return;
    this.placeRot = this.placeRot ? 0 : Math.PI / 2;
    if (this.placeTile) {
      const { w, h } = footprint(this.placing, this.placeRot);
      this.previewPlacementAt(this.placeTile.tx + w / 2, this.placeTile.tz + h / 2);
    }
    this.pushHud();
  }

  /** Tiles of the current wall line with per-tile validity (affordability is cumulative). */
  /** The line being drawn: which tiles would be built, or why none of them. */
  private linePlan(): ReturnType<Economy['planLine']> {
    if (!this.placing || !this.wallAnchor) return { tiles: [], reason: null };
    const end = this.wallEnd ?? this.wallAnchor;
    return this.sim.economy.planLine(this.player, this.placing, tileLine(this.wallAnchor.tx, this.wallAnchor.tz, end.tx, end.tz));
  }

  private refreshWallGhost(): void {
    const flat: number[] = [];
    for (const t of this.linePlan().tiles) flat.push(t.x, t.z, t.ok ? 1 : 0);
    this.renderer.setWallGhost(flat);
  }

  /** Wall placement: set the line's anchor (start). */
  wallStart(x: number, z: number): void {
    this.wallAnchor = { tx: Math.floor(x), tz: Math.floor(z) };
    this.wallEnd = null;
    this.refreshWallGhost();
    this.pushHud();
  }

  /** Preview the current building centred on a ground point (or extend the wall line). */
  previewPlacementAt(x: number, z: number): void {
    if (!this.placing) return;
    if (this.placingLine()) {
      if (!this.wallAnchor) {
        // Hover preview of a single tile.
        const tx = Math.floor(x);
        const tz = Math.floor(z);
        const [t] = this.sim.economy.planLine(this.player, this.placing, [[tx, tz]]).tiles;
        this.renderer.setWallGhost([tx, tz, t.ok ? 1 : 0]);
      } else {
        this.wallEnd = { tx: Math.floor(x), tz: Math.floor(z) };
        this.refreshWallGhost();
      }
      this.pushHud();
      return;
    }
    if (AIMABLE.includes(this.placing)) this.placeRot = this.autoFacing(x, z) + (this.aimTurns * Math.PI) / 2;
    const { w, h } = footprint(this.placing, this.placeRot);
    const tx = Math.round(x - w / 2);
    const tz = Math.round(z - h / 2);
    this.placeTile = { tx, tz };
    const ok = this.sim.economy.canPlace(this.player, this.placing, tx, tz, this.placeRot).ok;
    const rot = this.placing === 'stairs' ? (this.sim.economy.stairsFacing(tx, tz, this.player) ?? 0) : this.placeRot;
    this.renderer.setGhost(this.placing, tx, tz, ok, rot);
    this.pushHud();
  }

  /** Build at the previewed spot (stays in placement mode for repeat building). */
  confirmPlacing(): void {
    if (!this.placing) return;
    if (this.placingLine()) {
      const plan = this.linePlan();
      const tiles = plan.tiles.filter((t) => t.ok);
      if (tiles.length === 0) {
        this.toast(plan.reason ?? 'Nothing to build there');
        return;
      }
      const flat: number[] = [];
      for (const t of tiles) flat.push(t.x, t.z);
      this.sim.enqueue({ type: 'buildWall', owner: this.player, tiles: flat, kind: this.placing });
      // Chain the next segment from where this one ended.
      const end = this.wallEnd ?? this.wallAnchor;
      this.wallAnchor = isTouchDevice() && end ? { ...end } : null;
      this.wallEnd = null;
      this.renderer.setWallGhost([]);
      return;
    }
    if (!this.placeTile) return;
    const { tx, tz } = this.placeTile;
    const check = this.sim.economy.canPlace(this.player, this.placing, tx, tz, this.placeRot);
    if (!check.ok) {
      this.toast(check.reason ?? 'Cannot build here');
      return;
    }
    this.sim.enqueue({ type: 'build', owner: this.player, kind: this.placing, tx, tz, rot: this.placeRot });
    this.renderer.setGhost(this.placing, tx, tz, false, this.placeRot);
  }

  selectStructure(id: number): void {
    this.selectedStructure = id;
    this.selected.clear();
    this.renderer.setSelectedStructure(this.sim.structureById(id));
    setHud({ buildOpen: false });
    this.pushHud();
  }

  deselectStructure(): void {
    this.selectedStructure = -1;
    this.renderer.setSelectedStructure(undefined);
    this.pushHud();
  }

  demolishSelected(): void {
    if (this.selectedStructure < 0) return;
    this.sim.enqueue({ type: 'demolish', owner: this.player, id: this.selectedStructure });
  }

  toggleSelectedActive(): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s) return;
    this.sim.enqueue({ type: 'setActive', owner: this.player, id: s.id, active: !s.active });
    setTimeout(() => this.pushHud(), 120);
  }

  hire(contract: number): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s || s.kind !== 'contracts') return;
    const why = this.sim.economy.hireBlocker(this.player, s.id, contract);
    if (why) {
      this.toast(why);
      return;
    }
    this.sim.enqueue({ type: 'hire', owner: this.player, office: s.id, contract });
    setTimeout(() => this.pushHud(), 120);
  }

  recruit(kind: number, count: number): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s || (s.kind !== 'barracks' && s.kind !== 'motorpool')) return;
    const blocker = this.sim.economy.recruitBlocker(this.player, kind);
    if (blocker) {
      this.toast(blocker);
      return;
    }
    // Asked for more than there is a weapon, a civilian or the money for: say what ran out.
    const most = this.sim.economy.recruitLimit(this.player, kind);
    if (most.n < count) this.toast(`Training ${most.n} of ${count}: ${most.why}`, 5);
    this.sim.enqueue({ type: 'recruit', owner: this.player, barracks: s.id, kind, count });
    setTimeout(() => this.pushHud(), 120);
  }

  setNightShift(on: boolean): void {
    this.sim.enqueue({ type: 'setNightShift', owner: this.player, on });
    setTimeout(() => this.pushHud(), 120);
  }

  startFlare(): void {
    if (this.controlled >= 0) return;
    if (this.sim.economy.player(this.player).flares <= 0) {
      this.toast('No flares left: you get another one every minute');
      return;
    }
    this.cancelPlacing();
    this.targeting = 'flare';
    this.pushHud();
  }

  cancelTargeting(): void {
    this.targeting = null;
    this.pushHud();
  }

  startOrder(kind: 'rally' | 'patrol' | 'attackMove'): void {
    if (kind === 'rally') {
      const s = this.selectedStructure >= 0 ? this.sim.structureById(this.selectedStructure) : undefined;
      if (!s || s.owner !== this.player || !RALLY_KINDS.has(s.kind)) return;
    } else if (this.selected.size === 0) {
      return;
    }
    this.cancelPlacing();
    this.targeting = kind;
    this.pushHud();
  }

  /** Where the mouse is, or the finger was, while something is to be thrown: can anybody get it there? */
  throwOver(x: number, z: number, layer: number): void {
    const kind = this.targeting;
    if (kind !== 'frag' && kind !== 'flash') return;
    const { grenades } = this.sim;
    this.throwAim = { kind, at: { x, y: grenades.height(x, z, layer), z, ok: [...this.selected].some((i) => grenades.canThrow(i, x, z, kind, layer)) } };
  }

  startThrow(kind: Thrown): void {
    if (this.controlled >= 0 || ![...this.selected].some((i) => this.sim.grenades[kind][i] > 0)) return;
    this.cancelPlacing();
    this.targeting = kind;
    this.throwAim = null;
    this.pushHud();
  }

  toggleSneak(): void {
    if (!this.selected.size) return;
    const all = [...this.selected].every((id) => this.sim.tactics.sneak[id] === 1);
    this.sim.enqueue({ type: 'sneak', owner: this.player, ids: [...this.selected], on: !all });
    this.toast(all ? 'On their feet again' : 'Keeping low: slower, and much harder to hear');
    setTimeout(() => this.pushHud(), 80);
  }

  /** A tap/click on the ground while targeting. (`layer`: on the roof there, or up in the house.) */
  targetAt(x: number, z: number, layer = 0): void {
    const t = this.targeting;
    if (t === 'frag' || t === 'flash') {
      this.targeting = null;
      this.throwAim = null;
      this.sim.enqueue({ type: 'throw', owner: this.player, ids: [...this.selected], x, z, kind: t, layer });
      this.renderer.fx.moveMarker(x, z, layer);
      this.pushHud();
      return;
    }
    if (t === 'flare') {
      this.fireFlareAt(x, z);
      return;
    }
    this.targeting = null;
    if (t === 'rally' && this.selectedStructure >= 0) {
      this.sim.enqueue({ type: 'rally', owner: this.player, id: this.selectedStructure, x, z });
      this.renderer.fx.moveMarker(x, z);
      this.toast('Rally point set: new units will head there');
    } else if ((t === 'patrol' || t === 'attackMove') && this.selected.size) {
      this.sim.enqueue({ type: t, owner: this.player, ids: [...this.selected], x, z });
      this.renderer.fx.moveMarker(x, z);
    }
    this.pushHud();
  }

  clearRally(): void {
    if (this.selectedStructure < 0) return;
    this.sim.enqueue({ type: 'rally', owner: this.player, id: this.selectedStructure, x: -1, z: -1 });
    setTimeout(() => this.pushHud(), 80);
  }

  toggleHoldFire(): void {
    if (!this.selected.size) return;
    const u = this.sim.units;
    const all = [...this.selected].every((id) => u.stance[id] === STANCE_HOLD_FIRE);
    this.sim.enqueue({ type: 'stance', owner: this.player, ids: [...this.selected], holdFire: !all });
    this.toast(all ? 'Weapons free' : 'Holding fire: they only shoot when you order an attack');
    setTimeout(() => this.pushHud(), 80);
  }

  toggleHoldPosition(): void {
    if (!this.selected.size) return;
    const all = [...this.selected].every((id) => this.sim.tactics.hold[id] === 1);
    this.sim.enqueue({ type: 'holdPosition', owner: this.player, ids: [...this.selected], on: !all });
    this.toast(all ? 'Free to take cover and manoeuvre' : 'Holding position: they fight from where they stand');
    setTimeout(() => this.pushHud(), 80);
  }

  runThere(): void {
    if (!this.runState().canRun) return;
    this.sim.enqueue({ type: 'run', owner: this.player, ids: [...this.selected] });
    setTimeout(() => this.pushHud(), 80);
  }

  groupSelect(n: number, additive = false): void {
    const u = this.sim.units;
    const g = (this.groups.get(n) ?? []).filter((id) => u.isAlive(id) && u.owner[id] === this.player);
    this.groups.set(n, g);
    if (!g.length) {
      if (!additive && this.selected.size) this.groupAssign(n);
      return;
    }
    this.select(g, additive);
  }

  groupAssign(n: number): void {
    if (!this.selected.size) return;
    this.groups.set(n, [...this.selected]);
    this.toast(`Group ${n} set (${this.selected.size})`);
    this.pushHud();
  }

  minimapJump(fx: number, fz: number): void {
    const map = this.sim.map;
    if (this.controlled >= 0 || this.controlledStruct >= 0) return;
    this.renderer.rts.jumpTo(Math.min(Math.max(fx, 0), 1) * map.width, Math.min(Math.max(fz, 0), 1) * map.height);
  }

  private miniShade: MinimapShade | null = null;
  private roundsAt = -1e9;
  private knownRounds: Route[] = [];
  /** Where their patrols walk (looked up again every few seconds). */
  private rounds(): Route[] {
    if (Math.abs(this.sim.tick - this.roundsAt) > 100) {
      this.roundsAt = this.sim.tick;
      this.knownRounds = patrolRounds(this.sim);
    }
    return this.knownRounds;
  }

  /** Overview map: ground, buildings, the units you can see, your view, recent alerts. */
  drawMinimap(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const sim = this.sim;
    const map = sim.map;
    if (!this.miniTerrain) this.miniTerrain = minimapTerrain(map);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.miniTerrain, 0, 0, w, h);
    const { sight } = this.renderer;
    if (sight) (this.miniShade ??= new MinimapShade(map.width, map.height)).draw(ctx, sight.shown, map.width, w, h);
    const night = this.renderer.dayNight.night;
    if (night > 0.05) {
      ctx.fillStyle = `rgba(6, 10, 24, ${0.5 * night})`;
      ctx.fillRect(0, 0, w, h);
    }
    const sx = w / map.width;
    const sz = h / map.height;
    for (const s of sim.structures) {
      const mine = s.owner === this.player;
      if (s.kind === 'mines' && !mine && !sim.traps.knows(this.player, s)) continue;
      const def = STRUCTURE_DEFS[s.kind];
      ctx.fillStyle = mine ? (def.trap ? '#4a6aa8' : '#6f9bff') : def.trap ? '#a8584a' : '#ff6a55';
      ctx.fillRect(s.tx * sx, s.tz * sz, Math.max(1.5, s.w * sx), Math.max(1.5, s.h * sz));
    }
    const u = sim.units;
    const seen = sim.vision.seen[this.player];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      const mine = u.owner[i] === this.player;
      if (!mine && seen[i] !== 1) continue;
      const t = UNIT_TYPES[u.kind[i]];
      if (mine && !t.armed && !t.fly) {
        ctx.fillStyle = '#c9d6ff';
        ctx.fillRect(u.x[i] * sx - 0.75, u.z[i] * sz - 0.75, 1.5, 1.5);
        continue;
      }
      const r = t.vehicle ? 2.4 : 1.7;
      ctx.fillStyle = mine ? (this.selected.has(i) ? '#7dff8a' : '#9cc0ff') : '#ff3b30';
      ctx.fillRect(u.x[i] * sx - r / 2, u.z[i] * sz - r / 2, r, r);
    }
    // Things to be used: all of them in a mission, in a battle those your operators could go for.
    const sneaking = !sim.scripted && this.selected.size > 0 && [...this.selected].every((i) => sim.vision.sneaks(i));
    if (sim.scripted || sneaking) {
      ctx.fillStyle = '#7fe6d2';
      for (const s of sim.structures) {
        if (!sim.devices.works(s.id) || !(sim.devices.special(s.kind) || (sneaking && s.kind === 'gate') || sim.devices.rigs.get(s.id) === false)) continue;
        if (sneaking && (s.owner === this.player || s.owner === 0)) continue;
        const [dx, dz] = [(s.tx + s.w / 2) * sx, (s.tz + s.h / 2) * sz];
        ctx.beginPath();
        ctx.arc(dx, dz, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Gates standing open: yours is trouble, theirs is a way in.
    for (const id of sim.devices.gates.keys()) {
      const s = sim.structureById(id);
      if (!s) continue;
      ctx.fillStyle = s.owner === this.player ? '#ff4632' : '#ffc65c';
      ctx.fillRect((s.tx + s.w / 2) * sx - 3, (s.tz + s.h / 2) * sz - 3, 6, 6);
    }
    const goal = sim.mission?.status(sim).marker;
    // (Green: somebody is where they should be.)
    const reached = (p: { x: number; z: number }): boolean => !!sim.mission?.spots.some((s) => s.done && Math.hypot(p.x - s.x, p.z - s.z) < 2);
    for (const p of sim.mission?.places ?? []) {
      if (goal && Math.hypot(p.x - goal.x, p.z - goal.z) < 2) continue;
      const [gx, gz] = [p.x * sx, p.z * sz];
      ctx.strokeStyle = reached(p) ? '#7dff8a' : '#ffc65c';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(gx, gz - 3.6);
      ctx.lineTo(gx + 3.6, gz);
      ctx.lineTo(gx, gz + 3.6);
      ctx.lineTo(gx - 3.6, gz);
      ctx.closePath();
      ctx.stroke();
    }
    if (goal) {
      const [gx, gz] = [goal.x * sx, goal.z * sz];
      ctx.fillStyle = reached(goal) ? '#7dff8a' : '#ffc65c';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, gz - 5);
      ctx.lineTo(gx + 5, gz);
      ctx.lineTo(gx, gz + 5);
      ctx.lineTo(gx - 5, gz);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    if (sim.mission?.has('schedule')) {
      ctx.strokeStyle = 'rgba(255, 170, 90, 0.9)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      for (const { points } of this.rounds()) points.forEach((p, k) => (k ? ctx.lineTo(p.x * sx, p.z * sz) : ctx.moveTo(p.x * sx, p.z * sz)));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // What the camera sees.
    const q = this.renderer.viewQuad();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    q.forEach((p, k) => (k ? ctx.lineTo(p.x * sx, p.z * sz) : ctx.moveTo(p.x * sx, p.z * sz)));
    ctx.closePath();
    ctx.stroke();
    // Alert pings.
    const now = sim.timeSec;
    for (const a of this.alerts) {
      const age = now - a.at;
      if (age > 10) continue;
      const k = (age % 1.2) / 1.2;
      ctx.strokeStyle = `rgba(255, 70, 50, ${1 - k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(a.x * sx, a.z * sz, 3 + k * 9, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Fire a flare at a ground point (from targeting mode). */
  fireFlareAt(x: number, z: number): void {
    this.sim.enqueue({ type: 'flare', owner: this.player, x, z });
    this.targeting = null;
    this.pushHud();
  }

  trade(res: number, amount: number): void {
    this.sim.enqueue({ type: 'trade', owner: this.player, res: res as ResId, amount });
    setTimeout(() => this.pushHud(), 120);
  }

  setRecipe(index: number): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s) return;
    this.sim.enqueue({ type: 'setRecipe', owner: this.player, id: s.id, recipe: index });
    setTimeout(() => this.pushHud(), 120);
  }

  setRations(level: number): void {
    this.sim.enqueue({ type: 'setRations', owner: this.player, level });
    setTimeout(() => this.pushHud(), 120);
  }

  setTax(level: number): void {
    this.sim.enqueue({ type: 'setTax', owner: this.player, level });
    setTimeout(() => this.pushHud(), 120);
  }

  setBuildOpen(open: boolean): void {
    if (open && useHud.getState().mission?.builds === null) return;
    if (open) this.cancelPlacing();
    setHud({ buildOpen: open, moraleOpen: false });
  }

  setMoraleOpen(open: boolean): void {
    setHud({ moraleOpen: open, buildOpen: false });
  }

  // ---------------------------------------------------------------- direct control

  takeControl(): void {
    if (this.controlled >= 0 || this.controlledStruct >= 0) return;
    if (this.placing) this.cancelPlacing();
    const st = this.selectedStructure >= 0 ? this.sim.structureById(this.selectedStructure) : undefined;
    if (st && st.owner === this.player && CONTROLLABLE_STRUCTURES.includes(st.kind)) {
      this.takeStructure(st.id);
      return;
    }
    const u = this.sim.units;
    let pick = -1;
    for (const id of this.selected) {
      if (UNIT_TYPES[u.kind[id]].controllable) {
        pick = id;
        break;
      }
    }
    if (pick < 0) {
      this.toast('Select a soldier first');
      return;
    }
    // The rest of the selection follows you as a squad. Face "up the screen" from the RTS view to keep your bearings.
    this.possess(pick, [...this.selected], true, this.renderer.rts.yaw + Math.PI);
  }

  /** Step into a soldier (or vehicle, or drone), from above or from somebody else's boots. */
  private possess(pick: number, squad: number[], follow: boolean, yaw: number): void {
    const u = this.sim.units;
    const from = this.controlled;
    if (from >= 0 && u.isAlive(from)) this.sim.enqueue({ type: 'release', owner: this.player, id: from });
    const fresh = from < 0 && this.controlledStruct < 0;
    this.controlledStruct = -1;
    this.controlled = pick;
    this.controlledKind = u.kind[pick];
    this.controlledTeam = this.sim.tactics.team(pick)?.id ?? -1;
    this.squad = squad.filter((id) => id !== pick && u.isAlive(id));
    this.followers = follow ? [...this.squad] : [];
    this.squadOrder = follow ? 'cover' : null;
    if (this.followers.length) this.sim.enqueue({ type: 'follow', owner: this.player, ids: this.followers, leader: pick });
    this.selected.clear();
    this.selected.add(pick);
    this.renderer.ots.yaw = yaw;
    this.renderer.ots.pitch = -0.08;
    this.renderer.ots.aiming = false;
    this.renderer.director.startSwoop();
    if (fresh) this.input.enterControl();
    setHud({ view: 'control', aiming: false, hitMarker: null, damage: null });
    this.pushHud();
  }

  /** The one you were is gone: carry on as the next in line, or go back above the map if there's nobody. */
  private onControlledLost(): void {
    const u = this.sim.units;
    const old = this.controlled;
    if (this.controlledKind === UnitKind.StrikeDrone) this.toast('Strike drone hit');
    else {
      const next = UNIT_TYPES[this.controlledKind].fly
        ? -1
        : successor(this.sim, this.player, this.controlledTeam, [...this.followers, ...this.squad], { x: u.x[old], z: u.z[old] });
      if (next >= 0 && !this.sim.result) {
        const mates = this.sim.tactics.team(next)?.members ?? [];
        const order = this.squadOrder;
        this.possess(next, [...new Set([...this.squad, ...mates])], order === 'cover', this.renderer.ots.yaw);
        this.squadOrder = order;
        this.toast(`${this.nameOf(old, true)} is down. You're ${this.nameOf(next)} now.`, 3.5);
        return;
      }
      this.toast('Your unit was killed');
    }
    this.exitControl();
  }

  private nameOf(i: number, dead = false): string {
    const u = this.sim.units;
    if (dead) {
      const f = this.sim.service.fallen.filter((v) => v.owner === this.player && v.who === u.who[i]).at(-1);
      if (f) return rankedName(f.who, f.rank);
    }
    return u.who[i] ? rankedName(u.who[i], u.rank[i]) : `the ${inText(UNIT_TYPES[u.kind[i]].name)}`;
  }

  switchSoldier(): void {
    const c = this.controlled;
    if (c < 0 || UNIT_TYPES[this.sim.units.kind[c]].fly) return;
    const squad = squadOf(this.sim, c, [...this.followers, ...this.squad]);
    const next = nextInSquad(this.sim, c, squad);
    if (next < 0) {
      this.toast('Nobody else in your squad');
      return;
    }
    const order = this.squadOrder;
    this.possess(next, [...squad, c], order === 'cover', this.renderer.ots.yaw);
    this.squadOrder = order;
  }

  orderSquad(order: GroundOrder): void {
    const c = this.controlled;
    if (c < 0 || UNIT_TYPES[this.sim.units.kind[c]].fly) return;
    const squad = squadOf(this.sim, c, [...this.followers, ...this.squad]);
    if (!squad.length) {
      this.toast('Nobody near enough to hear you');
      return;
    }
    const at = order === 'cover' ? null : aimedAt(this.sim, this.player, this.renderer.aimRay());
    if (order !== 'cover' && !at) {
      this.toast(order === 'attack' ? 'Aim at an enemy, a building or the ground' : 'Aim at the ground they should hold');
      return;
    }
    const orders = orderSquad(this.sim, c, squad, order, at);
    if (!orders.length) return;
    for (const o of orders) this.sim.enqueue(o);
    this.squad = squad;
    this.followers = order === 'cover' ? [...squad] : [];
    this.squadOrder = order;
    if (at) this.renderer.fx.moveMarker(at.x, at.z);
    this.pushHud();
  }

  answerCall(entry?: number): void {
    const calls = openCalls(this.radio.entries, this.controlled >= 0 ? this.controlledTeam : -1);
    const call = entry === undefined ? calls.at(-1) : calls.find((m) => m.id === entry);
    if (!call || this.sim.result) return;
    const team = this.sim.tactics.teams.get(call.msg.team);
    const pick = team ? successor(this.sim, this.player, team.id, [], call.msg) : -1;
    if (pick < 0) {
      this.toast(`No answer from ${call.msg.call}`);
      return;
    }
    if (this.placing) this.cancelPlacing();
    this.deselectStructure();
    // They carry on with what they're doing; you look at what they called about.
    const u = this.sim.units;
    const [dx, dz] = [call.msg.x - u.x[pick], call.msg.z - u.z[pick]];
    const yaw = Math.hypot(dx, dz) > 1.5 ? Math.atan2(dx, dz) : u.heading[pick];
    this.possess(pick, team!.members, false, yaw);
    this.toast(`${this.nameOf(pick)}, ${call.msg.call}`);
  }

  /** Aim a gun tower or searchlight yourself. */
  private takeStructure(id: number): void {
    const s = this.sim.structureById(id);
    if (!s) return;
    this.controlledStruct = id;
    this.renderer.ots.yaw = s.aim;
    this.renderer.ots.pitch = -0.1;
    this.renderer.ots.aiming = false;
    this.renderer.director.startSwoop();
    this.input.enterControl();
    if (s.kind === 'guntower' && !this.sim.combat.crewed(s)) this.toast('Put a soldier on the tower to fire the gun', 3);
    setHud({ view: 'control' });
    this.pushHud();
  }

  exitControl(): void {
    if (this.controlledStruct >= 0) {
      const s = this.sim.structureById(this.controlledStruct);
      this.controlledStruct = -1;
      if (s) this.renderer.rts.lookAtSoft(s.tx + s.w / 2, s.tz + s.h / 2);
    } else if (this.controlled >= 0) {
      const id = this.controlled;
      this.sim.enqueue({ type: 'release', owner: this.player, id });
      this.controlled = -1;
      const u = this.sim.units;
      // Those with an order of their own carry on with it.
      const idle = this.followers.filter((i) => u.isAlive(i) && u.order[i] === Order.Follow);
      if (idle.length) this.sim.enqueue({ type: 'stop', owner: this.player, ids: idle });
      this.followers = [];
      this.squad = [];
      this.squadOrder = null;
      this.controlledTeam = -1;
      if (u.isAlive(id)) this.renderer.rts.lookAtSoft(u.x[id], u.z[id]);
    } else {
      return;
    }
    this.renderer.director.startSwoop();
    this.renderer.ots.aiming = false;
    this.input.exitControl();
    setHud({ view: 'rts', aiming: false, control: null, hitMarker: null, damage: null });
  }

  reload(): void {
    this.input.reloadReq = true;
  }

  plantCharge(): void {
    this.input.plantReq = true;
  }

  use(): void {
    this.input.useReq = true;
  }

  /** A click on a house with rooms sends people inside; marksmen, and anybody who's up there already, onto its roof. */
  private floorWanted(house: number): number {
    const { units: u, map } = this.sim;
    if (!this.selected.size || !map.houses[house - 1].steps) return 0;
    for (const i of this.selected) {
      const up = u.layer[i] === 1 && map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] === house;
      if (!up && u.kind[i] !== UnitKind.Marksman) return 0;
    }
    return 1;
  }

  /** Throw a stone, so that somebody goes and looks. */
  toss(): void {
    const c = this.controlled;
    if (c < 0 || !this.sim.tactics.eligible(c)) return;
    this.input.tossReq = true;
  }

  /** Held ready on foot: thrown when the key or button is let go. */
  private ready: Thrown | null = null;

  readyThrow(kind: Thrown): void {
    const c = this.controlled;
    if (c < 0 || !this.sim.grenades[kind][c]) return;
    this.ready = kind;
  }

  letFly(go = true): void {
    const kind = this.ready;
    this.ready = null;
    if (!kind || !go || this.controlled < 0) return;
    if (kind === 'frag') this.input.fragReq = true;
    else this.input.flashReq = true;
  }

  /** One of theirs (or yours) lying close by: which way, and how long there is left. */
  private grenadeNear(c: number): { bearing: number; sec: number } | null {
    const b = this.sim.grenades.near(c);
    if (!b) return null;
    const u = this.sim.units;
    return { bearing: this.renderer.ots.yaw - Math.atan2(b.x - u.x[c], b.z - u.z[c]), sec: Math.max(0, (b.at - this.sim.tick) * TICK_SEC) };
  }

  toggleCrouch(): void {
    const c = this.controlled;
    if (c < 0) return;
    const t = UNIT_TYPES[this.sim.units.kind[c]];
    if (t.fly || t.vehicle) return;
    this.input.crouched = !this.input.crouched;
    this.pushHud();
  }

  toggleNvg(): void {
    const c = this.controlled;
    if (c < 0 || UNIT_TYPES[this.sim.units.kind[c]].nightVision < 0.8) return;
    this.renderer.nvgEnabled = !this.renderer.nvgEnabled;
    this.pushHud();
  }

  toggleSlowMo(): void {
    this.slowMo = !this.slowMo;
    try {
      localStorage.setItem(SLOWMO_KEY, this.slowMo ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    setHud({ slowMo: this.slowMo });
    this.toast(this.slowMo ? 'Slow motion on while in direct control' : 'Slow motion off');
  }

  /** Fire an illumination flare where the crosshair meets the ground. */
  flareAtCrosshair(): void {
    const r = this.renderer.canvas.getBoundingClientRect();
    const g = this.renderer.pickGround(r.left + r.width / 2, r.top + r.height / 2);
    if (!g) {
      this.toast('Aim at the ground to fire a flare');
      return;
    }
    this.sim.enqueue({ type: 'flare', owner: this.player, x: g.x, z: g.z });
  }

  selectKindOnly(kind: number): void {
    const u = this.sim.units;
    for (const id of [...this.selected]) if (u.kind[id] !== kind) this.selected.delete(id);
    this.pushHud();
  }

  deselectKind(kind: number): void {
    const u = this.sim.units;
    for (const id of [...this.selected]) if (u.kind[id] === kind) this.selected.delete(id);
    this.pushHud();
  }

  upgradeSelected(): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s) return;
    const why = this.sim.economy.upgradeBlocker(this.player, s.id);
    if (why) {
      this.toast(why);
      return;
    }
    this.sim.enqueue({ type: 'upgrade', owner: this.player, id: s.id });
    setTimeout(() => this.pushHud(), 120);
  }

  igniteSelected(): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s || s.kind !== 'trench') return;
    this.sim.enqueue({ type: 'ignite', owner: this.player, id: s.id });
    setTimeout(() => this.pushHud(), 120);
  }

  /** Placing something drawn as a line (walls, mines, ditches, trenches, wire)? */
  placingLine(): boolean {
    return !!this.placing && !!STRUCTURE_DEFS[this.placing].line;
  }

  launchDrone(kind: number): void {
    const s = this.sim.structureById(this.selectedStructure);
    if (!s || s.kind !== 'dronebay') return;
    const why = this.sim.drones.launchBlocker(this.player, s.id, kind);
    if (why) {
      this.toast(why);
      return;
    }
    this.sim.enqueue({ type: 'launchDrone', owner: this.player, bay: s.id, kind });
  }

  setFire(on: boolean): void {
    this.input.fireHeld = on;
  }

  toggleAim(): void {
    this.renderer.ots.aiming = !this.renderer.ots.aiming;
    setHud({ aiming: this.renderer.ots.aiming });
  }

  requestPointerLock(): void {
    this.input.lockPointer();
  }

  // ---------------------------------------------------------------- time / misc

  setSpeed(speed: number): void {
    this.speed = speed;
    this.paused = false;
    setHud({ speed, paused: false });
  }

  /** Something to read is up: nothing else listens to the keys. */
  get reading(): boolean {
    const { showHelp, showSettings, showAgain } = useHud.getState();
    return this.briefing || this.starting || showHelp || showSettings || showAgain;
  }

  /** A key while reading: the ones that put it away. */
  readingKey(code: string): void {
    const { showHelp, showSettings, showAgain } = useHud.getState();
    if (showAgain) {
      if (code === 'Escape' || code === 'Backspace') this.closeAgain();
    } else if (showSettings) {
      if (code === 'Escape') this.closeSettings();
    } else if (showHelp) {
      if (code === 'Escape') this.dismissHelp();
    } else if (this.starting) {
      if (code === 'Escape' || code === 'Enter' || code === 'Space') this.begin();
    } else if (code === 'KeyM' || code === 'Escape') this.openBriefing();
  }

  begin(): void {
    if (!this.starting) return;
    this.starting = false;
    this.paused = false;
    setHud({ start: false, paused: false });
  }

  /** The battle waits while you read or change something. */
  private hush(on: boolean): void {
    if (on) {
      if (this.paused) return;
      this.hushed = true;
      this.paused = true;
      this.input.exitPointer();
    } else {
      if (!this.hushed) return;
      this.hushed = false;
      this.paused = false;
    }
    setHud({ paused: this.paused });
  }

  openSettings(): void {
    this.hush(true);
    setHud({ showSettings: true });
  }

  closeSettings(): void {
    setHud({ showSettings: false });
    this.hush(false);
  }

  openAgain(): void {
    if (this.loading || this.sim.result || this.reading) return;
    this.hush(true);
    setHud({ showAgain: true });
  }

  closeAgain(): void {
    setHud({ showAgain: false });
    this.hush(false);
  }

  dismissTip(): void {
    this.tips.dismiss();
    setHud({ tip: null });
  }

  /** The right tip for right now, if there is one. */
  private updateTips(dt: number): void {
    const hud = useHud.getState();
    if (this.paused || this.sim.result || hud.placing || hud.targeting || hud.buildOpen) return;
    if (!getSettings().showHints) {
      if (hud.tip) this.dismissTip();
      return;
    }
    this.playedSec += dt;
    if (!this.tips.update(this.tipFacts(), dt)) return;
    const t = this.tips.current;
    setHud({ tip: t && { id: t.id, title: t.title, text: isTouchDevice() ? (t.touch ?? t.desktop) : t.desktop } });
  }

  private tipFacts(): TipFacts {
    const { sim, player } = this;
    const hud = useHud.getState();
    const u = sim.units;
    let manned = 0;
    let followers = 0;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== player || !UNIT_TYPES[u.kind[i]].armed) continue;
      if (u.layer[i] === 1) manned++;
      if (this.controlled >= 0 && u.order[i] === Order.Follow) followers++;
    }
    let [walls, workplaces, floodlights] = [0, 0, 0];
    for (const s of sim.structures) {
      if (s.owner !== player) continue;
      if (s.kind === 'wall') walls++;
      else if (s.kind === 'floodlight') floodlights++;
      else if (STRUCTURE_DEFS[s.kind].jobs && s.kind !== 'generator') workplaces++;
    }
    const kinds = new Set<number>();
    let near = false;
    for (const id of this.selected) {
      if (!UNIT_TYPES[u.kind[id]].armed) continue;
      kinds.add(u.kind[id]);
      near ||= u.target[id] >= 0;
    }
    const c = this.controlled;
    return {
      mode: sim.mission?.battle ? 'skirmish' : this.mode,
      view: hud.view,
      played: this.playedSec,
      phase: sim.cycle.phase,
      builds: hud.mission?.builds !== null,
      idle: hud.eco.idle,
      workplaces,
      foodSeconds: hud.eco.foodSeconds,
      morale: hud.eco.morale,
      funds: hud.eco.funds,
      walls,
      manned,
      floodlights,
      generatorOk: hud.power.supply >= hud.power.demand,
      selected: kinds.size ? this.selected.size : 0,
      kinds,
      building: hud.building && !hud.building.enemy ? hud.building.kind : null,
      playing: c >= 0 ? u.kind[c] : null,
      followers,
      watched: c >= 0 && sim.vision.sneaks(c) && sim.vision.suspicion(c) > 0.08,
      attacked: sim.timeSec - this.lastAlertAt < 6,
      theirGate: sim.structures.some((s) => s.kind === 'gate' && s.owner !== player && s.owner !== 0 && !sim.devices.gates.has(s.id)),
      myGateOpen: sim.structures.some((s) => s.kind === 'gate' && s.owner === player && sim.devices.gates.has(s.id)),
      myPowerOut: sim.devices.dark(player),
      calls: hud.view === 'rts' ? openCalls(hud.radio, -1).length : 0,
      enemiesNear: near,
      country: sim.map.relief && !sim.map.houses.length,
      houses: sim.map.houses.length > 0,
      flash: hud.control?.flash ?? 0,
      frag: hud.control ? hud.control.frag : hud.frags,
      heard: sim.ears.traces.some((t) => t.owner === player && sim.tick - t.at < 60),
      inGrass: c >= 0 && u.layer[c] === 0 && sim.map.inBrush(u.x[c], u.z[c]),
      aloft: c >= 0 && u.layer[c] === 1 && sim.map.structAt[sim.map.idx(Math.floor(u.x[c]), Math.floor(u.z[c]))] === 0,
    };
  }

  togglePause(): void {
    if (this.reading) return;
    this.paused = !this.paused;
    setHud({ paused: this.paused });
  }

  skipToPhase(phase: PhaseName): void {
    this.sim.skipToPhase(phase);
    this.pushHud();
  }

  centerOnBase(): void {
    this.renderer.rts.lookAtSoft(this.basePos.x + 6, this.basePos.z);
  }

  restart(mode?: GameMode): void {
    this.leaving = true;
    clearGame();
    const params = new URLSearchParams(location.search);
    if (mode) params.set('mode', mode);
    else for (const k of MATCH_PARAMS) params.delete(k);
    location.search = params.toString();
  }

  toMenu(): void {
    if (this.sim.mission && this.sim.mission.stage < 0) return this.restart();
    this.saveNow();
    this.leaving = true;
    const params = new URLSearchParams(location.search);
    for (const k of MATCH_PARAMS) params.delete(k);
    location.search = params.toString();
  }

  playTrail(stage: number): void {
    if (!TRAIL[stage]) return;
    this.leaving = true;
    clearGame();
    const params = new URLSearchParams(location.search);
    for (const k of MATCH_PARAMS) params.delete(k);
    new URLSearchParams(setupQuery(trailSetup(stage))).forEach((v, k) => params.set(k, v));
    location.search = params.toString();
  }

  toggleFullscreen(): void {
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().then(
        () => {
          const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          o.lock?.('landscape').catch(() => undefined);
        },
        () => this.toast('Fullscreen not available here'),
      );
    } else {
      document.exitFullscreen?.();
    }
  }

  dismissHelp(): void {
    setHud({ showHelp: false });
    this.hush(false);
  }

  showHelp(): void {
    this.hush(true);
    setHud({ showHelp: true });
  }

  /** Interpolated position of a unit (used by input for picking). */
  unitScreenAnchor(id: number, out: THREE.Vector3): THREE.Vector3 {
    return this.renderer.units.unitPosition(id, 1, out).setY(out.y + 0.55);
  }
}
