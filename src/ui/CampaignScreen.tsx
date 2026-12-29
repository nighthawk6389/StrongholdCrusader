import { useState } from 'react';
import { castlePlans, castleRows } from '../game/castleReport';
import {
  AT_HOME,
  checkPicks,
  dayLabel,
  DAYS,
  DAYS_EAST,
  EDGE_INFO,
  edgeText,
  gearAllowed,
  isOver,
  KIT_INFO,
  kitFor,
  missionOf,
  nightRows,
  placesFor,
  ROLES,
  type Campaign,
  type DayReport,
  type Member,
  type Picks,
} from '../game/campaign';
import { missionTitle, starCount } from '../game/missionProgress';
import { CAMPAIGN_BLURB, CAMPAIGN_TITLE, foodLeft, scene } from '../game/story';
import type { Difficulty } from '../sim/ai';
import type { Castle } from '../sim/castle';
import { MISSIONS, type KitKey } from '../sim/missions';
import { SPOTS } from '../sim/missions/fortGround';
import { rankedName, rankFor, RANKS, soldierName } from '../sim/service';
import { UNIT_TYPES } from '../sim/unitTypes';
import { Stars } from './MissionUi';

const DIFF: Record<Difficulty, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

const nameOf = (m: { who: number; xp: number }): string => rankedName(m.who, rankFor(m.xp));
const roleOf = (kind: number): string => UNIT_TYPES[kind].name;
const many = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
const list = (all: { who: number; kind: number; xp: number }[]): string => all.map((m) => `${nameOf(m)} (${roleOf(m.kind)})`).join(', ');

/** What a day has changed. */
export function DayChanges({ report }: { report: DayReport }) {
  const dead = report.lost.filter((l) => l.how === 'killed');
  const missing = report.lost.filter((l) => l.how === 'missing');
  const rows: { key: string; cls: string; head: string; text: string }[] = [];
  if (dead.length) rows.push({ key: 'dead', cls: 'bad', head: 'Fallen', text: list(dead) });
  if (missing.length) rows.push({ key: 'missing', cls: 'bad', head: 'Missing', text: `${list(missing)}. Nobody saw what became of them.` });
  if (report.hurt.length) rows.push({ key: 'hurt', cls: 'warn', head: 'Badly hurt', text: `${report.hurt.map(soldierName).join(', ')}: out for the next mission.` });
  if (report.found.length) rows.push({ key: 'found', cls: 'good', head: 'Found alive', text: list(report.found) });
  if (report.joined.length) rows.push({ key: 'joined', cls: 'good', head: 'Joined you', text: list(report.joined) });
  if (report.rose.length) rows.push({ key: 'rose', cls: 'good', head: 'Promoted', text: report.rose.map((r) => `${soldierName(r.who)}, now ${RANKS[r.rank].name}`).join('; ') });
  for (const r of report.night ? nightRows(report.night) : []) rows.push({ key: r.key, cls: r.good ? 'won' : 'warn', head: r.name, text: r.text });
  const spot = report.spot === undefined ? undefined : SPOTS[report.spot];
  if (spot) rows.push({ key: 'spot', cls: 'won', head: `In hiding: ${spot.name.toLowerCase()}`, text: spot.good });
  for (const k of report.edge) rows.push({ key: k, cls: 'won', head: EDGE_INFO[k].name, text: EDGE_INFO[k].text });
  if (!dead.length && !missing.length) rows.unshift({ key: 'all', cls: 'good', head: 'Everyone came back', text: 'Nobody from your squad was lost.' });
  return (
    <dl className="day-changes">
      {rows.map((r) => (
        <div key={r.key} className={r.cls}>
          <dt>{r.head}</dt>
          <dd>{r.text}</dd>
        </div>
      ))}
    </dl>
  );
}

