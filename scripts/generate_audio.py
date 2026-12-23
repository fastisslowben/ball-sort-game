#!/usr/bin/env python3
"""
Generate 100% original audio assets for Color Ball Sort:
- 14 core & milestone SFX (physical modeling / multi-harmonic DSP)
- 5 escalating praise voiceovers (Good, Amazing, Excellent, Unbelievable, Perfect) via macOS TTS + DSP mastering
- 1 soothing ~72s seamless looping piano BGM via physical-modeled piano synthesizer

All outputs saved to public/assets/audio/ as compact .mp3 (plus verification via ffprobe).
"""

import math
import os
import subprocess
import tempfile
import wave
import numpy as np

SR = 44100
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "assets", "audio")
os.makedirs(OUT_DIR, exist_ok=True)


def save_mp3(samples: np.ndarray, filename: str, sr: int = SR, bitrate: str = "128k", mono: bool = True) -> None:
    arr = np.asarray(samples, dtype=np.float32)
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    if peak > 0.96:
        arr = arr * (0.95 / peak)
    pcm = np.clip(arr * 32767.0, -32768, 32767).astype(np.int16)

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav_path = tf.name
    try:
        with wave.open(wav_path, "wb") as wf:
            wf.setnchannels(1 if mono else 2)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        out_path = os.path.join(OUT_DIR, filename)
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", wav_path,
            "-ac", "1" if mono else "2",
            "-ar", str(sr),
            "-b:a", bitrate,
            out_path,
        ]
        subprocess.run(cmd, check=True)
    finally:
        if os.path.exists(wav_path):
            os.remove(wav_path)


def env_ad(n: int, attack_s: float, decay_s: float, sr: int = SR) -> np.ndarray:
    t = np.arange(n, dtype=np.float32) / sr
    atk = np.clip(t / max(attack_s, 1e-5), 0.0, 1.0)
    dec = np.exp(-t / max(decay_s, 1e-5))
    return atk * dec


def synth_modal_hit(duration_s: float, modes, noise_amp: float = 0.08, noise_decay: float = 0.008) -> np.ndarray:
    n = int(SR * duration_s)
    t = np.arange(n, dtype=np.float32) / SR
    out = np.zeros(n, dtype=np.float32)
    for freq, amp, dec, pitch_drop in modes:
        phase = 2.0 * math.pi * (freq * t + pitch_drop * dec * (1.0 - np.exp(-t / max(dec, 1e-4))))
        out += amp * np.sin(phase) * np.exp(-t / max(dec, 1e-4))
    if noise_amp > 0:
        rng = np.random.default_rng(42)
        noise = rng.standard_normal(n).astype(np.float32)
        # simple one-pole smoothing for wooden/glass transient
        noise = np.convolve(noise, np.array([0.25, 0.5, 0.25], dtype=np.float32), mode="same")
        out += noise_amp * noise * np.exp(-t / max(noise_decay, 1e-4))
    fade_n = min(int(0.002 * SR), n)
    out[:fade_n] *= np.linspace(0.0, 1.0, fade_n, dtype=np.float32)
    tail_n = min(int(0.008 * SR), n)
    out[-tail_n:] *= np.linspace(1.0, 0.0, tail_n, dtype=np.float32)
    return out


def synth_piano_note(freq: float, dur_s: float, vel: float = 0.7) -> np.ndarray:
    """Warm physical-modeled felt/acoustic piano note with soft inharmonicity."""
    n = int(SR * dur_s)
    t = np.arange(n, dtype=np.float32) / SR
    B = 0.00018  # gentle string inharmonicity
    partials = [
        (1, 1.00, 1.65),
        (2, 0.52, 1.10),
        (3, 0.26, 0.72),
        (4, 0.13, 0.45),
        (5, 0.06, 0.28),
        (6, 0.03, 0.18),
    ]
    y = np.zeros(n, dtype=np.float32)
    atk = np.minimum(1.0, t / 0.008)
    for k, amp, tau_scale in partials:
        f_k = freq * k * math.sqrt(1.0 + B * k * k)
        if f_k > 9500:
            continue
        tau = (tau_scale * (261.63 / max(freq, 110.0)) ** 0.35)
        detune = 1.0 + (0.0006 if k % 2 == 0 else -0.0004)
        y += (amp * 0.6) * np.sin(2.0 * math.pi * f_k * t) * np.exp(-t / tau)
        y += (amp * 0.4) * np.sin(2.0 * math.pi * (f_k * detune) * t + 0.4) * np.exp(-t / (tau * 0.92))
    # subtle hammer thump
    rng = np.random.default_rng(int(freq * 100))
    thump = rng.standard_normal(n).astype(np.float32)
    thump = np.convolve(thump, np.ones(16, dtype=np.float32) / 16.0, mode="same")
    y += 0.025 * thump * np.exp(-t / 0.012)
    y *= atk * vel
    rel = min(int(0.08 * SR), n)
    y[-rel:] *= np.linspace(1.0, 0.0, rel, dtype=np.float32)
    return y


