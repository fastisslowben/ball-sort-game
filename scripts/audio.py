"""Recreate the six embedded audio files. Python + numpy, say, ffmpeg."""
import sys
from pathlib import Path
from subprocess import check_output, run
from tempfile import TemporaryDirectory

import numpy as np

OUT = Path(__file__).resolve().parents[1] / 'src/audio'
OUT.mkdir(parents=True, exist_ok=True)
RATE = 48000
RNG = np.random.default_rng(19)


def pcm(path, filters='anull'):
    return np.frombuffer(check_output([
        'ffmpeg', '-v', 'error', '-i', str(path), '-af', filters,
        '-ar', str(RATE), '-ac', '1', '-f', 'f32le', 'pipe:1'
    ]), dtype='<f4')


def encode(name, data, bitrate):
    dest = OUT / (name + '.mp3')
    run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ac', '1',
         '-ar', str(RATE), '-i', 'pipe:0', '-c:a', 'libmp3lame',
         '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0',
         '-b:a', bitrate, '-fflags', '+bitexact', '-flags:a', '+bitexact',
         str(dest)], check=True, input=data.astype('<f4').tobytes())
    samples = pcm(dest)
    peak = abs(samples).max()
    rms = np.sqrt(np.mean(samples**2))
    delta = abs(samples[0] - samples[-1])
    print(name, f'{len(samples) / RATE:.3f}s peak={peak:.4f} rms={rms:.4f} seam={delta:.6f}')
    assert len(data) == len(samples) and .2 < peak < .95 and rms > .02 and delta < .003


def praise():
    # A small increase in register over the five steps, all in the same voice.
    lines = [
        ('01_good', 'Good!', 128, 1.00),
        ('03_amazing', 'Amazing!', 124, 1.02),
        ('04_excellent', 'Excellent!', 135, 1.04),
        ('05_unbelievable', 'Unbelievable!', 151, 1.05),
        ('06_perfect', 'Perfect!', 129, 1.07),
    ]
    with TemporaryDirectory(dir=OUT) as folder:
        for key, words, speed, pitch in lines:
            source = Path(folder) / (key + '.aiff')
            run(['say', '-v', 'Daniel', '-r', str(speed), '-o', str(source), words], check=True)
            speech = pcm(source, f'asetrate={round(22050 * pitch)},aresample={RATE},'
                         'highpass=f=85,lowpass=f=8000,'
                         'equalizer=f=195:t=q:w=1:g=1.4,equalizer=f=3500:t=q:w=1:g=-1')
            start, end = np.where(abs(speech) > .001)[0][[0, -1]]
            speech = speech[max(0, start - 240):end + 480]
            length = round(.922 * RATE) if key == '03_amazing' else len(speech) + 8000
            assert len(speech) < length
            track = np.zeros(length)
            for delay, gain in [(0, 1), (1547, .08), (3329, .05), (5089, .024)]:
                dst = track[delay:delay + len(speech)]
                dst += speech[:len(dst)] * gain
            track[:160] *= np.linspace(0, 1, 160)
            track[-900:] *= np.linspace(1, 0, 900)
            track = np.tanh(track / abs(track).max() * 1.08)
            encode(key, track, '96k')


# Original 6/8 solo, 35 measures of four seconds each. A, A', B, A'', coda.
# Chord voicings in MIDI numbers, melody from low G4 up to E5, 0 = hold.
CHORDS = {
    'G': (43, 50, 59, 62), 'B': (47, 54, 62, 69), 'C': (48, 55, 59, 64),
    'D': (50, 57, 62, 66), 'E': (40, 47, 55, 62), 'A': (45, 52, 60, 64),
    'F': (42, 50, 57, 62), 'H': (47, 55, 62, 67)
}
PHRASES = [
    ('GBCEAHCD', [
        (71, 0, 69, 67, 0, 0), (66, 0, 0, 69, 71, 0),
        (74, 0, 71, 67, 0, 0), (64, 0, 66, 67, 0, 0),
        (72, 0, 71, 69, 0, 67), (71, 0, 0, 0, 0, 69),
        (67, 0, 0, 64, 0, 62), (66, 0, 0, 69, 0, 0)]),
    ('GFECABCD', [
        (71, 0, 69, 67, 0, 0), (74, 0, 0, 69, 71, 0),
        (76, 0, 74, 71, 0, 0), (67, 0, 69, 71, 0, 0),
        (72, 0, 71, 69, 0, 67), (66, 0, 0, 0, 0, 62),
        (64, 0, 0, 67, 0, 69), (74, 0, 0, 0, 0, 0)]),
    ('CEADEFCD', [
        (76, 0, 0, 74, 0, 71), (67, 0, 0, 0, 69, 71),
        (72, 0, 0, 76, 0, 0), (74, 0, 0, 0, 0, 69),
        (71, 0, 0, 67, 69, 0), (66, 0, 0, 0, 0, 62),
        (64, 0, 67, 71, 0, 0), (69, 0, 0, 0, 0, 0)]),
    ('GHCEABCD', [
        (71, 0, 69, 67, 0, 0), (62, 0, 0, 67, 69, 0),
        (71, 0, 67, 64, 0, 0), (62, 0, 0, 64, 0, 0),
        (69, 0, 67, 64, 0, 0), (66, 0, 0, 0, 0, 62),
        (64, 0, 0, 67, 0, 71), (69, 0, 0, 66, 0, 0)]),
    ('GCD', [(67, 0, 0, 0, 0, 62), (64, 0, 67, 69, 0, 0), (66, 0, 0, 0, 0, 0)])
]


