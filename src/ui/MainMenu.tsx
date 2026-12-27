import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { agoText, type SaveMeta } from '../game/saveSlot';
import { DEFAULT_SEED, TRAIL, trailSetup, type MatchSetup } from '../game/setup';
import { veteranRank, veteransFor } from '../game/veterans';
import { rankedName } from '../sim/service';
import { UNIT_TYPES } from '../sim/unitTypes';
import { OPPONENTS, PERSONALITIES, type Difficulty, type OpponentKey } from '../sim/ai';
import { MAPS, MAP_KEYS, mapInfo, type MapKey } from '../sim/maps';
import { SettingsPanel } from './SettingsPanel';
import { AboutPanel } from './AboutPanel';
import { missionProgress, missionSetup, missionTitle } from '../game/missionProgress';
import { tutorialDone } from '../game/tutorial';
import { DAYS, missionOf, type Campaign } from '../game/campaign';
import { CAMPAIGN_TITLE } from '../game/story';
import { CampaignPage } from './CampaignScreen';
import { MissionsPage } from './MissionUi';
import { MenuBackdrop } from './MenuBackdrop';
import { Icon } from './icons';
import { frontDoor, PAGES, pageOf, type MenuPage } from './menuPages';

const DIFF_NAME: Record<Difficulty, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

/** One line describing a saved game for the Continue button. */
export function savedText(m: SaveMeta): string {
  if (m.mode === 'hold') return 'Hold the Line';
  if (m.mode === 'tutorial') return 'Training';
  if (m.mode === 'mission') return `${m.campaign ? 'Campaign' : 'Mission'}: ${missionTitle(m.mission)}`;
  if (m.mode === 'sandbox') return 'Sandbox';
  if (m.trail !== undefined && m.trail !== null && TRAIL[m.trail]) return `Commander's Trail ${m.trail + 1}: ${TRAIL[m.trail].title}`;
  const who = PERSONALITIES[m.opponent ?? 'sarge']?.name ?? 'AI';
  const map = mapInfo(m.map ?? 'basin').name;
  return `Skirmish against ${who}, ${map}`;
}

/** A row of choices, one of them picked. */
function Choice<K extends string>({ options, value, onPick, className = '' }: { options: { key: K; name: string; sub?: string }[]; value: K; onPick: (k: K) => void; className?: string }) {
  return (
    <div className={`segmented ${className}`}>
      {options.map((o) => (
        <button key={o.key} type="button" className={`seg ${value === o.key ? 'active' : ''}`} aria-pressed={value === o.key} onClick={() => onPick(o.key)}>
          {o.name}
          {o.sub && <span className="seg-sub">{o.sub}</span>}
        </button>
      ))}
    </div>
  );
}

const DIFFS = (Object.keys(DIFF_NAME) as Difficulty[]).map((key) => ({ key, name: DIFF_NAME[key] }));

/** Which page is open, kept in the address so the browser's own back button works. */
function usePage(): [MenuPage | null, (p: MenuPage) => void, () => void] {
  const page = useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed);
      return () => window.removeEventListener('hashchange', changed);
    },
    () => pageOf(location.hash),
  );
  const opened = useRef(false);
  const open = (p: MenuPage): void => {
    opened.current = true;
    location.hash = p;
  };
  const back = (): void => {
    if (opened.current) {
      opened.current = false;
      history.back();
    } else {
      // Came straight to this page (from a match, or a link): there's no front page behind it to go back to.
      history.replaceState(null, '', location.pathname + location.search);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  };
  return [page, open, back];
}

