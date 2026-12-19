import { describe, expect, it, vi } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { EDIT_PLAN_SCHEMA, editPlanEnvelope, type EditPlan } from "@/ai/luvo/edit-plan";
import { GameSpecSchema } from "@/spec/schema";
import { modifyGame } from "@/pipeline/run";
import { deps, golden, FakeClassifier } from "../../pipeline/fakes";

const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", planModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192, classifierNumCtx: 2048, classifierThink: false };
const current = () => GameSpecSchema.parse(golden("coin-rush"));
const response = (value: unknown) => Response.json({ message: { content: JSON.stringify(value) }, prompt_eval_count: 80, eval_count: 25 });
const plan = (p: Partial<EditPlan>): EditPlan => ({ change: "none", seconds: null, theme: null, lives: null, ...p });

describe("game edits read by the small model as one pick from a fixed list", () => {
  it("makes exactly the picked change", () => {
    const spec = current();
    const theme = spec.arena.theme === "ice" ? "lava" : "ice";
    expect(editPlanEnvelope(spec, plan({ change: "theme", theme }), "ander thema")?.spec.arena.theme).toBe(theme);
    expect(editPlanEnvelope(spec, plan({ change: "theme", theme }), "een winterwereld")?.changedPaths).toEqual(["arena.theme"]);
    const lives = spec.players.lives === 3 ? 2 : 3;
    expect(editPlanEnvelope(spec, plan({ change: "lives", lives }), "meer levens")?.spec.players.lives).toBe(lives);
    expect(editPlanEnvelope(spec, plan({ change: "duration", seconds: 120 }), "langer spelen")?.spec.round.maxDurationSec).toBe(120);
  });
  it("returns nothing for none or a missing value; an unchanged version when the game already is so", () => {
    const spec = current();
    expect(editPlanEnvelope(spec, plan({ change: "none" }))).toBeNull();
    expect(editPlanEnvelope(spec, plan({ change: "theme" }), "ander thema")).toBeNull();
    expect(editPlanEnvelope(spec, plan({ change: "theme", theme: spec.arena.theme }), "ander thema")?.changedPaths).toEqual([]);
    expect(editPlanEnvelope(spec, plan({ change: "lives", lives: spec.players.lives }), "levens")?.changedPaths).toEqual([]);
  });
  it("lets the maker's numbers win over the model's", () => {
    const spec = current();
    expect(editPlanEnvelope(spec, plan({ change: "duration", seconds: 30 }), "Ik wil dat het spel twee minuten duurt")?.spec.round.maxDurationSec).toBe(120);
    expect(editPlanEnvelope(spec, plan({ change: "duration", seconds: 30 }), "anderhalve minuut graag")?.spec.round.maxDurationSec).toBe(90);
    const want = spec.players.lives === 2 ? 3 : 2;
    expect(editPlanEnvelope(spec, plan({ change: "lives", lives: 1 }), `geef me ${want === 2 ? "twee" : "drie"} levens`)?.spec.players.lives).toBe(want);
  });
  it("an already-true change fails fast through the pipeline, without the whole-game rewrite", async () => {
    const spec = current();
    const f = vi.fn<typeof fetch>(async () => response({ change: "lives", seconds: null, theme: null, lives: spec.players.lives }));
    const result = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier()).deps, spec, `Geef de speler ${spec.players.lives} levens`);
    expect(result.ok).toBe(false);
    if (!result.ok) { expect(result.kind).toBe("not_applied"); expect(result.message).toBe(`De speler heeft al ${spec.players.lives} ${spec.players.lives === 1 ? "leven" : "levens"}. Je game is niet veranderd.`); }
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("ignores a pick the words are not about", () => {
    const spec = current();
    expect(editPlanEnvelope(spec, plan({ change: "add_speed_pickups" }), "Voeg een draak toe die vuur spuwt")).toBeNull();
    expect(editPlanEnvelope(spec, plan({ change: "theme", theme: "lava" }), "maak het moeilijker")).toBeNull();
    expect(editPlanEnvelope(spec, plan({ change: "faster" }), "Laat mijn poppetje wat vlotter lopen")).not.toBeNull();
  });
  it("accepts only the fixed list", () => {
    expect(EDIT_PLAN_SCHEMA.safeParse({ change: "delete_all", seconds: null, theme: null, lives: null }).success).toBe(false);
    expect(EDIT_PLAN_SCHEMA.safeParse({ change: "theme", seconds: null, theme: "space", lives: null }).success).toBe(false);
    expect(EDIT_PLAN_SCHEMA.safeParse({ change: "lives", seconds: null, theme: null, lives: 9 }).success).toBe(false);
  });

  it("runs through every pipeline stage and is marked as made by the AI", async () => {
    const spec = current();
    const theme = spec.arena.theme === "ice" ? "lava" : "ice";
    const f = vi.fn<typeof fetch>(async () => response({ change: "theme", seconds: null, theme, lives: null }));
    const cls = new FakeClassifier();
    const result = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), cls).deps, spec, "Kun je er een winterwereld van maken?");
    expect(result.ok).toBe(true); if (!result.ok) return;
    expect(result.spec.arena.theme).toBe(theme);
    expect(result.builtBy).toBe("ai");
    expect(result.changes.join(" ")).toMatch(/Thema/);
    expect(f).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(f.mock.calls[0]![1]!.body));
    expect(body.model).toBe("qwen3:1.7b");
    expect(body.format.properties.spec).toBeUndefined();
    expect(cls.calls.map((c) => c.stage)).toEqual(["prompt", "spec"]);
  });

  it("falls back to the whole-game route when the model picks none", async () => {
    const f = vi.fn<typeof fetch>(async () => response({ change: "none", seconds: null, theme: null, lives: null }));
    await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier()).deps, current(), "Voeg een draak toe die vuur spuwt").catch(() => null);
    expect(f.mock.calls.length).toBeGreaterThanOrEqual(2);
    const second = JSON.parse(String(f.mock.calls[1]![1]!.body));
    expect(second.model).toBe("qwen2.5:1.5b");
  });

  it("an exact rule edit is marked as made by the rules", async () => {
    const spec = current(); spec.players.moveSpeed = 4;
    const f = vi.fn<typeof fetch>(async () => response({}));
    const result = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier()).deps, spec, "Maak de speler sneller");
    expect(result.ok).toBe(true); if (!result.ok) return;
    expect(result.builtBy).toBe("rules");
    expect(f).not.toHaveBeenCalled();
  });
});
