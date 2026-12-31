import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameActions } from '../game/Game';
import { TRAIL } from '../game/setup';
import { Icon } from './icons';
import { useHud } from './store';

/** What the start card says about a kind of game. */
interface Opening {
  title: string;
  sub?: string;
  text: string;
  goal?: ReactNode;
  moves: string[];
}

function useOpening(): Opening | null {
  const mode = useHud((s) => s.gameMode);
  const foe = useHud((s) => s.opponent);
  const trail = useHud((s) => s.trail);
  const country = useHud((s) => s.country);
  if (mode === 'hold') {
    return {
      title: 'Hold the Line',
      text: 'Six waves come from the east, each bigger than the last. The first arrives in two and a half minutes. Two of them come at night.',
      goal: (
        <>
          <b>You win</b> if you outlast all six. <b>You lose</b> if your HQ or your Commander falls.
        </>
      ),
      moves: [...(country ? ['Put a few marksmen or riflemen on a roof or a hill out in front. They will see the waves coming.'] : []), 'Get your soldiers up on the east wall.', 'Put idle people to work, so there is timber and concrete for repairs.', 'Shoot their engineers first: they blow walls open.'],
    };
  }
  if (mode === 'sandbox') {
    return {
      title: 'Sandbox',
      text: 'No waves and no hurry. Build what you like, try out your walls, and take on the outpost to the east when you feel like it.',
      moves: ['Put idle people to work: timber, concrete, food.', 'Select a few soldiers and send them somewhere.', 'Step into one of them and see it from the ground.'],
    };
  }
  if (mode !== 'skirmish' || !foe) return null;
  return {
    title: trail ? trail.title : foe.name,
    sub: trail ? `Stage ${trail.stage + 1} of the Commander's Trail, against ${foe.name}` : `${foe.title}, ${foe.difficulty.toLowerCase()} difficulty, ${foe.map}`,
    text: trail ? TRAIL[trail.stage].brief : foe.blurb,
    goal: (
      <>
        <b>You win</b> by destroying their HQ or killing their Commander. <b>You lose</b> if they do it to you.
      </>
    ),
    moves: [
      'Put idle people to work: a Lumber Camp by the trees, a Quarry against the rocks, and something to eat.',
      country ? 'Send a few soldiers up on a roof or a hill to the east. They see further there, and shoot further.' : 'Wall in the east side, where they will come from.',
      country ? 'Wall in the east side of your base before the first attack, and put riflemen on top.' : 'Put riflemen on top of it before the first attack.',
    ],
  };
}

/** Before the clock starts: who you're up against, how it's won, and what to do first. */
export function StartCard({ game }: { game: GameActions }) {
  const open = useHud((s) => s.start);
  const what = useOpening();
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) go.current?.focus({ preventScroll: true });
  }, [open]);
  if (!open || !what) return null;
  return (
    <div className="start-card" role="dialog" aria-label={what.title}>
      <div className="start-body">
        <div className="start-head">
          <h2>{what.title}</h2>
          {what.sub && <p className="start-sub">{what.sub}</p>}
        </div>
        <div>
          <p>{what.text}</p>
          {what.goal && <p>{what.goal}</p>}
        </div>
        <div>
          <h3>To begin with</h3>
          <ol>
            {what.moves.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ol>
        </div>
        <div className="page-go">
          <button ref={go} type="button" className="plate" onClick={() => game.begin()}>
            Begin
          </button>
          <button type="button" className="linkish" onClick={() => game.toMenu()}>
            Main menu
          </button>
        </div>
      </div>
    </div>
  );
}

/** A tip for this moment. It goes away by itself. */
export function TipCard({ game }: { game: GameActions }) {
  const tip = useHud((s) => s.tip);
  const hide = useHud((s) => s.buildOpen || !!s.placing || !!s.result || !!s.mission?.briefing || s.start || s.showHelp || s.showSettings || s.showAgain);
  if (!tip || hide) return null;
  return (
    <div className="panel tip-card" role="status">
      <div className="tip-title">
        <Icon name="tip" size={17} /> {tip.title}
      </div>
      <p>{tip.text}</p>
      <button type="button" className="btn" onClick={() => game.dismissTip()}>
        Got it
      </button>
    </div>
  );
}

type Row = [keys: string, what: string];