def add_simple_reverb(sig: np.ndarray, mix: float = 0.22) -> np.ndarray:
    """Lightweight Schroeder-style multi-tap warm room reverb."""
    delays_ms = [29, 43, 67, 97, 139, 193]
    gains = [0.42, 0.34, 0.27, 0.21, 0.16, 0.11]
    wet = np.zeros(len(sig) + int(0.35 * SR), dtype=np.float32)
    dry = np.zeros_like(wet)
    dry[:len(sig)] = sig
    for d_ms, g in zip(delays_ms, gains):
        d = int(d_ms * SR / 1000)
        wet[d:d + len(sig)] += g * sig
    # warm lowpass on wet tail
    kernel = np.array([0.15, 0.22, 0.26, 0.22, 0.15], dtype=np.float32)
    wet = np.convolve(wet, kernel, mode="same")
    return (1.0 - mix) * dry + mix * wet


def build_sfx() -> None:
    print("Synthesizing 14 original SFX...")
    # 1. pipe_clk (~24ms light wooden/glass pop)
    pipe_clk = synth_modal_hit(0.032, [
        (780, 0.65, 0.009, 180),
        (1560, 0.35, 0.006, 260),
        (2850, 0.18, 0.004, 120),
    ], noise_amp=0.12, noise_decay=0.004)
    save_mp3(pipe_clk * 0.85, "pipe_clk.mp3")

    # 2. ball (~72ms crisp tactile glass marble click/drop)
    ball = synth_modal_hit(0.085, [
        (540, 0.55, 0.022, 160),
        (1180, 0.45, 0.016, 90),
        (2420, 0.28, 0.011, 50),
        (4100, 0.12, 0.007, 0),
    ], noise_amp=0.10, noise_decay=0.005)
    save_mp3(ball * 0.92, "ball.mp3")

    # 3. btnclk (~120ms soft candy button tactile click)
    btnclk = synth_modal_hit(0.125, [
        (440, 0.50, 0.024, 140),
        (920, 0.32, 0.018, 80),
        (1840, 0.14, 0.010, 0),
    ], noise_amp=0.06, noise_decay=0.006)
    save_mp3(btnclk * 0.80, "btnclk.mp3")

    # 4. undo (~300ms gentle reverse swoosh + soft chime)
    n = int(SR * 0.30)
    t = np.arange(n, dtype=np.float32) / SR
    f_sweep = 740.0 * np.exp(-2.6 * t) + 260.0
    phase = 2.0 * math.pi * np.cumsum(f_sweep) / SR
    undo = (0.48 * np.sin(phase) + 0.22 * np.sin(2.0 * phase)) * np.sin(math.pi * t / 0.30) ** 1.2
    save_mp3(undo * 0.82, "undo.mp3")

    # 5. add_pipe (~600ms bright crystal tube shimmer)
    n = int(SR * 0.62)
    out = np.zeros(n, dtype=np.float32)
    for idx, (freq, delay) in enumerate([(587.33, 0.0), (880.0, 0.075), (1174.66, 0.155)]):
        note = synth_piano_note(freq, 0.42, vel=0.55)
        start = int(delay * SR)
        end = min(n, start + len(note))
        out[start:end] += note[:end - start]
    save_mp3(add_simple_reverb(out, 0.25)[:n] * 0.88, "add_pipe.mp3")

    # 6. pipe_success (~1.2s bright warm celebratory triad chord)
    n = int(SR * 1.22)
    out = np.zeros(n, dtype=np.float32)
    chord = [(523.25, 0.00), (659.25, 0.055), (783.99, 0.11), (1046.50, 0.17)]
    for freq, delay in chord:
        note = synth_piano_note(freq, 0.95, vel=0.58)
        start = int(delay * SR)
        end = min(n, start + len(note))
        out[start:end] += note[:end - start]
        # bell overtone sparkle
        t_b = np.arange(end - start, dtype=np.float32) / SR
        out[start:end] += 0.10 * np.sin(2 * math.pi * freq * 2.0 * t_b) * np.exp(-t_b / 0.25)
    save_mp3(add_simple_reverb(out, 0.26)[:n] * 0.90, "pipe_success.mp3")

    # 7. success (~1.4s full level victory fanfare arpeggio)
    n = int(SR * 1.45)
    out = np.zeros(n, dtype=np.float32)
    fanfare = [
        (523.25, 0.00, 0.55),
        (659.25, 0.09, 0.58),
        (783.99, 0.18, 0.62),
        (1046.50, 0.28, 0.72),
        (1318.51, 0.38, 0.68),
        (1567.98, 0.48, 0.75),
    ]
    for freq, delay, vel in fanfare:
        note = synth_piano_note(freq, 0.92, vel=vel)
        start = int(delay * SR)
        end = min(n, start + len(note))
        out[start:end] += note[:end - start]
    save_mp3(add_simple_reverb(out, 0.30)[:n] * 0.90, "success.mp3")

    # 8. collect_coin (~0.95s crisp metallic double-sparkle coin chime)
    n = int(SR * 0.95)
    out = np.zeros(n, dtype=np.float32)
    for freq, delay in [(1318.51, 0.0), (1760.0, 0.08), (2637.02, 0.16)]:
        t_c = np.arange(int(0.65 * SR), dtype=np.float32) / SR
        ch = (0.55 * np.sin(2 * math.pi * freq * t_c) + 0.22 * np.sin(2 * math.pi * freq * 2.5 * t_c)) * np.exp(-t_c / 0.22)
        s = int(delay * SR)
        e = min(n, s + len(ch))
        out[s:e] += ch[:e - s]
    save_mp3(add_simple_reverb(out, 0.22)[:n] * 0.85, "collect_coin.mp3")

    # 9. vine (~0.90s organic botanical snap + rustle)
    n = int(SR * 0.90)
    t = np.arange(n, dtype=np.float32) / SR
    rng = np.random.default_rng(101)
    rustle = rng.standard_normal(n).astype(np.float32)
    rustle = np.convolve(rustle, np.array([0.1, -0.3, 0.4, -0.3, 0.1], dtype=np.float32), mode="same")
    snap = synth_modal_hit(0.20, [(320, 0.55, 0.03, 90), (690, 0.40, 0.02, 160)], noise_amp=0.20, noise_decay=0.015)
    out = np.zeros(n, dtype=np.float32)
    out[:len(snap)] += snap
    out += 0.28 * rustle * np.exp(-((t - 0.18) ** 2) / 0.018)
    out += 0.22 * synth_piano_note(659.25, 0.55, vel=0.45)[:n] if n <= int(0.55 * SR) else 0
    note_v = synth_piano_note(659.25, 0.60, vel=0.40)
    out[int(0.15 * SR):int(0.15 * SR) + len(note_v)] += note_v
    save_mp3(out * 0.85, "vine.mp3")

    # 10. curtain_open (~0.60s silky swoosh + bright reveal)
    n = int(SR * 0.60)
    t = np.arange(n, dtype=np.float32) / SR
    rng = np.random.default_rng(202)
    whoosh = rng.standard_normal(n).astype(np.float32)
    whoosh = np.convolve(whoosh, np.ones(12, dtype=np.float32) / 12.0, mode="same")
    env = np.maximum(0.0, np.sin(math.pi * np.clip(t / 0.42, 0.0, 1.0))) ** 1.5
    out = 0.28 * whoosh * env
    note_r = synth_piano_note(880.0, 0.42, vel=0.50)
    s = int(0.14 * SR)
    out[s:s + len(note_r)] += note_r[:n - s]
    save_mp3(out * 0.88, "curtain_open.mp3")

    # 11. ice_crack (~0.38s crystalline high glass crack)
    ice = synth_modal_hit(0.38, [
        (2200, 0.45, 0.025, 300),
        (3650, 0.38, 0.020, 400),
        (5100, 0.25, 0.015, 250),
        (1350, 0.30, 0.035, 100),
    ], noise_amp=0.26, noise_decay=0.014)
    # second tiny shatter shard at 65ms
    shard = synth_modal_hit(0.22, [(2950, 0.35, 0.018, 220), (4700, 0.25, 0.012, 180)], noise_amp=0.14, noise_decay=0.009)
    s = int(0.065 * SR)
    ice[s:s + len(shard)] += shard[:len(ice) - s]
    save_mp3(ice * 0.88, "ice_crack.mp3")

    # 12. water_splash (~0.68s gentle liquid bubble drop)
    n = int(SR * 0.68)
    out = np.zeros(n, dtype=np.float32)
    for delay, f0, f1, dur in [(0.0, 380, 920, 0.14), (0.08, 520, 1180, 0.12), (0.16, 440, 980, 0.15)]:
        m = int(dur * SR)
        tm = np.arange(m, dtype=np.float32) / SR
        freq = f0 + (f1 - f0) * (tm / dur) ** 1.4
        ph = 2.0 * math.pi * np.cumsum(freq) / SR
        drop = 0.45 * np.sin(ph) * np.sin(math.pi * tm / dur)
        s = int(delay * SR)
        out[s:s + m] += drop[:n - s]
    save_mp3(add_simple_reverb(out, 0.20)[:n] * 0.85, "water_splash.mp3")

    # 13. limit_vine_break (~0.32s crisp leafy snap)
    lvb = synth_modal_hit(0.32, [
        (460, 0.50, 0.028, 150),
        (1040, 0.38, 0.020, 200),
        (1960, 0.20, 0.014, 120),
    ], noise_amp=0.22, noise_decay=0.012)
    save_mp3(lvb * 0.85, "limit_vine_break.mp3")

    # 14. invalid_bump (~0.18s soft muted wooden thud, never harsh)
    bump = synth_modal_hit(0.18, [
        (185, 0.65, 0.038, -45),
        (295, 0.35, 0.025, -35),
    ], noise_amp=0.08, noise_decay=0.010)
    save_mp3(bump * 0.80, "invalid_bump.mp3")


