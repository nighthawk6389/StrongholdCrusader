import { useEffect, useRef, useState } from 'react';

/** Change the number when the film changes: these files are cached for good. */
export const POSTER = '/menu/garrison-1.jpg';
const FILM = '/menu/garrison-1.mp4';

/** People who asked for less motion or less data get the still. */
function wantsFilm(): boolean {
  const net = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !matchMedia('(prefers-reduced-motion: reduce)').matches && !net?.saveData && !/2g/.test(net?.effectiveType ?? '');
}

/**
 * The fort behind the menu: a short loop filmed in the game itself. Running the 3D engine here would mean loading
 * everything twice; the still shows at once and the film takes over when it can play.
 */
export function MenuBackdrop({ dim }: { dim: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [film] = useState(wantsFilm);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.muted = true; // React sets the property late; phones only start a film that is silent from the outset.
    const go = (): void => void v.play().catch(() => undefined);
    go();
    // Battery saver refuses to start it by itself; the first touch is allowed to.
    window.addEventListener('pointerdown', go, { once: true });
    return () => window.removeEventListener('pointerdown', go);
  }, []);
  return (
    <div className={`backdrop ${dim ? 'dim' : ''}`} aria-hidden="true">
      <img src={POSTER} alt="" />
      {film && <video ref={video} className={playing ? 'on' : ''} src={FILM} muted loop playsInline autoPlay preload="auto" disablePictureInPicture tabIndex={-1} onPlaying={() => setPlaying(true)} />}
    </div>
  );
}
