"""Cut the game's sound files out of the source recordings.

    python cut.py <folder of source .wav files> [name ...]

Sources are FSD50K clips (mono, 44.1 kHz) named <freesound id>.wav, kept outside the repo; each one used here is CC0 and
is listed in credits.json with its author and address. Every clip below says which recording it comes from, from when to
when, and what was done to it. Files come out peak-normalised, for the encoder's sake; how loud each one should be played
goes into src/audio/clips.json. Needs numpy, scipy and ffmpeg.
"""
import json, subprocess, sys, wave
from pathlib import Path
import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt, resample

SR = 44100
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/audio/rec'
RAW = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('raw')


def raw(i):
    w = wave.open(str(RAW / f'{i}.wav'))
    assert w.getframerate() == SR and w.getnchannels() == 1
    return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float64) / 32768


def hp(x, f, n=2): return sosfilt(butter(n, f, 'hp', fs=SR, output='sos'), x)
def lp(x, f, n=2): return sosfilt(butter(n, f, 'lp', fs=SR, output='sos'), x)
def db(v): return 10 ** (v / 20)


def shelf(x, f, low=0.0, high=0.0):
    """Turn everything below / above `f` up or down (dB)."""
    b = sosfiltfilt(butter(1, f, 'lp', fs=SR, output='sos'), x)
    return b * db(low) + (x - b) * db(high)


def denoise(x, quiet, amount=12):
    """Take the steady background down: `quiet` is a stretch of the source with nothing else in it."""
    N, H = 1024, 256
    w = np.hanning(N)
    def spec(y):
        y = np.pad(y, (N, N))
        return np.fft.rfft(np.lib.stride_tricks.sliding_window_view(y, N)[::H] * w, axis=1)
    noise = np.sqrt((np.abs(spec(quiet)[4:-4]) ** 2).mean(0))
    S = spec(x)
    g = np.clip(1 - (1.6 * noise / (np.abs(S) + 1e-12)) ** 2, db(-amount) ** 2, 1) ** 0.5
    g = np.apply_along_axis(lambda c: np.convolve(c, np.ones(3) / 3, 'same'), 0, g)
    y = np.zeros(len(x) + 3 * N)
    for k, f in enumerate(np.fft.irfft(S * g, axis=1) * w): y[k * H:k * H + N] += f
    return y[N:N + len(x)] / 1.5


def speed(x, r): return x if r == 1 else resample(x, int(len(x) / r))


def fades(x, a, b):
    x = x.copy()
    n, m = int(a * SR), int(b * SR)
    if n: x[:n] *= np.linspace(0, 1, n)
    if m: x[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    return x


def thump(sec, f0, f1, decay, n):
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / (decay * 0.55))
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / decay) * np.minimum(1, t / 0.0015) * (t < sec)


def loudness(x, win=0.1):
    """Loudest tenth of a second, weighted the way ears hear it (BS.1770)."""
    y = sosfilt([[1.5309, -2.6510, 1.1691, 1, -1.6637, 0.7126], [1, -2, 1, 1, -1.9891, 0.9892]], x)
    n = int(win * SR)
    p = np.convolve(np.pad(y ** 2, (0, n)), np.ones(n) / n, 'valid')
    return 10 * np.log10(p.max() + 1e-12)


def onset(a, at):
    """The exact instant a bang near `at` begins."""
    k = max(0, int((at - 0.03) * SR))
    x = np.abs(a[k:int((at + 0.05) * SR)])
    return (k + int(np.argmax(x > 0.12 * x.max()))) / SR


def piece(src, at, sec, *, snap=False, r=1, high=None, low=None, eq=None, quiet=None, amount=12, fin=0.0, fout=0.05, gain=0.0):
    """One stretch of one recording. `at` is the instant it starts; a touch before it is kept so nothing is clipped off."""
    a = raw(src)
    if snap: at = onset(a, at)
    assert (at + sec) * SR <= len(a) + 1 and (not quiet or quiet[1] * SR <= len(a)), f'{src}: only {len(a) / SR:.2f} s long'
    x = a[max(0, int((at - 0.002) * SR)):int((at + sec) * SR)]
    if quiet: x = denoise(x, a[int(quiet[0] * SR):int(quiet[1] * SR)], amount)
    if high: x = hp(x, high)
    if low: x = lp(x, low)
    if eq: x = shelf(x, *eq)
    x = fades(speed(x, r), fin, fout / r)
    return x / (np.abs(x).max() + 1e-9) * db(gain)