function Keys({ rows }: { rows: Row[] }) {
  return (
    <dl className="keys">
      {rows.map(([k, what]) => (
        <div key={what}>
          <dt>
            {k.split(' ').map((x, i) => (
              <kbd key={i}>{x.replace(/_/g, ' ')}</kbd>
            ))}
          </dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}

const ABOVE: Row[] = [
  ['W A S D', 'Move the camera'],
  ['Q E', 'Turn it (the wheel zooms)'],
  ['B', 'Build'],
  ['R', 'Turn what you are placing'],
  ['Drag', 'Select soldiers, or draw a wall'],
  ['Right-click', 'Move, attack, or man a wall top'],
  ['X', 'Attack-move'],
  ['J', 'Run'],
  ['C', 'Patrol'],
  ['Z', 'Hold fire'],
  ['K', 'Hold position'],
  ['Ctrl 1–9', 'Save a group (1–9 picks it again)'],
  ['Tab', 'Go to the latest attack'],
  ['Enter', 'Take over the team that called for help, or press the button on the mission card'],
  ['F', 'Step into the selected soldier, drone, gun tower or searchlight'],
  ['G', 'Throw a grenade'],
  ['T', 'Throw a flashbang'],
  ['L', 'Keep low, or get up again'],
  ['V', 'Fire a flare'],
  ['Y', 'Set where new soldiers gather'],
  ['P', 'Pause'],
  ['Backspace', 'Start again'],
];

const FOOT: Row[] = [
  ['W A S D', 'Walk'],
  ['Left_button', 'Fire'],
  ['Right_button', 'Aim'],
  ['R', 'Reload'],
  ['B', 'Automatic or single shots'],
  ['C', 'Crouch'],
  ['Space', 'Use what is in front of you: a rope, a switch, a guard from behind'],
  ['Q', 'Throw a stone'],
  ['Z', 'Throw a grenade (hold to see where it goes)'],
  ['X', 'Throw a flashbang (hold to see where it goes)'],
  ['G', 'Plant a charge'],
  ['N', 'Night vision'],
  ['1 2 3', 'Squad: attack that, hold that, back to me'],
  ['E', 'Become the next soldier'],
  ['T', 'Slow motion'],
  ['Esc', 'Back up to the whole battle'],
  ['Backspace', 'Start again'],
];

const TOUCH_ABOVE: Row[] = [
  ['Drag', 'Move the camera (pinch zooms, two fingers turn)'],
  ['Tap', 'Select a soldier or a building'],
  ['Double-tap', 'Select every soldier of that kind'],
  ['Box', 'Drag a box around soldiers'],
  ['Tap_the_ground', 'Send them there (twice: run)'],
  ['Tap_a_wall_top', 'Man it'],
  ['Tap_an_enemy', 'Attack'],
  ['Hold_1–4', 'Save a group (a tap picks it again)'],
  ['The_map', 'Tap it to look somewhere else'],
  ['The_round_arrow', 'Start again'],
];

const TOUCH_FOOT: Row[] = [
  ['Left_thumb', 'Walk'],
  ['Right_thumb', 'Look around'],
  ['Fire', 'Hold to shoot'],
  ['Aim', 'Look down the sights'],
  ['The_prompt', 'Use what is in front of you: a rope, a switch, a guard from behind'],
  ['Stone', 'Throw one to draw a guard away'],
  ['Flash Gren.', 'Hold to see where a flashbang or a grenade would go, let go to throw it'],
  ['Attack Hold On_me', 'Order your squad about'],
  ['Swap', 'Become the next soldier'],
  ['Exit', 'Back up to the whole battle'],
];

interface Section {
  key: string;
  name: string;
  body: (touch: boolean) => ReactNode;
}

const Points = ({ list }: { list: [string, string][] }) => (
  <ul className="points">
    {list.map(([head, text]) => (
      <li key={head}>
        <b>{head}</b> {text}
      </li>
    ))}
  </ul>
);

const SECTIONS: Section[] = [
  {
    key: 'controls',
    name: 'Controls',
    body: (touch) => (
      <div className="key-cols">
        <section>
          <h3>From above</h3>
          <Keys rows={touch ? TOUCH_ABOVE : ABOVE} />
        </section>
        <section>
          <h3>On foot</h3>
          <Keys rows={touch ? TOUCH_FOOT : FOOT} />
        </section>
      </div>
    ),
  },
  {
    key: 'base',
    name: 'Your base',
    body: () => (
      <Points
        list={[
          ['People', 'do the work. Idle ones walk to any place with a free job. New ones arrive while morale is above 50 and there is a bed for them; below 50 they leave.'],
          ['Morale', 'depends on food, taxes, crowding and how the fighting goes. Set rations and taxes under Morale in the top bar.'],
          ['Materials.', 'Lumber Camps make timber, Quarries make concrete, a Scrap Yard makes steel, and a derrick on an oil patch makes fuel.'],
          ['Soldiers', 'take an idle person, a weapon and funds. An Arms Factory turns steel into weapons, and the Armory keeps them.'],
          ['Power.', 'Floodlights, searchlights and sensors need a Generator with somebody working it.'],
          ['Money.', 'Taxes bring some in. A Trade Post sells what you have too much of, and a Contracts Office hires whole teams.'],
          ['Upgrades.', 'Click a building to see what it can become.'],
        ]}
      />
    ),
  },
  {
    key: 'fighting',
    name: 'Fighting',
    body: () => (
      <Points
        list={[
          ['Your walls', 'keep people out, and soldiers on top of them see further, shoot further and are harder to hit. Stairs get them up there.'],
          ['Walls and gates', 'fall to engineers’ charges, and in time to tanks, rockets, howitzers and strike drones. A Breacher pushes a ramp against a wall, and your soldiers climb over.'],
          ['Fireteams.', 'Soldiers sent out together form teams of about four. In the open one half covers while the other runs; under fire they take cover, fire back and work round the side.'],
          ['The radio.', 'Team leaders report what they see. Pick a message to look there, or take the team over yourself when they call for help.'],
          ['Gun towers', 'fire by themselves while a soldier is up top. Howitzers need a moment to set up, and a Mortar Pit answers theirs.'],
          ['Veterans.', 'Soldiers earn ranks, and shoot better for it. The best come with you along the trail and through the campaign.'],
        ]}
      />
    ),
  },
  {
    key: 'ground',
    name: 'The ground',
    body: () => (
      <Points
        list={[
          ['On the big maps', 'hills, houses and walls block sight and shots, for you and for them. Dark ground is what nobody on your side can see.'],
          ['High ground.', 'From a hill, a roof, a fuel tank or a lookout you see over things and shoot up to a fifth further, and low cover helps them less against you.'],
          ['Roofs', 'are reached by the outside steps. Send soldiers to the roof itself and they find the way up.'],
          ['Long grass and crops', 'hide people on foot until somebody comes close. Crawling is best, running is worst. Bullets go straight through, and a shot gives the place away.'],
          ['Cover.', 'Low walls, wrecks, crates and trench edges stop bullets from the front. Soldiers look for them by themselves.'],
          ['Roads', 'are quicker, for people and even more for vehicles, and everybody knows it. Dry river beds and the backs of hills are slower and out of sight.'],
          ['Water', 'can only be crossed at fords and causeways. A few soldiers can hold one.'],
        ]}
      />
    ),
  },
  {
    key: 'houses',
    name: 'Houses',
    body: (touch) => (
      <Points
        list={[
          ['In the old quarter and the market town', `soldiers can go into the houses. ${touch ? 'Tap' : 'Right-click'} one to send them in, or its outside steps to send them up to the roof. Marksmen go to the roof by themselves.`],
          ['In the old quarter', `houses have up to four floors. ${touch ? 'The floor buttons at the edge of the screen choose' : 'Page Up and Page Down (or the floor buttons beside the map) choose'} the one you look at, or the roof, and an order sends your people there. The buttons also show how many of yours, and of theirs you can see, are on each.`],
          ['Going in,', 'a team lines up beside the door and listens. If they’ve heard or seen somebody in there, a flashbang goes in first, if they have one.'],
          ['Room by room:', 'they line up at every door, go in to both sides, and look into the corners. It takes a while and can be heard. A green light by the door means somebody has looked at every bit of floor, not that nobody has slipped in since.'],
          ['Then they spread out:', 'everybody takes a window with a view of the street, or a stretch of the roof’s edge. If one of them falls, another takes over the window.'],
          ['Told to attack,', 'they look for a window or an edge they can hit the target from before they leave the house.'],
          ['From a roof', 'rockets hit vehicles in the street below where the armor is thinnest, and do well over half as much damage again.'],
          ['Listening:', 'soldiers who stand still hear steps and doors behind the walls. A pale blue ring shows about where. Running can be heard a long way off; people who keep low are hardly heard at all.'],
          ['Flashbangs', `blind and deafen everybody near them for a few seconds, your own people too. On foot, hold ${touch ? 'Flash' : 'X'} to aim one and let go to throw it.`],
          ['Grenades', `kill whoever is close with nothing in between, your own people too. From above, pick the thrower, ${touch ? 'tap Grenade' : 'press G'} and choose the spot. A red ring shows one that’s lying about; people who see it run for it.`],
        ]}
      />
    ),
  },
  {
    key: 'night',
    name: 'Night',
    body: () => (
      <Points
        list={[
          ['Sight.', 'In the dark you only see enemies who are close, lit or making noise. So do they.'],
          ['Light.', 'Floodlights watch one direction and searchlights sweep. Flares light up a spot for a while. Any lamp can be shot out, but somebody may hear it.'],
          ['Generators.', 'Destroy theirs and their lights go out. Guard yours.'],
          ['Sensors and dogs', 'notice people who sneak, sooner the closer they come. Dogs smell them even when they lie still.'],
          ['SF Operators', 'have night vision, silenced guns, ropes for walls and one charge each.'],
          ['The night shift', 'keeps people working after dark, and they like you less for it.'],
        ]}
      />
    ),
  },
  {
    key: 'raid',
    name: 'Night raids',
    body: (touch) => (
      <Points
        list={[
          ['Their gate', `opens from the inside. ${touch ? 'Tap' : 'Right-click'} it with only operators selected, and one of them goes: out of sight as far as possible, over the wall and to the gate. The others wait for your word.`],
          ['Your army', 'waits outside in the dark, out of sight of the walls. When the gate opens, send everyone in. They run through and fight inside.'],
          ['Before that,', 'cut the alarm box, so that nobody comes running, or throw the breaker: their lights stay off until somebody walks over and switches them on.'],
          ['They do the same to you.', 'At night a commander may send operators to your breaker, your alarm and your gate, with an army waiting outside.'],
          ['To stop them,', 'light the walls from inside, keep somebody by each gate, and put an Alarm Box, a sensor or a kennel where a wall is quiet.'],
          ['An open gate', `is shut by hand. ${touch ? 'Tap' : 'Right-click'} it with a soldier selected, once no enemy is close to it.`],
        ]}
      />
    ),
  },
  {
    key: 'unseen',
    name: 'Staying unseen',
    body: (touch) => (
      <Points
        list={[
          ['Being seen', 'takes somebody looking your way: a guard, a gun tower or a camera. The eye over an operator fills while they make you out. Get out of view and it empties again.'],
          ['Too close', 'and a guard notices you whichever way they face, sooner if you move and soonest if you run. The pale shapes on the ground show how far they see, and how near is too near.'],
          ['From behind,', `a guard who suspects nothing can be taken down without a sound. ${touch ? 'Tap the prompt' : 'Press Space'}, then do the same again to drag the body into the dark.`],
          ['A stone', 'makes the nearest guard come and look. They fall for that only so often.'],
          ['Guards are people.', 'They smoke, talk and nod off, and hardly look around while they do. When the whistle goes they change shifts, and for a few seconds the posts are empty.'],
          ['If they find you,', 'one of them runs for an alarm box. Stop that one and nobody else will know.'],
          ['Your operators', 'hold their fire until you shoot, somebody shoots at them, or they are spotted.'],
        ]}
      />
    ),
  },
  {
    key: 'use',
    name: 'Things to use',
    body: (touch) => (
      <>
        <Points
          list={[
            ['On the map', 'you find alarm boxes, breakers, locks, fuel drums, tunnels, and sometimes an enemy gun with nobody left at it.'],
            ['On foot,', `${touch ? 'tap the prompt' : 'press Space'} next to one.`],
            ['From above,', `${touch ? 'tap' : 'right-click'} it with soldiers selected and one of them goes and does it. ${touch ? 'Tap' : 'Click'} twice to shoot at it instead.`],
            ['Missions.', `${touch ? "Tap the mission's name on its card" : 'Press M'} to read the briefing again. Every stage is a checkpoint. Gone wrong? ${touch ? 'Tap the round arrow at the top' : 'Press Backspace, or the round arrow at the top,'} to start again from there or from the beginning.`],
          ]}
        />
      </>
    ),
  },
];

/** The field manual, behind the question mark. The battle waits while it's open. */
export function Manual({ game }: { game: GameActions }) {
  const open = useHud((s) => s.showHelp);
  const touch = useHud((s) => s.isTouch);
  const [at, setAt] = useState(SECTIONS[0].key);
  if (!open) return null;
  const section = SECTIONS.find((s) => s.key === at)!;
  return (
    <div className="modal-backdrop" onClick={() => game.dismissHelp()}>
      <div className="panel modal manual" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Field manual">
        <header>
          <h2>Field manual</h2>
          <button type="button" className="btn close" onClick={() => game.dismissHelp()} aria-label="Close">
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="manual-tabs" role="tablist">
          {SECTIONS.map((s) => (
            <button key={s.key} type="button" role="tab" aria-selected={s.key === at} className={s.key === at ? 'on' : ''} onClick={() => setAt(s.key)}>
              {s.name}
            </button>
          ))}
        </div>
        <div className="manual-body" role="tabpanel" key={at}>
          {section.body(touch)}
        </div>
      </div>
    </div>
  );
}
