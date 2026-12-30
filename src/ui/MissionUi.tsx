import { Icon } from './icons';
import { useEffect, useState } from 'react';
import type { GameActions } from '../game/Game';
import { BRIEFINGS, LEVELS } from '../game/briefings';
import { starCount, type MissionProgress } from '../game/missionProgress';
import { MISSIONS, SINGLE_KEYS, type MissionKey } from '../sim/missions';
import { BriefingMap } from './BriefingMap';
import { openCalls } from '../game/radioLog';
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
          <Icon name="star" size={14} />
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
  // (Enter answers a call for help first.)
  const enter = useHud((s) => !s.isTouch && (s.mission?.urgent || !openCalls(s.radio, s.control?.team ?? -1).length));
  const busy = useHud((s) => !!s.building || s.buildOpen || !!s.placing);
  const [hidden, setHidden] = useState(false);
  // Short screens: the instructions fold away once read; tap the title to see them again.
  const [folded, setFolded] = useState(false);
  const stage = m && !m.briefing ? m.stage : -1;
  useEffect(() => {
    setFolded(false);
    if (stage < 0) return;
    // On foot on the smallest screens it would sit on the buttons: the title alone, from the start.
    const cramped = view === 'control' && typeof matchMedia !== 'undefined' && matchMedia('(max-height: 380px)').matches;
    const t = setTimeout(() => setFolded(true), cramped ? 0 : READ_SEC * 1000);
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
  // Somebody is where they should be: that's worth more than the way there.
  const spot = m.spots.find((s) => s.done && s.need > 0) ?? m.spots.find((s) => s.inside.length > 0 && s.need > 1);
  const here = spot && (
    <span className={`mission-way ${spot.done ? 'done' : ''}`}>
      {spot.done && <Icon name="check" size={14} />}
      {spot.done ? 'In place' : `${spot.inside.length} of ${spot.need} here`}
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
        {m.title} {m.timer !== null ? clock(m.timer) : (here ?? way)}
      </button>
    );
  }
  return (
    <div className={`panel mission-card ${control ? 'in-control' : ''}`} role="status">
      <div className="tut-head">
        <button type="button" className="tut-step mission-brief" onClick={() => game.openBriefing()} title="Read the briefing again (M)">
          {small && control ? 'Goal' : m.name} {m.stage + 1}/{m.stages}
          <Icon name="info" size={13} />
        </button>
        {m.timer !== null ? <span className="mission-timer">{clock(m.timer)}</span> : (here ?? way)}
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
          {enter && <kbd>Enter</kbd>}
        </button>
      )}
      {m.action && (
        <button type="button" className="btn mission-ready" onClick={() => game.missionReady()}>
          {m.action}
          {enter && <kbd>Enter</kbd>}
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
          <Icon name={b.state === 'lost' ? 'close' : 'star'} size={13} /> {b.text}
        </li>
      ))}
    </ul>
  );
}

/** What you're told before it starts (or when you look it up again): how things stand, the ground, the plan. */
export function Briefing({ game }: { game: GameActions }) {
  const m = useHud((s) => s.mission);
  const touch = useHud((s) => s.isTouch);
  if (!m?.briefing) return null;
  const b = BRIEFINGS[m.key];
  // Coming back to a stage: it begins when this is closed.
  const back = !m.begun && m.stage > 0;
  return (
    <div className="modal-backdrop">
      <div className="panel modal briefing" role="dialog" aria-label={`Briefing: ${m.name}`}>
        <div className="briefing-head">
          <h2>
            {m.campaign?.day ? `${m.campaign.day}: ` : ''}
            {m.name}
          </h2>
          <span className="muted">{MISSIONS[m.key].views}</span>
        </div>
        <div className="briefing-body">
          <div className="briefing-cols">
            <BriefingMap game={game} />
            <div>
              <p>{b.situation}</p>
              <h3>The plan</h3>
              <ol className="mission-plan">
                {m.plan.map((s, k) => (
                  <li key={s.title} className={k === m.stage && (m.begun || back) ? 'now' : k < m.stage ? 'past' : ''}>
                    <b>{s.title}</b>
                    {k === m.stage && (m.begun || back) && <span className="briefing-now">{back ? 'You start here' : 'You are here'}</span>}
                    <div>{s.text}</div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
          <div className="briefing-lists">
            <section>
              <h3>What you have</h3>
              <ul>
                {b.have.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
            {m.campaign && (
              <section>
                <h3>From your squad</h3>
                <ul>
                  {m.campaign.squad.map((s) => (
                    <li key={s.role}>
                      {s.role}: {s.names.join(', ')}
                    </li>
                  ))}
                  {m.campaign.squad.length === 0 && <li>Nobody: this one is fought by others</li>}
                  {m.campaign.extras.map((x) => (
                    <li key={x.name}>
                      <b>{x.name}.</b> {x.text}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <h3>Watch out for</h3>
              <ul>
                {b.watch.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
            <section>
              <h3>Good to know</h3>
              <ul>
                {b.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
            <section>
              <h3>Bonus goals</h3>
              <Goals />
            </section>
          </div>
          {b.quiet && (
            <section className="briefing-quiet">
              <h3>Going unseen</h3>
              <ul>
                <li>
                  <b>Stay low, stay dark.</b> {touch ? 'The crouch button' : <kbd>C</kbd>} gets you down: harder to see and to hear. Walls and rocks hide you; so does the back of a
                  guard's head.
                </li>
                <li>
                  <b>Take a guard down</b> from behind: get right up to them, then {touch ? 'tap the prompt' : <kbd>Space</kbd>}. The same again <b>drags the body</b> somewhere dark, before
                  somebody trips over it.
                </li>
                <li>
                  <b>Throw a stone</b> with {touch ? 'the Stone button' : <kbd>Q</kbd>}: the nearest guard goes to see what that was.
                </li>
                <li>
                  <b>Watch before you move.</b> Guards light a cigarette, talk, and nod off at night. While they do, they hardly look or listen, and a sleeping one can be taken from any side.
                </li>
                <li>
                  <b>Wait for the whistle.</b> Every couple of minutes they change shifts: for a few seconds the posts stand empty.
                </li>
                <li>
                  <b>If they find you</b>, one of them runs for an alarm box. Stop that one and nobody else will know.
                </li>
              </ul>
              <p className="muted">{LEVELS[m.difficulty]}</p>
            </section>
          )}
        </div>
        <div className="row end briefing-foot">
          <span className="muted briefing-hint">
            {touch ? 'Tap the mission name on the card to read this again.' : <>Read this again at any time with <kbd>M</kbd>.</>}
          </span>
          {m.campaign && !m.begun && !back ? (
            <button type="button" className="btn" onClick={() => game.toCampaign()}>
              Back to the squad
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => game.toMenu()}>
              Main menu
            </button>
          )}
          {(m.begun || back) && (
            <button type="button" className="btn" onClick={() => game.restart('mission')}>
              Start over
            </button>
          )}
          {m.checkpoint && !back && (
            <button type="button" className="btn" onClick={() => game.retryStage()}>
              {m.begun ? 'Retry' : 'Start'} from: {m.checkpoint.title}
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => game.beginMission()}>
            {m.begun ? 'Back to it' : 'Begin'}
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
export function MissionsPage({ progress, onPlay }: { progress: MissionProgress; onPlay: (key: MissionKey) => void }) {
  return (
    <div className="mission-list">
      {SINGLE_KEYS.map((k) => {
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
  );
}