def stack(*parts):
    """Several pieces laid over each other: (seconds from the start, sound)."""
    n = max(int(t * SR) + len(x) for t, x in parts)
    y = np.zeros(n)
    for t, x in parts: y[int(t * SR):int(t * SR) + len(x)] += x
    return y


def shot(src, at, sec, *, bass, sweep, decay, drive=1.6, **k):
    """A gunshot. Small recorders lose the bottom of a gunshot, so a low thump goes back in underneath, `bass` dB against the crack."""
    k.setdefault('high', 85)
    k.setdefault('snap', True)
    k.setdefault('eq', (2200, 0, 6))
    x = piece(src, at, sec, **k)
    y = x + db(bass) * thump(sec, *sweep, decay, len(x))
    return np.tanh(y * drive) / np.tanh(drive)


def fifty(at, sec, **k):
    """A .50 calibre round; that recording is dull on top, so the crack of a rifle goes over it."""
    return stack((0, shot(239138, at, sec, snap=False, **k)), (0, piece(182790, 2.873, 0.5, snap=True, high=900, eq=(2200, 0, 6), gain=-5, fout=0.4)))


def loop(src, a, b, cross, **k):
    """A stretch that goes round without a seam. A quarter of a second more than one round is kept at either end."""
    x = piece(src, a, b - a, fin=0, fout=0, **k)
    m = int(cross * SR)
    L = len(x) - m
    y = x[:L].copy()
    f = np.linspace(0, np.pi / 2, m)
    y[:m] = x[:m] * np.sin(f) + x[L:] * np.cos(f)
    e = int(0.25 * SR)
    return np.concatenate([y[-e:], y, y[:e]]), L / SR


# --------------------------------------------------------------------------------------------------------------- clips
# name: (loudness to play it at, [takes]). Loudness: LUFS-like, of the loudest tenth of a second.

