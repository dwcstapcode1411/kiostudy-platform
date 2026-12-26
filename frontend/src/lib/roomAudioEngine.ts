'use client';

export type FocusAmbienceMode = 'OFF' | 'LOFI' | 'RAIN' | 'BROWN_NOISE';
export type RoomSfxType =
  | 'pomodoro_bell'
  | 'countdown_tick'
  | 'answer_correct'
  | 'answer_wrong'
  | 'wheel_tick'
  | 'victory_fanfare';

export interface RoomAudioSettings {
  musicVolume: number; // 0..1 (default 0.30)
  sfxVolume: number; // 0..1 (default 0.50)
  muted: boolean; // default false
  focusAmbience: FocusAmbienceMode;
  isDucking: boolean;
  breakBgmActive: boolean;
}

const STORAGE_KEY = 'kiostudy_room_audio_settings_v1';

type AudioListener = (state: RoomAudioSettings) => void;

class RoomAudioEngine {
  private ctx: AudioContext | null = null;
  private bgmMasterGain: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private sfxMasterGain: GainNode | null = null;

  private musicVolume = 0.3;
  private sfxVolume = 0.5;
  private muted = false;
  private focusAmbience: FocusAmbienceMode = 'OFF';
  private breakBgmActive = false;
  private isDucking = false;
  private duckRestoreTimer: ReturnType<typeof setTimeout> | null = null;

  private activeLoopStoppers: Array<() => void> = [];
  private listeners = new Set<AudioListener>();
  private initializedFromStorage = false;