function Trooper({ m, going, onToggle }: { m: Member; going: boolean; onToggle: () => void }) {
  const why = m.hurt ? 'Wounded: sits this one out' : going ? 'Going' : 'Staying behind';
  return (
    <button type="button" className={`trooper ${going ? 'going' : ''} ${m.hurt ? 'hurt' : ''}`} aria-pressed={going} disabled={!!m.hurt} onClick={onToggle}>
      <span className="trooper-name">{nameOf(m)}</span>
      <span className="trooper-sub">
        {m.battles ? `${many(m.battles, 'battle')} · ${many(m.kills, 'kill')}` : 'New'}
      </span>
      <span className="trooper-state">{why}</span>
    </button>
  );
}

/** What you built, from above, and what that means: the next battle is fought in it. */
function YourCastle({ castle, fort }: { castle: Castle; fort: boolean }) {
  const plans = castlePlans(castle, fort);
  return (
    <div className="castle">
      <div className={`castle-plans ${plans.length < 2 ? 'one' : ''}`}>
        {plans.map((p) => (
          <figure key={p.key} className={p.key}>
            <svg viewBox={`${p.view.x} ${p.view.z} ${p.view.w} ${p.view.h}`} role="img" aria-label={`${p.name} from above`}>
              {p.boxes.map((b, k) => (
                <rect key={k} className={b.what} x={b.x + 0.06} y={b.z + 0.06} width={b.w - 0.12} height={b.h - 0.12} />
              ))}
            </svg>
            <figcaption>{p.name}</figcaption>
          </figure>
        ))}
      </div>
      <p className="castle-key small muted">
        <span className="wall">Walls</span>
        <span className="gun">Guns</span>
        <span className="house">Buildings</span>
        {fort && <span className="gone">Knocked down</span>}
      </p>
      <dl className="day-changes">
        {castleRows(castle, fort).map((r) => (
          <div key={r.key} className={r.good ? 'good' : 'warn'}>
            <dt>{r.name}</dt>
            <dd>{r.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Between the missions: what's being said, who is left, who goes next and what they carry. */
export function CampaignScreen({
  campaign,
  saved,
  replaces,
  onPicks,
  onGo,
  onResume,
  onNew,
  onMenu,
}: {
  campaign: Campaign;
  /** Today's mission is under way: when it was saved, in words. */
  saved: string | null;
  /** Another game is saved, which setting out would replace. */
  replaces: string | null;
  onPicks: (p: Picks) => void;
  onGo: () => void;
  onResume: () => void;
  onNew: () => void;
  onMenu: () => void;
}) {
  const c = campaign;
  const key = missionOf(c);
  const over = isOver(c);
  const [picks, setPicks] = useState<Picks>(() => checkPicks(c, c.picks));
  const said = scene(c);
  const change = (p: Picks): void => {
    const ok = checkPicks(c, p);
    setPicks(ok);
    onPicks(ok);
  };
  const toggleMan = (who: number): void => {
    if (picks.men.includes(who)) return change({ ...picks, men: picks.men.filter((w) => w !== who) });
    // All places taken: they swap with the least experienced of those going.
    const { kind } = c.squad.find((m) => m.who === who)!;
    const same = picks.men.filter((w) => c.squad.some((m) => m.who === w && m.kind === kind));
    const out = same.length >= placesFor(key!, kind) ? same[same.length - 1] : -1;
    change({ ...picks, men: [...picks.men.filter((w) => w !== out), who] });
  };
  const toggleKit = (k: KitKey): void => change({ ...picks, kit: picks.kit.includes(k) ? picks.kit.filter((x) => x !== k) : [...picks.kit, k] });
  const helps = key ? c.edge.filter((e) => EDGE_INFO[e].on.includes(key)).map((e) => ({ key: e as string, good: true, name: EDGE_INFO[e].name, text: edgeText(e, key) })) : [];
  if (key === 'fort' && c.night) helps.push(...nightRows(c.night));
  const lair = key === 'eve' ? SPOTS[c.spot ?? 0] : null;
  if (lair) helps.unshift({ key: 'spot', good: true, name: lair.name, text: lair.good });
  const allowed = gearAllowed(c);
  const roles = key ? ROLES.map((r) => ({ ...r, places: placesFor(key, r.kind), men: c.squad.filter((m) => m.kind === r.kind).sort((a, b) => b.xp - a.xp || a.who - b.who) })) : [];
  const needed = roles.filter((r) => r.places > 0);
  const idle = roles.filter((r) => r.places === 0 && r.men.length > 0);
  return (
    <div className="menu-screen campaign-screen">
      <div className="panel campaign">
        <header className="campaign-head">
          <div>
            <h1>{CAMPAIGN_TITLE}</h1>
            <span className="muted">
              {foodLeft(c)}. {DIFF[c.difficulty]}, {c.squad.length} in the squad
            </span>
          </div>
          <ol className="campaign-days" aria-label="The days">
            {DAYS.map((k, d) => (
              <li key={k} className={d < c.day ? 'done' : d === c.day ? 'now' : ''} aria-current={d === c.day ? 'step' : undefined}>
                <span className="day-num">
                  {['Before', 'Night'][d] ?? (
                    <>
                      <span className="word">Day </span>
                      {d - 1}
                    </>
                  )}
                </span>
                <span className="day-name">{d <= c.day ? missionTitle(k) : ''}</span>
                {d < c.day && <Stars bits={c.stars[d] ?? 0} />}
              </li>
            ))}
          </ol>
        </header>
        <div className="campaign-body">
          <section className="campaign-story">
            <h2>{said.title}</h2>
            <dl className="talk">
              {said.lines.map((l, k) => (
                <div key={k}>
                  <dt>{l.who}</dt>
                  <dd>{l.text}</dd>
                </div>
              ))}
            </dl>
            {c.last && (
              <>
                <h3>{over ? 'The last day' : c.last.key === 'founding' ? 'Today' : c.last.key === 'eve' ? 'Last night' : 'Yesterday'}</h3>
                <DayChanges report={c.last} />
              </>
            )}
          </section>
          <section className="campaign-squad">
            {key && c.castle && AT_HOME.includes(key) && (
              <>
                <h3>{key === 'fort' ? 'Your camp, as you left it' : 'Your castle, as you left it'}</h3>
                <YourCastle castle={c.castle} fort={key !== 'fort'} />
                <h3>Who goes on duty</h3>
              </>
            )}
            {over ? (
              <>
                <h3>Home</h3>
                <p className="campaign-names">{c.squad.length ? list([...c.squad].sort((a, b) => b.xp - a.xp)) : 'Nobody.'}</p>
                <h3>Bonus goals</h3>
                <p>{c.stars.reduce((n, b) => n + starCount(b), 0)} of {DAYS.length * 3}</p>
              </>
            ) : (
              <>
                {needed.map((r) => {
                  const going = r.men.filter((m) => picks.men.includes(m.who)).length;
                  const spare = r.places - going;
                  return (
                    <div key={r.kind} className="campaign-role">
                      <h3>
                        {r.name}{' '}
                        <span className="muted">
                          {going} of {r.places} {r.places === 1 ? 'place' : 'places'}
                          {spare > 0 && key !== 'turncoat' ? `, ${spare} filled by others` : ''}
                        </span>
                      </h3>
                      {r.men.length > 0 && (
                        <div className="troopers">
                          {r.men.map((m) => (
                            <Trooper key={m.who} m={m} going={picks.men.includes(m.who)} onToggle={() => toggleMan(m.who)} />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {idle.length > 0 && <p className="muted small">Not needed today: {list(idle.flatMap((r) => r.men))}.</p>}
                <h3>
                  Gear{' '}
                  <span className="muted">
                    {picks.kit.length} of {allowed}
                  </span>
                </h3>
                <div className="kits">
                  {kitFor(key!).map((k) => {
                    const on = picks.kit.includes(k);
                    return (
                      <button key={k} type="button" className={`kit ${on ? 'going' : ''}`} aria-pressed={on} disabled={!on && picks.kit.length >= allowed} onClick={() => toggleKit(k)}>
                        <span className="trooper-name">{KIT_INFO[k].name}</span>
                        <span className="trooper-sub">{KIT_INFO[k].text}</span>
                      </button>
                    );
                  })}
                </div>
                {helps.length > 0 && (
                  <>
                    <h3>{key === 'fort' ? 'What yesterday and last night did for today' : key === 'eve' ? 'What today did for tonight' : 'Won earlier, and it helps today'}</h3>
                    <dl className="day-changes">
                      {helps.map((e) => (
                        <div key={e.key} className={e.good ? 'won' : 'warn'}>
                          <dt>{e.name}</dt>
                          <dd>{e.text}</dd>
                        </div>
                      ))}
                    </dl>
                  </>
                )}
              </>
            )}
            {c.lost.length > 0 && (
              <>
                <h3>{over ? 'Not home' : 'Lost so far'}</h3>
                <p className="campaign-names muted">
                  {c.lost.map((l) => `${nameOf(l)} (${roleOf(l.kind)}, ${dayLabel(l.day).toLowerCase()}${l.how === 'missing' ? ', missing' : ''})`).join(', ')}
                </p>
              </>
            )}
          </section>
        </div>
        <footer className="campaign-foot">
          <button type="button" className="btn" onClick={onMenu}>
            Main menu
          </button>
          <span className="muted campaign-hint">{saved ? `Saved ${saved}.` : replaces ? `Setting out replaces your saved game: ${replaces}.` : key ? MISSIONS[key].views : ''}</span>
          {over ? (
            <button type="button" className="btn primary" onClick={onNew}>
              Start a new campaign
            </button>
          ) : saved ? (
            <>
              <button type="button" className="btn" onClick={onGo}>
                Start the day over
              </button>
              <button type="button" className="btn primary" onClick={onResume}>
                Continue the mission
              </button>
            </>
          ) : (
            <button type="button" className="btn primary" onClick={onGo}>
              {c.day ? `${dayLabel(c.day)}: ${missionTitle(key)}` : `Set out: ${missionTitle(key)}`}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

/** Where you are in it: "Day 3 of 7: Homecoming". */
export function whenText(c: Campaign): string {
  const key = missionOf(c);
  return key ? `${dayLabel(c.day)}${c.day < DAYS.length - DAYS_EAST ? '' : ` of ${DAYS_EAST}`}: ${missionTitle(key)}` : '';
}

/** The campaign's page in the menu: what it is, and starting it, going on, or starting again. */
export function CampaignPage({ campaign: c, onOpen, onNew }: { campaign: Campaign | null; onOpen: () => void; onNew: (d: Difficulty) => void }) {
  const [diff, setDiff] = useState<Difficulty>(c?.difficulty ?? 'normal');
  const [again, setAgain] = useState(false);
  const key = c && missionOf(c);
  return (
    <>
      <p className="page-lead">{CAMPAIGN_BLURB}</p>
      {c && !again && (
        <>
          <p>
            <b>{key ? whenText(c) : 'You finished it.'}</b> {DIFF[c.difficulty]} difficulty, {c.squad.length} in the squad
            {c.lost.length ? `, ${c.lost.length} lost` : ''}.
          </p>
          <div className="page-go">
            <button type="button" className="plate" onClick={onOpen}>
              {key ? (c.day ? `Go on with ${dayLabel(c.day).toLowerCase()}` : 'Go on') : 'Look back'}
            </button>
            <button type="button" className="linkish" onClick={() => setAgain(true)}>
              Start again from the beginning
            </button>
          </div>
        </>
      )}
      {(!c || again) && (
        <>
          <h3>Difficulty</h3>
          <div className="segmented">
            {(Object.keys(DIFF) as Difficulty[]).map((d) => (
              <button key={d} type="button" className={`seg ${diff === d ? 'active' : ''}`} aria-pressed={diff === d} onClick={() => setDiff(d)}>
                {DIFF[d]}
              </button>
            ))}
          </div>
          {again && <p className="page-warn">This replaces the campaign you have now, and everyone in it.</p>}
          <div className="page-go">
            <button type="button" className="plate" onClick={() => onNew(diff)}>
              {again ? 'Start again from the beginning' : 'Start the campaign'}
            </button>
            {again && (
              <button type="button" className="linkish" onClick={() => setAgain(false)}>
                Keep the one I have
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