BOOM = dict(sweep=(78, 32), decay=0.2, high=35, snap=False)
CLIPS = {
    # An M16 on a range, each round with the bolt behind it.
    'rifle': (-8, lambda: [
        shot(187677, 5.083, 0.62, bass=-7, sweep=(165, 62), decay=0.045, fout=0.4),
        shot(187677, 3.229, 0.62, bass=-7, sweep=(172, 60), decay=0.045, fout=0.4),
        shot(187677, 1.747, 0.62, bass=-7, sweep=(160, 64), decay=0.045, fout=0.4)]),
    'carbine': (-8.5, lambda: [
        shot(427598, 0.034, 0.5, bass=-9, sweep=(190, 78), decay=0.036, fout=0.35),
        shot(187677, 3.229, 0.5, r=1.16, bass=-9, sweep=(195, 76), decay=0.036, fout=0.35),
        shot(187677, 5.083, 0.5, r=1.13, bass=-9, sweep=(185, 80), decay=0.036, fout=0.35)]),
    'mg': (-6.5, lambda: [
        shot(182790, 2.151, 0.6, r=1.04, bass=-6, sweep=(140, 54), decay=0.055, fout=0.4),
        shot(431831, 1.262, 0.8, r=1.12, bass=-6, sweep=(145, 52), decay=0.055, fout=0.5),
        shot(182790, 2.873, 0.6, r=1.08, bass=-6, sweep=(136, 55), decay=0.055, fout=0.4)]),
    # The last round of a burst, with its echo.
    'heavyMg': (-5, lambda: [
        fifty(1.738, 0.75, bass=-5, sweep=(118, 43), decay=0.075, eq=(700, 0, 13), fout=0.5),
        fifty(0.457, 0.55, bass=-5, sweep=(114, 44), decay=0.075, eq=(700, 0, 13), fout=0.4),
        fifty(3.235, 0.45, bass=-5, sweep=(121, 42), decay=0.075, eq=(700, 0, 13), fout=0.35)]),
    'bolt': (-4.5, lambda: [
        shot(431831, 1.262, 1.5, r=0.92, bass=-5, sweep=(150, 46), decay=0.1, fout=1.0),
        shot(182790, 3.838, 1.5, r=0.88, bass=-5, sweep=(146, 45), decay=0.1, fout=1.0)]),
    'shotgun': (-5, lambda: [
        shot(164646, 0.082, 0.75, r=0.92, bass=-11, sweep=(125, 45), decay=0.095, drive=2.4, fout=0.4),
        shot(159706, 0.213, 1.0, high=130, bass=-6, sweep=(122, 44), decay=0.095, fout=0.7)]),
    'suppressed': (-20, lambda: [
        stack((0, shot(431837, 0.083, 0.45, snap=False, high=260, quiet=(0.0, 0.07), bass=-10, sweep=(150, 72), decay=0.028, fout=0.3)), (0.026, piece(94122, 0.125, 0.1, r=0.9, gain=-9)), (0.058, piece(67605, 0.116, 0.05, gain=-10, fout=0.02))),
        stack((0, shot(431837, 0.083, 0.45, snap=False, r=1.07, high=280, quiet=(0.0, 0.07), bass=-10, sweep=(156, 70), decay=0.028, fout=0.3)), (0.024, piece(94122, 0.125, 0.1, gain=-10)), (0.054, piece(67605, 0.116, 0.05, r=1.1, gain=-9, fout=0.02)))]),
    'rocket': (-5, lambda: [shot(162361, 0.0, 1.15, snap=False, bass=-8, sweep=(105, 36), decay=0.2, fout=0.7)]),
    'cannon': (-3, lambda: [
        shot(187767, 0.155, 2.8, r=0.94, bass=-8, sweep=(92, 30), decay=0.2, drive=2.2, fout=1.6),
        shot(187767, 6.395, 1.1, r=0.9, bass=-8, sweep=(90, 30), decay=0.2, drive=2.2, fout=0.8)]),
    # From a long way off.
    'smallFar': (-11, lambda: [
        piece(431825, 0.52, 0.92, snap=True, r=1.08, high=70, low=2600, fout=0.6),
        piece(431822, 0.318, 0.7, snap=True, high=70, low=2400, fout=0.5),
        piece(431827, 0.241, 1.5, snap=True, high=70, low=3200, fout=1.0)]),
    'bigFar': (-6, lambda: [
        shot(184275, 6.048, 2.4, bass=-9, sweep=(80, 34), decay=0.2, high=40, low=2000, eq=None, drive=1.2, fout=1.6),
        shot(184275, 9.024, 2.4, bass=-9, sweep=(84, 34), decay=0.2, high=40, low=1800, eq=None, drive=1.2, fout=1.6)]),

    'explosion': (-5, lambda: [
        shot(182431, 0.0, 1.1, bass=-9, drive=2.6, eq=(500, 0, 7), fout=0.6, **BOOM),
        shot(182429, 0.0, 1.7, bass=-10, drive=2.4, eq=(500, 0, 9), fout=0.8, **BOOM),
        shot(109735, 0.125, 2.6, bass=-9, drive=2.6, eq=(500, 0, 9), fout=1.6, **BOOM)]),
    'bigExplosion': (-3, lambda: [
        stack((0, shot(182797, 0.58, 4.2, r=0.95, bass=-5, sweep=(62, 25), decay=0.35, high=30, drive=2.6, eq=(500, 0, 6), fout=3.2)), (0.015, piece(182429, 0.0, 1.7, r=0.8, eq=(500, 0, 7), fout=1.0, gain=-4)))]),
    'mortar': (-15, lambda: [
        shot(162263, 2.808, 1.0, bass=-5, sweep=(170, 70), decay=0.07, low=7000, fout=0.7),
        shot(162263, 8.395, 0.55, bass=-5, sweep=(164, 72), decay=0.07, low=7000, fout=0.4),
        shot(162263, 9.24, 0.95, bass=-5, sweep=(175, 68), decay=0.07, low=7000, fout=0.7)]),
    'crumble': (-17, lambda: [
        shot(109735, 0.125, 3.6, snap=False, r=0.82, bass=-10, sweep=(70, 34), decay=0.2, high=60, drive=3.5, eq=(500, 0, 9), fout=2.4)]),
    'glass': (-22, lambda: [piece(389804, 0.308, 0.6, fout=0.3), piece(173608, 0.005, 1.5, r=1.08, high=300, fout=1.0)]),

    # Boots.
    'stepSand': (-34, lambda: [piece(278931, t - 0.012, 0.27, high=70, fin=0.006, fout=0.14) for t in (4.001, 4.804, 7.179, 10.736, 13.524, 15.086)]),
    'stepHard': (-34, lambda: [piece(273116, t - 0.008, 0.27, high=60, fin=0.004, fout=0.14) for t in (1.397, 7.428, 9.813, 10.197, 13.739, 14.138)]),
    'thud': (-27, lambda: [piece(346692, 0.47, 0.5, fout=0.3), piece(346694, 0.45, 0.6, fout=0.3), piece(187136, 0.36, 0.6, low=3200, fout=0.2)]),

    # Handling a gun.
    'magOut': (-30, lambda: [piece(67605, 0.0, 0.2, fout=0.04)]),
    'magIn': (-28, lambda: [stack((0, piece(67605, 0.055, 0.14, r=0.88, gain=-5, fout=0.04)), (0.09, piece(94122, 0.125, 0.12, r=0.8, fout=0.05)))]),
    'pump': (-26, lambda: [piece(159710, 1.2, 0.62, high=500, fin=0.03, fout=0.1)]),
    'rack': (-28, lambda: [stack((0, piece(159710, 1.265, 0.13, r=1.2, high=700, fin=0.004, fout=0.05)), (0.13, piece(159710, 1.665, 0.12, r=1.2, high=700, fin=0.004, fout=0.06)))]),
    'dry': (-34, lambda: [piece(249931, 0.713, 0.09, high=900, fout=0.05)]),
    'casing': (-38, lambda: [piece(337233, 0.0, 0.85, high=700, fout=0.4), piece(337233, 3.225, 0.95, high=700, fout=0.4), piece(337233, 5.145, 0.95, high=700, fout=0.4)]),

    # People and work.
    'lighter': (-30, lambda: [piece(430523, 0.33, 1.1, high=200, fout=0.6)]),
    'snore': (-32, lambda: [piece(432996, 0.3, 3.7, high=70, low=5000, fin=0.05, fout=0.6)]),
    'build': (-24, lambda: [stack((0, piece(420105, 0.285, 0.4, gain=-4, fout=0.2)), (0.23, piece(420105, 0.785, 0.5, fout=0.3)))]),
    'starter': (-20, lambda: [piece(340680, 0.22, 1.65, high=45, fout=0.9)]),
    'dog': (-36, lambda: [piece(54545, 0.85, 2.5, high=350, low=3500, quiet=(3.55, 4.6), fin=0.05, fout=0.5), piece(54545, 6.35, 2.3, high=350, low=3500, quiet=(3.55, 4.6), fin=0.05, fout=0.5)]),
}
# Sounds that go on: name: (loudness, how to make it).
LOOPS = {
    'wind': (-26, lambda: loop(344887, 0.4, 19.4, 3.0, high=60)),
    'crickets': (-40, lambda: loop(129678, 0.3, 15.3, 2.0, high=1800)),
    'tank': (-20, lambda: loop(187676, 0.1, 5.6, 0.8, high=35)),
    'truck': (-24, lambda: loop(370189, 0.2, 6.0, 0.8, high=45)),
    'heavy': (-21, lambda: loop(340693, 0.1, 4.9, 0.8, high=40)),
    'generator': (-30, lambda: loop(367175, 1.0, 6.0, 0.8, high=70, low=3500)),
    'fire': (-24, lambda: loop(387924, 4.0, 12.0, 1.2, high=50, eq=(900, -4, 4))),
}
BITRATE = {'wind': 48, 'crickets': 56, 'tank': 56, 'truck': 48, 'heavy': 56, 'generator': 40, 'fire': 48}