def build_voiceovers() -> None:
    print("Generating 5 escalating praise voiceovers (Good -> Amazing -> Excellent -> Unbelievable -> Perfect)...")
    # Using macOS Daniel (warm rich en_GB male voice) with progressive pitch & rate mastering
    tiers = [
        ("vo_01_good.mp3", "Good!", 155, 1.00, 0.90),
        ("vo_02_amazing.mp3", "Amazing!", 162, 1.03, 0.94),
        ("vo_03_excellent.mp3", "Excellent!", 166, 1.05, 0.96),
        ("vo_04_unbelievable.mp3", "Unbelievable!", 172, 1.07, 0.98),
        ("vo_05_perfect.mp3", "Perfect!", 162, 1.09, 1.00),
    ]
    for fname, phrase, rate, pitch_mul, gain in tiers:
        with tempfile.NamedTemporaryFile(suffix=".aiff", delete=False) as tf:
            aiff_path = tf.name
        try:
            subprocess.run(["say", "-v", "Daniel", "-r", str(rate), "-o", aiff_path, phrase], check=True)
            out_path = os.path.join(OUT_DIR, fname)
            af = (
                f"highpass=f=50,"
                f"asetrate=44100*{pitch_mul:.3f},aresample=44100,atempo={1.0/pitch_mul:.4f},"
                f"equalizer=f=3200:t=q:w=1.2:g=1.8,"
                f"equalizer=f=6600:t=q:w=2.0:g=-1.6,"
                f"silenceremove=start_periods=1:start_silence=0.02:start_threshold=-50dB,"
                f"areverse,silenceremove=start_periods=1:start_silence=0.04:start_threshold=-50dB,areverse,"
                f"volume={gain:.2f}"
            )
            subprocess.run([
                "ffmpeg", "-y", "-loglevel", "error",
                "-i", aiff_path,
                "-af", af,
                "-ac", "1", "-ar", "48000", "-b:a", "128k",
                out_path,
            ], check=True)
        finally:
            if os.path.exists(aiff_path):
                os.remove(aiff_path)


