"""Shorten the music and pack it small.

    python music.py <folder of the original .mp3 files> [name ...]

The originals are Scott Buckley's (see src/audio/credits.json); they stay outside the repo. Each piece is a stretch of one
of them, faded in and out, brought to a common loudness and encoded for a game that streams it in the background.
"""
import json, re, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/audio/music'
SRC = Path(sys.argv[1])
# name: (original, from, to, fade in, fade out, loudness)
PIECES = {
    'menu': ('chronicle', 66, 236, 2.5, 6, -20),
    'day': ('beyond-these-walls', 9, 227, 3, 7, -22),
    'night': ('shadows-and-dust', 19, 194, 3, 9, -22),
    'sneak': ('intervention', 5, 158, 2.5, 8, -22),
    'battle1': ('goliath', 46.6, 207, 0.05, 4, -18),
    'battle2': ('juggernaut', 30, 172, 0.4, 4, -18),
}


# Orchestral pieces go from a whisper to a roar; under a game only half of that is any use.
EVEN = 'acompressor=threshold=-36dB:ratio=2:attack=250:release=2500:knee=8dB,'


def loudness(f, a, b, even):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-ss', str(a), '-to', str(b), '-i', str(f), '-af', even + 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', r)[-1])


OUT.mkdir(parents=True, exist_ok=True)
for name, (src, a, b, i, o, want) in PIECES.items():
    if len(sys.argv) > 2 and name not in sys.argv[2:]: continue
    f = SRC / f'{src}.mp3'
    even = '' if name.startswith('battle') else EVEN
    g = want - loudness(f, a, b, even)
    fx = f'{even}volume={g:.2f}dB,alimiter=limit=0.9:level=0,afade=t=in:d={i},afade=t=out:st={b - a - o}:d={o}'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(a), '-to', str(b), '-i', str(f), '-af', fx, '-map', '0:a', '-c:a', 'libmp3lame', '-b:a', '80k', '-compression_level', '0', '-ar', '44100', '-map_metadata', '-1', '-id3v2_version', '0', str(OUT / f'{name}.mp3')], check=True)
    print(name, f'{b - a:.0f} s', f'{(OUT / f"{name}.mp3").stat().st_size / 1e6:.2f} MB', f'{g:+.1f} dB', flush=True)
