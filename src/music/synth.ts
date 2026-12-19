import type { NoteEvent } from "./compose";
import type { LeadSound, MusicSettings, MusicStyle } from "./settings";

/**
 * All sound synthesis (oscillators and filtered noise), shared by the live player and the offline
 * WAV renderer. No samples or audio files.
 */

const mtof = (n: number) => 440 * 2 ** ((n - 69) / 12);

export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const length = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let s = 1234567;
  for (let i = 0; i < length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; data[i] = (s / 0x3fffffff) - 1; }
  return buffer;
}

export function driveCurve(amount = 6): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) { const x = (i / 511.5) - 1; curve[i] = Math.tanh(x * amount); }
  return curve;
}

export class Synth {
  private readonly noise: AudioBuffer;
  private readonly drive: Float32Array<ArrayBuffer>;
  private readonly crunch: Float32Array<ArrayBuffer>;
  /** false for offline rendering: nothing needs cleaning up with timers there. */
  constructor(private readonly ctx: BaseAudioContext, private readonly live = true) {
    this.noise = noiseBuffer(ctx);
    this.drive = driveCurve();
    this.crunch = driveCurve(2.5);
  }

  env(g: GainNode, t: number, peak: number, attack: number, hold: number, release: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
    return t + attack + hold + release + 0.02;
  }

  osc(type: OscillatorType, freq: number, t: number, end: number, out: AudioNode, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.detune.value = detune;
    o.connect(out);
    o.start(t);
    o.stop(end);
    o.onended = () => o.disconnect();
    return o;
  }

  noiseSrc(t: number, end: number, out: AudioNode) {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    n.connect(out);
    n.start(t, Math.random() * 0.5);
    n.stop(end);
    n.onended = () => n.disconnect();
  }

