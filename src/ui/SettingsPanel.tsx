import { useEffect, useState } from 'react';
import { audio } from '../audio/AudioEngine';
import { setWeak } from '../render/device';
import { forgetTips } from '../game/tips';
import { DEFAULT_SETTINGS, getSettings, updateSettings, type Settings } from '../game/settings';

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="set-row">
      <span className="set-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="set-value">{format(value)}</span>
    </label>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="set-row toggle">
      <span className="set-label">{label}</span>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const times = (v: number): string => `${v.toFixed(1)}×`;

/** Settings: sound, graphics, camera, direct control, hints. Changes apply (and save) at once. */
export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [again, setAgain] = useState(false);
  const [s, setS] = useState<Settings>(getSettings());
  const set = (patch: Partial<Settings>): void => setS(updateSettings(patch));
  // So that trying the volume lets you hear the real thing.
  useEffect(() => audio.load(), []);
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal settings" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
        <h2>Settings</h2>
        <h3>Sound</h3>
        <Slider label="Master" value={s.master} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ master: v })} />
        <Slider
          label="Effects"
          value={s.sfx}
          min={0}
          max={1}
          step={0.05}
          format={pct}
          onChange={(v) => {
            set({ sfx: v });
            audio.unlock();
            audio.gun('rifle', { x: 0, z: 0 }, { x: 0, z: 0, rx: 1, rz: 0, range: 10 }, [0, 0.086, 0.171], 0.086, -1e6, true);
          }}
        />
        <Slider label="Music" value={s.music} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ music: v })} />
        <div className="set-row">
          <span className="set-label">Radio chatter</span>
          <div className="segmented">
            {(['all', 'important', 'off'] as const).map((r) => (
              <button key={r} type="button" className={`seg ${s.radio === r ? 'active' : ''}`} onClick={() => set({ radio: r })}>
                {r === 'all' ? 'All' : r === 'important' ? 'Important only' : 'Off'}
              </button>
            ))}
          </div>
        </div>
        <h3>Graphics</h3>
        <div className="set-row">
          <span className="set-label">Quality</span>
          <div className="segmented">
            {(['auto', 'low', 'high', 'best'] as const).map((q) => (
              <button key={q} type="button" className={`seg ${s.quality === q ? 'active' : ''}`} onClick={() => {
                setWeak(false); // your call from here on
                set({ quality: q });
              }}>
                {q === 'auto' ? 'Auto' : q === 'low' ? 'Low (faster)' : q === 'high' ? 'High (shadows)' : 'Best'}
              </button>
            ))}
          </div>
        </div>
        {s.quality === 'best' && <p className="muted small set-note">Best is for computers with a strong graphics card: every lamp and fire throws light, with evening haze, a real sky, and camps full of things. If the game gets slow, go back to High.</p>}
        <Toggle
          label="Lighting effects on High (soft corner shadows, glow, colour grading)"
          value={s.effects}
          onChange={(v) => set({ effects: v })}
        />
        <Toggle label="Detailed world on High (buildings, vehicles, people, nature)" value={s.closeUp} onChange={(v) => set({ closeUp: v })} />
        <p className="muted small set-note">The three choices above apply the next time a game starts.</p>
        <Toggle label="Keep it smooth: draw a little less sharply when the game slows down" value={s.steady} onChange={(v) => set({ steady: v })} />
        <h3>Camera</h3>
        <Slider label="Pan speed" value={s.panSpeed} min={0.4} max={2.5} step={0.1} format={times} onChange={(v) => set({ panSpeed: v })} />
        <Slider label="Rotate speed" value={s.rotateSpeed} min={0.4} max={2.5} step={0.1} format={times} onChange={(v) => set({ rotateSpeed: v })} />
        {!touch && <Toggle label="Scroll at screen edges" value={s.edgePan} onChange={(v) => set({ edgePan: v })} />}
        <h3>Direct control</h3>
        <Slider label="Look sensitivity" value={s.lookSensitivity} min={0.3} max={3} step={0.1} format={times} onChange={(v) => set({ lookSensitivity: v })} />
        <Toggle label="Invert vertical look" value={s.invertLook} onChange={(v) => set({ invertLook: v })} />
        <Toggle label="Show what enemies near your special forces can see" value={s.cones} onChange={(v) => set({ cones: v })} />
        {!touch && <Toggle label="Right-click switches aiming on and off (instead of holding it)" value={s.aimToggle} onChange={(v) => set({ aimToggle: v })} />}
        <h3>Help</h3>
        <Toggle label="Show tips while I play" value={s.showHints} onChange={(v) => set({ showHints: v })} />
        <button
          type="button"
          className="linkish"
          disabled={!s.showHints}
          onClick={() => {
            forgetTips();
            setAgain(true);
          }}
        >
          {again ? 'You will see every tip again.' : 'Show the tips I have already seen again'}
        </button>
        <div className="row end">
          <button type="button" className="btn" onClick={() => set({ ...DEFAULT_SETTINGS })}>
            Reset to defaults
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
