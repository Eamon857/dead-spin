// Crisp tactile physical foley (Web Audio) + smoky dark-lounge background music player.
// Polite volume by default, zero harsh high-frequency buzz, independent SFX & BGM toggles.

export type SfxName =
  | 'card'
  | 'chip'
  | 'uv'
  | 'spin'
  | 'click'
  | 'bang'
  | 'vest'
  | 'sticker'
  | 'knock'
  | 'win'
  | 'item';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private sfxGain: GainNode | null = null;
  private bgmEl: HTMLAudioElement | null = null;
  private sfxOn = true;
  private bgmOn = true;
  private unlocked = false;
  private active = new Set<AudioScheduledSourceNode>();
  private listeners = new Set<() => void>();

  constructor() {
    try {
      if (localStorage.getItem('ds.sfx') === 'off') this.sfxOn = false;
      if (localStorage.getItem('ds.bgm') === 'off') this.bgmOn = false;
    } catch {
      // ignore storage restrictions
    }
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private emit() {
    this.listeners.forEach((f) => f());
  }

  isSfxOn = () => this.sfxOn;
  isBgmOn = () => this.bgmOn;

  watch(): () => void {
    // Some mobile browsers grant playback on touchend only. Retry on a
    // gesture after phone calls, audio interruptions or a rejected play().
    const gesture = () => this.unlock();
    const pause = () => {
      this.stopBgm();
      this.stopEffects();
      if (this.ctx?.state === 'running') void this.ctx.suspend().catch(() => undefined);
    };
    const restore = () => {
      if (document.hidden) pause();
      else if (this.unlocked) this.unlock();
    };
    const gestures = ['pointerdown', 'touchend', 'keydown'] as const;
    for (const event of gestures) window.addEventListener(event, gesture, { passive: true });
    document.addEventListener('visibilitychange', restore);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', restore);
    return () => {
      for (const event of gestures) window.removeEventListener(event, gesture);
      document.removeEventListener('visibilitychange', restore);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', restore);
      pause();
    };
  }

  private stopEffects() {
    for (const source of this.active) source.stop();
    this.active.clear();
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined' || !window.AudioContext) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        this.ctx = new AudioContext();
      } catch {
        // Audio unavailable (e.g. a device context limit). Gameplay can continue.
        return null;
      }
      const master = this.ctx.createGain();
      master.gain.value = 0.5;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      lp.Q.value = 0.65;
      master.connect(lp).connect(this.ctx.destination);
      this.sfxGain = master;

      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  unlock(): void {
    if (document.hidden) return;
    this.unlocked = true;
    if (this.sfxOn) this.ensureContext();
    if (this.bgmOn) this.startBgm();
  }

  toggleSfx(): void {
    this.sfxOn = !this.sfxOn;
    try {
      localStorage.setItem('ds.sfx', this.sfxOn ? 'on' : 'off');
    } catch {
      // ignore
    }
    if (this.sfxOn) {
      this.unlock();
      this.play('chip');
    } else {
      this.stopEffects();
    }
    this.emit();
  }

  toggleBgm(): void {
    this.bgmOn = !this.bgmOn;
    try {
      localStorage.setItem('ds.bgm', this.bgmOn ? 'on' : 'off');
    } catch {
      // ignore
    }
    if (this.bgmOn) {
      this.unlocked = true;
      this.startBgm();
    } else {
      this.stopBgm();
    }
    this.emit();
  }

  private startBgm(): void {
    if (!this.unlocked || !this.bgmOn || document.hidden || typeof Audio === 'undefined') return;
    if (!this.bgmEl) {
      const el = new Audio('/sound/lounge.mp3');
      el.loop = true;
      el.volume = 0.24;
      this.bgmEl = el;
    }
    if (this.bgmEl.error) this.bgmEl.load();
    if (this.bgmEl.paused) void this.bgmEl.play().catch(() => undefined);
  }

  private stopBgm(): void {
    if (this.bgmEl) {
      this.bgmEl.pause();
    }
  }

  play(
    name: SfxName,
    spin?: { durationMs: number; offsetMs: number },
  ): (() => void) | undefined {
    if (!this.unlocked || !this.sfxOn || document.hidden) return;
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || ctx.state !== 'running' || !out || !this.noiseBuf) return;

    // Keep each cue independently cancellable so skipping a shot never
    // leaves scheduled ratchet ticks playing over the next phase.
    const sources = new Set<AudioScheduledSourceNode>();
    const track = (source: AudioScheduledSourceNode) => {
      this.active.add(source);
      sources.add(source);
      source.onended = () => {
        this.active.delete(source);
        sources.delete(source);
      };
    };
    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    const env = (t: number, peak: number, dur: number) => {
      const g = ctx.createGain();
      g.connect(out);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      return g;
    };

    const tone = (
      hz: number,
      endHz: number,
      peak: number,
      dur: number,
      after = 0,
      type: OscillatorType = 'triangle',
    ) => {
      const t = now + after;
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(hz * jitter, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(24, endHz * jitter), t + dur);
      o.connect(env(t, peak, dur));
      o.start(t);
      track(o);
      o.stop(t + dur + 0.015);
    };

    const burst = (hz: number, q: number, peak: number, dur: number, after = 0) => {
      const t = now + after;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf!;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(hz * jitter, t);
      f.Q.value = q;
      src.connect(f).connect(env(t, peak, dur));
      src.start(t, Math.random());
      track(src);
      src.stop(t + dur + 0.015);
    };

    switch (name) {
      case 'card':
        burst(1650, 1.1, 0.24, 0.075);
        tone(220, 110, 0.14, 0.06, 0.006, 'sine');
        break;
      case 'chip':
        tone(1180, 1080, 0.18, 0.14, 0, 'sine');
        tone(2120, 1980, 0.08, 0.11, 0.004, 'sine');
        burst(2400, 2.2, 0.14, 0.032);
        break;
      case 'uv':
        tone(140, 295, 0.16, 0.42, 0, 'sine');
        tone(280, 590, 0.07, 0.36, 0.04, 'triangle');
        burst(900, 3.0, 0.1, 0.28, 0.05);
        break;
      case 'spin': {
        // Metallic revolver cylinder ratchet slowing down naturally
        const ticks = [0, 0.07, 0.15, 0.24, 0.35, 0.48, 0.64, 0.84, 1.08, 1.35];
        const duration = (spin?.durationMs ?? 1725) / 1000;
        const elapsed = (spin?.offsetMs ?? 0) / 1000;
        for (const tick of ticks) {
          const scheduled = (tick / 1.35) * (duration - 0.08) - elapsed;
          if (scheduled < -0.02) continue;
          const dt = Math.max(0, scheduled);
          burst(2350, 4.2, 0.22, 0.028, dt);
          tone(860, 480, 0.11, 0.03, dt, 'triangle');
        }
        break;
      }
      case 'click':
        // Crisp dry metallic empty-chamber click
        burst(2600, 3.2, 0.34, 0.035);
        tone(960, 340, 0.22, 0.045, 0.004, 'triangle');
        tone(420, 280, 0.14, 0.09, 0.02, 'sine');
        break;
      case 'bang':
        // Punchy low-end revolver gunshot (warm & cinematic, never piercing)
        burst(680, 0.65, 0.9, 0.32);
        burst(1600, 0.9, 0.45, 0.16);
        tone(145, 34, 0.85, 0.44, 0, 'sine');
        tone(92, 28, 0.6, 0.58, 0.02, 'triangle');
        break;
      case 'vest':
        burst(1250, 2.5, 0.36, 0.14);
        tone(520, 180, 0.3, 0.22, 0, 'triangle');
        tone(840, 620, 0.16, 0.28, 0.03, 'sine');
        break;
      case 'sticker':
        tone(340, 640, 0.16, 0.09, 0, 'sine');
        burst(1400, 1.5, 0.14, 0.045, 0.01);
        break;
      case 'knock':
        tone(135, 68, 0.5, 0.15, 0, 'sine');
        burst(850, 1.2, 0.28, 0.055);
        tone(125, 64, 0.34, 0.14, 0.13, 'sine');
        burst(820, 1.2, 0.2, 0.05, 0.13);
        break;
      case 'item':
        tone(440, 660, 0.18, 0.16, 0, 'sine');
        tone(660, 880, 0.14, 0.2, 0.07, 'sine');
        break;
      case 'win':
        tone(392, 392, 0.18, 0.24, 0, 'triangle');
        tone(494, 494, 0.18, 0.26, 0.11, 'triangle');
        tone(587, 587, 0.22, 0.42, 0.22, 'triangle');
        break;
    }
    return () => {
      for (const source of sources) {
        if (this.active.delete(source)) source.stop();
      }
      sources.clear();
    };
  }
}

export const sound = new SoundEngine();