def save(name, x, kbps):
    """Peak at -1 dB; returns the gain that undoes that and plays it at its own level."""
    x = x / np.abs(x).max() * 0.89
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
    q = ['-b:a', f'{kbps}k'] if kbps else ['-q:a', '4']
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', *q, '-map_metadata', '-1', '-id3v2_version', '0', str(OUT / f'{name}.mp3')], input=pcm, check=True)
    return x


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[2:])
    table = ROOT / 'src/audio/clips.json'
    made = json.loads(table.read_text()) if table.exists() else {}
    for name, (want, make) in CLIPS.items():
        if only and name not in only: continue
        takes = [save(f'{name}{k + 1}', x, 0) for k, x in enumerate(make())]
        made[name] = {'gain': [round(db(want - loudness(x)), 3) for x in takes]}
    for name, (want, make) in LOOPS.items():
        if only and name not in only: continue
        x, L = make()
        x = save(name, x, BITRATE[name])
        made[name] = {'gain': [round(db(want - loudness(x, 0.4)), 3)], 'loop': round(L, 5)}
    order = [*CLIPS, *LOOPS]
    table.write_text(json.dumps({k: made[k] for k in order if k in made}, indent=1) + '\n')
    size = sum(f.stat().st_size for f in OUT.glob('*.mp3'))
    print(f'{len(list(OUT.glob("*.mp3")))} files, {size / 1024:.0f} KB')


if __name__ == '__main__':
    main()
