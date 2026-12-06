/**
 * Generative background music + gesture sound effects, synthesised with the
 * Web Audio API (no audio files, no microphone). Off by default; the
 * AudioContext is only created from a user gesture (required on iOS).
 *
 *  - pad: slow, detuned chords through a low-pass filter and a synthetic reverb
 *  - sparkles: sparse pentatonic bell notes, randomly panned
 *  - sfx: chime arpeggio on shape change, filtered noise swoosh on explode
 */
const CHORDS = [
  [48, 55, 64, 71, 74], // Cmaj9
  [45, 52, 60, 67, 71], // Am9
  [41, 48, 57, 64, 67], // Fmaj9
  [43, 50, 59, 62, 69], // G6/9
];
const BELLS = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93];
const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export class AmbientAudio {
  enabled = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private reverb!: ConvolverNode;
  private timer = 0;
  private nextChordAt = 0;
  private nextBellAt = 0;
  private chord = 0;

  /** must be called from a user gesture the first time */
  async setEnabled(on: boolean) {
    this.enabled = on;
    if (on) {
      this.ensure();
      const ctx = this.ctx!;
      if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
      this.master.gain.cancelScheduledValues(ctx.currentTime);
      this.master.gain.setTargetAtTime(0.9, ctx.currentTime, 0.6);
      if (!this.timer) {
        this.nextChordAt = ctx.currentTime + 0.05;
        this.nextBellAt = ctx.currentTime + 1.5;
        this.timer = window.setInterval(() => this.schedule(), 200);
      }
    } else if (this.ctx) {
      const ctx = this.ctx;
      this.master.gain.cancelScheduledValues(ctx.currentTime);
      this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      clearInterval(this.timer);
      this.timer = 0;
      // suspend after the fade to save battery
      window.setTimeout(() => {
        if (!this.enabled && ctx.state === 'running') ctx.suspend().catch(() => undefined);
      }, 1500);
    }
  }

  /** pause while the tab is hidden */
  setHidden(hidden: boolean) {
    if (!this.ctx || !this.enabled) return;
    if (hidden) this.ctx.suspend().catch(() => undefined);
    else this.ctx.resume().catch(() => undefined);
  }

  get state(): string {
    return this.ctx?.state ?? 'none';
  }

  private ensure() {
    if (this.ctx) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: 'playback' });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(comp).connect(ctx.destination);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = impulse(ctx, 3.8, 2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.reverb.connect(wet).connect(this.master);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.32;
    this.musicBus.connect(this.master);
    this.musicBus.connect(this.reverb);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.5;
    this.sfxBus.connect(this.master);
    this.sfxBus.connect(this.reverb);
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const horizon = ctx.currentTime + 0.5;
    while (this.nextChordAt < horizon) {
      this.pad(CHORDS[this.chord % CHORDS.length], this.nextChordAt, 9);
      this.chord++;
      this.nextChordAt += 8;
    }
    while (this.nextBellAt < horizon) {
      const notes = CHORDS[(this.chord + CHORDS.length - 1) % CHORDS.length];
      // prefer bell notes that belong to the current chord
      const pool = BELLS.filter((b) => notes.some((n) => (b - n) % 12 === 0));
      const src = pool.length && Math.random() < 0.75 ? pool : BELLS;
      const n = src[Math.floor(Math.random() * src.length)];
      this.bell(n, this.nextBellAt, 0.05 + Math.random() * 0.05, Math.random() * 1.6 - 0.8, this.musicBus);
      this.nextBellAt += 0.7 + Math.random() * 2.2;
    }
  }

  private pad(notes: number[], at: number, dur: number) {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, at);
    lp.frequency.linearRampToValueAtTime(1400, at + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(800, at + dur);
    lp.Q.value = 0.4;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(0.18, at + 2.5);
    env.gain.setValueAtTime(0.18, at + dur - 3.5);
    env.gain.linearRampToValueAtTime(0.0001, at + dur);
    lp.connect(env).connect(this.musicBus);
    for (const n of notes) {
      for (const [type, detune, g] of [['triangle', -6, 0.5], ['sine', 7, 0.6]] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = midi(n);
        o.detune.value = detune;
        const og = ctx.createGain();
        og.gain.value = g / notes.length;
        o.connect(og).connect(lp);
        o.start(at);
        o.stop(at + dur + 0.1);
      }
    }
  }

  private bell(note: number, at: number, gain: number, pan: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 2.4);
    let out: AudioNode = env;
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      env.connect(p);
      out = p;
    }
    out.connect(bus);
    // a sine plus an inharmonic partial gives a soft glass-bell timbre
    for (const [ratio, g] of [[1, 1], [2.76, 0.25], [5.4, 0.08]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = midi(note) * ratio;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(env);
      o.start(at);
      o.stop(at + 2.5);
    }
  }

  /** soft arpeggio when the shape changes */
  chime() {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const notes = CHORDS[(this.chord + CHORDS.length - 1) % CHORDS.length].slice(2);
    notes.forEach((n, i) => this.bell(n + 24, ctx.currentTime + i * 0.07, 0.09, (i - 1) * 0.5, this.sfxBus));
  }

  /** delicate magical chime for ornament creation */
  magicChime() {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const t = ctx.currentTime;
    // ascending sparkle arpeggio
    const notes = [84, 88, 91, 96]; // high C major pentatonic
    notes.forEach((n, i) => {
      this.bell(n, t + i * 0.06, 0.06, (i - 1.5) * 0.4, this.sfxBus);
    });
  }

  /** warm confirmation chime for saving blessing card */
  saveChime() {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const t = ctx.currentTime;
    // descending warm chord: feels like "saved / done"
    const notes = [79, 84, 88, 91, 96];
    notes.forEach((n, i) => {
      this.bell(n, t + i * 0.05, 0.07, (i - 2) * 0.3, this.sfxBus);
    });
    // soft low confirmation tone
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = midi(60);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(g).connect(this.sfxBus);
    o.start(t + 0.25);
    o.stop(t + 1.3);
  }

  /** filtered noise swoosh + low thump on explode */
  burst() {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noise(ctx, 1.6);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(5000, t + 0.35);
    bp.frequency.exponentialRampToValueAtTime(800, t + 1.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    src.connect(bp).connect(g).connect(this.sfxBus);
    src.start(t);
    src.stop(t + 1.6);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.6);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.4, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(og).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.75);
  }

  dispose() {
    clearInterval(this.timer);
    this.timer = 0;
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

function noise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** exponentially decaying stereo noise = cheap, smooth hall reverb */
function impulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}
