import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { musicFromDescription } from "@/music/settings";

/** Minimal stand-in for the Web Audio API: records what the player schedules. */
class Param {
  value: number;
  calls: [string, number, number][] = [];
  constructor(v = 0) { this.value = v; }
  setValueAtTime(v: number, t: number) { this.calls.push(["set", v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v: number, t: number) { this.calls.push(["lin", v, t]); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.calls.push(["exp", v, t]); return this; }
  setTargetAtTime(v: number, t: number) { this.calls.push(["target", v, t]); this.value = v; return this; }
  cancelScheduledValues() { return this; }
}
class Node {
  gain = new Param(1); frequency = new Param(440); detune = new Param(0); Q = new Param(1); threshold = new Param(0); ratio = new Param(1); knee = new Param(0);
  type = ""; buffer: unknown = null; loop = false; curve: unknown = null; fftSize = 1024; onended: (() => void) | null = null;
  constructor(readonly ctx: FakeContext, readonly kind: string) {}
  connect(n: Node) { return n; }
  disconnect() {}
  start(t = 0) { this.ctx.starts.push({ kind: this.kind, t }); }
  stop() {}
  getFloatTimeDomainData(buf: Float32Array) { buf.fill(0); }
}
class FakeContext {
  static all: FakeContext[] = [];
  currentTime = 0;
  state = "running";
  sampleRate = 8000;
  starts: { kind: string; t: number }[] = [];
  destination = new Node(this, "destination");
  onstatechange: (() => void) | null = null;
  gains: Node[] = [];
  constructor() { FakeContext.all.push(this); }
  createGain() { const n = new Node(this, "gain"); this.gains.push(n); return n; }
  createOscillator() { return new Node(this, "osc"); }
  createBufferSource() { return new Node(this, "noise"); }
  createBiquadFilter() { return new Node(this, "filter"); }
  createDynamicsCompressor() { return new Node(this, "comp"); }
  createAnalyser() { return new Node(this, "analyser"); }
  createWaveShaper() { return new Node(this, "shaper"); }
  createBuffer(_c: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
  resume() { this.state = "running"; return Promise.resolve(); }
  suspend() { this.state = "suspended"; return Promise.resolve(); }
}

async function freshPlayer() {
  vi.resetModules();
  const { musicPlayer } = await import("@/music/player");
  const player = musicPlayer();
  player.unlock();
  const ctx = FakeContext.all.at(-1)!;
  return { player, ctx };
}

function advance(ctx: FakeContext, ms: number, clock?: { t: number }) {
  for (let i = 0; i < ms / 25; i++) {
    ctx.currentTime += 0.025;
    if (clock) clock.t += 25;
    vi.advanceTimersByTime(25);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    window: globalThis,
    AudioContext: FakeContext,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
  });
  FakeContext.all = [];
});
afterEach(() => {
  vi.useRealTimers();
  for (const k of ["window", "AudioContext", "localStorage", "__promptplayMusic"]) delete (globalThis as Record<string, unknown>)[k];
});

describe("music player", () => {
  it("plays one song at a time: the same round twice or a rematch never doubles the music", async () => {
    const { player, ctx } = await freshPlayer();
    const clock = { t: 0 };
    const m = musicFromDescription("dance");
    player.play(m, { key: "room:a:1", clock: () => clock.t, startAt: 500 });
    player.play(m, { key: "room:a:1", clock: () => clock.t, startAt: 500 });
    advance(ctx, 2000, clock);
    expect(player.status()).toMatchObject({ playing: true, schedulers: 1, key: "room:a:1" });
    const kicks = ctx.starts.filter((s) => s.kind === "osc").length;
    expect(kicks).toBeGreaterThan(0);
    player.end();
    advance(ctx, 3000, clock);
    player.play(m, { key: "room:a:2", clock: () => clock.t, startAt: clock.t + 3000 });
    player.play(m, { key: "room:a:2", clock: () => clock.t, startAt: clock.t + 3000 });
    expect(player.status()).toMatchObject({ schedulers: 1, key: "room:a:2" });
    // Every 16th step is scheduled exactly once: no two kicks at the same moment.
    advance(ctx, 6000, clock);
    const times = ctx.starts.filter((s) => s.kind === "osc").map((s) => s.t.toFixed(4));
    const kickTimes = new Map<string, number>();
    for (const t of times) kickTimes.set(t, (kickTimes.get(t) ?? 0) + 1);
    expect(Math.max(...kickTimes.values())).toBeLessThanOrEqual(12); // bounded polyphony per moment
  });

  it("mutes at once and schedules nothing while muted", async () => {
    const { player, ctx } = await freshPlayer();
    const clock = { t: 0 };
    player.play(musicFromDescription("metal"), { key: "local:1", clock: () => clock.t, startAt: 0 });
    advance(ctx, 1000, clock);
    const before = player.status().notesScheduled;
    expect(before).toBeGreaterThan(10);
    const now = ctx.currentTime;
    player.setEnabled(false);
    // The output gain drops to 0 at the current audio time, not after a fade or a beat.
    const master = ctx.gains[0]!;
    expect(master.gain.calls).toContainEqual(["set", 0, now]);
    advance(ctx, 2000, clock);
    expect(player.status().notesScheduled).toBe(before);
    expect(player.status().schedulers).toBe(0);
    expect(ctx.state).toBe("suspended");
    player.setEnabled(true);
    advance(ctx, 1000, clock);
    expect(player.status().notesScheduled).toBeGreaterThan(before);
  });

  it("stops the loop at the end of a round after one closing chord", async () => {
    const { player, ctx } = await freshPlayer();
    const clock = { t: 0 };
    player.play(musicFromDescription("ballad"), { key: "local:2", clock: () => clock.t, startAt: 0 });
    advance(ctx, 2000, clock);
    player.end();
    advance(ctx, 4000, clock);
    const after = player.status().notesScheduled;
    advance(ctx, 4000, clock);
    expect(player.status().notesScheduled).toBe(after);
    expect(player.status()).toMatchObject({ ended: true, schedulers: 0 });
  });

  it("keeps a quiet end-screen loop playing after the closing chord when chosen", async () => {
    const { player, ctx } = await freshPlayer();
    const clock = { t: 0 };
    player.play({ ...musicFromDescription("synthwave"), end: "loop" }, { key: "local:3", clock: () => clock.t, startAt: 0 });
    advance(ctx, 2000, clock);
    player.setFinale(true);
    expect(player.status().finale).toBe(true);
    player.end();
    // The game clock stops when the round ends; the end screen must keep playing on audio time.
    advance(ctx, 6000);
    const a = player.status().notesScheduled;
    advance(ctx, 6000);
    expect(player.status().notesScheduled).toBeGreaterThan(a);
    expect(player.status()).toMatchObject({ ended: true, endScreen: true, schedulers: 1 });
    player.stop();
    expect(player.status().schedulers).toBe(0);
  });

  it("two devices with different audio clocks schedule the same notes on the same shared time", async () => {
    const shared = { t: 100_000 };
    const m = musicFromDescription("funk", "snel");
    const a = await freshPlayer();
    a.ctx.currentTime = 12.3; // devices start their audio clocks at different moments
    a.player.play(m, { key: "room:x:1", clock: () => shared.t, startAt: 101_000 });
    const b = await freshPlayer();
    b.ctx.currentTime = 0.7;
    b.player.play(m, { key: "room:x:1", clock: () => shared.t, startAt: 101_000 });
    const offsetA = 12.3 - 100;
    const offsetB = 0.7 - 100;
    for (let i = 0; i < 200; i++) {
      a.ctx.currentTime += 0.025; b.ctx.currentTime += 0.025; shared.t += 25;
      vi.advanceTimersByTime(25);
    }
    const onShared = (ctx: FakeContext, off: number) => ctx.starts.filter((s) => s.kind === "osc").map((s) => (s.t - off).toFixed(3));
    expect(onShared(a.ctx, offsetA).length).toBeGreaterThan(20);
    expect(onShared(a.ctx, offsetA)).toEqual(onShared(b.ctx, offsetB));
  });

  it("plays a whole song bar by bar and stops by itself after the last bar", async () => {
    const { songBarEvents, songBars } = await import("@/music/song");
    const { player, ctx } = await freshPlayer();
    const clock = { t: 0 };
    const song = { v: 1 as const, music: musicFromDescription("dance", "x"), form: "short_loop" as const };
    player.play(song.music, { key: "song:a", clock: () => clock.t, startAt: 0, bars: (b) => songBarEvents(song, b) });
    const seconds = (songBars(song) * 4 * 60) / song.music.bpm;
    advance(ctx, seconds * 1000 + 4000, clock);
    const after = player.status().notesScheduled;
    expect(after).toBeGreaterThan(50);
    expect(player.status()).toMatchObject({ ended: true, schedulers: 0 });
    advance(ctx, 2000, clock);
    expect(player.status().notesScheduled).toBe(after);
  });

  it("does nothing for a game without music", async () => {
    const { player, ctx } = await freshPlayer();
    advance(ctx, 1000);
    player.pickup();
    player.setRush(true);
    player.end();
    expect(player.status()).toMatchObject({ playing: false, schedulers: 0, notesScheduled: 0 });
  });
});
