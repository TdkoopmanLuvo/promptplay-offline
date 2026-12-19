"use client";

import { outroEvents, STEPS_PER_BAR, stingEvents, type NoteEvent } from "./compose";
import { CUE_SECONDS, endScreenEvents, gameBarEvents, OUTRO_BARS, startBarsFor } from "./soundtrack";
import { encodeMusic, type MusicSettings } from "./settings";
import { adaptivePackFor, adaptiveTarget, AdaptiveRun } from "./adaptive";

export type AiUsage = { code: string; heard: { calm: number; normal: number; intense: number }; accents: { fill: number; ending: number } };
import { Synth } from "./synth";

/**
 * One Web Audio music player per page. It synthesises every sound in the
 * browser (oscillators, filtered noise); there are no audio files and no
 * stream from the server.
 *
 * Timing: the song is anchored to a clock in milliseconds (game time for a
 * local game, the estimated server time in a live room). Bar 0 starts at
 * `startAt` on that clock. Every device that uses the same settings and the
 * same anchor schedules the same notes at the same moment.
 *
 * Only one song can be active: `play()` always stops the previous one first,
 * so a restart or rematch never layers two copies.
 */

export type Clock = () => number;

interface Song {
  m: MusicSettings;
  key: string;
  clock: Clock;
  startAt: number;
  /** AudioContext time of step 0. */
  startCtx: number;
  nextStep: number;
  rush: boolean;
  /** Last seconds of a timed round: the busy groove (game music only). */
  finale: boolean;
  /** A game moment is coming: build-up bars (game music only). */
  cue: boolean;
  /** Global step at which the outro plays; after it only the end-screen loop (when chosen). */
  endStep: number | null;
  /** Keep a quiet end-screen loop playing after the closing chord (game music with `end: "loop"`). */
  endLoop: boolean;
  lastSting: number;
  /** Per-song output, so stopping a song silences only its own notes. */
  out: GainNode | null;
  /** A whole song (Muziek maken): notes per bar, null after the last bar. Absent for game music. */
  bars: ((bar: number) => NoteEvent[] | null) | null;
  /** Game music with an adaptive AI soundtrack (adaptive.ts): its layers play instead of the synthesizer. */
  ai: AdaptiveRun | null;
}

export interface MusicStatus {
  supported: boolean;
  unlocked: boolean;
  contextState: string;
  enabled: boolean;
  volume: number;
  playing: boolean;
  key: string | null;
  style: string | null;
  bpm: number | null;
  schedulers: number;
  notesScheduled: number;
  rush: boolean;
  finale: boolean;
  ended: boolean;
  /** The quiet end-screen loop is playing. */
  endScreen: boolean;
  /** Clock time (ms) of bar 0: the same on every device in a room. */
  startAt: number | null;
  /** Seconds since bar 0 on the song's clock (negative during a count-in). */
  elapsedSec: number | null;
  /** Adaptive AI soundtrack: the layer the game calls for, and the one you mostly hear. Null without one. */
  ai: { target: string | null; audible: string; fills: number; endings: number } | null;
}

const PREFS_KEY = "promptplay.music.v1";
const LOOKAHEAD_S = 0.12;
const TIMER_MS = 25;

type AudioCtor = typeof AudioContext;

class MusicPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private synth: Synth | null = null;
  private song: Song | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private notes = 0;
  private paused = false;
  private listeners = new Set<() => void>();
  private barCache: { key: string; events: NoteEvent[] } = { key: "", events: [] };
  enabled = true;
  volume = 0.7;

  constructor() {
    if (typeof window === "undefined") return;
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as { enabled?: unknown; volume?: unknown } | null;
      if (typeof raw?.enabled === "boolean") this.enabled = raw.enabled;
      if (typeof raw?.volume === "number" && raw.volume >= 0 && raw.volume <= 1) this.volume = raw.volume;
    } catch { /* Defaults when storage is blocked. */ }
  }

  get supported(): boolean {
    return typeof window !== "undefined" && Boolean(window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext);
  }

  /**
   * Must run inside a tap or click handler: iPhone only allows sound that is
   * started from a user gesture. Safe to call often.
   */
  unlock(): void {
    if (!this.supported || !this.enabled) return;
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    // Safari 17+: play even when the ring/silent switch is on silent, like a media player.
    try { if (nav.audioSession) nav.audioSession.type = "playback"; } catch { /* Older Safari. */ }
    if (!this.ctx) {
      const Ctor: AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext: AudioCtor }).webkitAudioContext;
      const ctx = new Ctor({ latencyHint: "interactive" });
      this.ctx = ctx;
      this.bus = ctx.createDynamicsCompressor();
      this.bus.threshold.value = -16;
      this.bus.knee.value = 6;
      this.bus.ratio.value = 6;
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.bus.connect(this.master).connect(ctx.destination);
      this.master.connect(this.analyser);
      this.synth = new Synth(ctx);
      ctx.onstatechange = () => this.emit();
      this.reanchor();
    }
    const ctx = this.ctx;
    // A silent one-sample buffer, started inside the gesture, unlocks older iOS versions.
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, 22050);
    silent.connect(ctx.destination);
    silent.start(0);
    if (ctx.state !== "running") void ctx.resume().then(() => { this.reanchor(); this.emit(); }).catch(() => this.emit());
    this.emit();
  }

  private lastAiUsage: AiUsage | null = null;

  private usageOf(song: { m: MusicSettings; ai: AdaptiveRun | null }): AiUsage | null {
    if (!song.ai) return null;
    return { code: encodeMusic(song.m), heard: song.ai.heardSeconds(), accents: { ...song.ai.played } };
  }

  /**
   * How the AI soundtrack was used in the current (or last) round: seconds per layer and accents played. Stays
   * on this device; it is only sent when the player rates the soundtrack and agrees to share it.
   */
  aiUsage(code: string): AiUsage | null {
    const now = this.song?.ai ? this.usageOf(this.song) : null;
    const u = now ?? this.lastAiUsage;
    return u && u.code === code ? u : null;
  }

  /** Start a song. Replaces any song that is playing. */
  play(m: MusicSettings, options: { startAt: number; clock: Clock; key: string; bars?: (bar: number) => NoteEvent[] | null }): void {
    if (this.song?.key === options.key && this.song.endStep === null) return; // same round: keep playing, never twice
    this.stop();
    this.song = { m, key: options.key, clock: options.clock, startAt: options.startAt, startCtx: 0, nextStep: Number.NEGATIVE_INFINITY, rush: false, finale: false, cue: false, endStep: null, endLoop: !options.bars && m.end === "loop", lastSting: -1, out: null, bars: options.bars ?? null, ai: null };
    const pack = options.bars ? null : adaptivePackFor(encodeMusic(m));
    if (pack && this.ctx && this.bus) this.song.ai = new AdaptiveRun(this.ctx, pack, this.songOut(this.song));
    this.paused = false;
    this.reanchor();
    this.startTimer();
    this.emit();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.song?.ai) this.lastAiUsage = this.usageOf(this.song);
    this.song?.ai?.stop();
    const out = this.song?.out;
    if (out && this.ctx) {
      // Fade this song's already scheduled notes out quickly, then detach it.
      const now = this.ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(0, now + 0.04);
      setTimeout(() => out.disconnect(), 120);
    }
    this.song = null;
    this.emit();
  }

  /** Local games pause the music with the game. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) { if (this.timer) clearInterval(this.timer); this.timer = null; this.silenceNow(); this.song?.ai?.stopSources(); }
    else { this.restoreGain(); this.reanchor(); this.startTimer(); }
    this.emit();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.savePrefs();
    if (!enabled) {
      // Immediately silent, then stop the scheduler and the audio hardware.
      this.silenceNow();
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      if (this.suspendTimer) clearTimeout(this.suspendTimer);
      this.suspendTimer = setTimeout(() => { if (!this.enabled) void this.ctx?.suspend().catch(() => {}); }, 80);
    } else {
      if (this.suspendTimer) clearTimeout(this.suspendTimer);
      this.unlock();
      this.restoreGain();
      this.reanchor();
      if (!this.paused) this.startTimer();
    }
    this.emit();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.savePrefs();
    if (this.enabled && !this.paused) this.restoreGain();
    this.emit();
  }

  /** Short flourish on the next 16th note. */
  pickup(): void {
    const song = this.song;
    const ctx = this.ctx;
    if (!song || !ctx || !this.canSchedule() || song.endStep !== null) return;
    const stepDur = 15 / song.m.bpm;
    const g = Math.ceil((ctx.currentTime + 0.01 - song.startCtx) / stepDur);
    if (g - song.lastSting < 3) return; // at most one flourish every three 16ths
    song.lastSting = g;
    const bar = Math.floor(g / STEPS_PER_BAR);
    for (const e of stingEvents(song.m, bar)) this.voice(e, song.startCtx + (g + e.step) * stepDur, stepDur, song.m, this.songOut(song));
  }

  /** Shared speed-up: busier drums, melody an octave higher, and a sweep at the moment it starts. */
  setRush(rush: boolean): void {
    const song = this.song;
    if (!song || song.rush === rush) return;
    song.rush = rush;
    if (rush && this.ctx && this.canSchedule()) this.sweep(this.ctx.currentTime + 0.02, (15 / song.m.bpm) * 8, this.songOut(song));
    this.emit();
  }

  /** A game moment is coming (soundtrack.ts CUE_SECONDS): build up to it with a snare roll and a sweep. */
  setCue(cue: boolean): void {
    const song = this.song;
    if (!song || song.cue === cue || song.endStep !== null) return;
    song.cue = cue;
    // AI soundtrack: a fill made from the same recording lands on the moment (CUE_SECONDS from now).
    if (cue && song.ai && this.ctx && this.canSchedule() && song.ai.fill(this.ctx.currentTime + CUE_SECONDS)) { this.emit(); return; }
    if (cue && this.ctx && this.canSchedule()) this.sweep(this.ctx.currentTime + 0.02, (15 / song.m.bpm) * 8, this.songOut(song));
    this.emit();
  }

  /** The last seconds of a timed round: the busy groove until the end. */
  setFinale(finale: boolean): void {
    const song = this.song;
    if (!song || song.finale === finale || song.endStep !== null) return;
    song.finale = finale;
    if (finale && this.ctx && this.canSchedule()) this.sweep(this.ctx.currentTime + 0.02, (15 / song.m.bpm) * 8, this.songOut(song));
    this.emit();
  }

  /** End of the round: the loop stops on the next beat with a closing chord (then the end-screen loop, when chosen). */
  end(): void {
    const song = this.song;
    const ctx = this.ctx;
    if (!song || song.endStep !== null) return;
    const stepDur = 15 / song.m.bpm;
    const now = ctx ? ctx.currentTime : 0;
    const g = Math.max(song.nextStep, Math.ceil((now + 0.02 - song.startCtx) / stepDur));
    song.endStep = Math.ceil(g / 4) * 4;
    // AI soundtrack: its own ending phrase on the next bar line (then the end-screen loop, when chosen).
    if (ctx && this.canSchedule() && song.ai) song.ai.ending();
    if (ctx && this.canSchedule() && !song.ai) for (const e of outroEvents(song.m)) this.voice(e, song.startCtx + (song.endStep + e.step) * stepDur, stepDur, song.m, this.songOut(song));
    if (song.endLoop) { this.emit(); return; }
    const stopAfter = Math.max(0, (song.startCtx + song.endStep * stepDur - now) * 1000) + 100;
    const key = song.key;
    setTimeout(() => { if (this.song?.key === key && this.timer) { clearInterval(this.timer); this.timer = null; this.emit(); } }, stopAfter);
    this.emit();
  }

  /** Decode audio for an adaptive soundtrack pack in this page's audio context (after unlock). */
  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    this.unlock();
    if (!this.ctx) throw new Error("no audio");
    return this.ctx.decodeAudioData(data);
  }

  /** The audio context (after unlock), for splitting a decoded pack into layers. */
  audioContext(): AudioContext | null { return this.ctx; }

  /** Re-anchor to the clock (after resume, unmute or a better server-time estimate). */
  resync(): void { this.reanchor(); }

  /** The player's own output as a stream (used to record a demo clip; nothing leaves the device). */
  captureStream(): MediaStream | null {
    if (!this.ctx || !this.master) return null;
    const dest = this.ctx.createMediaStreamDestination();
    this.master.connect(dest);
    return dest.stream;
  }

  level(): number {
    if (!this.analyser) return 0;
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  }

  status(): MusicStatus {
    return {
      supported: this.supported,
      unlocked: this.ctx?.state === "running",
      contextState: this.ctx?.state ?? "none",
      enabled: this.enabled,
      volume: this.volume,
      playing: Boolean(this.song && this.timer),
      key: this.song?.key ?? null,
      style: this.song?.m.style ?? null,
      bpm: this.song?.m.bpm ?? null,
      schedulers: this.timer ? 1 : 0,
      notesScheduled: this.notes,
      rush: this.song?.rush ?? false,
      finale: this.song?.finale ?? false,
      ended: this.song?.endStep != null,
      endScreen: Boolean(this.song?.endLoop && this.song.endStep != null && this.timer),
      startAt: this.song?.startAt ?? null,
      elapsedSec: this.song ? (this.song.clock() - this.song.startAt) / 1000 : null,
      ai: this.song?.ai ? { target: this.song.ai.target, audible: this.song.ai.audible(), fills: this.song.ai.played.fill, endings: this.song.ai.played.ending } : null,
    };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ── internals ─────────────────────────────────────────────────────────────
  private snapshot: MusicStatus | null = null;
  getSnapshot = (): MusicStatus => (this.snapshot ??= this.status());

  private emit() {
    this.snapshot = null;
    for (const fn of this.listeners) fn();
  }

  private savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ enabled: this.enabled, volume: this.volume })); } catch { /* Not saved; still works. */ }
  }

  private voice(e: NoteEvent, t: number, stepDur: number, m: MusicSettings, out: AudioNode) {
    if (this.synth?.voice(e, t, stepDur, m, out)) this.notes++;
  }

  private sweep(t: number, dur: number, out: AudioNode) {
    this.synth?.sweep(t, dur, out);
  }

  /** A whole song reached its last bar: let the final chord ring, then stop the scheduler. */
  private finishSong(song: Song, g: number) {
    song.endStep = g;
    const key = song.key;
    setTimeout(() => { if (this.song?.key === key && this.timer) { clearInterval(this.timer); this.timer = null; } this.emit(); }, 3000);
    this.emit();
  }

  private songOut(song: Song): GainNode {
    if (!song.out) {
      song.out = this.ctx!.createGain();
      song.out.gain.value = 0.5; // headroom: the mix stays below clipping at full volume
      song.out.connect(this.bus!);
    }
    return song.out;
  }

  private canSchedule(): boolean {
    return Boolean(this.ctx && this.ctx.state === "running" && this.enabled && !this.paused);
  }

  private silenceNow() {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(0, now);
  }

  private restoreGain() {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, now, 0.01);
  }

  private reanchor() {
    const song = this.song;
    const ctx = this.ctx;
    if (!song || !ctx) return;
    const stepDur = 15 / song.m.bpm;
    if (song.endStep !== null && song.endLoop) {
      // End screen: continue from where it is now on audio time (the game clock no longer moves).
      song.nextStep = Math.max(song.nextStep, Math.ceil((ctx.currentTime + 0.03 - song.startCtx) / stepDur));
      return;
    }
    song.startCtx = ctx.currentTime + (song.startAt - song.clock()) / 1000;
    // Skip what was missed (late join, pause, mute): continue on the shared grid.
    const first = Math.ceil((ctx.currentTime + 0.03 - song.startCtx) / stepDur);
    song.nextStep = Math.max(song.nextStep, first);
    if (song.nextStep > first + 64) song.nextStep = first; // clock moved back (restart)
  }

  private startTimer() {
    if (this.timer || !this.song) return;
    if (this.song.endStep !== null && this.song.nextStep >= this.song.endStep && !this.song.endLoop) return;
    this.timer = setInterval(() => this.tick(), TIMER_MS);
    this.tick();
  }

  private tick() {
    const song = this.song;
    const ctx = this.ctx;
    if (!song || !ctx || !this.canSchedule()) return;
    if (!Number.isFinite(song.nextStep)) this.reanchor();
    const stepDur = 15 / song.m.bpm;
    // Keep following the clock; correct drift above 40 ms. After the round the game clock stops, so the
    // end-screen loop runs on audio time from there.
    if (song.endStep === null) {
      const expected = ctx.currentTime + (song.startAt - song.clock()) / 1000;
      if (Math.abs(expected - song.startCtx) > 0.04) song.startCtx = expected;
    }
    if (song.ai) {
      // Adaptive AI soundtrack: the layers carry the music; the game's state picks the layer.
      song.ai.sync(song.startCtx);
      const bar = Math.floor((ctx.currentTime - song.startCtx) / (song.ai.beat * 4));
      const before = song.ai.target;
      song.ai.setTarget(adaptiveTarget({ bar, startBars: startBarsFor(song.m), cue: song.cue, finale: song.finale, rush: song.rush, ended: song.endStep !== null, endLoop: song.endLoop }));
      if (song.ai.target !== before) this.emit();
      return;
    }
    const horizon = ctx.currentTime + LOOKAHEAD_S;
    let guard = 0;
    while (song.startCtx + song.nextStep * stepDur < horizon && guard++ < 64) {
      const g = song.nextStep;
      if (song.endStep !== null && g >= song.endStep && !song.endLoop) break;
      const t = song.startCtx + g * stepDur;
      if (song.endStep !== null && g >= song.endStep) {
        // End screen: after the closing chord, a quiet loop of chords and melody.
        const rel = g - song.endStep - OUTRO_BARS * STEPS_PER_BAR;
        if (rel >= 0 && t >= ctx.currentTime - 0.005) {
          const k = Math.floor(rel / STEPS_PER_BAR);
          const cacheKey = `${song.key}|end|${k}`;
          if (this.barCache.key !== cacheKey) this.barCache = { key: cacheKey, events: endScreenEvents(song.m, k) };
          for (const e of this.barCache.events) if (e.step === rel - k * STEPS_PER_BAR) this.voice(e, t, stepDur, song.m, this.songOut(song));
        }
        song.nextStep = g + 1;
        continue;
      }
      if (t >= ctx.currentTime - 0.005) {
        const bar = Math.floor(g / STEPS_PER_BAR);
        const step = g - bar * STEPS_PER_BAR;
        if (song.bars) {
          const cacheKey = `${song.key}|song|${bar}`;
          if (this.barCache.key !== cacheKey) {
            const events = song.bars(bar);
            if (events === null) { this.finishSong(song, g); break; }
            this.barCache = { key: cacheKey, events };
          }
        } else {
          const cacheKey = `${song.key}|game|${bar}|${song.rush ? "r" : ""}${song.finale ? "f" : ""}${song.cue ? "c" : ""}`;
          if (this.barCache.key !== cacheKey) this.barCache = { key: cacheKey, events: gameBarEvents(song.m, bar, { rush: song.rush, finale: song.finale, cue: song.cue }) };
        }
        for (const e of this.barCache.events) if (e.step === step) this.voice(e, t, stepDur, song.m, this.songOut(song));
      }
      song.nextStep = g + 1;
    }
  }

}

let instance: MusicPlayer | null = null;

/** The single music player for this page. */
export function musicPlayer(): MusicPlayer {
  if (!instance) {
    instance = new MusicPlayer();
    if (typeof window !== "undefined") {
      // Read-only status for automated browser checks (no controls, no data).
      Object.defineProperty(window, "__promptplayMusic", {
        configurable: true,
        value: Object.freeze({ status: () => instance!.status(), level: () => instance!.level(), captureStream: () => instance!.captureStream() }),
      });
    }
  }
  return instance;
}

export type { MusicPlayer };
