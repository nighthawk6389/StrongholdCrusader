import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { GameActions } from '../game/Game';
import { MARKS, ROUTE_NAMES, type Mark, type MarkKind, type Route } from '../game/briefings';

/** Pixels per tile the ground is drawn at. */
const PX = 7;
/** Which marks sit on top when they crowd each other (last wins). */
const ORDER: MarkKind[] = ['fuel', 'camera', 'lookout', 'gun', 'tunnel', 'breaker', 'rock', 'charge', 'alarm', 'force', 'perch', 'hide', 'weak', 'phone', 'maybe', 'away', 'goal', 'you'];

/** The ground, what stands on it, and everything known about it. */
export function BriefingMap({ game }: { game: GameActions }) {
  const map = useMemo(() => game.briefingMap(), [game]);
  const ref = useRef<HTMLCanvasElement>(null);
  const { view } = map;
  useEffect(() => {
    const g = ref.current?.getContext('2d');
    if (g) game.drawGround(g, map.view);
  }, [game, map]);
  // Marks keep the same size on screen however much ground is shown.
  const r = Math.max(view.w, view.h * 1.5) / 45;
  const marks = [...map.marks].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const kinds = ORDER.filter((k) => marks.some((m) => m.kind === k)).reverse();
  const routes = (Object.keys(ROUTE_NAMES) as Route['kind'][]).filter((k) => map.routes.some((o) => o.kind === k));
  return (
    <figure className="brief-map">
      <div className="brief-map-pic" style={{ '--ratio': view.w / view.h } as CSSProperties}>
        <canvas ref={ref} width={Math.round(view.w * PX)} height={Math.round(view.h * PX)} />
        <svg viewBox={`${view.x} ${view.z} ${view.w} ${view.h}`} role="img" aria-label={`Map: ${kinds.map((k) => MARKS[k].name).join(', ')}`}>
          <defs>
            <marker id="brief-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 Z" fill="context-stroke" />
            </marker>
          </defs>
          {map.blocks.map((b, i) => (
            <rect key={i} x={b.x} y={b.z} width={b.w} height={b.h} className={`brief-block ${b.mine === null ? 'nobody' : b.mine ? 'mine' : 'theirs'}`} />
          ))}
          {map.routes.map((o, i) => (
            <polyline
              key={i}
              points={o.points.map((p) => `${p.x},${p.z}`).join(' ')}
              className={`brief-route ${o.kind}`}
              strokeWidth={r * (o.kind === 'attack' ? 0.6 : 0.3)}
              strokeDasharray={o.kind === 'attack' ? undefined : `${r * 0.8} ${r * 0.5}`}
              markerEnd="url(#brief-arrow)"
              markerStart={o.kind === 'rounds' ? 'url(#brief-arrow)' : undefined}
            />
          ))}
          {map.houses.map((h) => (
            <text key={h.name} x={h.x} y={h.z + 1.2} className="brief-house" textAnchor="middle" fontSize={r * 1.05} strokeWidth={r * 0.25}>
              {h.name}
            </text>
          ))}
          {marks.map((m, i) => (
            <MarkSign key={i} mark={m} r={r} />
          ))}
        </svg>
      </div>
      {map.note && <p className="brief-map-note">{map.note}</p>}
      <figcaption>
        {kinds.map((k) => (
          <span key={k}>
            <svg viewBox="-1.2 -1.2 2.4 2.4" aria-hidden="true">
              <MarkSign mark={{ kind: k, x: 0, z: 0 }} r={1} />
            </svg>
            {MARKS[k].name}
          </span>
        ))}
        {routes.map((k) => (
          <span key={k}>
            <i className={`brief-dash ${k}`} aria-hidden="true" />
            {ROUTE_NAMES[k]}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

function MarkSign({ mark, r }: { mark: Mark; r: number }) {
  const { letter } = MARKS[mark.kind];
  const big = mark.kind === 'you' || mark.kind === 'goal' || mark.kind === 'away' || mark.kind === 'maybe' || mark.kind === 'force';
  const size = big ? r : r * 0.82;
  return (
    <g transform={`translate(${mark.x} ${mark.z}) scale(${size})`} className={`brief-mark ${mark.kind}`}>
      <circle r="1" strokeWidth="0.14" />
      {mark.kind === 'you' ? (
        <circle r="0.42" className="dot" />
      ) : (
        <text textAnchor="middle" y="0.44" fontSize="1.25">
          {letter}
        </text>
      )}
    </g>
  );
}
