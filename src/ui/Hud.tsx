import { Icon } from './icons';
import { Manual, StartCard, TipCard } from './Guide';
import { openCalls } from '../game/radioLog';
import type { GroundOrder } from '../game/squad';
import { missionTitle, nextMission } from '../game/missionProgress';
import { DayChanges } from './CampaignScreen';
import { Briefing, MissionCard, MissionOutcome } from './MissionUi';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { GameActions } from '../game/Game';
import { audio } from '../audio/AudioEngine';
import type { PhaseName } from '../sim/clock';
import { RATION_LEVELS, TAX_LEVELS } from '../sim/economy';
import {
  BUILDABLE,
  STRUCTURE_DEFS,
  costText,
  type BuildCategory,
  type StructureStatus,
} from '../sim/structures';
import { useHud, type ControlInfo, type EcoSnapshot, type RollCall, type RollEntry, type SoldierInfo } from './store';
import { SettingsPanel } from './SettingsPanel';
import { StartAgain } from './StartAgain';

// ------------------------------------------------------------------ icons

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <circle cx="12" cy="12" r="5" fill="currentColor" />
      <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" />
      </g>
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor" />
    </svg>
  );
}

const PHASE_LABEL: Record<PhaseName, string> = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' };

function Btn(props: {
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`btn ${props.active ? 'active' : ''} ${props.className ?? ''}`}
      title={props.title}
      disabled={props.disabled}
      onClick={() => {
        audio.play('click', undefined, undefined, 0.5);
        props.onClick?.();
      }}
    >
      {props.children}
    </button>
  );
}

const fmt = (n: number): string => Math.floor(n).toString();

function moraleColor(m: number): string {
  if (m >= 70) return 'var(--good)';
  if (m >= 50) return 'var(--accent)';
  if (m >= 30) return 'var(--warn)';
  return 'var(--red)';
}

function formatDuration(sec: number): string {
  if (!isFinite(sec)) return '∞';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// ------------------------------------------------------------------ top bar

/** With `?debug` in the address: jump to another time of day. */
function TimeJump({ game }: { game: GameActions }) {
  return (
    <>
      {(['dawn', 'day', 'dusk', 'night'] as PhaseName[]).map((p) => (
        <Btn key={p} onClick={() => game.skipToPhase(p)}>
          {PHASE_LABEL[p]}
        </Btn>
      ))}
    </>
  );
}

/** A house with several floors, from above: which one to look at, and who's where. */
function Floors({ game }: { game: GameActions }) {
  const f = useHud((s) => s.floors);
  if (!f) return null;
  const top = f.on.length - 1;
  return (
    <div className="panel floors">
      <div className="floors-name">{f.name}</div>
      {f.on.map((who, n) => ({ who, n })).reverse().map(({ who, n }) => (
        <button key={n} type="button" className={`floor-btn ${n === f.at ? 'active' : ''}`} onClick={() => game.showFloor(n)} title={`${n === top ? 'Look at the roof' : `Look at floor ${n + 1}`} (Page Up / Page Down)`}>
          <span>{n === top ? 'Roof' : <><i className="floor-word">Floor </i>{n + 1}</>}</span>
          {who.theirs > 0 && <b className="floor-foes">{who.theirs}</b>}
          {who.mine > 0 && <b className="floor-mine">{who.mine}</b>}
        </button>
      ))}
    </div>
  );
}

function TopBar({ game }: { game: GameActions }) {
  const s = useHud();
  const night = s.phase === 'night' || s.phase === 'dusk';
  const resources = s.mission?.builds !== null && s.view === 'rts';
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current!;
    const measure = (): void => document.documentElement.style.setProperty('--bar', `${el.offsetHeight}px`);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div className={`topbar ${resources ? '' : 'roomy'}`} ref={bar}>
      <div className="panel clock">
        <span className={`phase-icon ${s.phase}`}>{night ? <MoonIcon /> : <SunIcon />}</span>
        <span className="clock-time">{s.clock}</span>
        <span className="clock-sub">
          Day {s.day} · {PHASE_LABEL[s.phase]}
        </span>
      </div>
      <div className="panel speed">
        <Btn onClick={() => game.togglePause()} active={s.paused} title="Pause (P)">
          <Icon name={s.paused ? 'play' : 'pause'} size={14} />
        </Btn>
        {[1, 2, 3].map((v) => (
          <Btn key={v} className={`x${v}`} onClick={() => game.setSpeed(v)} active={!s.paused && s.speed === v}>
            {v}×
          </Btn>
        ))}
      </div>
      {resources && <ResourceBar game={game} />}
      <WavePill />
      <div className="spacer" />
      <div className="panel forces" title={s.opponent ? `Your soldiers vs ${s.opponent.name} (${s.opponent.difficulty})` : 'Your soldiers vs hostile soldiers'}>
        <span className="dot blue" /> {s.playerUnits}
        <span className="vs">vs</span>
        <span className="dot red" /> {s.enemyUnits}
        {s.opponent && <span className="opp-name">{s.opponent.name}</span>}
      </div>
      <div className="panel menu">
        {s.debug && <TimeJump game={game} />}
        {s.isTouch && document.fullscreenEnabled && (
          <Btn onClick={() => game.toggleFullscreen()} className="full-screen" title="Fullscreen">
            <Icon name="fullscreen" />
          </Btn>
        )}
        <Btn onClick={() => game.openAgain()} className="again-open" title={s.isTouch ? 'Start again' : 'Start again (Backspace)'}>
          <Icon name="rotate" />
          <span className="word">Start again</span>
          {s.view === 'control' && !s.isTouch && <kbd>Backspace</kbd>}
        </Btn>
        <Btn onClick={() => game.openSettings()} title="Settings">
          <Icon name="settings" />
        </Btn>
        <Btn onClick={() => game.showHelp()} title="Field manual: controls and how things work">
          <Icon name="book" />
        </Btn>
      </div>
      {s.debug && (
        <div className="panel debug">
          {s.fps} fps · sim {s.simMs} ms · {s.quality}
        </div>
      )}
    </div>
  );
}

function ResourceBar({ game }: { game: GameActions }) {
  const eco = useHud((s) => s.eco);
  const moraleOpen = useHud((s) => s.moraleOpen);
  const food = eco.produce + eco.meat;
  const trendIcon = eco.trend > 0.05 ? 'up' : eco.trend < -0.05 ? 'down' : 'steady';
  return (
    <div className="panel resources">
      <span className="res" title="Funds">
        <Icon name="funds" />
        {fmt(eco.funds)}
      </span>
      <span className="res" title={`Timber (materials ${fmt(eco.timber + eco.concrete)}/${eco.materialsCap})`}>
        <Icon name="timber" />
        {fmt(eco.timber)}
      </span>
      <span className="res" title="Concrete">
        <Icon name="concrete" />
        {fmt(eco.concrete)}
      </span>
      <span className="res" title="Steel (for weapons)">
        <Icon name="steel" />
        {fmt(eco.steel)}
      </span>
      {eco.fuel > 0 && (
        <span className="res" title="Fuel (vehicles, fuel trenches) from an Oil Derrick">
          <Icon name="fuel" />
          {fmt(eco.fuel)}
        </span>
      )}
      <span
        className={`res ${eco.foodSeconds < 60 && eco.rationLevel > 0 ? 'warn' : ''}`}
        title={`Food: produce ${fmt(eco.produce)}, meat ${fmt(eco.meat)} (${fmt(food)}/${eco.foodCap})`}
      >
        <Icon name="food" />
        {fmt(food)}
      </span>
      <span className="res" title={`Population ${eco.population} / housing ${eco.housing}, ${eco.idle} idle`}>
        <Icon name="people" />
        {eco.population}/{eco.housing}
        {eco.idle > 0 && <span className="idle">({eco.idle} idle)</span>}
      </span>
      <PowerGauge />
      <button
        type="button"
        className={`morale-pill ${moraleOpen ? 'open' : ''}`}
        onClick={() => game.setMoraleOpen(!moraleOpen)}
        title="Morale: above 50 people arrive, below 50 they leave"
      >
        <span className="morale-label">Morale</span>
        <span className="morale-value" style={{ color: moraleColor(eco.morale) }}>
          {fmt(eco.morale)}
        </span>
        <span className="morale-trend" style={{ color: eco.trend >= 0 ? 'var(--good)' : 'var(--red)' }}>
          <Icon name={trendIcon} size={9} />
        </span>
      </button>
      {moraleOpen && <MoralePanel game={game} />}
    </div>
  );
}

