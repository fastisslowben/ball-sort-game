// Original audio production pipeline (no third-party samples):
//  - 14 SFX synthesized from scratch (additive / modal synthesis + filtered noise)
//  - 140 s seamless soft piano loop (procedural composition, additive piano model, Schroeder reverb)
//  - 5 praise voice lines rendered with the local macOS TTS engine (`say`)
// Output: public/assets/audio/*.mp3 (44.1 kHz mono SFX/BGM, 48 kHz mono voice)
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public/assets/audio');
const TMP = join(ROOT, 'qa/tmp/audio');
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const SR = 44100;

// ---------------------------------------------------------------- helpers
let seed = 1234567;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const noise = () => rand() * 2 - 1;
const buf = (sec) => new Float32Array(Math.ceil(sec * SR));
const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

function writeWav(path, data, sr = SR) {
  const n = data.length;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(data[i] * 32767))), 44 + i * 2);
  writeFileSync(path, b);
}

function normalize(d, peak = 0.89) {
  let m = 0;
  for (const v of d) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  // 2 ms fade in/out against clicks
  const f = Math.floor(0.002 * SR);
  for (let i = 0; i < f && i < d.length; i++) { d[i] *= i / f; d[d.length - 1 - i] *= i / f; }
  return d;
}

/** one-pole filters */
function lowpass(d, fc) { const a = Math.exp(-2 * Math.PI * fc / SR); let y = 0; for (let i = 0; i < d.length; i++) { y = (1 - a) * d[i] + a * y; d[i] = y; } return d; }
function highpass(d, fc) { const a = Math.exp(-2 * Math.PI * fc / SR); let y = 0, px = 0; for (let i = 0; i < d.length; i++) { y = a * (y + d[i] - px); px = d[i]; d[i] = y; } return d; }
function bandNoise(len, lo, hi) { const d = new Float32Array(len); for (let i = 0; i < len; i++) d[i] = noise(); return lowpass(highpass(d, lo), hi); }

/** modal "glass / bell" partial bank */
function modal(d, t0, f0, partials, amp, decay) {
  const s0 = Math.floor(t0 * SR);
  for (const [ratio, a, dec] of partials) {
    const f = f0 * ratio;
    const dd = decay * dec;
    const len = Math.min(d.length - s0, Math.floor(dd * 7 * SR));
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      d[s0 + i] += amp * a * Math.sin(2 * Math.PI * f * t) * env(t, 0.0015, dd);
    }
  }
}

const GLASS = [[1, 1, 1], [2.76, 0.45, 0.6], [5.4, 0.2, 0.35], [8.93, 0.08, 0.2]];
const BELL = [[1, 1, 1], [2.0, 0.5, 0.7], [3.0, 0.25, 0.5], [4.2, 0.12, 0.3], [5.4, 0.06, 0.2]];

function sweep(d, t0, dur, f1, f2, amp, shape = 0.05) {
  const s0 = Math.floor(t0 * SR); let ph = 0;
  for (let i = 0; i < dur * SR && s0 + i < d.length; i++) {
    const t = i / SR; const k = t / dur;
    const f = f1 * Math.pow(f2 / f1, k); ph += 2 * Math.PI * f / SR;
    d[s0 + i] += amp * Math.sin(ph) * env(t, 0.003, shape) * (1 - k * 0.3);
  }
}

function addNoise(d, t0, dur, lo, hi, amp, a = 0.001, dec = 0.02) {
  const n = bandNoise(Math.floor(dur * SR), lo, hi); const s0 = Math.floor(t0 * SR);
  for (let i = 0; i < n.length && s0 + i < d.length; i++) d[s0 + i] += amp * n[i] * env(i / SR, a, dec);
}