function TrailPage({ trailDone, onStart }: { trailDone: number; onStart: (s: MatchSetup) => void }) {
  const next = Math.min(trailDone, TRAIL.length - 1);
  const finished = trailDone >= TRAIL.length;
  const veterans = veteransFor(next);
  return (
    <>
      <p className="page-lead">
        {finished
          ? 'You beat every commander on the trail. Replay any stage.'
          : `Eight commanders in a row, each tougher than the last and each on their own ground. Win a stage to open the next. Your veterans come with you.`}
      </p>
      <ol className="trail-stages">
        {TRAIL.map((s, k) => {
          const locked = k > trailDone;
          const done = k < trailDone;
          return (
            <li key={s.title}>
              <button type="button" className={`trail-stage ${done ? 'done' : ''} ${k === next && !finished ? 'next' : ''}`} disabled={locked} onClick={() => onStart(trailSetup(k))}>
                <span className="trail-num">{done ? <Icon name="check" size={15} label="Won" /> : locked ? <Icon name="lock" size={14} label="Locked" /> : k + 1}</span>
                <span className="trail-title">{s.title}</span>
                <span className="trail-sub">
                  {PERSONALITIES[s.opponent].name}, {mapInfo(s.map).name}, {DIFF_NAME[s.difficulty].toLowerCase()}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {!finished && <p>{TRAIL[next].brief}</p>}
      {veterans.length > 0 && (
        <p>
          <b>With you:</b> {veterans.map((v) => `${rankedName(v.who, veteranRank(v))} (${UNIT_TYPES[v.kind].name})`).join(', ')}
        </p>
      )}
      <div className="page-go">
        <button type="button" className="plate" onClick={() => onStart(trailSetup(next))}>
          {finished ? 'Replay the last stage' : `Play stage ${next + 1}: ${TRAIL[next].title}`}
        </button>
      </div>
    </>
  );
}

function SkirmishPage({ onStart }: { onStart: (s: MatchSetup) => void }) {
  const [diff, setDiff] = useState<Difficulty>('normal');
  const [opponent, setOpponent] = useState<OpponentKey>('sarge');
  const [map, setMap] = useState<MapKey>('basin');
  // Every new skirmish gets a fresh layout of the chosen map (Play again keeps it).
  const go = (): void => onStart({ mode: 'skirmish', difficulty: diff, seed: 1 + Math.floor(Math.random() * 999_998), opponent, map, trail: null });
  return (
    <>
      <h3>Opponent</h3>
      <Choice className="opponent-picker" value={opponent} onPick={setOpponent} options={OPPONENTS.map((key) => ({ key, name: PERSONALITIES[key].name, sub: PERSONALITIES[key].title }))} />
      <p>{PERSONALITIES[opponent].blurb}</p>
      <h3>Map</h3>
      <Choice value={map} onPick={setMap} options={MAP_KEYS.map((key) => ({ key, name: MAPS[key].name }))} />
      <p>{mapInfo(map).blurb} A new layout every game.</p>
      <h3>Difficulty</h3>
      <Choice value={diff} onPick={setDiff} options={DIFFS} />
      <div className="page-go">
        <button type="button" className="plate" onClick={go}>
          Fight {PERSONALITIES[opponent].name}
        </button>
      </div>
    </>
  );
}

function MissionPick({ onStart }: { onStart: (s: MatchSetup) => void }) {
  const [diff, setDiff] = useState<Difficulty>('normal');
  return (
    <>
      <p className="page-lead">Battles where you are the commander and the soldier, each with something of its own to use: alarms, breakers, tunnels, telephone lines, falling rock.</p>
      <h3>Difficulty</h3>
      <Choice value={diff} onPick={setDiff} options={DIFFS} />
      <MissionsPage progress={missionProgress()} onPlay={(k) => onStart(missionSetup(k, diff))} />
    </>
  );
}

const simple = (mode: 'hold' | 'sandbox' | 'tutorial'): MatchSetup => ({
  mode,
  difficulty: mode === 'tutorial' ? 'easy' : 'normal',
  seed: DEFAULT_SEED,
  opponent: 'sarge',
  map: 'basin',
  trail: null,
});

function MorePage({ onStart }: { onStart: (s: MatchSetup) => void }) {
  const modes = [
    { mode: 'tutorial', name: 'Training', text: 'Build up a base, wall it in, step into a soldier, and storm an enemy outpost. About ten minutes.' },
    { mode: 'hold', name: 'Hold the Line', text: 'Six waves, each bigger than the last, two of them at night. Their engineers will try to blow your walls open.' },
    { mode: 'sandbox', name: 'Sandbox', text: 'No pressure. Build what you like and spar with a hostile patrol.' },
  ] as const;
  return (
    <div className="mission-list">
      {modes.map((m) => (
        <button key={m.mode} type="button" className="mission-entry" onClick={() => onStart(simple(m.mode))}>
          <span className="trail-title">
            {m.name} {m.mode === 'tutorial' && tutorialDone() && <Icon name="check" size={14} label="Done" />}
          </span>
          <span className="mission-entry-brief">{m.text}</span>
        </button>
      ))}
    </div>
  );
}

export function MainMenu({
  onStart,
  saved,
  onContinue,
  trailDone,
  campaign,
  onCampaign,
  onNewCampaign,
}: {
  onStart: (setup: MatchSetup) => void;
  saved: SaveMeta | null;
  onContinue: () => void;
  /** Trail stages cleared so far. */
  trailDone: number;
  campaign: Campaign | null;
  onCampaign: () => void;
  onNewCampaign: (d: Difficulty) => void;
}) {
  const [settings, setSettings] = useState(false);
  const [about, setAbout] = useState(false);
  const [page, open, back] = usePage();
  const list = useRef<HTMLElement>(null);
  const today = campaign && missionOf(campaign);
  const door = frontDoor({
    saved: !!saved,
    campaign: !!today,
    played: tutorialDone() || trailDone > 0 || !!campaign || Object.keys(missionProgress()).length > 0,
  });

  // Up and down walk the menu; Escape goes back a page.
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (settings || about) return;
      if (e.key === 'Escape' && page) back();
      if (page || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !list.current) return;
      const all = [...list.current.querySelectorAll('button')];
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + all.length) % all.length].focus();
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const main: Record<typeof door, { label: string; sub: string; go: () => void }> = {
    continue: { label: 'Continue', sub: saved ? `${savedText(saved)}, saved ${agoText(saved.savedAt)}` : '', go: onContinue },
    campaign: { label: 'Continue the campaign', sub: today ? `Day ${campaign.day + 1} of ${DAYS.length}: ${missionTitle(today)}` : '', go: onCampaign },
    training: { label: 'Start training', sub: 'New here? It takes about ten minutes.', go: () => onStart(simple('tutorial')) },
    begin: { label: 'Start the campaign', sub: 'Seven days, one squad, and no reinforcements.', go: () => open('campaign') },
  };
  const first = main[door];

  let body: ReactNode = null;
  if (page === 'campaign') body = <CampaignPage campaign={campaign} onOpen={onCampaign} onNew={onNewCampaign} />;
  if (page === 'trail') body = <TrailPage trailDone={trailDone} onStart={onStart} />;
  if (page === 'missions') body = <MissionPick onStart={onStart} />;
  if (page === 'skirmish') body = <SkirmishPage onStart={onStart} />;
  if (page === 'more') body = <MorePage onStart={onStart} />;

  return (
    <div className="title-screen">
      <MenuBackdrop dim={!!page} />
      {page ? (
        <main className="title-page" key={page}>
          <header>
            <button type="button" className="page-back" onClick={back} aria-label="Back to the main menu">
              <Icon name="back" size={20} />
              Back
            </button>
            <h2>{page === 'campaign' ? CAMPAIGN_TITLE : PAGES[page].name}</h2>
          </header>
          {body}
          {/* (The campaign's own saved mission is what its page goes on with.) */}
          {saved && !(page === 'campaign' && saved.campaign) && (
            <p className="page-saved">
              Starting something new replaces your saved game ({savedText(saved)}).{' '}
              <button type="button" className="linkish" onClick={onContinue}>
                Continue it instead
              </button>
            </p>
          )}
        </main>
      ) : (
        <main className="title-front">
          <h1 className="stencil" aria-label="Garrison Zero">
            <span>Garrison</span>
            <span>Zero</span>
          </h1>
          <p className="title-line">Build the fort. Hold it. Step into any soldier.</p>
          <nav ref={list} aria-label="Main menu">
            <button type="button" className="plate title-go" onClick={first.go}>
              {first.label}
              <span>{first.sub}</span>
            </button>
            <div className="title-list">
              {(Object.keys(PAGES) as MenuPage[])
                .filter((p) => !(p === 'campaign' && door === 'begin'))
                .map((p) => (
                  <button key={p} type="button" onClick={() => open(p)}>
                    {PAGES[p].name}
                  </button>
                ))}
            </div>
            <div className="title-foot">
              <button type="button" onClick={() => setSettings(true)}>
                <Icon name="settings" size={15} /> Settings
              </button>
              <button type="button" onClick={() => setAbout(true)}>
                <Icon name="info" size={15} /> About
              </button>
            </div>
          </nav>
          <p className="title-turn">Turn your phone sideways to play.</p>
        </main>
      )}
      {settings && <SettingsPanel onClose={() => setSettings(false)} />}
      {about && <AboutPanel onClose={() => setAbout(false)} />}
    </div>
  );
}
