import { useEffect, useState } from 'react';
import type { GameActions } from '../game/Game';
import { starCount, type MissionProgress } from '../game/missionProgress';
import { MISSION_KEYS, MISSIONS, type MissionKey } from '../sim/missions';
import { useHud, type MissionHud } from './store';

/** Seconds the instructions stay up on a phone. */
const READ_SEC = 9;

const MOOD: Record<MissionHud['mood'], string> = {
  quiet: 'Unseen',
  uneasy: 'They heard something',
  spotted: 'They know you are here',
  runner: 'Somebody is running for the alarm: stop them!',
  alarm: 'Alarm raised',
};

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function Stars({ bits }: { bits: number }) {
  const n = starCount(bits);
  return (
    <span className="stars" role="img" aria-label={`${n} of 3 bonus goals`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < n ? 'on' : ''}>
          ★
        </span>
      ))}
    </span>
  );
}

/** The current objective: what to do, which way, and how loudly you're doing it. */
export function MissionCard({ game }: { game: GameActions }) {
  const m = useHud((s) => s.mission);
  const view = useHud((s) => s.view);
  const over = useHud((s) => !!s.result);
  const busy = useHud((s) => !!s.building || s.buildOpen || !!s.placing);
  const [hidden, setHidden] = useState(false);
  // Short screens: the instructions fold away once read; tap the title to see them again.
  const [folded, setFolded] = useState(false);
  const stage = m && !m.briefing ? m.stage : -1;
  useEffect(() => {
    setFolded(false);
    if (stage < 0) return;
    const t = setTimeout(() => setFolded(true), READ_SEC * 1000);
    return () => clearTimeout(t);
  }, [stage, view]);
  if (!m || m.briefing || over) return null;
  const small = typeof matchMedia !== 'undefined' && matchMedia('(max-height: 500px)').matches;
  const tucked = hidden || (small && busy);
  const control = view === 'control';
  const way = m.marker && m.distance !== null && (
    <span className="mission-way">
      {control && m.bearing !== null && (
        <svg width="14" height="14" viewBox="0 0 14 14" style={{ transform: `rotate(${m.bearing}rad)` }} aria-hidden="true">
          <path d="M7 1 L12 12 L7 9 L2 12 Z" fill="currentColor" />
        </svg>
      )}
      {control ? `${Math.round(m.distance)} m` : 'marked'}
    </span>
  );
  const exposure = m.exposure !== null && (
    <div className={`mission-seen ${m.mood === 'quiet' ? (m.exposure > 0.05 ? 'warm' : '') : m.mood === 'uneasy' ? 'warm' : m.mood}`}>
      <span>{m.mood === 'quiet' && m.exposure > 0.05 ? 'They see something' : MOOD[m.mood]}</span>
      <div className="tut-bar">
        <div style={{ width: `${Math.min(1, m.exposure) * 100}%` }} />
      </div>
    </div>
  );
  if (tucked) {
    return (
      <button type="button" className={`panel mission-card tucked ${control ? 'in-control' : ''}`} onClick={() => setHidden(false)}>
        {m.title} {m.timer !== null ? clock(m.timer) : way}
      </button>
    );
  }
  return (
    <div className={`panel mission-card ${control ? 'in-control' : ''}`} role="status">
      <div className="tut-head">
        <span className="tut-step">
          {small && control ? 'Goal' : m.name} {m.stage + 1}/{m.stages}
        </span>
        {m.timer !== null ? <span className="mission-timer">{clock(m.timer)}</span> : way}
        <button type="button" className="tut-x" onClick={() => setHidden(true)} title="Hide">
          –
        </button>
      </div>
      {small ? (
        <button type="button" className="tut-title mission-title" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
          {m.title}
        </button>
      ) : (
        <div className="tut-title">{m.title}</div>
      )}
      {!(small && folded) && <div className="tut-text">{m.text}</div>}
      {m.note && <div className={`mission-note ${m.note.good ? 'good' : ''}`}>{m.note.text}</div>}
      {exposure}
      {m.skippable && (
        <button type="button" className="btn mission-ready" onClick={() => game.missionReady()}>
          We're ready
        </button>
      )}
    </div>
  );
}

function Goals() {
  const m = useHud((s) => s.mission)!;
  return (
    <ul className="mission-goals">
      {m.bonus.map((b) => (
        <li key={b.text} className={b.state}>
          <span aria-hidden="true">{b.state === 'lost' ? '✕' : '★'}</span> {b.text}
        </li>
      ))}
    </ul>
  );
}

/** Before it starts: the plan and the bonus goals. */
export function Briefing({ game }: { game: GameActions }) {
  const m = useHud((s) => s.mission);
  if (!m?.briefing) return null;
  return (
    <div className="modal-backdrop">
      <div className="panel modal briefing" role="dialog" aria-label={`Briefing: ${m.name}`}>
        <h2>{m.name}</h2>
        <p>{MISSIONS[m.key].brief}</p>
        <div className="briefing-cols">
          <div>
            <h3>The plan</h3>
            <ol className="mission-plan">
              {m.plan.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
          <div>
            <h3>Bonus goals</h3>
            <Goals />
          </div>
        </div>
        <div className="row end">
          <button type="button" className="btn" onClick={() => game.restart()}>
            Main menu
          </button>
          <button type="button" className="btn primary" onClick={() => game.beginMission()}>
            Begin
          </button>
        </div>
      </div>
    </div>
  );
}

/** On the result screen. */
export function MissionOutcome({ win }: { win: boolean }) {
  const m = useHud((s) => s.mission);
  if (!m || !win) return null;
  return <Goals />;
}

/** The menu's list of missions. */
export function MissionsMenu({ progress, onPlay }: { progress: MissionProgress; onPlay: (key: MissionKey) => void }) {
  return (
    <div className="mode-card missions-card">
      <span className="mode-title">Missions</span>
      <span className="mode-desc">Seven battles where you are the soldier and the commander, each with something of its own to use: alarms, breakers, tunnels, telephone lines, falling rock. They use the difficulty you pick under Skirmish.</span>
      <div className="mission-list">
        {MISSION_KEYS.map((k) => {
          const bits = progress[k];
          return (
            <button key={k} type="button" className={`mission-entry ${bits !== undefined ? 'done' : ''}`} onClick={() => onPlay(k)}>
              <span className="mission-entry-head">
                <span className="trail-title">{MISSIONS[k].title}</span>
                <Stars bits={bits ?? 0} />
              </span>
              <span className="mission-entry-brief">{MISSIONS[k].brief}</span>
              <span className="trail-sub">{MISSIONS[k].views}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