// ---------------------------------------------------------------- SFX
const SFX = {
  pipe_clk: () => { const d = buf(0.03); addNoise(d, 0, 0.02, 1800, 7000, 0.6, 0.0005, 0.004); modal(d, 0, 2350, [[1, 1, 1], [2.3, 0.4, 0.5]], 0.5, 0.004); return d; },
  ball: () => { const d = buf(0.075); addNoise(d, 0, 0.01, 3000, 9000, 0.35, 0.0003, 0.002); modal(d, 0, 2093, GLASS, 0.7, 0.014); modal(d, 0.0015, 3136, GLASS, 0.25, 0.01); return d; },
  btnclk: () => { const d = buf(0.13); sweep(d, 0, 0.11, 950, 480, 0.8, 0.03); addNoise(d, 0, 0.02, 800, 4000, 0.15, 0.001, 0.006); return d; },
  undo: () => { const d = buf(0.31); sweep(d, 0, 0.29, 1300, 380, 0.6, 0.12); for (let i = 0; i < d.length; i++) d[i] *= 0.75 + 0.25 * Math.sin(2 * Math.PI * 28 * i / SR); addNoise(d, 0, 0.29, 400, 2200, 0.08, 0.05, 0.1); return d; },
  add_pipe: () => { const d = buf(0.62); modal(d, 0, midi(88), GLASS, 0.6, 0.12); modal(d, 0.16, midi(83), GLASS, 0.6, 0.14); addNoise(d, 0, 0.3, 5000, 12000, 0.05, 0.02, 0.08); return d; },
  pipe_success: () => { const d = buf(1.22); [72, 76, 79, 84].forEach((m, i) => modal(d, i * 0.05, midi(m), BELL, 0.45, 0.32)); modal(d, 0.22, midi(91), GLASS, 0.18, 0.25); return d; },
  success: () => { const d = buf(1.4); [72, 76, 79, 84, 88].forEach((m, i) => modal(d, i * 0.085, midi(m), BELL, 0.42, 0.28)); [72, 76, 79, 84].forEach((m) => modal(d, 0.5, midi(m), BELL, 0.3, 0.42)); return d; },
  collect_coin: () => { const d = buf(1.1); modal(d, 0, midi(83), BELL, 0.5, 0.08); modal(d, 0.075, midi(88), BELL, 0.6, 0.3); for (let k = 0; k < 6; k++) modal(d, 0.12 + k * 0.07, midi(95 + (k % 3)), GLASS, 0.08, 0.05); return d; },
  vine: () => { const d = buf(0.96); addNoise(d, 0, 0.06, 600, 5000, 0.9, 0.0005, 0.015); sweep(d, 0, 0.12, 160, 70, 0.5, 0.05); for (let k = 0; k < 9; k++) addNoise(d, 0.08 + k * 0.08 + rand() * 0.03, 0.05, 1500, 6000, 0.18 * (1 - k / 10), 0.004, 0.012); return d; },
  curtain_open: () => { const d = buf(0.45); const n = bandNoise(d.length, 300, 3500); for (let i = 0; i < d.length; i++) { const t = i / d.length; d[i] = n[i] * Math.sin(Math.PI * t) * 0.8; } modal(d, 0.3, midi(93), GLASS, 0.12, 0.06); return d; },
  ice_crack: () => { const d = buf(0.3); for (let k = 0; k < 6; k++) addNoise(d, k * 0.035 + rand() * 0.01, 0.03, 3000, 12000, 0.7 * (1 - k / 7), 0.0002, 0.006); modal(d, 0, 2900, GLASS, 0.25, 0.03); return d; },
  water_splash: () => { const d = buf(0.72); addNoise(d, 0, 0.5, 400, 4000, 0.6, 0.01, 0.12); for (let k = 0; k < 7; k++) sweep(d, 0.05 + k * 0.07 + rand() * 0.03, 0.06, 500 + rand() * 500, 1200 + rand() * 800, 0.18, 0.02); return d; },
  limit_vine_break: () => { const d = buf(0.34); addNoise(d, 0, 0.05, 900, 6000, 0.8, 0.0005, 0.012); sweep(d, 0, 0.08, 220, 90, 0.4, 0.03); for (let k = 0; k < 4; k++) addNoise(d, 0.06 + k * 0.06, 0.04, 2000, 7000, 0.15, 0.003, 0.01); return d; },
  invalid_bump: () => { const d = buf(0.16); sweep(d, 0, 0.15, 210, 140, 0.9, 0.05); addNoise(d, 0, 0.03, 200, 1200, 0.15, 0.001, 0.01); return lowpass(d, 1800); },
};

function mp3(wav, out, kbps = 128, sr = SR) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-ac', '1', '-ar', String(sr), '-codec:a', 'libmp3lame', '-b:a', `${kbps}k`, out]);
}

for (const [name, fn] of Object.entries(SFX)) {
  seed = 99991 + name.length * 7919;
  const d = normalize(fn(), name === 'pipe_clk' ? 0.6 : 0.89);
  const wav = join(TMP, `${name}.wav`);
  writeWav(wav, d);
  mp3(wav, join(OUT, `${name}.mp3`), 128);
  console.log('sfx', name, (d.length / SR).toFixed(3) + 's');
}

// ---------------------------------------------------------------- BGM: soft piano loop
function piano(d, t0, m, vel, dur) {
  const f0 = midi(m);
  const s0 = Math.floor(t0 * SR);
  const len = Math.min(d.length - s0, Math.floor((dur + 2.6) * SR));
  const B = 0.00012 * (m / 60); // slight inharmonicity
  const decay = 2.4 * Math.pow(0.985, m - 48);
  for (let h = 1; h <= 8; h++) {
    const fh = f0 * h * Math.sqrt(1 + B * h * h);
    if (fh > 9000) break;
    const ah = vel * Math.pow(0.55, h - 1) * (h === 1 ? 1 : 0.8);
    const dh = decay / (1 + 0.45 * (h - 1));
    const det = 1 + (rand() - 0.5) * 0.0006;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      let e = t < 0.004 ? t / 0.004 : Math.exp(-(t - 0.004) / dh);
      if (t > dur) e *= Math.exp(-(t - dur) / 0.35); // damper release
      d[s0 + i] += ah * e * Math.sin(2 * Math.PI * fh * det * t);
    }
  }
}