def lowpass2(x, cutoff):
    """Causal 2nd-order Butterworth low-pass filter at RATE Hz."""
    n = 1 << (len(x) + 4096 - 1).bit_length()
    f = np.fft.rfftfreq(n, 1 / RATE) / cutoff
    h = 1 / (1 - f**2 + 1j * np.sqrt(2) * f)
    return np.fft.irfft(np.fft.rfft(x, n) * h, n)[:len(x)]


def piano():
    track = np.zeros(RATE * 140)
    tone_cache = {}

    def strike(when, key, velocity, hold):
        # Unison strings slip gently out of phase. Upper modes fade sooner
        # than the main note and sharpen with stiffness of the strings.
        if key not in tone_cache:
            t = np.arange(5 * RATE) / RATE
            freq = 440 * 2**((key - 69) / 12)
            hammer = lowpass2(RNG.normal(size=len(t)), 650)
            hammer /= np.std(hammer) + 1e-12
            wave = .012 * hammer * np.exp(-130 * t)
            for n, gain in enumerate((1, .52, .28, .155, .065, .027, .037, .013), 1):
                omega = 2 * np.pi * n * freq * np.sqrt(1 + .000135 * n**2)
                partial = .61 * np.sin(omega * t) + .39 * np.sin(omega * 1.0014 * t)
                wave += gain * partial * np.exp(-(freq / 740 + .45 + n**1.65 / 6) * t)
            wave *= 1 - np.exp(-410 * t)
            tone_cache[key] = wave * (220 / freq)**.21
        start = round(RATE * (when + RNG.uniform(-.009, .009)))
        note = tone_cache[key]
        t = np.arange(len(note)) / RATE
        note = note * np.exp(-10 * np.maximum(t - hold, 0))
        note *= velocity * RNG.uniform(.92, 1.04)
        available = min(len(note), len(track) - start)
        track[start:start + available] += note[:available]
        track[:len(note)-available] += note[available:]

    bar = 0
    for section, (chords, melodies) in enumerate(PHRASES):
        assert len(chords) == len(melodies)
        for chord, melody in zip(chords, melodies):
            onset = 4 * bar + .061
            dynamics = (.92, .97, 1.03, .93, .81)[section]
            bass = CHORDS[chord]
            for i, idx in enumerate(((0, 1, 2, 3, 2), (0, 1, 3, 2))[bar % 2]):
                if bar == 34 and i > 2:
                    break
                strike(onset + i * 2/3, bass[idx], (.48, .34, .32, .27, .23)[i] * dynamics, 3.9 - i * 2/3)
            for i, key in enumerate(melody):
                if key:
                    length = next((j-i for j in range(i+1, 6) if melody[j]), 6-i)
                    strike(onset + .026 + i * 2/3, key, (.86 if i % 3 == 0 else .71) * dynamics, length * 2/3 + .32)
            bar += 1
    assert bar == 35
    # Circular damped early reflections and a silky 2nd-order low-passed room tail.
    room = np.zeros_like(track)
    t = np.arange(int(1.6 * RATE)) / RATE
    tail = RNG.normal(size=len(t)) * np.exp(-3.8 * t)
    tail = lowpass2(tail, 950)
    tail[:940] = 0
    tail[940:1900] *= np.linspace(0, 1, 960)
    tail[-2400:] *= np.linspace(1, 0, 2400)
    tail *= .025 / (np.linalg.norm(tail) + 1e-12)
    room[:len(t)] = tail
    early = np.zeros(12000)
    for tap, gain in ((1200, .095), (2676, .062), (3911, .042), (5623, .026), (7649, .016)):
        early[tap] = gain
    room[:len(early)] += lowpass2(early, 2200)
    room[0] = 1.0
    track = np.fft.irfft(np.fft.rfft(track) * np.fft.rfft(room))
    track = np.tanh(track * .81 / abs(track).max())
    track[:640] *= np.linspace(0, 1, 640)
    track[-640:] *= np.linspace(1, 0, 640)
    encode('piano', track, '96k')


if __name__ == '__main__':
    targets = set(sys.argv[1:]) or {'praise', 'piano'}
    if 'praise' in targets:
        praise()
    if 'piano' in targets:
        piano()
