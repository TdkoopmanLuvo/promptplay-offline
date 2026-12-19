import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorld, decodeInputs, InputRecorder, levelBonus, multiplierFor, newArcade, passed, step, trackArcade, type InputFrame } from "@/engine";
import { levelSpec, MAX_LEVEL } from "@/spec/levels";
import { GameSpecSchema, type GameSpec } from "@/spec/schema";
import { addToBoard, isBoardName, randomBoardName, rankable, verifyRun, type BoardEntry } from "@/server/fan/board";
import { FanStore, type FanMeta } from "@/server/fan/store";
import { encodeMusic, musicFromDescription } from "@/music/settings";
import { example, specWith } from "../helpers";

/** Levels, combo points and the ranking per fan game (4 Dec 2026). */

// One human, nothing that can hit you in levels 1 and 2 (an enemy tier with 0 enemies): standing still passes.
const calm = (): GameSpec => specWith("slime-blaster", (s) => {
  s.winCondition = { type: "survive", seconds: 15 };
  s.round = { maxDurationSec: 30, countdownSec: 1 };
  s.hazards = [];
  s.events = [];
  s.enemies = [{ ...s.enemies[0], count: 0 }];
});

/** What the fan page does: record the keys, step, count the points (GameView). */
function playLevel(spec: GameSpec, level: number, input: (tick: number) => InputFrame) {
  const w = createWorld(levelSpec(spec, level));
  const me = w.players.findIndex((p) => p.controller === "human");
  const rec = new InputRecorder();
  const tally = newArcade();
  for (let k = 0; k < 60 * 400 && w.phase !== "ended"; k++) {
    const frames: InputFrame[] = [];
    frames[me] = input(w.tick);
    rec.push(frames[me]);
    step(w, frames);
    trackArcade(w, tally, me);
  }
  return { points: tally.points + levelBonus(w, me, level), passed: passed(w, me), inputs: rec.encode(), world: w };
}
const still = (): InputFrame => ({ dx: 0, dy: 0, dash: false, jump: false });
const zigzag = (tick: number): InputFrame => ({ dx: Math.floor(tick / 40) % 2 ? 1 : -1, dy: Math.floor(tick / 90) % 2 ? 1 : -1, dash: false, jump: false });

describe("levels", () => {
  it("level 1 is the maker's game; every next level stays a valid game and gets harder", () => {
    for (const name of ["coin-rush", "floor-frenzy", "slime-blaster", "sweeper-survival"]) {
      const spec = example(name);
      expect(levelSpec(spec, 1)).toBe(spec);
      for (let n = 2; n <= MAX_LEVEL; n++) {
        const ls = levelSpec(spec, n);
        expect(GameSpecSchema.safeParse(ls).success, `${name} level ${n}`).toBe(true);
        expect(ls.seed).not.toBe(spec.seed);
        const speed = (g: GameSpec) => g.hazards.reduce((a, h) => a + h.speed * h.count, 0) + g.enemies.reduce((a, e) => a + e.speed * e.count, 0);
        expect(speed(ls), `${name} level ${n}`).toBeGreaterThanOrEqual(speed(levelSpec(spec, n - 1)));
      }
    }
    // a game with nothing dangerous gets a roaming saw from level 2
    const plain = specWith("coin-rush", (s) => { s.hazards = []; });
    expect(levelSpec(plain, 2).hazards).toEqual([expect.objectContaining({ kind: "roamer", count: 1 })]);
  });
});

describe("combo points", () => {
  it("multiplies from the third pickup in a row, up to ×5", () => {
    expect([1, 2, 3, 5, 6, 9, 12, 30].map(multiplierFor)).toEqual([1, 1, 2, 2, 3, 4, 5, 5]);
  });

  it("survival and coins give points; the same keys always give the same points", () => {
    const a = playLevel(example("coin-rush"), 1, zigzag);
    const b = playLevel(example("coin-rush"), 1, zigzag);
    expect(a.points).toBeGreaterThan(0);
    expect(a.points).toBe(b.points);
    expect(a.inputs).toBe(b.inputs);
  });

  it("recorded keys survive the round trip and stay small", () => {
    const r = playLevel(example("coin-rush"), 1, zigzag);
    const frames = decodeInputs(r.inputs, 60 * 70)!;
    expect(frames.length).toBe(r.world.tick);
    expect(r.inputs.length).toBeLessThan(4000);
    expect(decodeInputs("zz.1", 100)).toBeNull();
    expect(decodeInputs("0.zzzz", 100)).toBeNull(); // longer than a round
    expect(decodeInputs("<script>", 100)).toBeNull();
  });
});