function reverb(d) {
  const out = new Float32Array(d.length);
  const combs = [1557, 1617, 1491, 1422].map((n) => ({ b: new Float32Array(n), i: 0, fb: 0.78 }));
  const aps = [225, 556, 441].map((n) => ({ b: new Float32Array(n), i: 0 }));
  let lp = 0;
  for (let k = 0; k < d.length; k++) {
    let s = 0;
    for (const c of combs) { const y = c.b[c.i]; lp = y * 0.6 + lp * 0.4; c.b[c.i] = d[k] + lp * c.fb; c.i = (c.i + 1) % c.b.length; s += y; }
    s *= 0.25;
    for (const a of aps) { const y = a.b[a.i]; const x = s + y * 0.5; a.b[a.i] = x; a.i = (a.i + 1) % a.b.length; s = y - x * 0.5; }
    out[k] = d[k] * 0.78 + s * 0.32;
  }
  return out;
}

function makeBgm() {
  seed = 424242;
  const LOOP = 140; // seconds — 40 bars of 4/4 at 68.57 bpm
  const beat = LOOP / 160;
  const TAIL = 6;
  const d = new Float32Array(Math.ceil((LOOP + TAIL) * SR));
  // 8-bar progression (roots in MIDI), voiced as soft broken chords
  const prog = [
    [48, [60, 64, 67, 71]], // Cmaj7
    [45, [57, 60, 64, 67]], // Am7
    [41, [57, 60, 64, 65]], // Fmaj7
    [43, [55, 59, 62, 67]], // G
    [40, [55, 59, 62, 64]], // Em7
    [45, [57, 60, 64, 69]], // Am
    [38, [57, 60, 62, 65]], // Dm7
    [43, [55, 59, 62, 65]], // G7
  ];
  const scale = [60, 62, 64, 67, 69, 72, 74, 76, 79];
  for (let bar = 0; bar < 40; bar++) {
    const [root, chord] = prog[bar % 8];
    const t = bar * 4 * beat;
    const section = Math.floor(bar / 8);
    piano(d, t, root, 0.32, beat * 3.6);
    piano(d, t + beat * 2, root + 7, 0.16, beat * 1.8);
    // left/mid hand: gentle eighth-note arpeggio
    const pattern = [0, 1, 2, 3, 2, 1, 2, 3];
    for (let e = 0; e < 8; e++) {
      if (section === 0 && e % 2 === 1) continue; // sparse intro
      piano(d, t + e * beat * 0.5 + (rand() - 0.5) * 0.012, chord[pattern[e]], 0.12 + rand() * 0.03, beat * 0.9);
    }
    // right hand melody (sections 1..4), chord-tone biased, calm rhythm
    if (section >= 1) {
      const rhythm = bar % 2 === 0 ? [0, 1.5, 2, 3] : [0, 2, 3.5];
      for (const r of rhythm) {
        if (rand() < 0.18) continue;
        const tones = chord.map((c) => c + 12).filter((c) => c >= 67 && c <= 84);
        const m = rand() < 0.7 && tones.length ? tones[Math.floor(rand() * tones.length)] : scale[Math.floor(rand() * scale.length)] + 12;
        piano(d, t + r * beat, m, 0.2 + rand() * 0.06, beat * (r === 0 ? 1.4 : 0.9));
      }
    }
  }
  const wet = reverb(d);
  // wrap the tail into the head → seamless loop of exactly LOOP seconds
  const n = LOOP * SR;
  const loop = wet.slice(0, n);
  for (let i = 0; i < wet.length - n; i++) loop[i] += wet[n + i];
  lowpass(loop, 7000);
  normalize(loop, 0.8);
  const wav = join(TMP, 'bgm_piano.wav');
  writeWav(wav, loop);
  mp3(wav, join(OUT, 'bgm_piano.mp3'), 96);
  console.log('bgm', (loop.length / SR).toFixed(1) + 's');
}
makeBgm();

// ---------------------------------------------------------------- Voices (local TTS)
const VOICES = [['01_good', 'Good!'], ['03_amazing', 'Amazing!'], ['04_excellent', 'Excellent!'], ['05_unbelievable', 'Unbelievable!'], ['06_perfect', 'Perfect!']];
const voice = process.env.CBS_VOICE || 'Daniel';
for (const [key, text] of VOICES) {
  const aiff = join(TMP, `${key}.aiff`);
  execFileSync('say', ['-v', voice, '-r', '175', '-o', aiff, text]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', aiff,
    '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,aresample=48000,asetrate=48000*1.03,aresample=48000,equalizer=f=3000:t=q:w=1:g=3,loudnorm=I=-14:TP=-1.5',
    '-ac', '1', '-ar', '48000', '-codec:a', 'libmp3lame', '-b:a', '128k', join(OUT, `${key}.mp3`)]);
  console.log('voice', key);
}
if (existsSync(TMP)) rmSync(TMP, { recursive: true, force: true });