function PowerGauge() {
  const power = useHud((s) => s.power);
  if (!power.supply && !power.demand) return null;
  const short = power.demand > power.supply;
  return (
    <span className={`res ${short ? 'warn' : ''}`} title={`Power: ${power.demand} used of ${power.supply}${short ? ' (some lights are dark)' : ''}`}>
      <Icon name="power" />
      {power.demand}/{power.supply}
    </span>
  );
}

function Segmented(props: {
  options: { key: string; name: string }[];
  value: number;
  onChange: (i: number) => void;
}) {
  return (
    <div className="segmented">
      {props.options.map((o, i) => (
        <button
          key={o.key}
          type="button"
          className={`seg ${props.value === i ? 'active' : ''}`}
          onClick={() => props.onChange(i)}
        >
          {o.name}
        </button>
      ))}
    </div>
  );
}

function NightShiftToggle({ game }: { game: GameActions }) {
  const on = useHud((s) => s.nightShift);
  return (
    <div className="control-group">
      <div className="control-label">
        Night shifts <span className="muted">· full-speed work after dark, −4 morale at night</span>
      </div>
      <Segmented
        options={[
          { key: 'off', name: 'Rest at night' },
          { key: 'on', name: 'Work through the night' },
        ]}
        value={on ? 1 : 0}
        onChange={(i) => game.setNightShift(i === 1)}
      />
    </div>
  );
}

