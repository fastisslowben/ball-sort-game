// AudioSystem — 20 audio slots (14 SFX + 5 voice + 1 BGM), 4 mix tiers, 8-channel SFX pool
// with 35 ms dedupe, rising pitch ladder, mutually-exclusive voice, BGM fade / duck
// (VFX spec §9). Loads the original mp3 assets; falls back to HTMLAudio (file://) and
// finally to procedural Web Audio synthesis so audio never hard-fails.
import { AUDIO_TIERS, PITCH_LADDER, POOLS, SFX_KEYS, TIMING, VOICE_KEYS, pitchForIndex, type SfxKey, type VoiceKey } from '../core/constants';

type Key = SfxKey | VoiceKey | 'bgm_piano';
const CORE: SfxKey[] = ['pipe_clk', 'ball', 'btnclk', 'undo'];

export class AudioSystem {
  ctx: AudioContext | null = null;
  private buffers = new Map<Key, AudioBuffer>();
  private elements = new Map<Key, HTMLAudioElement>();
  private sfxGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private active: Array<{ src: AudioBufferSourceNode; key: string; t: number }> = [];
  private lastPlay = new Map<string, number>();
  private voiceSrc: { src: AudioBufferSourceNode; g: GainNode } | null = null;
  private voiceEl: HTMLAudioElement | null = null;
  private bgmSrc: AudioBufferSourceNode | null = null;
  private bgmEl: HTMLAudioElement | null = null;
  private ladderIndex = 0;
  private lastLand = 0;
  sound = true;
  music = true;
  private ducked = false;
  unlocked = false;
  loaded = 0;
  failed: string[] = [];

  constructor(private base = './assets/audio/') {}

