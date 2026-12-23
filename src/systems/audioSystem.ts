import { TIMING } from '../core/constants';

export type SfxKey =
  | 'pipe_clk'
  | 'ball'
  | 'btnclk'
  | 'undo'
  | 'add_pipe'
  | 'pipe_success'
  | 'success'
  | 'collect_coin'
  | 'vine'
  | 'curtain_open'
  | 'ice_crack'
  | 'water_splash'
  | 'limit_vine_break'
  | 'invalid_bump';

export type VoiceKey =
  | 'vo_01_good'
  | 'vo_02_amazing'
  | 'vo_03_excellent'
  | 'vo_04_unbelievable'
  | 'vo_05_perfect';

export type AudioAssetKey = SfxKey | VoiceKey | 'bgm_piano_loop';

export const AUDIO_MANIFEST: Record<AudioAssetKey, string> = {
  pipe_clk: './assets/audio/pipe_clk.mp3',
  ball: './assets/audio/ball.mp3',
  btnclk: './assets/audio/btnclk.mp3',
  undo: './assets/audio/undo.mp3',
  add_pipe: './assets/audio/add_pipe.mp3',
  pipe_success: './assets/audio/pipe_success.mp3',
  success: './assets/audio/success.mp3',
  collect_coin: './assets/audio/collect_coin.mp3',
  vine: './assets/audio/vine.mp3',
  curtain_open: './assets/audio/curtain_open.mp3',
  ice_crack: './assets/audio/ice_crack.mp3',
  water_splash: './assets/audio/water_splash.mp3',
  limit_vine_break: './assets/audio/limit_vine_break.mp3',
  invalid_bump: './assets/audio/invalid_bump.mp3',
  vo_01_good: './assets/audio/vo_01_good.mp3',
  vo_02_amazing: './assets/audio/vo_02_amazing.mp3',
  vo_03_excellent: './assets/audio/vo_03_excellent.mp3',
  vo_04_unbelievable: './assets/audio/vo_04_unbelievable.mp3',
  vo_05_perfect: './assets/audio/vo_05_perfect.mp3',
  bgm_piano_loop: './assets/audio/bgm_piano_loop.mp3',
};

