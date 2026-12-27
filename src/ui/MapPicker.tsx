import { useEffect, useRef, useState } from 'react';
import { MapPainter, type MapPicture } from '../render/mapPreview';
import { COUNTRY, COUNTRY_KEYS, SIZE_TILES, type MapSize } from '../sim/country';
import { MAP_KEYS, MAPS, OPEN_DESERT, isCountryKey, mapInfo, type GroundKey } from '../sim/maps';
import { Choice } from './Choice';
import { Icon } from './icons';

/** The ground somebody chose: which map, how big, and which layout of it. */
export interface Ground {
  map: GroundKey;
  size: MapSize;
  seed: number;
}

export const anyLayout = (): number => 1 + Math.floor(Math.random() * 999_998);

const BIG = COUNTRY_KEYS.map((key) => ({ key: key as GroundKey, name: COUNTRY[key].name }));
const CLASSIC = MAP_KEYS.map((key) => ({ key: key as GroundKey, name: MAPS[key].name }));
const OPEN = [{ key: 'open' as GroundKey, name: OPEN_DESERT.name }];

/** A tile is about two metres. */
const across = (tiles: number): string => `${tiles * 2} m across`;
const SIZES = [
  { key: 'large' as const, name: 'Large', sub: across(SIZE_TILES.large) },
  { key: 'huge' as const, name: 'Huge', sub: across(SIZE_TILES.huge) },
];

/** The layout you will get, seen from above. */
function MapView({ ground }: { ground: Ground }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const painter = useRef<MapPainter | null>(null);
  const [shown, setShown] = useState<{ of: string; picture: MapPicture } | null>(null);
  const { map, size, seed } = ground;
  const now = `${map} ${size} ${seed}`;

  useEffect(() => {
    const p = new MapPainter();
    painter.current = p;
    return () => {
      p.dispose();
      painter.current = null;
    };
  }, []);

  useEffect(() => {
    painter.current?.draw({ key: map, size, seed }, (picture) => {
      const cv = canvas.current;
      if (!cv) return;
      cv.width = picture.width;
      cv.height = picture.height;
      cv.getContext('2d')!.putImageData(new ImageData(picture.pixels, picture.width, picture.height), 0, 0);
      setShown({ of: `${map} ${size} ${seed}`, picture });
    });
  }, [map, size, seed]);

  const name = map === 'open' ? OPEN_DESERT.name : mapInfo(map).name;
  return (
    <div className={`map-view ${shown?.of === now ? '' : 'waiting'}`} role="img" aria-label={`${name} from above. You start in the west, they start in the east.`}>
      <canvas ref={canvas} width={192} height={192} />
      {shown?.picture.bases.map((b, k) => (
        <span key={k} className={k ? 'map-start them' : 'map-start you'} style={{ left: `${(100 * b.x) / shown.picture.width}%`, top: `${(100 * b.z) / shown.picture.height}%` }}>
          {k ? 'Them' : 'You'}
        </span>
      ))}
    </div>
  );
}

/** Choose where to fight. `classics`: the six small skirmish maps, or the open desert the other modes know. */
export function MapPicker({ value, onPick, classics }: { value: Ground; onPick: (g: Ground) => void; classics: 'skirmish' | 'open' }) {
  const { map } = value;
  const big = isCountryKey(map);
  const small = classics === 'open' ? OPEN : CLASSIC;
  const pick = (key: GroundKey): void => onPick({ ...value, map: key });
  return (
    <div className="map-picker">
      <div className="map-choices">
        <h4>Big country, with houses, hills and long grass</h4>
        <Choice label="Big maps" value={map} onPick={pick} options={BIG} />
        <h4>{classics === 'open' ? 'Small and open' : 'Small and open, equal on both sides'}</h4>
        <Choice label="Small maps" value={map} onPick={pick} options={small} />
        <p className="map-blurb">{map === 'open' ? OPEN_DESERT.blurb : mapInfo(map).blurb}</p>
        {big && <Choice label="Size" className="map-sizes" value={value.size} onPick={(size) => onPick({ ...value, size })} options={SIZES} />}
      </div>
      <div className="map-side">
        <MapView ground={value} />
        <button type="button" className="linkish map-again" onClick={() => onPick({ ...value, seed: anyLayout() })}>
          <Icon name="rotate" size={15} /> Another layout
        </button>
      </div>
    </div>
  );
}