function MoralePanel({ game }: { game: GameActions }) {
  const eco: EcoSnapshot = useHud((s) => s.eco);
  return (
    <div className="panel popover morale-panel">
      <div className="popover-head">
        <strong>Morale {fmt(eco.morale)}</strong>
        <span className="muted">
          {eco.trend >= 0 ? '+' : ''}
          {eco.trend.toFixed(2)}/s · {eco.morale >= 50 ? 'people are arriving' : 'people are leaving'}
        </span>
        <Btn className="close" onClick={() => game.setMoraleOpen(false)}>
          <Icon name="close" size={14} />
        </Btn>
      </div>
      <div className="meter">
        <div className="meter-fill" style={{ width: `${eco.morale}%`, background: moraleColor(eco.morale) }} />
        <div className="meter-mid" />
      </div>
      <ul className="factors">
        {eco.factors.map((f) => (
          <li key={f.key}>
            <span>{f.label}</span>
            <span className={f.value > 0 ? 'pos' : f.value < 0 ? 'neg' : 'muted'}>
              {f.value > 0 ? '+' : ''}
              {f.value}
            </span>
          </li>
        ))}
      </ul>
      <div className="control-group">
        <div className="control-label">
          Rations <span className="muted">· food lasts {formatDuration(eco.foodSeconds)}</span>
        </div>
        <Segmented options={RATION_LEVELS} value={eco.rationLevel} onChange={(i) => game.setRations(i)} />
      </div>
      <NightShiftToggle game={game} />
      <div className="control-group">
        <div className="control-label">
          Taxes{' '}
          <span className="muted">
            · {eco.taxPerMin >= 0 ? '+' : ''}${Math.round(eco.taxPerMin)}/min
          </span>
        </div>
        <Segmented options={TAX_LEVELS} value={eco.taxLevel} onChange={(i) => game.setTax(i)} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ build menu

const CATEGORIES: { key: BuildCategory; name: string }[] = [
  { key: 'core', name: 'Core' },
  { key: 'industry', name: 'Industry' },
  { key: 'food', name: 'Food' },
  { key: 'defense', name: 'Defense' },
  { key: 'military', name: 'Military' },
  { key: 'night', name: 'Night ops' },
];

function BuildMenu({ game }: { game: GameActions }) {
  const eco = useHud((s) => s.eco);
  const [cat, setCat] = useState<BuildCategory>('core');
  const trapsOnly = useHud((s) => s.mission?.builds === 'traps');
  const items = BUILDABLE.filter((k) => (trapsOnly ? STRUCTURE_DEFS[k].trap : STRUCTURE_DEFS[k].category === cat));
  return (
    <div className="panel build-menu">
      <div className="build-tabs">
        {trapsOnly && <span className="build-only">What you brought along</span>}
        {(trapsOnly ? [] : CATEGORIES).map((c) => (
          <Btn key={c.key} active={cat === c.key} onClick={() => setCat(c.key)}>
            {c.name}
          </Btn>
        ))}
        <div className="spacer" />
        <Btn className="close" onClick={() => game.setBuildOpen(false)}>
          <Icon name="close" size={14} />
        </Btn>
      </div>
      <div className="build-grid">
        {items.map((k) => {
          const def = STRUCTURE_DEFS[k];
          const afford =
            (def.cost.timber ?? 0) <= eco.timber &&
            (def.cost.concrete ?? 0) <= eco.concrete &&
            (def.cost.steel ?? 0) <= eco.steel &&
            (def.cost.fuel ?? 0) <= eco.fuel &&
            (def.cost.funds ?? 0) <= eco.funds;
          return (
            <button
              key={k}
              type="button"
              className={`build-card ${afford ? '' : 'cant'}`}
              onClick={() => game.startPlacing(k)}
              title={def.description}
            >
              <span className="build-name">{def.name}</span>
              <span className="build-cost">{costText(def.cost)}</span>
              <span className="build-desc">{def.description}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ bottom context panels

const STATUS_TEXT: Record<StructureStatus, string> = {
  ok: 'Working',
  noWorker: 'Waiting for a worker (needs idle civilians)',
  noTrees: 'No trees in range',
  storageFull: 'Storage full: build another store',
  paused: 'Paused',
  noInput: 'Waiting for steel (build a scrap yard)',
};

function PlacementPanel({ game }: { game: GameActions }) {
  const placing = useHud((s) => s.placing)!;
  const isTouch = useHud((s) => s.isTouch);
  let status: string | null;
  let ok = placing.valid;
  if (placing.wall) {
    const w = placing.wall;
    if (!w.anchored) {
      status = isTouch ? 'Tap where the line starts' : 'Drag along the ground to draw a line';
      ok = true;
    } else if (isTouch && !w.ended) {
      status = 'Now tap where it ends';
      ok = true;
    } else {
      status = w.tiles > 0 ? `${w.tiles} tile${w.tiles === 1 ? '' : 's'} ${isTouch ? '· tap Place' : '· release to build'}` : placing.reason;
    }
  } else if (!placing.hasSpot) {
    status = isTouch ? 'Tap the ground to position it' : 'Move the cursor over the ground';
    ok = true;
  } else {
    status = placing.valid ? (isTouch ? 'Looks good: tap Place to build' : 'Click to build · right-click or Esc to stop') : placing.reason;
  }
  return (
    <div className="bottombar">
      <div className="panel selection">
        <div className="sel-label">
          Placing <strong>{placing.name}</strong> · <span className="muted">{placing.cost}</span>
        </div>
        <div className={`place-status ${ok ? 'ok' : 'bad'}`}>{status}</div>
        <div className="row">
          {isTouch && (
            <Btn className="primary" disabled={!placing.valid || (!!placing.wall && !placing.wall.ended)} onClick={() => game.confirmPlacing()}>
              <Icon name="check" /> Place
            </Btn>
          )}
          {placing.rotatable && (
            <Btn onClick={() => game.rotatePlacement()} title="Rotate (R)">
              <Icon name="rotate" /> Rotate{!isTouch && <kbd>R</kbd>}
            </Btn>
          )}
          <Btn onClick={() => game.cancelPlacing()}><Icon name="close" size={14} /> Done</Btn>
        </div>
      </div>
    </div>
  );
}

function BuildingPanel({ game }: { game: GameActions }) {
  const b = useHud((s) => s.building)!;
  const eco = useHud((s) => s.eco);
  const hpFrac = b.maxHp ? b.hp / b.maxHp : 1;
  return (
    <div className="bottombar">
      <div className={`panel selection building-panel ${b.recruit || b.recipes || b.trade || b.drones || b.contracts ? 'wide' : ''}`}>
        <div className="sel-label">
          <strong>{b.name}</strong>
          {b.level > 1 && <span className="badge ok">Lv {b.level}</span>}
          {b.enemy && <span className="badge bad">Hostile</span>}
          {!b.enemy && !b.powered && <span className="badge bad">No power</span>}
          {b.jobs > 0 && !b.enemy && (
            <span className={`badge ${b.status === 'ok' ? 'ok' : 'bad'}`}>{STATUS_TEXT[b.status]}</span>
          )}
        </div>
        <div className="hp-row small">
          <div className="hpbar wide">
            <div className="hpfill" style={{ width: `${hpFrac * 100}%`, background: hpFrac < 0.35 ? 'var(--red)' : undefined }} />
          </div>
          <span className="muted">
            {b.hp}/{b.maxHp}
          </span>
        </div>
        {!b.recruit && !b.trade && !b.drones && !b.contracts && <div className="muted small">{b.description}</div>}
        {b.jobs > 0 && !b.enemy && (
          <div className="small">
            Workers {b.workers}/{b.jobs}
          </div>
        )}
        {b.storage && !b.enemy && <div className="small">{b.storage}</div>}
        {b.kind === 'armory' && !b.enemy && (
          <div className="small gear-list">
            Rifles {eco.gear[0]} · MGs {eco.gear[1]} · Scoped {eco.gear[2]} · Breach kits {eco.gear[3]} · AT launchers {eco.gear[4]}
          </div>
        )}
        {b.recipes && !b.enemy && (
          <div className="control-group">
            <div className="control-label">Producing</div>
            <Segmented
              options={b.recipes.options.map((o, i) => ({ key: String(i), name: o }))}
              value={b.recipes.selected}
              onChange={(i) => game.setRecipe(i)}
            />
          </div>
        )}
        {b.trade && (
          <div className="trade-grid">
            {b.trade.map((r) => (
              <div key={r.res} className="trade-row">
                <span className="trade-name">
                  {r.name} <span className="muted">({r.stock})</span>
                </span>
                <Btn onClick={() => game.trade(r.res, 5)} disabled={eco.funds < r.buy * 5} title={`Buy 5 for $${r.buy * 5}`}>
                  Buy 5 <span className="muted">${r.buy * 5}</span>
                </Btn>
                <Btn onClick={() => game.trade(r.res, -5)} disabled={r.stock < 5} title={`Sell 5 for $${r.sell * 5}`}>
                  Sell 5 <span className="muted">+${r.sell * 5}</span>
                </Btn>
              </div>
            ))}
          </div>
        )}
        {b.recruit && (
          <div className="recruit-grid">
            {b.recruit.map((r) => (
              <div key={r.kind} className={`recruit-card ${r.blocker ? 'cant' : ''}`} title={r.blocker ?? r.blurb}>
                <div className="recruit-name">{r.name}</div>
                <div className="recruit-cost">
                  {r.cost}
                  <span className="muted"> · {r.note ?? `${r.stock} in armory`}</span>
                </div>
                <div className="row nowrap">
                  <Btn className="primary" disabled={!!r.blocker} onClick={() => game.recruit(r.kind, 1)} title={r.blocker ?? 'Train one'}>
                    +1
                  </Btn>
                  <Btn disabled={!!r.fiveBlocker} onClick={() => game.recruit(r.kind, 5)} title={r.blocker ?? r.fiveBlocker ?? 'Train five'}>
                    +5
                  </Btn>
                </div>
              </div>
            ))}
          </div>
        )}
        {b.contracts && (
          <div className="recruit-grid">
            {b.contracts.map((ct) => (
              <div key={ct.index} className={`recruit-card ${ct.blocker ? 'cant' : ''}`} title={ct.blocker ?? ct.blurb}>
                <div className="recruit-name">{ct.name}</div>
                <div className="recruit-cost">
                  {ct.cost}
                  <span className="muted"> · {ct.blurb}</span>
                </div>
                <Btn className="primary" disabled={!!ct.blocker} onClick={() => game.hire(ct.index)}>
                  Hire
                </Btn>
              </div>
            ))}
          </div>
        )}
        {b.contracts && b.contracts.every((ct) => ct.blocker) && <div className="muted small">{b.contracts[0].blocker}</div>}
        {b.turret && (
          <div className="small">
            {b.turret.crewed ? 'Crewed: the gun fires on its own' : 'No crew: send a soldier up the tower (via stairs and walls)'} · belt {b.turret.ammo}/
            {b.turret.mag}
          </div>
        )}
        {b.drones && (
          <>
            <div className="small">
              Drones up {b.drones.count}/{b.drones.cap}
              {!b.powered && <span className="muted"> · needs power to launch and recharge</span>}
            </div>
            <div className="recruit-grid">
              {b.drones.options.map((d) => (
                <div key={d.kind} className={`recruit-card ${d.blocker ? 'cant' : ''}`} title={d.blocker ?? d.blurb}>
                  <div className="recruit-name">{d.name}</div>
                  <div className="recruit-cost">{d.cost}</div>
                  <div className="muted small drone-blurb">{d.blurb}</div>
                  <Btn className="primary" disabled={!!d.blocker} onClick={() => game.launchDrone(d.kind)}>
                    Launch
                  </Btn>
                </div>
              ))}
            </div>
          </>
        )}
        {b.recruit && b.recruit.every((r) => r.blocker) && (
          <div className="muted small">
            {b.recruit[0].blocker}
            {/armory$/.test(b.recruit[0].blocker ?? '') ? ': weapons come from an Arms Factory (needs steel).' : '.'}
          </div>
        )}
        {b.burning && <div className="small badge bad"><Icon name="fire" size={13} /> Burning</div>}
        {b.upgrade && !b.enemy && (
          <div className="upgrade-row">
            <Btn className="primary" disabled={!!b.upgrade.blocker} onClick={() => game.upgradeSelected()} title={b.upgrade.blocker ?? b.upgrade.description}>
              <Icon name="upgrade" /> {b.upgrade.name}
            </Btn>
            <span className="small muted">
              {b.upgrade.description} · {b.upgrade.cost}
              {b.upgrade.blocker && b.upgrade.blocker !== 'Fully upgraded' ? ` · ${b.upgrade.blocker}` : ''}
            </span>
          </div>
        )}
        <div className="row">
          {b.ignite && (
            <Btn className="danger" onClick={() => game.igniteSelected()} title="Set it alight (needs one of your soldiers nearby)">
              <Icon name="fire" /> Ignite
            </Btn>
          )}
          {b.controllable && (
            <Btn className="primary" onClick={() => game.takeControl()} title="Aim it yourself (F)">
              Take control{!useHud.getState().isTouch && <kbd>F</kbd>}
            </Btn>
          )}
          {b.rally !== null && (
            <Btn onClick={() => game.startOrder('rally')} title="New units head to a spot you pick (right-click the ground works too)">
              <Icon name="flag" /> {b.rally ? 'Move rally point' : 'Set rally point'}
              {!useHud.getState().isTouch && <kbd>Y</kbd>}
            </Btn>
          )}
          {b.rally && <Btn onClick={() => game.clearRally()}>Clear rally</Btn>}
          {b.jobs > 0 && !b.enemy && <Btn onClick={() => game.toggleSelectedActive()}><Icon name={b.active ? 'pause' : 'play'} size={13} /> {b.active ? 'Pause' : 'Resume'}</Btn>}
          {b.canDemolish && (
            <Btn className="danger" onClick={() => game.demolishSelected()} title={`Refund: ${b.refund}`}>
              Demolish
            </Btn>
          )}
          <Btn onClick={() => game.deselectStructure()}>Close</Btn>
        </div>
      </div>
    </div>
  );
}

const TARGETING: Record<'flare' | 'rally' | 'patrol' | 'attackMove' | 'frag' | 'flash', { title: string; note: string; where: string }> = {
  flare: { title: 'Flare', note: '$15 · lights an area for 30 s', where: 'where to fire it (near your soldiers)' },
  rally: { title: 'Rally point', note: 'new units from this building head there', where: 'the ground where they should gather' },
  patrol: { title: 'Patrol', note: 'back and forth from where they are, fighting on the way', where: 'the other end of the beat' },
  frag: { title: 'Grenade', note: 'kills whoever is inside the circle with nothing in between, your own people too', where: 'where it should land (red: they have to get closer first)' },
  flash: { title: 'Flashbang', note: 'blinds and deafens everybody inside the circle', where: 'where it should land (red: they have to get closer first)' },
  attackMove: { title: 'Attack-move', note: 'they stop to fight anything on the way', where: 'where to go' },
};

/** Overview map (top right): tap or drag to look somewhere; ⚠ jumps to the latest attack. */
function Minimap({ game }: { game: GameActions }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const alertAt = useHud((s) => s.alertAt);
  const busy = useHud((s) => !!s.building);
  const isTouch = useHud((s) => s.isTouch);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number): void => {
      raf = requestAnimationFrame(loop);
      if (t - last < 140) return;
      last = t;
      const c = ref.current;
      const ctx = c?.getContext('2d');
      if (c && ctx) game.drawMinimap(ctx, c.width, c.height);
      setNow(useHud.getState().simTime);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [game]);
  const jump = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const r = e.currentTarget.getBoundingClientRect();
    game.minimapJump((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  const recent = now - alertAt < 30;
  return (
    <div className={`minimap panel ${busy ? 'yield' : ''}`}>
      <canvas
        ref={ref}
        width={192}
        height={192}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          jump(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons) jump(e);
        }}
      />
      {recent && (
        <button type="button" className="minimap-alert" onClick={() => game.jumpToAlert()} title="Look at the latest attack (Tab)">
          <Icon name="alert" />{!isTouch && <kbd>Tab</kbd>}
        </button>
      )}
    </div>
  );
}

/** Phones: control groups. Tap to select (or, when empty, to save the current selection); hold to save. */
function GroupButtons({ game }: { game: GameActions }) {
  const groups = useHud((s) => s.groups);
  const count = useHud((s) => s.selectionCount);
  const hold = useRef<number | null>(null);
  const held = useRef(false);
  if (!count && groups.every((g) => g === 0)) return null;
  return (
    <div className="group-buttons">
      {groups.map((g, k) => (
        <button
          key={k}
          type="button"
          className={`btn group-btn ${g ? 'filled' : ''}`}
          onPointerDown={() => {
            held.current = false;
            hold.current = window.setTimeout(() => {
              held.current = true;
              game.groupAssign(k + 1);
            }, 550);
          }}
          onPointerUp={() => {
            if (hold.current) clearTimeout(hold.current);
            hold.current = null;
            if (!held.current) game.groupSelect(k + 1);
          }}
          onPointerLeave={() => {
            if (hold.current) clearTimeout(hold.current);
            hold.current = null;
          }}
          title={g ? `Group ${k + 1}: ${g} (hold to replace with the selection)` : `Group ${k + 1}: tap or hold to save the selection`}
        >
          {k + 1}
          {g > 0 && <span className="group-count">{g}</span>}
        </button>
      ))}
    </div>
  );
}

/** Rank stripes: one bar per rank above Private. */
function Stripes({ rank }: { rank: number }) {
  if (!rank) return null;
  return (
    <span className="stripes" aria-hidden>
      {Array.from({ length: rank }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

function SoldierCard({ who }: { who: SoldierInfo }) {
  return (
    <div className="soldier-card" title="Soldiers earn rank in combat: steadier aim, quicker reloads, cooler under fire">
      <span className="soldier-name">
        <Stripes rank={who.rank} /> {who.name}
      </span>
      <span className="muted small">
        {who.kills} {who.kills === 1 ? 'kill' : 'kills'}
        {who.battles > 0 && ` · ${who.battles} ${who.battles === 1 ? 'battle' : 'battles'} won`}
      </span>
      {who.next && (
        <span className="rank-bar" title={`Next: ${who.next.name}`}>
          <i style={{ width: `${who.next.progress * 100}%` }} />
        </span>
      )}
    </div>
  );
}

function RollLine({ e }: { e: RollEntry }) {
  return (
    <li>
      <b>{e.name}</b>{' '}
      <span className="muted">
        {e.role}
        {e.kills > 0 && `, ${e.kills} ${e.kills === 1 ? 'kill' : 'kills'}`}
      </span>
    </li>
  );
}

function RollCallList({ roll }: { roll: RollCall }) {
  if (!roll.best && !roll.going.length && !roll.fallen.length) return null;
  return (
    <div className="rollcall">
      {roll.best && !roll.going.length && (
        <section>
          <h3>Best soldier</h3>
          <ul>
            <RollLine e={roll.best} />
          </ul>
        </section>
      )}
      {roll.going.length > 0 && (
        <section>
          <h3>Coming with you</h3>
          <ul>
            {roll.going.map((e) => (
              <RollLine key={e.name} e={e} />
            ))}
          </ul>
        </section>
      )}
      {roll.fallen.length > 0 && (
        <section>
          <h3>Fallen</h3>
          <ul>
            {roll.fallen.map((e) => (
              <RollLine key={e.name} e={e} />
            ))}
            {roll.fallenMore > 0 && <li className="muted">and {roll.fallenMore} more</li>}
          </ul>
        </section>
      )}
    </div>
  );
}

function RtsPanel({ game }: { game: GameActions }) {
  const s = useHud();
  if (s.targeting) {
    const info = TARGETING[s.targeting];
    return (
      <div className="bottombar">
        <div className="panel selection">
          <div className="sel-label">
            <strong>{info.title}</strong> · <span className="muted">{info.note}</span>
          </div>
          <div className="place-status ok">
            {s.isTouch ? `Tap ${info.where}` : `Click ${info.where} · Esc cancels`}
          </div>
          <div className="row">
            <Btn onClick={() => game.cancelTargeting()}><Icon name="close" size={14} /> Cancel</Btn>
          </div>
        </div>
      </div>
    );
  }
  if (s.placing) return <PlacementPanel game={game} />;
  if (s.buildOpen || s.moraleOpen) return null; // these panels need the room (especially on phones)
  if (s.building) return <BuildingPanel game={game} />;
  return (
    <div className="bottombar">
      <div className="panel selection">
        {s.selectionCount > 0 ? (
          <>
            <div className="sel-label">
              <strong>{s.selectionCount}</strong> selected
              {s.selectionGroups.length <= 1 && <span className="muted"> · {s.selectionLabel}</span>}
              {s.selectionTeams.length > 0 && (
                <span className="sel-teams" title={`Fireteams: ${s.selectionTeams.join(', ')}`}>
                  {s.selectionTeams.slice(0, 3).join(' · ')}
                  {s.selectionTeams.length > 3 && ` +${s.selectionTeams.length - 3}`}
                </span>
              )}
              {s.searching && (
                <span className={s.searching.clear ? 'found-clear' : 'found-some'}>
                  {' · '}
                  {s.searching.name}: {s.searching.clear ? 'every room looked at' : `${s.searching.rooms} of ${s.searching.of} rooms looked at`}
                </span>
              )}
            </div>
            {s.soldier && <SoldierCard who={s.soldier} />}
            {s.selectionGroups.length > 1 && (
              <div className="sel-chips" title="Tap a type to keep only those; × drops them from the selection">
                {s.selectionGroups.map((g) => (
                  <span key={g.kind} className="sel-chip">
                    <button type="button" className="sel-chip-main" onClick={() => game.selectKindOnly(g.kind)} title={`Keep only the ${g.name}s`}>
                      {g.count}× {g.name}
                    </button>
                    <button type="button" className="sel-chip-x" onClick={() => game.deselectKind(g.kind)} title={`Drop the ${g.name}s`}>
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="muted small hint">
              {s.isTouch
                ? s.houses
                  ? s.tall
                    ? 'Tap ground to move (twice: run) · tap a house to go in, to the floor you’re looking at · tap an enemy to attack'
                    : 'Tap ground to move (twice: run) · tap a house to go in, its steps to go up · tap an enemy to attack'
                  : 'Tap ground to move (twice: run) · tap a wall top or roof to go up · tap an enemy to attack'
                : s.houses
                  ? s.tall
                    ? 'Right-click: move (twice: run) · on a house: go in, to the floor you’re looking at · on an enemy: attack'
                    : 'Right-click: move (twice: run) · on a house: go in · on its steps: up to the roof · on an enemy: attack'
                  : 'Right-click: move (twice: run) · on a wall top or roof: go up · on an enemy: attack'}
            </div>
            <div className="row">
              <Btn onClick={() => game.takeControl()} className="primary" title="Take direct control (F)">
                Take control{!s.isTouch && <kbd>F</kbd>}
              </Btn>
              <Btn
                onClick={() => game.startFlare()}
                disabled={s.flares <= 0}
                title={s.flares > 0 ? `Fire an illumination flare (V) · ${s.flares} left` : 'No flares left: one more every minute'}
              >
                <Icon name="flare" /> Flare <span className="flare-count">{s.flares}</span>
                {!s.isTouch && <kbd>V</kbd>}
              </Btn>
              <Btn
                onClick={() => game.runThere()}
                disabled={!s.canRun}
                active={s.running}
                title="Run the rest of the way instead of moving from cover to cover (J, or order them to the same spot twice)"
              >
                <Icon name="run" size={14} /> Run{!s.isTouch && <kbd>J</kbd>}
              </Btn>
              <Btn onClick={() => game.startOrder('attackMove')} title="Walk there, fighting anything on the way (X)">
                <Icon name="advance" /> {s.isTouch ? 'Advance' : 'Attack-move'}
                {!s.isTouch && <kbd>X</kbd>}
              </Btn>
              <Btn onClick={() => game.startOrder('patrol')} title="Walk back and forth between here and a spot you pick, fighting on the way (C)">
                <Icon name="patrol" /> Patrol{!s.isTouch && <kbd>C</kbd>}
              </Btn>
              {s.frags > 0 && (
                <Btn onClick={() => game.startThrow('frag')} title="One of them throws a grenade where you point: through a door, over a wall or onto a roof (G)">
                  <Icon name="frag" size={14} /> Grenade <span className="flare-count">{s.frags}</span>
                  {!s.isTouch && <kbd>G</kbd>}
                </Btn>
              )}
              {s.flashes > 0 && (
                <Btn onClick={() => game.startThrow('flash')} title="One of them throws a flashbang where you point (T)">
                  <Icon name="flash" size={14} /> Flashbang <span className="flare-count">{s.flashes}</span>
                  {!s.isTouch && <kbd>T</kbd>}
                </Btn>
              )}
              <Btn onClick={() => game.toggleSneak()} active={s.sneaking} title="Keep low: they move at a crouch, slower and much harder to hear (L)">
                <Icon name="low" size={14} /> Keep low{!s.isTouch && <kbd>L</kbd>}
              </Btn>
              <Btn
                onClick={() => game.toggleHoldFire()}
                active={s.holdFire}
                title="Hold fire: they won't shoot (and give themselves away) unless you order an attack (Z)"
              >
                <Icon name="quiet" /> Hold fire{!s.isTouch && <kbd>Z</kbd>}
              </Btn>
              <Btn
                onClick={() => game.toggleHoldPosition()}
                active={s.holdPosition}
                title="Hold position: they fight from where they are and don't move to cover, go round a flank or pull back (K)"
              >
                <Icon name="hold" /> {s.isTouch ? 'Stay put' : 'Hold position'}{!s.isTouch && <kbd>K</kbd>}
              </Btn>
              <Btn onClick={() => game.deselect()} title="Deselect (Esc)">
                Deselect
              </Btn>
              <Btn onClick={() => game.selectAll()} title="Select all soldiers (Ctrl+A)">
                All
              </Btn>
              {s.isTouch && (
                <Btn onClick={() => game.setSelectMode(!s.selectMode)} active={s.selectMode} title="Drag to box-select">
                  <Icon name="box" /> Box
                </Btn>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="sel-label muted">
              {s.isTouch
                ? 'Tap a soldier or building · Build to expand and fortify'
                : 'Select soldiers or buildings · B to build · F to take control of a soldier'}
            </div>
            <div className="row">
              <Btn onClick={() => game.selectAll()} title="Select all soldiers (Ctrl+A)">
                Soldiers
              </Btn>
              {s.isTouch && (
                <Btn onClick={() => game.setSelectMode(!s.selectMode)} active={s.selectMode} title="Drag to box-select">
                  <Icon name="box" /> Box
                </Btn>
              )}
              <Btn onClick={() => game.centerOnBase()} title="Center on base (H)">
                Base
              </Btn>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ control mode

/** What you can tell your squad from the ground. */
const SQUAD_ORDERS: { key: GroundOrder; name: string; short: string; title: string }[] = [
  { key: 'attack', name: 'Attack that', short: 'Attack', title: 'Attack the enemy, building or place the crosshair is on' },
  { key: 'hold', name: 'Hold there', short: 'Hold', title: 'Hold the place the crosshair is on' },
  { key: 'cover', name: 'On me', short: 'On me', title: 'Stay with me and cover me' },
];

/** Special forces: how close somebody is to making you out, and which way they are. */
function StealthRing({ s }: { s: NonNullable<ControlInfo['stealth']> }) {
  const seen = s.notice >= 1;
  const state = seen ? 'Spotted' : s.notice > 0.02 ? (s.gun ? 'A gun or camera is on you' : s.heard ? 'Too close: they hear you' : 'Somebody is looking') : s.lit > 0.45 ? 'Hidden · in the light' : 'Hidden';
  return (
    <>
      {s.bearing !== null && s.notice > 0.02 && (
        <div className="notice-dir" style={{ transform: `rotate(${s.bearing}rad)` }}>
          <div className={`notice-arc ${seen ? 'seen' : ''}`} style={{ opacity: 0.35 + 0.65 * s.notice, '--n': s.notice } as CSSProperties} />
        </div>
      )}
      <div className={`panel stealth-pill ${seen ? 'seen' : s.notice > 0.02 ? 'noticed' : ''}`}>
        <span className="stealth-eye" style={{ '--fill': `${Math.round(s.notice * 100)}%` } as CSSProperties} />
        <span>{state}</span>
        <span className="muted">{s.tight ? 'Squad holding fire' : 'Weapons free'}</span>
      </div>
    </>
  );
}

/** Hold to see where it would go, let go to throw it. */
function ThrowBtn({ game, kind, label }: { game: GameActions; kind: 'frag' | 'flash'; label: string }) {
  return (
    <button
      type="button"
      className="btn round small-round"
      title={`Hold to aim the ${kind === 'frag' ? 'grenade' : 'flashbang'}, let go to throw it`}
      onPointerDown={(e) => {
        e.preventDefault();
        game.readyThrow(kind);
        // (So that it's thrown wherever the thumb is by then.)
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // The finger has gone already.
        }
      }}
      onPointerUp={() => game.letFly()}
      onPointerCancel={() => game.letFly(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {label}
    </button>
  );
}

/** One lying close by: which way it is, and that it's time to go. */
function GrenadeWarning({ g }: { g: NonNullable<ControlInfo['grenade']> }) {
  return (
    <>
      <div className="notice-dir" style={{ transform: `rotate(${g.bearing}rad)` }}>
        <div className="grenade-mark">
          <Icon name="frag" size={22} />
        </div>
      </div>
      <div className="panel grenade-note">Grenade! {g.sec.toFixed(1)}</div>
    </>
  );
}

function ControlOverlay({ game }: { game: GameActions }) {
  const s = useHud();
  const c = s.control;
  const hold = (on: boolean) => (e: ReactPointerEvent) => {
    e.preventDefault();
    game.setFire(on);
  };
  const scoped = !!c?.scope && s.aiming;
  const canFire = c ? (c.kind === 'drone' ? c.strike && !c.diving : c.mag > 0) : false;
  const fireLabel = c?.kind === 'drone' ? 'Dive' : 'Fire';
  const hint = (): string => {
    if (!c) return '';
    switch (c.kind) {
      case 'drone':
        return c.strike ? 'WASD fly · mouse look · LMB dive on the crosshair · Esc exit' : 'WASD fly · mouse look · spot for your troops · Esc exit';
      case 'turret':
        return 'Mouse aim · LMB fire · RMB zoom · R reload · Esc exit';
      case 'light':
        return 'Mouse to point the beam · Esc exit';
      case 'vehicle':
        return c.artillery
          ? 'WASD drive · stop to deploy · aim at the ground · LMB fire a shell · Esc exit'
          : c.dozer
            ? 'WASD drive · mouse aim · LMB fire · G push a ramp against a wall / fill a ditch · Esc exit'
            : 'WASD drive · mouse aim · LMB fire · RMB zoom · Esc exit';
      default:
        if (c.roped) return 'W climb · S let yourself down · Space slide down · Esc exit';
        if (c.hauling) return 'WASD drag the body · somewhere dark, behind something, is best · Space leave it there';
        return `WASD move · LMB fire · RMB aim · R reload · B auto/single · C crouch${c.toss !== null ? ' · Q throw a stone' : ''}${c.frag ? ' · Z grenade' : ''}${c.flash ? ' · X flashbang' : ''}${c.frag || c.flash ? ' (hold to aim)' : ''}${c.charges ? ' · G plant charge' : ''} · V flare${c.nvgAvailable ? ' · N night vision' : ''} · T slow-mo · Esc exit`;
    }
  };
  const orders = c?.orders && (
    <div className={`panel squad-orders ${s.isTouch ? 'touch' : ''}`} role="group" aria-label="Orders to your squad">
      <span className="squad-who">
        {c.orders.teams && <b>{c.orders.teams}</b>} {c.orders.count}
      </span>
      {SQUAD_ORDERS.map((o, k) => (
        <Btn key={o.key} onClick={() => game.orderSquad(o.key)} active={c.orders!.last === o.key} title={o.title}>
          {s.isTouch ? o.short : o.name}
          {!s.isTouch && <kbd>{k + 1}</kbd>}
        </Btn>
      ))}
      <Btn onClick={() => game.switchSoldier()} title="Become the next soldier of your squad">
        {s.isTouch ? 'Swap' : 'Switch soldier'}
        {!s.isTouch && <kbd>E</kbd>}
      </Btn>
    </div>
  );
  return (
    <>
      {scoped ? <div className="scope" /> : <div className={`crosshair ${c?.kind === 'light' ? 'light' : c && c.mag > 0 ? 'gun' : ''}`}>{c && c.mag > 0 && c.kind !== 'light' && [0, 1, 2, 3].map((k) => <i key={k} />)}</div>}
      {s.hitMarker && <div key={s.hitMarker.t} className={`hitmarker ${s.hitMarker.kind}`} />}
      {s.damage && (
        <div key={s.damage.t} className="damage-dir" style={{ transform: `rotate(${s.damage.angle}rad)` }}>
          <div className="damage-arc" />
        </div>
      )}
      {c?.stealth && !scoped && <StealthRing s={c.stealth} />}
      {c?.grenade && <GrenadeWarning g={c.grenade} />}
      {c && c.dazed > 0 && <div className="daze" style={{ opacity: c.dazed }} />}
      {c && c.hp < 0.35 && c.kind !== 'light' && <div className="hurt-vignette" style={{ opacity: 0.35 + (0.35 - c.hp) * 1.5 }} />}
      <div className="control-top">
        <div className="panel control-status">
          <span className="muted ctl-word">Controlling</span> <strong>{c?.name ?? s.controlledName}</strong>
          {c && c.squad > 0 && <span className="muted small ctl-word"> · squad {c.squad}</span>}
          <div className="hpbar">
            <div className="hpfill" style={{ width: `${Math.max(0, c?.hp ?? s.controlledHp) * 100}%` }} />
          </div>
          {c?.battery !== null && c?.battery !== undefined && (
            <div className={`battery ${c.battery < 0.2 ? 'low' : ''}`}>
              <span><Icon name="battery" size={14} /> {c.batterySec}s</span>
              <div className="hpbar">
                <div className="hpfill battery-fill" style={{ width: `${c.battery * 100}%` }} />
              </div>
            </div>
          )}
          {c?.kind === 'turret' && !c.crewed && <div className="badge bad">Needs a soldier up top to fire</div>}
        </div>
        <Btn onClick={() => game.exitControl()} className="exit" title="Return to command view (Esc)">
          <Icon name="close" size={14} /> Exit
        </Btn>
      </div>
      {c && c.mag > 0 && (
        <div className={`panel ammo ${s.isTouch ? 'touch' : ''}`}>
          <span className={`ammo-count ${c.ammo <= Math.max(1, c.mag * 0.2) ? 'low' : ''}`}>{c.reload !== null ? '··' : c.ammo}</span>
          <span className="muted">/ {c.mag}</span>
          {c.charges > 0 &&
            (c.dozer ? (
              <span className="charges" title="Assault ramps left">
                <Icon name="ramp" size={14} /> {c.charges}
              </span>
            ) : (
              <span className="charges" title="Breach charges">
                <Icon name="charge" size={14} /> {c.charges}
              </span>
            ))}
          {c.frag > 0 && (
            <span className="charges" title="Grenades">
              <Icon name="frag" size={14} /> {c.frag}
            </span>
          )}
          {c.flash > 0 && (
            <span className="charges" title="Flashbangs">
              <Icon name="flash" size={14} /> {c.flash}
            </span>
          )}
          {c.reload !== null && (
            <div className="reload-bar">
              <div style={{ width: `${c.reload * 100}%` }} />
            </div>
          )}
          {c.fireMode && (
            <button type="button" className="fire-mode" onClick={() => game.toggleFireMode()} title={`${c.gun}: switch between automatic and single shots (B)`}>
              {c.fireMode === 'auto' ? 'AUTO' : 'SINGLE'}
              {!s.isTouch && <kbd>B</kbd>}
            </button>
          )}
          {!c.fireMode && c.gun && <span className="fire-mode still">{c.gun}</span>}
        </div>
      )}
      {c?.plant !== null && c?.plant !== undefined && (
        <div className="panel plant-progress">
          {c.doing ? `${c.doing}…` : c.dozer ? 'Dozing…' : 'Planting charge…'}
          <div className="reload-bar">
            <div style={{ width: `${c.plant * 100}%` }} />
          </div>
        </div>
      )}
      {s.isTouch && orders}
      {c?.use && !c.roped && (
        <Btn onClick={() => game.use()} className="use-prompt" title="Use what's in front of you (Space)">
          {!s.isTouch && <kbd>Space</kbd>}
          {c.use}
        </Btn>
      )}
      {c?.roped && s.isTouch && (
        <Btn onClick={() => game.use()} className="use-prompt">
          Slide down
        </Btn>
      )}
      {c?.diving && <div className="panel plant-progress">Diving…</div>}
      {c?.deploy !== null && c?.deploy !== undefined && c.deploy < 1 && (
        <div className="panel plant-progress">
          {c.deploy > 0 ? 'Deploying…' : 'Stop to deploy the gun'}
          <div className="reload-bar">
            <div style={{ width: `${c.deploy * 100}%` }} />
          </div>
        </div>
      )}
      {s.isTouch ? (
        <div className="touch-controls">
          {c?.kind !== 'turret' && c?.kind !== 'light' && <div className="move-hint">Drag here to move</div>}
          <div className="action-btns">
            <div className="side-btns">
              {c && c.mag > 0 && (
                <Btn onClick={() => game.reload()} className="round small-round">
                  Reload
                </Btn>
              )}
              {c && c.charges > 0 && c.kind === 'soldier' && (
                <Btn onClick={() => game.plantCharge()} className="round small-round">
                  Charge
                </Btn>
              )}
              {c?.dozer && (
                <Btn onClick={() => game.plantCharge()} className="round small-round" title="Push a ramp against a wall, or fill a ditch">
                  Ramp
                </Btn>
              )}
              {c?.kind === 'soldier' && (
                <Btn onClick={() => game.toggleCrouch()} active={c.crouched} className="round small-round">
                  Crouch
                </Btn>
              )}
              {c && c.toss !== null && !c.roped && !c.hauling && (
                <Btn onClick={() => game.toss()} disabled={c.toss < 1} className="round small-round" title="Throw a stone where you're aiming: the nearest guard goes to look">
                  Stone
                </Btn>
              )}
              {c && c.flash > 0 && !c.roped && !c.hauling && (
                <ThrowBtn game={game} kind="flash" label={`Flash ${c.flash}`} />
              )}
              {c && c.frag > 0 && !c.roped && !c.hauling && <ThrowBtn game={game} kind="frag" label={`Gren. ${c.frag}`} />}
              {c?.nvgAvailable && (
                <Btn onClick={() => game.toggleNvg()} active={c.nvgOn} className="round small-round">
                  NVG
                </Btn>
              )}
            </div>
            {c?.kind !== 'light' && (
              <Btn onClick={() => game.toggleAim()} active={s.aiming} className="round aim">
                {c?.kind === 'drone' ? 'Zoom' : 'Aim'}
              </Btn>
            )}
            {canFire && (
              <button
                type="button"
                className="btn round fire"
                onPointerDown={hold(true)}
                onPointerUp={hold(false)}
                onPointerLeave={hold(false)}
                onPointerCancel={hold(false)}
              >
                {fireLabel}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="control-foot">
            {orders}
            <div className="panel control-hint">{hint().split(' · ').map((h) => h.replace(/ /g, '\u00a0')).join(' · ')}</div>
          </div>
          {!s.pointerLocked && (
            <button type="button" className="panel lock-prompt" onClick={() => game.requestPointerLock()}>
              Click to aim with the mouse
            </button>
          )}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ waves & results

function WavePill() {
  const wave = useHud((s) => s.wave);
  if (!wave) return null;
  const next = wave.nextIn;
  const soon = next !== null && next < 30;
  return (
    <div className={`panel wave-pill ${soon ? 'soon' : ''}`} title="Hold the Line: survive every wave">
      <span className="wave-label">Wave</span>
      <strong>
        {wave.index}/{wave.total}
      </strong>
      {next !== null ? (
        <span className="wave-next">
          <span className="lbl">next in </span>
          {formatDuration(next)}
        </span>
      ) : (
        <span className="wave-next">final wave</span>
      )}
      {wave.attackers > 0 && <span className="wave-attackers">{wave.attackers} attacking</span>}
    </div>
  );
}

function NvgOverlay() {
  const on = useHud((s) => s.nvg);
  return on ? <div className="nvg-overlay" /> : null;
}

function TauntRadio() {
  const taunt = useHud((s) => s.taunt);
  if (!taunt) return null;
  return (
    <div className="panel taunt" role="status">
      <span className="taunt-name"><Icon name="radio" size={14} /> {taunt.name}</span>
      <span className="taunt-text">“{taunt.text}”</span>
    </div>
  );
}

/** What your fireteam leaders are saying. Tap a message to look at what it's about. */
function RadioFeed({ game }: { game: GameActions }) {
  const radio = useHud((s) => s.radio);
  const view = useHud((s) => s.view);
  const isTouch = useHud((s) => s.isTouch);
  const own = useHud((s) => s.control?.team ?? -1);
  const button = useHud((s) => !!s.mission?.urgent && !!s.mission.action);
  if (radio.length === 0) return null;
  const calls = openCalls(radio, own);
  const latest = calls.at(-1)?.id;
  return (
    <div className="radio-feed" role="log" aria-label="Radio">
      {radio.map((m) => (
        <div key={m.id} className={`radio-row ${m.msg.prio >= 3 ? 'urgent' : m.msg.prio === 1 ? 'low' : ''}`}>
          <button
            type="button"
            className={`radio-msg ${m.msg.prio >= 3 ? 'urgent' : m.msg.prio === 1 ? 'low' : ''}`}
            disabled={view === 'control'}
            onClick={() => game.lookAtMessage(m.msg.x, m.msg.z)}
            title="Look there"
          >
            <span className="radio-call">{m.msg.call}</span> {m.text}
            {m.times > 1 && <span className="muted"> ×{m.times}</span>}
          </button>
          {calls.includes(m) && !(view === 'control' && !isTouch && m.id !== latest) && (
            <button type="button" className="radio-take" onClick={() => game.answerCall(m.id)} title="Step in as the leader of this fireteam (Enter: the latest call)">
              Take over{!isTouch && !button && m.id === latest && <kbd>Enter</kbd>}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function TutorialCard({ game }: { game: GameActions }) {
  const t = useHud((s) => s.tutorial);
  const busy = useHud((s) => !!s.building || s.buildOpen || !!s.placing);
  const [hidden, setHidden] = useState(false);
  if (!t || t.finished) return null;
  // Small screens: tuck the card away while a panel needs the room.
  const cramped = typeof matchMedia !== 'undefined' && matchMedia('(max-height: 500px)').matches && busy;
  if (hidden || cramped) {
    return (
      <button type="button" className="panel tutorial-tab" onClick={() => setHidden(false)}>
        <Icon name="book" size={14} /> {t.index + 1}/{t.total}
      </button>
    );
  }
  return (
    <div className={`panel tutorial-card ${t.done ? 'done' : ''}`} role="status">
      <div className="tut-head">
        <span className="tut-step">
          Tutorial {t.index + 1}/{t.total}
        </span>
        <button type="button" className="tut-x" onClick={() => setHidden(true)} title="Hide">
          –
        </button>
      </div>
      <div className="tut-title">{t.done && <Icon name="check" size={15} />} {t.title}</div>
      {!t.done && <div className="tut-text">{t.text}</div>}
      <div className="tut-bar">
        <div style={{ width: `${((t.index + (t.done ? 1 : 0)) / t.total) * 100}%` }} />
      </div>
      {!t.done && (
        <button type="button" className="tut-skip" onClick={() => game.skipTutorialStep()}>
          Skip this step
        </button>
      )}
    </div>
  );
}

function ResultOverlay({ game }: { game: GameActions }) {
  const result = useHud((s) => s.result)!;
  const mode = useHud((s) => s.gameMode);
  const trail = useHud((s) => s.trail);
  const win = result.result === 'victory';
  const mission = useHud((s) => s.mission?.key ?? null);
  const checkpoint = useHud((s) => s.mission?.checkpoint ?? null);
  const campaign = useHud((s) => !!s.mission?.campaign);
  const day = useHud((s) => s.campaignDay);
  const after = mission && win && !campaign ? nextMission(mission) : null;
  return (
    <div className="modal-backdrop">
      <div className={`panel modal result ${win ? 'win' : 'lose'}`}>
        <h2>{win ? (mode === 'tutorial' ? 'Tutorial complete' : 'Victory') : 'Defeat'}</h2>
        <p>{result.reason}</p>
        {!campaign && <RollCallList roll={result.roll} />}
        <MissionOutcome win={win} />
        {day && <DayChanges report={day.report} />}
        {campaign && !win && (
          <p className="small">
            {mission === 'eve' ? 'You can try the night again, or leave the two behind and start the siege with what they managed to break.' : 'Nobody is lost until the day is won. Try it again, or take other people.'}
          </p>
        )}
        {mode === 'tutorial' && win && (
          <p className="small">You know the basics. The Commander's Trail is next: eight commanders, each tougher than the last.</p>
        )}
        {trail && (
          <p className="small">
            {win
              ? trail.next
                ? `Commander's Trail: stage ${trail.stage + 1} cleared. Next up: ${trail.next.title}.`
                : `Commander's Trail complete: you've beaten every commander on it.`
              : `Commander's Trail stage ${trail.stage + 1}: ${trail.title}. Have another go.`}
          </p>
        )}
        <div className="row end">
          <Btn onClick={() => game.restart()}>Main menu</Btn>
          {campaign && !win && (mission === 'eve' ? <Btn onClick={() => game.goOn()}>Go on to the siege without them</Btn> : <Btn onClick={() => game.toCampaign()}>Back to the squad</Btn>)}
          {campaign && win ? (
            <Btn className="primary" onClick={() => game.toCampaign()}>
              {day?.next ? `Next: ${day.next}` : day ? 'The way home' : 'Back to the squad'}
            </Btn>
          ) : trail?.next ? (
            <Btn className="primary" onClick={() => game.playTrail(trail.next!.stage)}>
              Next stage
            </Btn>
          ) : after ? (
            <>
              <Btn onClick={() => game.restart(mode)}>Play again</Btn>
              <Btn className="primary" onClick={() => game.playMission(after)}>
                Next: {missionTitle(after)}
              </Btn>
            </>
          ) : checkpoint && !win ? (
            <>
              <Btn onClick={() => game.restart(mode)}>Start over</Btn>
              <Btn className="primary" onClick={() => game.retryStage()}>
                Retry from: {checkpoint.title}
              </Btn>
            </>
          ) : (
            <Btn className="primary" onClick={() => game.restart(mode)}>
              {(trail || mission) && !win ? 'Try again' : 'Play again'}
            </Btn>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ help & misc

function PortraitHint() {
  const isTouch = useHud((s) => s.isTouch);
  const [portrait, setPortrait] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const check = () => setPortrait(window.innerHeight > window.innerWidth);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  if (!isTouch || !portrait || dismissed) return null;
  return (
    <div className="panel portrait-hint" onClick={() => setDismissed(true)}>
      Rotate your phone to landscape for the best view <Icon name="close" size={12} />
    </div>
  );
}

export function Hud({ game }: { game: GameActions }) {
  const view = useHud((s) => s.view);
  const toast = useHud((s) => s.toast);
  const showSettings = useHud((s) => s.showSettings);
  const buildOpen = useHud((s) => s.buildOpen);
  const placing = useHud((s) => s.placing);
  const canBuild = useHud((s) => s.mission?.builds !== null);
  const result = useHud((s) => s.result);
  const isTouch = useHud((s) => s.isTouch);
  const start = useHud((s) => s.start);
  const selected = useHud((s) => s.selectionCount > 0);
  const busy = useHud((s) => !!s.building);
  if (start) {
    return (
      <div className="hud">
        <StartCard game={game} />
      </div>
    );
  }
  return (
    <div className="hud">
      <TopBar game={game} />
      {view === 'rts' ? (
        <>
          {buildOpen && <BuildMenu game={game} />}
          {!placing && canBuild && (
            <button
              type="button"
              className={`btn build-fab ${buildOpen ? 'active' : ''} ${selected || busy ? 'yield' : ''}`}
              onClick={() => game.setBuildOpen(!buildOpen)}
              title="Build (B)"
            >
              <Icon name="build" size={18} /> Build
            </button>
          )}
          <RtsPanel game={game} />
          <Minimap game={game} />
          <Floors game={game} />
          {isTouch && !buildOpen && !placing && <GroupButtons game={game} />}
        </>
      ) : (
        <ControlOverlay game={game} />
      )}
      {toast && <div className={`toast panel ${view === 'control' ? 'low' : ''}`}>{toast}</div>}
      <NvgOverlay />
      <div className={`comms ${view === 'control' ? 'in-control' : ''} ${busy ? 'yield' : ''}`}>
        <TutorialCard game={game} />
        {!buildOpen && (
          <>
            <TipCard game={game} />
            <TauntRadio />
            <RadioFeed game={game} />
          </>
        )}
      </div>
      <MissionCard game={game} />
      <Briefing game={game} />
      <Manual game={game} />
      {showSettings && <SettingsPanel onClose={() => game.closeSettings()} />}
      <StartAgain game={game} />
      {result && <ResultOverlay game={game} />}
      <PortraitHint />
    </div>
  );
}