  filter(type: BiquadFilterType, freq: number, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  gain(out: AudioNode) {
    const g = this.ctx.createGain();
    g.connect(out);
    return g;
  }

  sweep(t: number, dur: number, out: AudioNode) {
    const g = this.gain(out);
    const f = this.filter("bandpass", 400, 3);
    f.connect(g);
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(6000, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + dur * 0.9);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    this.noiseSrc(t, t + dur + 0.02, f);
  }

  /** Vibrato on an oscillator's detune (cents), from `t` until `end`. */
  vibrato(o: OscillatorNode, t: number, end: number, rate: number, cents: number, delay = 0) {
    const lfo = this.ctx.createOscillator();
    const depth = this.ctx.createGain();
    lfo.frequency.value = rate;
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(cents, t + Math.max(0.01, delay));
    lfo.connect(depth).connect(o.detune);
    lfo.start(t);
    lfo.stop(end);
    lfo.onended = () => { lfo.disconnect(); depth.disconnect(); };
  }

  /** A short burst of filtered noise (clicks, claps, hats). */
  burst(t: number, type: BiquadFilterType, freq: number, peak: number, release: number, out: AudioNode, q = 0.7) {
    const g = this.gain(out);
    const f = this.filter(type, freq, q);
    f.connect(g);
    const end = this.env(g, t, peak, 0.001, 0.003, release);
    this.noiseSrc(t, end, f);
    return end;
  }

  /** Kick drum: a sine (or square for 8-bit) falling in pitch. */
  private kick(t: number, v: number, from: number, to: number, fall: number, release: number, bus: AudioNode, type: OscillatorType = "sine", peak = 0.9) {
    const g = this.gain(bus);
    const end = this.env(g, t, peak * v, 0.002, 0.02, release);
    const o = this.osc(type, from, t, end, g);
    o.frequency.exponentialRampToValueAtTime(to, t + fall);
    return end;
  }

  voice(e: NoteEvent, t: number, stepDur: number, m: MusicSettings, bus: AudioNode) {
    const ctx = this.ctx;
    // Swing: the off-beat 16th notes come a little late (hiphop, lo-fi).
    const swing = SWING[m.style] ?? 0;
    if (swing && e.step % 2 === 1) t += swing * stepDur;
    if (!bus || t < ctx.currentTime - 0.01) return false;
    const v = e.vel;
    const dur = e.len * stepDur;
    const st = m.style;
    switch (e.voice) {
      case "kick": {
        switch (st) {
          case "techno": this.kick(t, v, 190, 45, 0.1, 0.36, bus, "sine", 1); this.burst(t, "highpass", 3000, 0.18 * v, 0.012, bus); break;
          case "hiphop": this.kick(t, v, 125, 46, 0.18, 0.5, bus); break;
          case "lofi": { const lp = this.filter("lowpass", 900); lp.connect(bus); this.kick(t, v, 110, 48, 0.1, 0.2, lp, "sine", 0.75); break; }
          case "orchestral": {
            // Timpani: a low drum with a long, slightly falling tone.
            this.kick(t, v, 115, 92, 0.25, 0.9, bus, "sine", 0.7);
            this.kick(t, v, 175, 140, 0.25, 0.45, bus, "triangle", 0.18);
            this.burst(t, "lowpass", 600, 0.12 * v, 0.08, bus);
            break;
          }
          case "chiptune": { const lp = this.filter("lowpass", 3000); lp.connect(bus); this.kick(t, v, 260, 55, 0.05, 0.09, lp, "square", 0.35); break; }
          case "rock": this.kick(t, v, 135, 50, 0.1, 0.18, bus); this.burst(t, "highpass", 2500, 0.12 * v, 0.01, bus); break;
          case "dnb": this.kick(t, v, 165, 50, 0.08, 0.16, bus); break;
          case "ambient": this.kick(t, v, 80, 42, 0.2, 0.6, bus, "sine", 0.5); break;
          case "metal": this.kick(t, v, 150, 42, 0.12, 0.12, bus); break;
          default: this.kick(t, v, 150, 42, 0.12, 0.28, bus);
        }
        break;
      }
      case "snare":
      case "ghost": {
        const ghost = e.voice === "ghost";
        if (st === "orchestral") { this.burst(t, "bandpass", 2600, (ghost ? 0.3 : 0.45) * v, 0.06, bus, 1.2); break; }
        if (st === "chiptune") {
          this.burst(t, "highpass", 900, 0.35 * v, 0.09, bus);
          const g = this.gain(bus);
          const end = this.env(g, t, 0.12 * v, 0.001, 0.01, 0.04);
          const o = this.osc("square", 220, t, end, g);
          o.frequency.exponentialRampToValueAtTime(110, t + 0.04);
          break;
        }
        if ((st === "techno" || st === "dance") && !ghost) {
          // Clap: three quick noise bursts and a tail.
          for (const d of [0, 0.011, 0.022]) this.burst(t + d, "bandpass", 1500, 0.32 * v, 0.02, bus, 1.5);
          this.burst(t + 0.03, "bandpass", 1400, 0.25 * v, st === "techno" ? 0.12 : 0.16, bus, 1.2);
          break;
        }
        const release = ghost ? 0.06 : st === "synthwave" ? 0.38 : st === "hiphop" ? 0.2 : st === "rock" || st === "metal" ? 0.18 : 0.16;
        const lofi = st === "lofi";
        const g = this.gain(bus);
        const f = this.filter(lofi ? "bandpass" : "highpass", lofi ? 1800 : 1300, lofi ? 0.8 : 0.7);
        f.connect(g);
        const end = this.env(g, t, (lofi ? 0.32 : 0.45) * v, 0.001, 0.01, release);
        this.noiseSrc(t, end, f);
        const body = this.gain(bus);
        const end2 = this.env(body, t, 0.3 * v, 0.001, 0.005, st === "hiphop" ? 0.1 : 0.08);
        this.osc("triangle", st === "hiphop" ? 200 : st === "rock" ? 180 : 190, t, end2, body);
        break;
      }
      case "hat":
      case "openhat":
      case "crash": {
        const crash = e.voice === "crash";
        let freq = crash ? 5000 : 8000;
        let release = e.voice === "hat" ? 0.035 : e.voice === "openhat" ? 0.22 : 1.4;
        let peak = (crash ? 0.3 : 0.22) * v;
        if (st === "chiptune") { freq = crash ? 3000 : 6000; release = e.voice === "hat" ? 0.02 : release * 0.5; }
        if (st === "lofi") { freq = crash ? 4000 : 6500; peak *= 0.7; }
        if (st === "orchestral" && crash) { release = 2.2; peak *= 0.8; }
        if (st === "techno" && e.voice === "openhat") release = 0.12;
        this.burst(t, "highpass", freq, peak, release, bus);
        break;
      }
      case "bass": {
        const g = this.gain(bus);
        const b = BASS[st] ?? BASS.dance!;
        const f = this.filter("lowpass", b.cutoff, b.q);
        f.connect(g);
        if (b.env) {
          f.frequency.setValueAtTime(b.env, t);
          f.frequency.exponentialRampToValueAtTime(b.cutoff, t + (b.envTime ?? 0.12));
        }
        const hold = b.long ? Math.max(0.05, dur * 0.85) : Math.min(dur * 0.6, 0.12);
        const end = this.env(g, t, b.peak * v, b.attack ?? 0.004, hold, b.release);
        for (const n of e.midi) {
          const o = this.osc(b.type, mtof(n), t, end, f);
          if (st === "hiphop") { o.frequency.setValueAtTime(mtof(n + 2), t); o.frequency.exponentialRampToValueAtTime(mtof(n), t + 0.06); }
          if (st === "dnb") { this.osc("sawtooth", mtof(n), t, end, f, 14); this.osc("sawtooth", mtof(n), t, end, f, -14); }
          if (st === "lofi") this.osc("triangle", mtof(n), t, end, f);
        }
        break;
      }
      case "lead":
      case "sting": {
        const sting = e.voice === "sting";
        const l = sting ? STING : m.lead ? LEAD_SOUND[m.lead] : LEAD[st] ?? LEAD.dance!;
        const g = this.gain(bus);
        const f = this.filter("lowpass", l.cutoff);
        let into: AudioNode = f;
        if (l.drive) {
          const shaper = ctx.createWaveShaper();
          shaper.curve = this.drive;
          const pre = ctx.createGain();
          pre.gain.value = 0.5;
          pre.connect(shaper).connect(f);
          into = pre;
        }
        f.connect(g);
        const end = this.env(g, t, l.peak * v, l.attack, Math.max(0.02, dur * 0.7), l.release);
        for (const n of e.midi) {
          const o = this.osc(l.type, mtof(n), t, end, into);
          if (l.layer) this.osc(l.layer, mtof(n + (l.layerOctave ?? 0) * 12), t, end, into, l.layerDetune ?? 0);
          if (l.vibrato && !sting) this.vibrato(o, t, end, l.vibrato[0], l.vibrato[1], l.vibrato[2]);
        }
        break;
      }
      case "pad": {
        const pd = PAD[st] ?? PAD.dance!;
        const g = this.gain(bus);
        const f = this.filter("lowpass", pd.cutoff);
        f.connect(g);
        const end = this.env(g, t, pd.peak * v, pd.attack, Math.max(0.1, dur - pd.attack), pd.release);
        for (const n of e.midi) for (const [type, detune] of pd.voices) this.osc(type, mtof(n), t, end, f, detune);
        break;
      }
      case "stab": {
        const g = this.gain(bus);
        switch (st) {
          case "funk": {
            const f = this.filter("bandpass", 1300, 2);
            f.connect(g);
            const end = this.env(g, t, 0.22 * v, 0.003, 0.03, 0.08);
            for (const n of e.midi) this.osc("square", mtof(n), t, end, f);
            break;
          }
          case "orchestral": {
            // Brass: the filter opens with the note and closes again.
            const f = this.filter("lowpass", 700, 1.5);
            f.connect(g);
            f.frequency.setValueAtTime(600, t);
            f.frequency.linearRampToValueAtTime(2600, t + 0.06);
            f.frequency.exponentialRampToValueAtTime(1100, t + 0.4);
            const end = this.env(g, t, 0.075 * v, 0.03, Math.max(0.05, dur * 0.8), 0.25);
            for (const n of e.midi) { this.osc("sawtooth", mtof(n), t, end, f, -5); this.osc("sawtooth", mtof(n), t, end, f, 5); }
            break;
          }
          case "chiptune": {
            const end = this.env(g, t, 0.07 * v, 0.001, Math.max(0.01, dur * 0.6), 0.03);
            for (const n of e.midi) this.osc("square", mtof(n), t, end, g);
            break;
          }
          case "hiphop":
          case "lofi": {
            // Electric piano: a sine with a bell-like overtone that dies away.
            const f = this.filter("lowpass", st === "lofi" ? 1700 : 2600);
            f.connect(g);
            const end = this.env(g, t, 0.1 * v, 0.004, 0.02, Math.max(0.3, dur));
            for (const n of e.midi) { this.osc("sine", mtof(n), t, end, f); this.osc("triangle", mtof(n + 12), t, Math.min(end, t + 0.25), f, st === "lofi" ? 8 : 0); }
            break;
          }
          case "techno": {
            const f = this.filter("lowpass", 1100, 5);
            f.connect(g);
            const end = this.env(g, t, 0.08 * v, 0.002, 0.03, 0.12);
            for (const n of e.midi) this.osc("sawtooth", mtof(n - 12), t, end, f);
            break;
          }
          default: {
            const f = this.filter("lowpass", 2200);
            f.connect(g);
            const end = this.env(g, t, 0.09 * v, 0.003, 0.08, 0.08);
            for (const n of e.midi) this.osc("sawtooth", mtof(n), t, end, f);
          }
        }
        break;
      }
      case "guitar": {
        const rock = st === "rock";
        const g = this.gain(bus);
        const lp = this.filter("lowpass", rock ? 3400 : 2800);
        const shaper = ctx.createWaveShaper();
        shaper.curve = rock ? this.crunch : this.drive;
        shaper.connect(lp).connect(g);
        const pre = ctx.createGain();
        pre.gain.value = 0.6;
        pre.connect(shaper);
        const end = this.env(g, t, (rock ? 0.14 : 0.16) * v, 0.003, Math.min(dur * 0.8, rock ? 0.22 : 0.06), rock ? 0.12 : 0.07);
        for (const n of e.midi) this.osc("sawtooth", mtof(n), t, end, pre, (n % 2) * 6);
        if (this.live) setTimeout(() => { pre.disconnect(); shaper.disconnect(); }, (end - ctx.currentTime) * 1000 + 200);
        break;
      }
      case "riser":
        this.sweep(t, dur, bus);
        break;
    }
    return true;
  }
}

type Osc = OscillatorType;
const SWING: Partial<Record<MusicStyle, number>> = { hiphop: 0.16, lofi: 0.22 };

interface BassTone { type: Osc; cutoff: number; q: number; peak: number; release: number; attack?: number; long?: boolean; env?: number; envTime?: number }
const BASS: Partial<Record<MusicStyle, BassTone>> = {
  dance: { type: "sawtooth", cutoff: 500, q: 1, peak: 0.5, release: 0.08 },
  funk: { type: "square", cutoff: 280, q: 6, peak: 0.5, release: 0.08, env: 1400 },
  ballad: { type: "sine", cutoff: 500, q: 1, peak: 0.5, release: 0.4, long: true },
  metal: { type: "sawtooth", cutoff: 700, q: 1, peak: 0.5, release: 0.08 },
  ambient: { type: "sine", cutoff: 400, q: 0.7, peak: 0.42, release: 1.4, attack: 0.3, long: true },
  orchestral: { type: "sawtooth", cutoff: 520, q: 0.8, peak: 0.42, release: 0.35, attack: 0.07, long: true },
  chiptune: { type: "triangle", cutoff: 6000, q: 0.5, peak: 0.6, release: 0.03 },
  rock: { type: "sawtooth", cutoff: 850, q: 1, peak: 0.5, release: 0.06, long: true },
  hiphop: { type: "sine", cutoff: 300, q: 0.7, peak: 0.75, release: 0.3, long: true },
  lofi: { type: "sine", cutoff: 380, q: 0.7, peak: 0.55, release: 0.25, long: true },
  techno: { type: "sawtooth", cutoff: 220, q: 13, peak: 0.42, release: 0.06, env: 2600, envTime: 0.14 },
  dnb: { type: "sawtooth", cutoff: 520, q: 1.5, peak: 0.3, release: 0.15, long: true },
  synthwave: { type: "sawtooth", cutoff: 900, q: 2, peak: 0.42, release: 0.06, env: 1800, envTime: 0.08 },
};

interface LeadTone { type: Osc; cutoff: number; peak: number; attack: number; release: number; layer?: Osc; layerOctave?: number; layerDetune?: number; vibrato?: [rate: number, cents: number, delay: number]; drive?: boolean }
const STING: LeadTone = { type: "triangle", cutoff: 2600, peak: 0.22, attack: 0.005, release: 0.08 };
/** The melody sounds a maker can pick (settings.ts LEAD_SOUNDS): synthesizer colours, not real instruments. */
const LEAD_SOUND: Record<LeadSound, LeadTone> = {
  // Bell: a sine with a soft sine two octaves up, quick attack, long ring.
  bell: { type: "sine", cutoff: 7000, peak: 0.2, attack: 0.002, release: 1.1, layer: "sine", layerOctave: 2, layerDetune: 3 },
  // Flute-like: soft attack, gentle vibrato after a moment, no edge.
  flute: { type: "sine", cutoff: 2600, peak: 0.22, attack: 0.06, release: 0.18, layer: "triangle", layerDetune: 4, vibrato: [5, 10, 0.18] },
  // Keys: a triangle with a sine an octave up, a short decay like an electric piano.
  keys: { type: "triangle", cutoff: 3200, peak: 0.2, attack: 0.004, release: 0.45, layer: "sine", layerOctave: 1, layerDetune: 2 },
  // Pluck: a bright saw through a low filter, very short.
  pluck: { type: "sawtooth", cutoff: 1500, peak: 0.16, attack: 0.002, release: 0.06 },
};
const LEAD: Partial<Record<MusicStyle, LeadTone>> = {
  dance: { type: "sawtooth", cutoff: 2600, peak: 0.12, attack: 0.005, release: 0.08 },
  funk: { type: "square", cutoff: 2600, peak: 0.12, attack: 0.005, release: 0.08 },
  ballad: { type: "triangle", cutoff: 2200, peak: 0.24, attack: 0.04, release: 0.35, vibrato: [5, 6, 0] },
  metal: { type: "sawtooth", cutoff: 2600, peak: 0.12, attack: 0.005, release: 0.08 },
  ambient: { type: "sine", cutoff: 5000, peak: 0.2, attack: 0.004, release: 1.6, layer: "sine", layerOctave: 2, layerDetune: 4 },
  orchestral: { type: "triangle", cutoff: 1900, peak: 0.16, attack: 0.07, release: 0.3, layer: "sawtooth", layerDetune: 6, vibrato: [5.2, 12, 0.15] },
  chiptune: { type: "square", cutoff: 9000, peak: 0.08, attack: 0.002, release: 0.03, vibrato: [7, 25, 0.12] },
  rock: { type: "sawtooth", cutoff: 3000, peak: 0.11, attack: 0.004, release: 0.12, drive: true, vibrato: [5.5, 15, 0.1] },
  hiphop: { type: "triangle", cutoff: 2000, peak: 0.18, attack: 0.01, release: 0.2 },
  lofi: { type: "triangle", cutoff: 1400, peak: 0.2, attack: 0.012, release: 0.25, vibrato: [0.7, 12, 0] },
  techno: { type: "square", cutoff: 1700, peak: 0.08, attack: 0.002, release: 0.05 },
  dnb: { type: "sawtooth", cutoff: 3200, peak: 0.1, attack: 0.01, release: 0.25, layer: "sawtooth", layerDetune: 10 },
  synthwave: { type: "sawtooth", cutoff: 3000, peak: 0.09, attack: 0.02, release: 0.3, layer: "sawtooth", layerDetune: -12, vibrato: [5, 10, 0.2] },
};

interface PadTone { cutoff: number; peak: number; attack: number; release: number; voices: [Osc, number][] }
const PAD: Partial<Record<MusicStyle, PadTone>> = {
  dance: { cutoff: 1400, peak: 0.07, attack: 0.25, release: 0.8, voices: [["sawtooth", -7], ["sawtooth", 7]] },
  ballad: { cutoff: 1400, peak: 0.07, attack: 0.25, release: 0.8, voices: [["sawtooth", -7], ["triangle", 7]] },
  ambient: { cutoff: 1100, peak: 0.11, attack: 1.2, release: 2.5, voices: [["triangle", -6], ["sine", 6], ["triangle", 1200]] },
  orchestral: { cutoff: 2300, peak: 0.045, attack: 0.35, release: 0.9, voices: [["sawtooth", -11], ["sawtooth", 0], ["sawtooth", 11]] },
  synthwave: { cutoff: 2000, peak: 0.06, attack: 0.15, release: 1, voices: [["sawtooth", -15], ["sawtooth", 15], ["square", -1200]] },
  dnb: { cutoff: 1000, peak: 0.07, attack: 0.5, release: 1, voices: [["sawtooth", -9], ["sawtooth", 9]] },
};
