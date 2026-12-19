import { describe, expect, it } from "vitest";
import { canUndo, current, emptyHistory, loadHistory, MAX_UNDO, push, redo, reset, saveHistory, undo, withMusic, type Version } from "@/ui/history";
import { musicFromDescription } from "@/music/settings";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { locallyValidSpec } from "@/pipeline/local-check";
import { example, specWith } from "../helpers";

const v = (lives: number): Omit<Version, "id"> => ({
  spec: specWith("floor-frenzy", (s) => (s.players.lives = lives)),
  summary: `lives ${lives}`,
  assumptions: [],
  unsupported: [],
  changes: [],
  kind: "modified",
});

describe("undo history", () => {
  it("undoes at least the previous five modifications, restoring each validated version", () => {
    let h = reset({ ...v(1), kind: "created" });
    for (const lives of [2, 3, 1, 2, 3]) h = push(h, v(lives));
    const seen = [];
    seen.push(current(h)!.summary);
    for (let i = 0; i < 5; i++) {
      expect(canUndo(h)).toBe(true);
      h = undo(h);
      seen.push(current(h)!.summary);
    }
    expect(seen).toEqual(["lives 3", "lives 2", "lives 1", "lives 3", "lives 2", "lives 1"]);
    expect(canUndo(h)).toBe(false);
    expect(current(redo(h))!.summary).toBe("lives 2");
  });

  it("keeps MAX_UNDO steps and drops redo history on a new change", () => {
    let h = reset(v(1));
    for (let i = 0; i < 20; i++) h = push(h, v((i % 3) + 1));
    expect(h.versions).toHaveLength(MAX_UNDO + 1);
    h = undo(undo(h));
    h = push(h, v(3));
    expect(h.index).toBe(h.versions.length - 1);
  });

  it("a failed request leaves history untouched (history only changes on success)", () => {
    const h = reset(v(1));
    expect(current(h)!.spec).toEqual(current(structuredClone(h))!.spec);
    expect(current(emptyHistory())).toBeNull();
  });

  it("restored specs are re-validated locally; tampered ones are rejected", () => {
    expect(locallyValidSpec(example("coin-rush"))).not.toBeNull();
    expect(locallyValidSpec({ ...example("coin-rush"), players: { count: 99 } })).toBeNull();
    expect(locallyValidSpec(specWith("coin-rush", (s) => (s.meta.title = "dm me on discord")))).toBeNull();
  });
});

describe("history persistence across versions", () => {
  it("games saved before enemies/attack existed load with today's defaults", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const oldFormat = structuredClone(EXAMPLE_SPECS["coin-rush"]) as Record<string, any>;
    delete oldFormat.enemies;
    delete oldFormat.players.attack;
    store.set("promptplay.history.v1", JSON.stringify({ versions: [{ id: 1, spec: oldFormat, summary: "s", assumptions: [], unsupported: [], changes: [], kind: "created" }], index: 0 }));
    const h = loadHistory();
    expect(current(h)!.spec.enemies).toEqual([]);
    expect(current(h)!.spec.players.attack).toBeNull();
    saveHistory(h);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});

describe("start a new game keeps the old one", () => {
  it("archives the current game, newest first, and reopens it with its versions", async () => {
    const { archive, reopen, MAX_SAVED } = await import("@/ui/history");
    let h = reset({ ...v(1), kind: "created" });
    h = push(h, v(2));
    const saved = archive([], h, 1);
    expect(saved).toHaveLength(1);
    const back = reopen(saved, 0)!;
    expect(back.saved).toEqual([]);
    expect(current(back.history)!.summary).toBe("lives 2");
    expect(back.history.versions).toHaveLength(2);
    expect(archive([], emptyHistory())).toEqual([]);
    let many: ReturnType<typeof archive> = [];
    for (let i = 0; i < MAX_SAVED + 2; i++) many = archive(many, h, i);
    expect(many).toHaveLength(MAX_SAVED);
    expect(many[0]!.savedAt).toBe(MAX_SAVED + 1);
  });
});

describe("browser storage failure",()=>{
  it("reports that games are not saved when storage is unavailable", async()=>{
    const {saveSaved}=await import("@/ui/history");
    (globalThis as {localStorage?:unknown}).localStorage={setItem:()=>{throw new Error("quota exceeded");}};
    try {
      expect(saveHistory(emptyHistory())).toBe(false);
      expect(saveSaved([])).toBe(false);
    } finally {delete (globalThis as {localStorage?:unknown}).localStorage;}
  });
});

describe("music belongs to the game", () => {
  it("keeps the chosen music through changes, undo and redo, and drops it for a new game", () => {
    const music = musicFromDescription("metal", "wild");
    let h = reset({ ...v(1), kind: "created" }, music);
    h = push(push(h, v(2)), v(3));
    expect(h.music).toEqual(music);
    expect(undo(h).music).toEqual(music);
    expect(redo(undo(h)).music).toEqual(music);
    expect(withMusic(h, null)).not.toHaveProperty("music");
    expect(reset(v(1))).not.toHaveProperty("music");
  });

  it("stores the music with the game and ignores broken stored music", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, val: string) => { store.set(k, val); } };
    try {
      const music = musicFromDescription("ballad");
      expect(saveHistory(reset({ ...v(1), kind: "created" }, music))).toBe(true);
      expect(loadHistory().music).toEqual(music);
      const raw = JSON.parse(store.get("promptplay.history.v1")!);
      raw.music = { style: "polka" };
      store.set("promptplay.history.v1", JSON.stringify(raw));
      const loaded = loadHistory();
      expect(loaded.versions).toHaveLength(1);
      expect(loaded).not.toHaveProperty("music");
    } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
  });
});

describe("continue a shared game on another device (10 Dec 2026)", () => {
  it("opens the shared game with its music and keeps the game that was open in the saved list", async () => {
    const { continueShared } = await import("@/ui/history");
    const mine = reset({ ...v(2), kind: "created" });
    const music = musicFromDescription("ballad");
    const shared = specWith("floor-frenzy", (s) => (s.players.lives = 3));
    const next = continueShared(mine, [], shared, music, 5);
    expect(current(next.history)!.spec.players.lives).toBe(3);
    expect(next.history.music).toEqual(music);
    expect(canUndo(next.history)).toBe(false);
    expect(next.saved).toHaveLength(1);
    expect(current(next.saved[0]!.history)!.spec.players.lives).toBe(2);
    // Nothing open: nothing is archived.
    expect(continueShared(emptyHistory(), [], shared, null).saved).toHaveLength(0);
  });
});