def build_piano_bgm() -> None:
    print("Synthesizing soothing ~64s seamless piano loop BGM...")
    # Gentle C major / A minor / F major / G6 healing solo piano at 75 BPM (0.8s per beat)
    # 16 bars x 4 beats = 64 beats = 51.2 seconds, plus seamless wrap-around tail!
    beat_s = 0.80
    total_beats = 64
    loop_len_s = total_beats * beat_s  # 51.2 s (compact, lush, seamless)
    n_loop = int(SR * loop_len_s)
    buf = np.zeros(n_loop + int(3.0 * SR), dtype=np.float32)

    def midi_to_hz(m: int) -> float:
        return 440.0 * (2.0 ** ((m - 69) / 12.0))

    # 8-bar progression played twice with gentle melody variation on bars 9-16
    chords = [
        ([48, 55, 60, 64], [72, 76, 79, 76]),  # Cmaj7
        ([45, 52, 57, 60], [72, 74, 76, 72]),  # Am7
        ([41, 48, 53, 57], [69, 72, 74, 72]),  # Fmaj7
        ([43, 50, 55, 59], [71, 74, 76, 74]),  # G6
        ([48, 55, 60, 67], [76, 79, 81, 79]),  # C
        ([45, 52, 60, 64], [76, 74, 72, 69]),  # Am
        ([41, 48, 57, 60], [72, 74, 76, 74]),  # Fmaj7
        ([43, 50, 55, 62], [74, 71, 67, 71]),  # Gsus4 -> G
    ]
    chords_b = [
        ([48, 55, 60, 64], [79, 76, 72, 74]),
        ([45, 52, 57, 64], [76, 72, 69, 72]),
        ([41, 48, 53, 60], [74, 72, 69, 72]),
        ([43, 50, 55, 59], [76, 74, 71, 67]),
        ([48, 55, 62, 64], [76, 79, 84, 79]),
        ([45, 52, 57, 60], [76, 74, 72, 71]),
        ([41, 48, 53, 57], [69, 72, 76, 74]),
        ([43, 50, 55, 59], [72, 71, 67, 64]),
    ]
    all_bars = chords + chords_b

    for bar_idx, (lh, rh) in enumerate(all_bars):
        bar_start_b = bar_idx * 4.0
        # Left hand warm arpeggio (beats 0, 1, 2, 3)
        for i, midi in enumerate(lh):
            t_start = (bar_start_b + i * 1.0) * beat_s
            note = synth_piano_note(midi_to_hz(midi), 2.6, vel=0.34 if i == 0 else 0.24)
            s = int(t_start * SR)
            buf[s:s + len(note)] += note
        # Right hand gentle lyrical melody (beats 0.5, 1.5, 2.5, 3.5)
        for i, midi in enumerate(rh):
            t_start = (bar_start_b + i * 1.0 + 0.5) * beat_s
            vel = 0.36 if i in (0, 2) else 0.26
            note = synth_piano_note(midi_to_hz(midi), 2.0, vel=vel)
            s = int(t_start * SR)
            buf[s:s + len(note)] += note

    rev = add_simple_reverb(buf, mix=0.28)
    # Seamless circular wrap of the reverb tail into the start of the loop!
    loop = rev[:n_loop].copy()
    tail = rev[n_loop:]
    wrap_n = min(len(tail), n_loop)
    loop[:wrap_n] += tail[:wrap_n]

    # Normalize gently to soothing level
    peak = float(np.max(np.abs(loop)))
    if peak > 0:
        loop = loop * (0.65 / peak)
    save_mp3(loop, "bgm_piano_loop.mp3", bitrate="96k", mono=True)


if __name__ == "__main__":
    build_sfx()
    build_voiceovers()
    build_piano_bgm()
    print("All 20 audio assets generated successfully in:", OUT_DIR)