/**
 * 20-Channel Web Audio Mixer (ball_sort_ingame_vfx_feedback_spec.md Section 9):
 * - First user gesture AudioContext unlock & silent pre-warm
 * - 35ms same-SFX deduplication
 * - Rising pitch ladder: 1.0 + min(i, 7) * 0.045 (resets after 1.5s)
 * - Strict single-channel Voiceover mutual exclusion (40ms fade-out)
 * - Smooth looping Piano BGM (-10 dB / 0.32 linear, 600ms fade-in)
 * - Automatic mute/duck during ads or background visibility change
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private buffers = new Map<AudioAssetKey, AudioBuffer>();
  private loading = new Map<AudioAssetKey, Promise<AudioBuffer | null>>();
  private lastPlayMs = new Map<string, number>();

  private soundEnabled = true;
  private bgmEnabled = true;
  private isAdMuted = false;
  private isHiddenMuted = false;

  // Rising pitch ladder state
  private pitchStep = 0;
  private lastBallLandMs = 0;

  // Single-channel voiceover mutual exclusion
  private activeVoiceSource: AudioBufferSourceNode | null = null;
  private activeVoiceGain: GainNode | null = null;

  // BGM node
  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmStarted = false;

  // Diagnostic telemetry for automated verification
  public lastPlayedKeys: string[] = [];
  public unlocked = false;

  public configure(soundEnabled: boolean, bgmEnabled: boolean): void {
    this.soundEnabled = soundEnabled;
    this.bgmEnabled = bgmEnabled;
    this.syncBgmPlayback();
  }

  public setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
  }

  public setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = enabled;
    this.syncBgmPlayback();
  }

  public setAdMuted(muted: boolean): void {
    this.isAdMuted = muted;
    this.syncBgmPlayback();
  }

  public setHiddenMuted(muted: boolean): void {
    this.isHiddenMuted = muted;
    this.syncBgmPlayback();
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.unlocked) {
      this.unlocked = true;
      // Pre-warm high-frequency SFX and BGM
      void this.preload('pipe_clk');
      void this.preload('ball');
      void this.preload('btnclk');
      void this.preload('pipe_success');
      void this.preload('bgm_piano_loop').then(() => this.syncBgmPlayback());
    } else {
      this.syncBgmPlayback();
    }
  }

  public async preload(key: AudioAssetKey): Promise<AudioBuffer | null> {
    if (this.buffers.has(key)) return this.buffers.get(key)!;
    if (this.loading.has(key)) return this.loading.get(key)!;
    if (!this.ctx) return null;

    const url = AUDIO_MANIFEST[key];
    const p = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((ab) => this.ctx!.decodeAudioData(ab))
      .then((buf) => {
        this.buffers.set(key, buf);
        this.loading.delete(key);
        return buf;
      })
      .catch(() => {
        this.loading.delete(key);
        return null;
      });
    this.loading.set(key, p);
    return p;
  }

  public computeRisingPitch(nowMs: number = Date.now()): number {
    if (nowMs - this.lastBallLandMs > TIMING.PITCH_RESET_WINDOW_MS) {
      this.pitchStep = 0;
    }
    const pitch = 1.0 + Math.min(this.pitchStep, 7) * 0.045;
    this.pitchStep = Math.min(7, this.pitchStep + 1);
    this.lastBallLandMs = nowMs;
    return pitch;
  }

  public playSfx(key: SfxKey, opts?: { volume?: number; pitch?: number }): void {
    if (!this.soundEnabled || this.isAdMuted || this.isHiddenMuted) return;
    const now = performance.now();
    const prev = this.lastPlayMs.get(key) ?? -999;
    if (now - prev < 35) return; // 35ms dedupe anti-clipping
    this.lastPlayMs.set(key, now);

    this.recordTelemetry(key);
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    const volume = opts?.volume ?? 0.92;
    const pitch = opts?.pitch ?? 1.0;
    const buf = this.buffers.get(key);
    if (buf) {
      this.playBuffer(buf, volume, pitch);
    } else {
      void this.preload(key);
      this.playSynthFallback(key, volume, pitch);
    }
  }

  public playBallLand(volume = 0.95): void {
    const pitch = this.computeRisingPitch(Date.now());
    this.playSfx('ball', { volume, pitch });
  }

  /**
   * Tier 3 Voiceover with strict single-channel mutual exclusion (40ms fade-out on previous).
   */
  public playVoiceover(key: VoiceKey): void {
    if (!this.soundEnabled || this.isAdMuted || this.isHiddenMuted) return;
    this.recordTelemetry(key);
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    // Fade out any currently playing voiceover cleanly in 40ms
    if (this.activeVoiceSource && this.activeVoiceGain) {
      const oldSrc = this.activeVoiceSource;
      const oldGain = this.activeVoiceGain;
      const t = this.ctx.currentTime;
      try {
        oldGain.gain.cancelScheduledValues(t);
        oldGain.gain.setValueAtTime(oldGain.gain.value, t);
        oldGain.gain.linearRampToValueAtTime(0.0001, t + 0.04);
        oldSrc.stop(t + 0.045);
      } catch {
        // already stopped
      }
      this.activeVoiceSource = null;
      this.activeVoiceGain = null;
    }

    const startVoice = (buf: AudioBuffer | null) => {
      if (!buf || !this.ctx || !this.soundEnabled || this.isAdMuted) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.90; // -1 dB Tier 3
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.onended = () => {
        if (this.activeVoiceSource === src) {
          this.activeVoiceSource = null;
          this.activeVoiceGain = null;
        }
      };
      this.activeVoiceSource = src;
      this.activeVoiceGain = gain;
      src.start();
    };

    const cached = this.buffers.get(key);
    if (cached) {
      startVoice(cached);
    } else {
      void this.preload(key).then(startVoice);
    }
  }

  private syncBgmPlayback(): void {
    const shouldPlay = this.bgmEnabled && !this.isAdMuted && !this.isHiddenMuted && this.unlocked;
    if (!this.ctx) return;

    if (!shouldPlay) {
      if (this.bgmGain && this.bgmSource) {
        const t = this.ctx.currentTime;
        try {
          this.bgmGain.gain.cancelScheduledValues(t);
          this.bgmGain.gain.setValueAtTime(this.bgmGain.gain.value, t);
          this.bgmGain.gain.linearRampToValueAtTime(0.0001, t + 0.18);
        } catch {
          // ignore
        }
      }
      return;
    }

    const buf = this.buffers.get('bgm_piano_loop');
    if (!buf) {
      void this.preload('bgm_piano_loop').then(() => this.syncBgmPlayback());
      return;
    }

    if (!this.bgmStarted || !this.bgmSource || !this.bgmGain) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx.createGain();
      const t = this.ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.32, t + 0.6); // -10 dB with 600ms fade-in
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();
      this.bgmSource = src;
      this.bgmGain = gain;
      this.bgmStarted = true;
    } else {
      const t = this.ctx.currentTime;
      this.bgmGain.gain.cancelScheduledValues(t);
      this.bgmGain.gain.setValueAtTime(Math.max(0.0001, this.bgmGain.gain.value), t);
      this.bgmGain.gain.linearRampToValueAtTime(0.32, t + 0.6);
    }
  }

  private playBuffer(buf: AudioBuffer, volume: number, pitch: number): void {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = pitch;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  private playSynthFallback(key: SfxKey, volume: number, pitch: number): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const t = this.ctx.currentTime;
    const freqMap: Record<SfxKey, number> = {
      pipe_clk: 780,
      ball: 560,
      btnclk: 440,
      undo: 380,
      add_pipe: 660,
      pipe_success: 880,
      success: 1046,
      collect_coin: 1320,
      vine: 320,
      curtain_open: 620,
      ice_crack: 1800,
      water_splash: 480,
      limit_vine_break: 420,
      invalid_bump: 170,
    };
    osc.type = key === 'invalid_bump' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freqMap[key] * pitch, t);
    gain.gain.setValueAtTime(volume * 0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  private recordTelemetry(key: string): void {
    this.lastPlayedKeys.push(key);
    if (this.lastPlayedKeys.length > 30) this.lastPlayedKeys.shift();
  }
}
