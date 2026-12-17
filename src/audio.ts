/* Fully synthesized sound effects and original procedural music. No external audio files. */

export type MusicMode = 'off' | 'menu' | 'match';

type Bus = AudioNode;

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private windGain!: GainNode;
  private stormGain!: GainNode;
  private wetGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private musicMode: MusicMode = 'off';
  private musicTimer: number | null = null;
  private nextStepTime = 0;
  private step = 0;
  private pendingMode: MusicMode = 'off';
  musicVolume = 0.5;
  sfxVolume = 0.8;

  /** Resume a suspended/interrupted context without ever throwing or leaking a rejected promise. */
  private resumeCtx(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      try {
        const p = ctx.resume() as Promise<void> | undefined;
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      } catch {
        // Some embedded browsers reject resume() synchronously; ignore.
      }
    }
  }

  unlock(): void {
    if (this.ctx) {
      this.resumeCtx();
      return;
    }
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(ctx.destination);

      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = this.musicVolume;
      this.musicBus.connect(this.master);

      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = this.sfxVolume;
      this.sfxBus.connect(this.master);

      // Noise buffer
      const len = ctx.sampleRate * 2;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      // Simple echo send for music arps
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.27;
      const fb = ctx.createGain();
      fb.gain.value = 0.28;
      delay.connect(fb);
      fb.connect(delay);
      this.wetGain = ctx.createGain();
      this.wetGain.gain.value = 0.22;
      delay.connect(this.wetGain);
      this.wetGain.connect(this.musicBus);

      // Continuous wind noise
      const wind = ctx.createBufferSource();
      wind.buffer = this.noiseBuf;
      wind.loop = true;
      const wf = ctx.createBiquadFilter();
      wf.type = 'bandpass';
      wf.frequency.value = 520;
      wf.Q.value = 0.7;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      wind.connect(wf);
      wf.connect(this.windGain);
      this.windGain.connect(this.sfxBus);
      wind.start();

      // Continuous storm rumble
      const stormGain = ctx.createGain();
      stormGain.gain.value = 0;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 210;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 47;
      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      osc2.frequency.value = 71.3;
      const ng = ctx.createGain();
      ng.gain.value = 0.16;
      const sn = ctx.createBufferSource();
      sn.buffer = this.noiseBuf;
      sn.loop = true;
      const nf = ctx.createBiquadFilter();
      nf.type = 'lowpass';
      nf.frequency.value = 300;
      sn.connect(nf);
      nf.connect(ng);
      ng.connect(lp);
      osc.connect(lp);
      osc2.connect(lp);
      lp.connect(stormGain);
      stormGain.connect(this.sfxBus);
      osc.start();
      osc2.start();
      sn.start();
      this.stormGain = stormGain;

      // Browsers often create the context in 'suspended' state until a gesture resumes it.
      this.resumeCtx();
      if (this.pendingMode !== 'off') this.setMusicMode(this.pendingMode);
    } catch (err) {
      console.warn('Audio unavailable', err);
      this.ctx = null;
    }
  }

  setVolumes(music: number, sfx: number): void {
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    if (!this.ctx || !this.musicBus || !this.sfxBus) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(this.musicVolume, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.sfxVolume, t, 0.05);
  }

  // ---------------------------------------------------------------- primitives

  private tone(
    freq: number, dur: number, type: OscillatorType, gain: number, when = 0, slideTo?: number,
    bus: Bus | null = null, attack = 0.005,
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(bus ?? this.sfxBus);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  private noise(
    dur: number, gain: number, type: BiquadFilterType, freq: number, q = 1, when = 0, bus: Bus | null = null,
    slideTo?: number, attack = 0.003,
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (slideTo !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(bus ?? this.sfxBus);
    src.start(t, Math.random() * 1.2);
    src.stop(t + dur + 0.03);
  }

  private pluck(freq: number, dur: number, gain: number, type: OscillatorType, when: number, sendWet = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.musicBus);
    if (sendWet) g.connect(this.wetGain);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // ---------------------------------------------------------------- SFX

  sfx(name: string, opts: { vol?: number; rate?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx) return;
    // Do not queue sounds while the context is suspended (they would all burst out on resume).
    if (ctx.state !== 'running') { this.resumeCtx(); return; }
    const v = opts.vol ?? 1;
    const r = opts.rate ?? 1;
    switch (name) {
      case 'click':
        this.tone(600, 0.06, 'triangle', 0.16 * v, 0, 900);
        break;
      case 'hover':
        this.tone(880, 0.035, 'sine', 0.05 * v);
        break;
      case 'pickup':
        this.tone(620, 0.07, 'triangle', 0.16 * v, 0, 0, null, 0.005);
        this.tone(930, 0.09, 'triangle', 0.14 * v, 0.055);
        break;
      case 'ammo':
        this.noise(0.04, 0.12 * v, 'bandpass', 2200, 2);
        this.tone(420, 0.05, 'square', 0.05 * v);
        break;
      case 'equip':
        this.noise(0.05, 0.12 * v, 'highpass', 1300, 1);
        this.tone(320, 0.06, 'triangle', 0.1 * v, 0.02, 520);
        break;
      case 'empty':
        this.tone(190, 0.05, 'square', 0.08 * v, 0, 130);
        break;
      case 'chest':
        [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.24, 'triangle', 0.13 * v, i * 0.065));
        this.noise(0.35, 0.12 * v, 'highpass', 4200, 0.8, 0.05);
        break;
      case 'open':
        this.noise(0.22, 0.12 * v, 'bandpass', 500, 1.2, 0, null, 1400);
        break;
      case 'healDone':
        [520, 660, 880].forEach((f, i) => this.tone(f, 0.16, 'sine', 0.12 * v, i * 0.07));
        break;
      case 'healUse':
        this.noise(0.25, 0.06 * v, 'bandpass', 600, 2, 0, null, 1600);
        break;
      case 'reload':
        this.noise(0.05, 0.15 * v, 'bandpass', 1700, 2);
        this.tone(260, 0.05, 'square', 0.05 * v, 0.07);
        this.noise(0.05, 0.15 * v, 'bandpass', 2300, 2, 0.28);
        break;
      case 'shoot_pistol':
        this.noise(0.09, 0.34 * v, 'bandpass', 1500 * r, 0.8);
        this.tone(190, 0.11, 'sine', 0.3 * v, 0, 65);
        this.noise(0.2, 0.08 * v, 'highpass', 3200, 1, 0.01);
        break;
      case 'shoot_smg':
        this.noise(0.055, 0.26 * v, 'bandpass', 1900 * r, 0.8);
        this.tone(230, 0.055, 'square', 0.15 * v, 0, 95);
        break;
      case 'shoot_ar':
        this.noise(0.095, 0.34 * v, 'bandpass', 1300 * r, 0.8);
        this.tone(160, 0.1, 'sine', 0.32 * v, 0, 58);
        this.noise(0.22, 0.07 * v, 'highpass', 2600, 1, 0.01);
        break;
      case 'shoot_shotgun':
        this.noise(0.28, 0.5 * v, 'lowpass', 1300 * r, 0.7);
        this.tone(115, 0.28, 'sine', 0.42 * v, 0, 38);
        this.noise(0.4, 0.1 * v, 'highpass', 2000, 1, 0.02);
        break;
      case 'shoot_sniper':
        this.noise(0.42, 0.52 * v, 'bandpass', 850 * r, 0.6);
        this.tone(100, 0.38, 'sine', 0.5 * v, 0, 32);
        this.noise(0.5, 0.14 * v, 'lowpass', 900, 1, 0.08);
        this.noise(0.5, 0.07 * v, 'highpass', 2600, 1, 0.18);
        break;
      case 'hitmarker':
        this.tone(1180, 0.045, 'triangle', 0.2 * v, 0, 1520);
        break;
      case 'headshot':
        this.tone(1400, 0.05, 'triangle', 0.22 * v, 0, 1900);
        this.tone(1900, 0.08, 'sine', 0.14 * v, 0.045);
        break;
      case 'kill':
        [660, 880, 1320].forEach((f, i) => this.tone(f * r, 0.12, 'triangle', 0.17 * v, i * 0.06));
        break;
      case 'hurt':
        this.noise(0.16, 0.25 * v, 'lowpass', 480, 0.8);
        this.tone(115, 0.18, 'sine', 0.2 * v, 0, 66);
        break;
      case 'hitWorld':
        this.noise(0.055, 0.13 * v, 'bandpass', 2300 * r, 1.5);
        break;
      case 'harvest':
        this.noise(0.075, 0.24 * v, 'lowpass', 520 * r, 1.2);
        this.tone(155 * r, 0.075, 'triangle', 0.16 * v, 0, 90 * r);
        break;
      case 'buildWood':
        this.noise(0.09, 0.28 * v, 'bandpass', 720 * r, 1.2);
        this.tone(200 * r, 0.1, 'triangle', 0.18 * v, 0, 130);
        break;
      case 'buildBrick':
        this.noise(0.11, 0.3 * v, 'bandpass', 420 * r, 1.0);
        this.tone(130 * r, 0.11, 'triangle', 0.22 * v, 0, 75);
        break;
      case 'buildMetal':
        this.noise(0.1, 0.24 * v, 'bandpass', 1500 * r, 2.4);
        this.tone(520 * r, 0.16, 'triangle', 0.13 * v, 0, 460);
        break;
      case 'buildBreak':
        this.noise(0.24, 0.36 * v, 'lowpass', 620, 0.9, 0, null, 180);
        this.tone(130, 0.22, 'sawtooth', 0.14 * v, 0, 48);
        break;
      case 'land':
        this.noise(0.2, 0.32 * v, 'lowpass', 300, 0.8);
        this.tone(80, 0.2, 'sine', 0.3 * v, 0, 45);
        break;
      case 'jump':
        this.tone(300, 0.09, 'sine', 0.08 * v, 0, 470);
        break;
      case 'glider':
        this.noise(0.55, 0.3 * v, 'bandpass', 350, 0.7, 0, null, 1500);
        this.tone(320, 0.25, 'sine', 0.08 * v, 0.05, 520);
        break;
      case 'dropShip':
        this.noise(1.2, 0.2 * v, 'lowpass', 240, 0.8, 0, null, 420);
        break;
      case 'stormWarn':
        this.tone(220, 0.35, 'sawtooth', 0.08 * v, 0, 110);
        this.tone(330, 0.35, 'triangle', 0.06 * v, 0.12, 165);
        break;
      case 'stormHit':
        this.noise(0.12, 0.1 * v, 'bandpass', 420, 2);
        this.tone(180, 0.12, 'sawtooth', 0.07 * v, 0, 90);
        break;
      case 'victory':
        [523, 659, 784, 1047, 1319, 1568, 2093].forEach((f, i) => {
          this.tone(f, 0.45, 'triangle', 0.16 * v, i * 0.11);
          this.tone(f / 2, 0.45, 'sine', 0.08 * v, i * 0.11);
        });
        break;
      case 'defeat':
        [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.4, 'triangle', 0.14 * v, i * 0.16, f * 0.94));
        break;
      case 'eliminated':
        this.tone(740, 0.16, 'triangle', 0.14 * v, 0, 370);
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- loops

  setWind(level: number): void {
    if (!this.ctx || !this.windGain) return;
    this.windGain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.24, this.ctx.currentTime, 0.12);
  }

  setStorm(level: number): void {
    if (!this.ctx || !this.stormGain) return;
    this.stormGain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.3, this.ctx.currentTime, 0.2);
  }

  // ---------------------------------------------------------------- music

  setMusicMode(mode: MusicMode): void {
    this.pendingMode = mode;
    if (!this.ctx) return;
    this.musicMode = mode;
    if (mode === 'off') {
      if (this.musicTimer !== null) {
        clearInterval(this.musicTimer);
        this.musicTimer = null;
      }
      return;
    }
    this.step = 0;
    this.nextStepTime = this.ctx.currentTime + 0.12;
    if (this.musicTimer === null) {
      this.musicTimer = window.setInterval(() => this.scheduleMusic(), 40);
    }
  }

  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (!ctx || this.musicMode === 'off' || ctx.state !== 'running') return;
    const bpm = this.musicMode === 'menu' ? 92 : 116;
    const stepDur = 60 / bpm / 2; // eighth notes
    if (this.nextStepTime < ctx.currentTime - 0.5) this.nextStepTime = ctx.currentTime + 0.05;
    while (this.nextStepTime < ctx.currentTime + 0.18) {
      this.scheduleStep(this.step, this.nextStepTime - ctx.currentTime, stepDur);
      this.step = (this.step + 1) % 32;
      this.nextStepTime += stepDur;
    }
  }

  /** Original four-bar progression: Am, F, C, G. */
  private scheduleStep(step: number, when: number, stepDur: number): void {
    const mode = this.musicMode;
    const bar = Math.floor(step / 8) % 4;
    const s = step % 8;
    const chords: number[][] = [
      [57, 60, 64],
      [53, 57, 60],
      [60, 64, 67],
      [55, 59, 62],
    ];
    const chord = chords[bar];
    const root = chord[0];
    const arpPattern = [0, 1, 2, 1, 0, 2, 1, 2];
    if (mode === 'menu') {
      if (s === 0) {
        for (const n of chord) {
          this.pluck(midi(n), stepDur * 8.4, 0.055, 'triangle', when, true);
          this.pluck(midi(n + 12), stepDur * 8.0, 0.018, 'sine', when, true);
        }
      }
      // gentle arpeggio on even steps
      if (s % 2 === 0) {
        const n = chord[arpPattern[s]] + 12 + (s === 6 ? 12 : 0);
        this.pluck(midi(n), stepDur * 2.2, 0.07, 'triangle', when, true);
      }
      if (s === 0 || s === 4) this.pluck(midi(root - 12), stepDur * 3.4, 0.11, 'triangle', when, false);
      if (s === 3 || s === 7) this.pluck(midi(root - 5), stepDur * 1.6, 0.07, 'triangle', when, false);
      if (s === 2 || s === 6) this.noise(0.04, 0.025, 'highpass', 6500, 1, when, this.musicBus);
      if (s === 0) this.tone(midi(root - 24), 0.25, 'sine', 0.12, when, midi(root - 24) * 0.7, this.musicBus);
    } else {
      // Match: pulse, kick, snare, hats, pluck
      if (s === 0) {
        for (const n of chord) this.pluck(midi(n), stepDur * 8.2, 0.035, 'triangle', when, true);
      }
      if (s % 2 === 0) {
        const n = chord[arpPattern[s]] + 12;
        this.pluck(midi(n), stepDur * 1.7, 0.075, 'triangle', when, true);
      } else if (s === 3 || s === 7) {
        const n = chord[arpPattern[s]] + 24;
        this.pluck(midi(n), stepDur * 1.1, 0.045, 'sine', when, true);
      }
      // Bass pulse
      this.pluck(midi(root - 12 + (s === 3 || s === 7 ? 12 : 0)), stepDur * 1.8, s % 2 === 0 ? 0.15 : 0.1, 'sawtooth', when, false);
      // Kick
      if (s === 0 || s === 4) this.tone(120, 0.26, 'sine', 0.34, when, 42, this.musicBus, 0.002);
      // Snare / clap
      if (s === 2 || s === 6) this.noise(0.13, 0.16, 'bandpass', 1900, 0.9, when, this.musicBus);
      // Hats
      if (s % 2 === 1) this.noise(0.035, 0.055, 'highpass', 7200, 1, when, this.musicBus);
      if (s === 5) this.noise(0.025, 0.03, 'highpass', 8200, 1, when + stepDur * 0.5, this.musicBus);
    }
  }
}