describe("ranking check (server replays the keys)", () => {
  it("counts the same points as the fan page, over several levels", () => {
    const spec = calm();
    const l1 = playLevel(spec, 1, still), l2 = playLevel(spec, 2, still);
    expect(l1.passed && l2.passed).toBe(true);
    expect(verifyRun(spec, [l1.inputs, l2.inputs])).toEqual({ points: l1.points + l2.points, level: 2, bestChain: expect.any(Number) });
  });

  it("refuses recordings that do not add up", () => {
    const spec = calm();
    const l1 = playLevel(spec, 1, still);
    expect(verifyRun(spec, [l1.inputs + ",0.a"])).toBeNull(); // keys after the end
    expect(verifyRun(spec, ["0.a"])).toBeNull(); // the round never ended
    expect(verifyRun(spec, [])).toBeNull();
    expect(verifyRun(spec, "nope")).toBeNull();
    expect(verifyRun(spec, Array(MAX_LEVEL + 1).fill(l1.inputs))).toBeNull();
    // a level that was not passed cannot be followed by another
    const lost = playLevel(example("slime-blaster"), 1, still);
    if (!lost.passed) expect(verifyRun(example("slime-blaster"), [lost.inputs, lost.inputs])).toBeNull();
  });

  it("only games with exactly one human have a ranking", () => {
    expect(rankable(example("coin-rush"))).toBe(true);
    expect(rankable(example("sweeper-survival"))).toBe(false); // two players at one keyboard
    expect(verifyRun(example("sweeper-survival"), ["0.1"])).toBeNull();
  });
});

describe("ranking list", () => {
  it("names are only the made-up ones", () => {
    for (let i = 0; i < 50; i++) expect(isBoardName(randomBoardName())).toBe(true);
    expect(isBoardName("Snelle Vos 42")).toBe(true);
    for (const bad of ["Tom de Koopman", "Snelle Vos 7", "Snelle Vos 100", "Snelle  Vos 42", "<b>Snelle</b> Vos 42", 42, null]) expect(isBoardName(bad)).toBe(false);
  });

  it("one line per name (its best), highest first, at most 25", () => {
    const e = (name: string, points: number, level = 1): BoardEntry => ({ name, points, level, day: "2026-12-04" });
    let board: BoardEntry[] = [];
    board = addToBoard(board, e("Snelle Vos 42", 100)).board;
    const r = addToBoard(board, e("Wilde Uil 11", 300));
    expect(r.place).toBe(1);
    board = r.board;
    expect(addToBoard(board, e("Snelle Vos 42", 50)).board.find((x) => x.name === "Snelle Vos 42")!.points).toBe(100);
    for (let i = 0; i < 40; i++) board = addToBoard(board, e(`Gekke Kat ${10 + i}`, 1000 + i)).board;
    expect(board.length).toBe(25);
    expect(board[0]!.points).toBe(1039);
    expect(addToBoard(board, e("Kleine Egel 12", 1)).place).toBe(0);
  });

  it("the store keeps only name, points, level and day, and deletes the list with the game", () => {
    const s = new FanStore(mkdtempSync(join(tmpdir(), "pp-board-")));
    const m = s.create("t1", { title: "Calm", artist: "Lena", spec: calm(), music: encodeMusic(musicFromDescription("rock")), bpm: 120, rightsConfirmed: true, role: "dance", danceLink: "https://www.tiktok.com/@lena/video/1" }) as FanMeta;
    expect(typeof m).toBe("object");
    const l1 = playLevel(calm(), 1, still);
    expect(s.submitRun(m.id, { name: "Tom", levels: [l1.inputs] })).toBe("invalid");
    expect(s.submitRun(m.id, { name: "Snelle Vos 42", levels: ["0.a"] })).toBe("invalid");
    const ok = s.submitRun(m.id, { name: "Snelle Vos 42", levels: [l1.inputs], points: 999999 } as never);
    expect(ok).toMatchObject({ place: 1, entry: { name: "Snelle Vos 42", points: l1.points, level: 1 } });
    expect(Object.keys(s.board(m.id)[0]!).sort()).toEqual(["day", "level", "name", "points"]);
    s.remove(m.id);
    expect(s.board(m.id)).toEqual([]);
  });
});