  private loadFromStorage(): void {
    if (this.initializedFromStorage || typeof window === 'undefined') return;
    this.initializedFromStorage = true;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<RoomAudioSettings>;
      if (typeof parsed.musicVolume === 'number') {
        this.musicVolume = Math.max(0, Math.min(1, parsed.musicVolume));
      }
      if (typeof parsed.sfxVolume === 'number') {
        this.sfxVolume = Math.max(0, Math.min(1, parsed.sfxVolume));
      }
      if (typeof parsed.muted === 'boolean') {
        this.muted = parsed.muted;
      }
      if (
        parsed.focusAmbience &&
        ['OFF', 'LOFI', 'RAIN', 'BROWN_NOISE'].includes(parsed.focusAmbience)
      ) {
        this.focusAmbience = parsed.focusAmbience;
      }
    } catch {
      // Ignore storage errors
    }
  }

  private persist(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          musicVolume: this.musicVolume,
          sfxVolume: this.sfxVolume,
          muted: this.muted,
          focusAmbience: this.focusAmbience,
        })
      );
    } catch {
      // Ignore storage errors
    }
  }

  public getState(): RoomAudioSettings {
    this.loadFromStorage();
    return {
      musicVolume: this.musicVolume,
      sfxVolume: this.sfxVolume,
      muted: this.muted,
      focusAmbience: this.focusAmbience,
      isDucking: this.isDucking,
      breakBgmActive: this.breakBgmActive,
    };
  }

  public subscribe(listener: AudioListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getState();
    this.listeners.forEach((fn) => {
      fn(snapshot);
    });
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    this.loadFromStorage();
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      this.duckGain = this.ctx.createGain();
      this.duckGain.gain.value = 1.0;

      this.bgmMasterGain = this.ctx.createGain();
      this.bgmMasterGain.gain.value = this.muted ? 0 : this.musicVolume;

      this.sfxMasterGain = this.ctx.createGain();
      this.sfxMasterGain.gain.value = this.muted ? 0 : this.sfxVolume;

      this.bgmMasterGain.connect(this.duckGain);
      this.duckGain.connect(this.ctx.destination);
      this.sfxMasterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  public async unlockAudio(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Browser may require direct gesture
      }
    }
    this.syncVolumes();
    this.restartActiveMusicLayer();
  }

  private syncVolumes(): void {
    if (!this.ctx || !this.bgmMasterGain || !this.sfxMasterGain) return;
    const now = this.ctx.currentTime;
    this.bgmMasterGain.gain.setTargetAtTime(this.muted ? 0 : this.musicVolume, now, 0.05);
    this.sfxMasterGain.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, now, 0.04);
  }

  public setMusicVolume(v: number): void {
    this.loadFromStorage();
    this.musicVolume = Math.max(0, Math.min(1, v));
    this.persist();
    this.syncVolumes();
    this.emit();
  }

  public setSfxVolume(v: number): void {
    this.loadFromStorage();
    this.sfxVolume = Math.max(0, Math.min(1, v));
    this.persist();
    this.syncVolumes();
    this.emit();
  }

  public setMuted(muted: boolean): void {
    this.loadFromStorage();
    this.muted = muted;
    this.persist();
    this.syncVolumes();
    this.emit();
  }

  public setFocusAmbience(mode: FocusAmbienceMode): void {
    this.loadFromStorage();
    this.focusAmbience = mode;
    this.persist();
    if (mode !== 'OFF') {
      void this.unlockAudio();
    } else {
      this.restartActiveMusicLayer();
    }
    this.emit();
  }

  public setBreakBgmActive(active: boolean): void {
    if (this.breakBgmActive === active) return;
    this.breakBgmActive = active;
    if (active) {
      void this.unlockAudio();
    } else {
      this.restartActiveMusicLayer();
    }
    this.emit();
  }

  /**
   * Auto-Ducking: khi có người nói qua WebRTC, hạ mượt âm lượng nhạc nền xuống 15% trong 0.2s,
   * và khôi phục mượt sau 0.8s yên lặng.
   */
  public setVoiceDucking(speaking: boolean): void {
    if (speaking) {
      if (this.duckRestoreTimer) {
        clearTimeout(this.duckRestoreTimer);
        this.duckRestoreTimer = null;
      }
      if (!this.isDucking) {
        this.isDucking = true;
        if (this.ctx && this.duckGain) {
          const now = this.ctx.currentTime;
          this.duckGain.gain.cancelScheduledValues(now);
          this.duckGain.gain.setTargetAtTime(0.15, now, 0.06);
        }
        this.emit();
      }
    } else if (this.isDucking && !this.duckRestoreTimer) {
      this.duckRestoreTimer = setTimeout(() => {
        this.duckRestoreTimer = null;
        this.isDucking = false;
        if (this.ctx && this.duckGain) {
          const now = this.ctx.currentTime;
          this.duckGain.gain.cancelScheduledValues(now);
          this.duckGain.gain.setTargetAtTime(1.0, now, 0.22);
        }
        this.emit();
      }, 800);
    }
  }

  private stopMusicLoops(): void {
    for (const stop of this.activeLoopStoppers) {
      try {
        stop();
      } catch {
        // Ignore
      }
    }
    this.activeLoopStoppers = [];
  }

  private restartActiveMusicLayer(): void {
    this.stopMusicLoops();
    if (this.muted || this.musicVolume <= 0.001) return;
    const ctx = this.ctx;
    if (!ctx || !this.bgmMasterGain || ctx.state !== 'running') return;

    // Ưu tiên Lớp 2 (BREAK_BGM) khi Mini-game đang chạy
    if (this.breakBgmActive) {
      this.startBreakBgmLoop(ctx, this.bgmMasterGain);
      return;
    }

    // Lớp 3 (FOCUS_AMBIENCE)
    if (this.focusAmbience === 'LOFI') {
      this.startLofiFocusLoop(ctx, this.bgmMasterGain);
    } else if (this.focusAmbience === 'RAIN') {
      this.startNoiseLoop(ctx, this.bgmMasterGain, 'RAIN');
    } else if (this.focusAmbience === 'BROWN_NOISE') {
      this.startNoiseLoop(ctx, this.bgmMasterGain, 'BROWN');
    }
  }

  private startBreakBgmLoop(ctx: AudioContext, dest: GainNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1150;
    filter.connect(dest);

    // Giai điệu Lo-fi Arcade êm vui (C major pentatonic)
    const chords = [
      [261.63, 329.63, 392.0], // C
      [220.0, 261.63, 329.63], // Am
      [174.61, 220.0, 261.63], // F
      [196.0, 246.94, 293.66], // G
    ];
    const leadNotes = [523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25, 392.0];
    let step = 0;

    const tick = () => {
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      if (step % 4 === 0) {
        const chord = chords[Math.floor(step / 4) % chords.length];
        for (const freq of chord) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now);
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.09, now + 0.08);
          g.gain.exponentialRampToValueAtTime(0.001, now + 1.55);
          osc.connect(g);
          g.connect(filter);
          osc.start(now);
          osc.stop(now + 1.6);
        }
      }
      const leadFreq = leadNotes[step % leadNotes.length];
      const leadOsc = ctx.createOscillator();
      const leadGain = ctx.createGain();
      leadOsc.type = 'sine';
      leadOsc.frequency.setValueAtTime(leadFreq, now);
      leadGain.gain.setValueAtTime(0.001, now);
      leadGain.gain.linearRampToValueAtTime(0.075, now + 0.03);
      leadGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      leadOsc.connect(leadGain);
      leadGain.connect(filter);
      leadOsc.start(now);
      leadOsc.stop(now + 0.38);

      step += 1;
    };

    tick();
    const interval = setInterval(tick, 420);
    this.activeLoopStoppers.push(() => {
      clearInterval(interval);
      filter.disconnect();
    });
  }

  private startLofiFocusLoop(ctx: AudioContext, dest: GainNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 640;
    filter.connect(dest);

    // Hợp âm Lo-fi êm dịu Fmaj7 -> Em7 -> Dm7 -> Cmaj7
    const chords = [
      [174.61, 220.0, 261.63, 329.63],
      [164.81, 196.0, 246.94, 293.66],
      [146.83, 174.61, 220.0, 261.63],
      [130.81, 164.81, 196.0, 246.94],
    ];
    let idx = 0;

    const playChord = () => {
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const chord = chords[idx % chords.length];
      for (const freq of chord) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.085, now + 0.45);
        g.gain.exponentialRampToValueAtTime(0.001, now + 2.75);
        osc.connect(g);
        g.connect(filter);
        osc.start(now);
        osc.stop(now + 2.8);
      }
      idx += 1;
    };

    playChord();
    const interval = setInterval(playChord, 2800);
    this.activeLoopStoppers.push(() => {
      clearInterval(interval);
      filter.disconnect();
    });
  }

  private startNoiseLoop(ctx: AudioContext, dest: GainNode, kind: 'RAIN' | 'BROWN'): void {
    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    if (kind === 'BROWN') {
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i += 1) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 2.4;
      }
    } else {
      for (let i = 0; i < bufferSize; i += 1) {
        data[i] = (Math.random() * 2 - 1) * 0.45;
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const gain = ctx.createGain();
    gain.gain.value = kind === 'BROWN' ? 0.42 : 0.35;

    if (kind === 'RAIN') {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 0.65;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2400;
      src.connect(bp);
      bp.connect(lp);
      lp.connect(gain);
      gain.connect(dest);
      src.start();
      this.activeLoopStoppers.push(() => {
        try {
          src.stop();
        } catch {
          // ignore
        }
        src.disconnect();
        bp.disconnect();
        lp.disconnect();
        gain.disconnect();
      });
    } else {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      src.connect(lp);
      lp.connect(gain);
      gain.connect(dest);
      src.start();
      this.activeLoopStoppers.push(() => {
        try {
          src.stop();
        } catch {
          // ignore
        }
        src.disconnect();
        lp.disconnect();
        gain.disconnect();
      });
    }
  }

  public playSfx(type: RoomSfxType, opts?: { streak?: number }): void {
    this.loadFromStorage();
    if (this.muted || this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const out = this.sfxMasterGain;

    if (type === 'pomodoro_bell') {
      // Chuông thiền dịu êm
      [528, 1056, 792].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(i === 0 ? 0.32 : 0.11, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, now + (i === 0 ? 1.8 : 1.1));
        osc.connect(g);
        g.connect(out);
        osc.start(now);
        osc.stop(now + 1.85);
      });
      return;
    }

    if (type === 'countdown_tick') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.045);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.06);
      return;
    }

    if (type === 'answer_correct') {
      const streak = Math.max(0, Math.min(8, Number(opts?.streak || 0)));
      const pitchMult = Math.pow(1.05946, streak);
      const notes = [523.25 * pitchMult, 659.25 * pitchMult, 783.99 * pitchMult];
      notes.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const t0 = now + idx * 0.065;
        osc.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.24, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
        osc.connect(g);
        g.connect(out);
        osc.start(t0);
        osc.stop(t0 + 0.3);
      });
      return;
    }

    if (type === 'answer_wrong') {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 650;
      lp.connect(out);

      [250, 205].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        const t0 = now + idx * 0.11;
        osc.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(0.2, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
        osc.connect(g);
        g.connect(lp);
        osc.start(t0);
        osc.stop(t0 + 0.2);
      });
      return;
    }

    if (type === 'wheel_tick') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.025);
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.035);
      return;
    }

    if (type === 'victory_fanfare') {
      const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      fanfare.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        const t0 = now + idx * 0.095;
        osc.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.24, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + (idx === fanfare.length - 1 ? 0.65 : 0.26));
        osc.connect(g);
        g.connect(out);
        osc.start(t0);
        osc.stop(t0 + 0.7);
      });
    }
  }

  public stopAll(): void {
    this.breakBgmActive = false;
    this.stopMusicLoops();
    if (this.duckRestoreTimer) {
      clearTimeout(this.duckRestoreTimer);
      this.duckRestoreTimer = null;
    }
    this.isDucking = false;
    if (this.ctx && this.duckGain) {
      this.duckGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
    }
    this.emit();
  }
}

export const roomAudioEngine = new RoomAudioEngine();