  /** first pointerdown: resume the context and warm up the core short sounds */
  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.sfxGain = this.ctx.createGain();
      this.voiceGain = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.sfxGain.gain.value = AUDIO_TIERS.core.gain;
      this.voiceGain.gain.value = AUDIO_TIERS.voice.gain;
      this.bgmGain.gain.value = 0;
      this.sfxGain.connect(this.ctx.destination);
      this.voiceGain.connect(this.ctx.destination);
      this.bgmGain.connect(this.ctx.destination);
      void this.ctx.resume();
      // silent warm-up blip
      const b = this.ctx.createBuffer(1, 1, 22050);
      const s = this.ctx.createBufferSource();
      s.buffer = b;
      s.connect(this.ctx.destination);
      s.start();
    } catch {
      this.ctx = null;
    }
    void this.loadAll();
  }

  private async loadAll(): Promise<void> {
    const order: Key[] = [...CORE, ...SFX_KEYS.filter((k) => !CORE.includes(k)), ...VOICE_KEYS, 'bgm_piano'];
    for (const k of order) await this.load(k);
    if (this.music) this.startBgm();
  }

  private async load(k: Key): Promise<void> {
    const url = `${this.base}${k}.mp3`;
    if (this.ctx && location.protocol !== 'file:') {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        const ab = await res.arrayBuffer();
        const buf = await this.ctx.decodeAudioData(ab);
        this.buffers.set(k, buf);
        this.loaded++;
        return;
      } catch {
        /* fall through to HTMLAudio */
      }
    }
    try {
      const el = new Audio(url);
      el.preload = 'auto';
      (el as unknown as { preservesPitch: boolean }).preservesPitch = false;
      this.elements.set(k, el);
      this.loaded++;
    } catch {
      this.failed.push(k);
    }
  }

  playSfx(key: SfxKey, opts: { pitch?: number; gainDb?: number } = {}): void {
    if (!this.sound || this.ducked) return;
    const now = performance.now();
    const last = this.lastPlay.get(key) ?? -1e9;
    if (now - last < AUDIO_TIERS.core.dedupeMs) return; // same-frame dedupe
    this.lastPlay.set(key, now);
    const gain = Math.pow(10, (opts.gainDb ?? 0) / 20);
    const buf = this.buffers.get(key);
    if (this.ctx && buf && this.sfxGain) {
      // channel pool: reclaim finished, steal oldest when over capacity
      this.active = this.active.filter((a) => now - a.t < (a.src.buffer?.duration ?? 0) * 1000 + 50);
      if (this.active.length >= POOLS.SfxChannelPool.max) {
        const old = this.active.shift();
        try { old?.src.stop(); } catch { /* already stopped */ }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = opts.pitch ?? 1;
      const g = this.ctx.createGain();
      g.gain.value = gain;
      src.connect(g).connect(this.sfxGain);
      src.start();
      this.active.push({ src, key, t: now });
      return;
    }
    const el = this.elements.get(key);
    if (el) {
      const c = el.cloneNode() as HTMLAudioElement;
      c.volume = Math.min(1, gain);
      c.playbackRate = opts.pitch ?? 1;
      (c as unknown as { preservesPitch: boolean }).preservesPitch = false;
      void c.play().catch(() => undefined);
      return;
    }
    this.synth(key, opts.pitch ?? 1, gain);
  }

  /** rising pitch ladder for consecutive landings: pitch(i) = 1 + min(i,7)·0.045 */
  playLand(): void {
    const now = performance.now();
    if (now - this.lastLand > PITCH_LADDER.resetMs) this.ladderIndex = 0;
    this.lastLand = now;
    const pitch = pitchForIndex(this.ladderIndex);
    this.ladderIndex++;
    this.lastPlay.delete('ball');
    this.playSfx('ball', { pitch });
  }

  currentLadderIndex(): number {
    return this.ladderIndex;
  }

  /** Tier 3: strictly one voice at a time — the previous voice fades out in 40 ms */
  playVoice(key: VoiceKey): void {
    if (!this.sound || this.ducked) return;
    const fade = TIMING.voiceFadeOut / 1000;
    if (this.voiceSrc && this.ctx) {
      const v = this.voiceSrc;
      v.g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
      setTimeout(() => { try { v.src.stop(); } catch { /* noop */ } }, TIMING.voiceFadeOut + 10);
      this.voiceSrc = null;
    }
    if (this.voiceEl) {
      this.voiceEl.pause();
      this.voiceEl = null;
    }
    const buf = this.buffers.get(key);
    if (this.ctx && buf && this.voiceGain) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      src.connect(g).connect(this.voiceGain);
      src.start();
      this.voiceSrc = { src, g };
      src.onended = () => { if (this.voiceSrc?.src === src) this.voiceSrc = null; };
      return;
    }
    const el = this.elements.get(key);
    if (el) {
      const c = el.cloneNode() as HTMLAudioElement;
      c.volume = AUDIO_TIERS.voice.gain;
      this.voiceEl = c;
      void c.play().catch(() => undefined);
    }
  }

  isVoicePlaying(): boolean {
    return !!this.voiceSrc || !!this.voiceEl;
  }

  startBgm(): void {
    if (!this.music || this.bgmSrc || this.bgmEl) return;
    const buf = this.buffers.get('bgm_piano');
    if (this.ctx && buf && this.bgmGain) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      // skip mp3 encoder priming so the loop seam stays clean
      src.loopStart = Math.min(0.05, buf.duration / 10);
      src.loopEnd = buf.duration;
      src.connect(this.bgmGain);
      src.start(0, src.loopStart);
      this.bgmSrc = src;
      this.applyBgmFadeIn();
      return;
    }
    const el = this.elements.get('bgm_piano');
    if (el) {
      el.loop = true;
      el.volume = this.ducked ? 0 : AUDIO_TIERS.bgm.gain;
      this.bgmEl = el;
      void el.play().catch(() => { this.bgmEl = null; });
    }
  }

  /** ApplyBgmFadeIn — 600 ms */
  applyBgmFadeIn(): void {
    if (!this.ctx || !this.bgmGain) return;
    const g = this.bgmGain.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(this.ducked ? 0 : AUDIO_TIERS.bgm.gain, t + TIMING.bgmFade / 1000);
  }

  stopBgm(): void {
    try { this.bgmSrc?.stop(); } catch { /* noop */ }
    this.bgmSrc = null;
    this.bgmEl?.pause();
    this.bgmEl = null;
  }

  setSound(on: boolean): void {
    this.sound = on;
  }

  setMusic(on: boolean): void {
    this.music = on;
    if (on) this.startBgm();
    else this.stopBgm();
  }

  /** ads / background: mute BGM and SFX instantly; restore with fade */
  duck(on: boolean): void {
    this.ducked = on;
    if (this.bgmEl) this.bgmEl.volume = on ? 0 : AUDIO_TIERS.bgm.gain;
    if (this.ctx && this.bgmGain) {
      if (on) {
        this.bgmGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.bgmGain.gain.setValueAtTime(0, this.ctx.currentTime);
        void this.ctx.suspend?.().catch(() => undefined);
      } else {
        void this.ctx.resume?.().then(() => this.applyBgmFadeIn()).catch(() => undefined);
      }
    }
  }

  /** procedural last-resort synthesis (no files available at all) */
  private synth(key: SfxKey, pitch: number, gain: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain) return;
    const spec: Record<string, [number, number, OscillatorType]> = {
      pipe_clk: [2350, 0.02, 'sine'], ball: [2093, 0.06, 'sine'], btnclk: [900, 0.12, 'triangle'], undo: [700, 0.3, 'sine'],
      add_pipe: [1318, 0.6, 'sine'], pipe_success: [1046, 1.2, 'triangle'], success: [1318, 1.4, 'triangle'], collect_coin: [1975, 1.0, 'sine'],
      vine: [180, 0.5, 'sawtooth'], curtain_open: [600, 0.42, 'sine'], ice_crack: [2900, 0.3, 'square'], water_splash: [500, 0.7, 'sine'],
      limit_vine_break: [220, 0.34, 'sawtooth'], invalid_bump: [180, 0.15, 'sine'],
    };
    const [f, d, type] = spec[key];
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f * pitch;
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25 * gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(this.sfxGain);
    o.start(t);
    o.stop(t + d + 0.02);
  }
}
