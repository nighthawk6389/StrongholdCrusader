import credits from '../audio/credits.json';

const { recordings, music } = credits;
/** Whoever recorded something, once each. */
const RECORDISTS = [...new Set(recordings.list.map((r) => r.by))];
const away = { target: '_blank', rel: 'noreferrer' };

/** Version, credits, privacy, and a way to wipe local progress. */
export function AboutPanel({ onClose }: { onClose: () => void }) {
  const reset = (): void => {
    if (!confirm('Delete your saved game, Commander\'s Trail and mission progress, tutorial progress and settings on this device?')) return;
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith('siege-')) localStorage.removeItem(k);
    } catch {
      /* storage unavailable */
    }
    location.reload();
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal about" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="About">
        <div className="brand">
          <img src="/icon.svg" alt="" className="brand-emblem" width={48} height={48} />
          <div>
            <h2>Garrison Zero</h2>
            <div className="muted small">
              Version {__APP_VERSION__} · build {__BUILD_ID__}
            </div>
          </div>
        </div>
        <p>
          An original single-player castle-siege RTS set in the present day. Build an outpost, wall it in, and hold
          it by day and by night. Every model is generated in code.
        </p>
        <h3>Privacy</h3>
        <p className="small">
          No accounts, no ads, no tracking. Your saved game, settings and progress stay in this browser on this
          device. After the first visit the game also works offline.
        </p>
        <h3>Built with</h3>
        <p className="small muted">three.js, React, zustand and Vite (all MIT licensed).</p>
        <p className="small muted">
          People move by recorded human motion. The data used in this project was obtained from mocap.cs.cmu.edu. The
          database was created with funding from NSF EIA-0196217. Some clips are from the Universal Animation Library
          by Quaternius (CC0).
        </p>
        <h3>Music</h3>
        <p className="small muted">
          {music.list.map((m, k) => (
            <span key={m.file}>
              {k ? (k === music.list.length - 1 ? ' and ' : ', ') : ''}
              <a href={m.url} {...away}>
                {m.title}
              </a>
            </span>
          ))}{' '}
          by {music.by}, released under{' '}
          <a href={music.licenseUrl} {...away}>
            {music.license}
          </a>
          .{' '}
          <a href={music.site} {...away}>
            www.scottbuckley.com.au
          </a>
          . Shortened for the game.
        </p>
        <h3>Sound</h3>
        <p className="small muted">
          Guns, blasts, footsteps, engines and weather are recordings given to the public domain on Freesound by {RECORDISTS.slice(0, -1).join(', ')} and {RECORDISTS.at(-1)}, found through{' '}
          <a href={recordings.collection.url} {...away}>
            {recordings.collection.title}
          </a>{' '}
          by Fonseca and others ({recordings.collection.license}). Cut and mixed for the game.
        </p>
        <div className="row end">
          <button type="button" className="btn danger" onClick={reset}>
            Reset all progress
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
