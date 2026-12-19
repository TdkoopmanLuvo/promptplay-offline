import { describe, expect, it } from "vitest";
import { BoostClassifier, BoostInterpreter, boostProbe, type BoostProbe } from "@/ai/boost";
import { InterpreterError, type ClassifyRequest, type GameInterpreter, type InterpretRequest, type SafetyClassifier } from "@/ai/types";

const req = { mode: "create", prompt: "munten" } as unknown as InterpretRequest;
const creq: ClassifyRequest = { stage: "prompt", texts: [{ path: "prompt", value: "munten" }] };
const fixed = (ok: boolean): BoostProbe => ({ available: async () => ok, invalidate: () => {} });
const interp = (name: string, fail?: string): GameInterpreter & { calls: number } => ({
  model: name,
  calls: 0,
  async interpret() {
    this.calls++;
    if (fail) throw new InterpreterError(fail as never);
    return { raw: { from: name }, usage: null } as never;
  },
});
const cls = (status: "ok" | "unavailable"): SafetyClassifier & { calls: number } => ({
  model: status,
  calls: 0,
  async classify() {
    this.calls++;
    return { signals: status === "ok" ? { status: "ok", flags: [] } : { status: "unavailable" }, usage: null };
  },
});

describe("BoostInterpreter", () => {
  it("uses the boost while it is reachable and the server models otherwise", async () => {
    const boost = interp("boost"), base = interp("base");
    expect(((await new BoostInterpreter(boost, base, fixed(true)).interpret(req)).raw as { from: string }).from).toBe("boost");
    expect(((await new BoostInterpreter(boost, base, fixed(false)).interpret(req)).raw as { from: string }).from).toBe("base");
  });

  it("falls back to the server when the boost goes away mid-request, but not on a refusal", async () => {
    const base = interp("base");
    expect(((await new BoostInterpreter(interp("boost", "timeout"), base, fixed(true)).interpret(req)).raw as { from: string }).from).toBe("base");
    await expect(new BoostInterpreter(interp("boost", "refusal"), base, fixed(true)).interpret(req)).rejects.toThrow(InterpreterError);
  });
});

describe("BoostClassifier", () => {
  it("falls back to the server classifier and still fails closed when both are unavailable", async () => {
    const base = cls("ok");
    expect((await new BoostClassifier(cls("unavailable"), base, fixed(true)).classify(creq)).signals.status).toBe("ok");
    expect(base.calls).toBe(1);
    expect((await new BoostClassifier(cls("unavailable"), cls("unavailable"), fixed(true)).classify(creq)).signals.status).toBe("unavailable");
  });
});

describe("keep_alive", () => {
  it("is sent to Ollama only when configured, so the Mac's memory is freed soon after a game", async () => {
    const bodies: Record<string, unknown>[] = [];
    const spy = (async (_u: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ message: { content: "{\"flags\":[]}" } }));
    }) as unknown as typeof fetch;
    const { OllamaClassifier } = await import("@/ai/ollama");
    const cfg = { url: "http://127.0.0.1:11436", generationModel: "g", classifierModel: "c", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 2048 };
    await new OllamaClassifier({ ...cfg, keepAlive: "1m" } as never, spy).classify(creq);
    await new OllamaClassifier(cfg as never, spy).classify(creq);
    expect(bodies[0]?.keep_alive).toBe("1m");
    expect(bodies[1]).not.toHaveProperty("keep_alive");
  });
});

describe("boostProbe", () => {
  it("needs every model, caches the answer and treats errors as unavailable", async () => {
    let calls = 0;
    let t = 0;
    const tags = (names: string[]) => (async () => { calls++; return new Response(JSON.stringify({ models: names.map((name) => ({ name })) })); }) as unknown as typeof fetch;
    const p = boostProbe("http://127.0.0.1:11436", ["ministral-3:8b", "luvo-core:0.1"], tags(["ministral-3:8b", "luvo-core:0.1"]), () => t);
    expect(await p.available()).toBe(true);
    expect(await p.available()).toBe(true);
    expect(calls).toBe(1);
    t = 31_000;
    await p.available();
    expect(calls).toBe(2);
    expect(await boostProbe("http://127.0.0.1:11436", ["ministral-3:8b", "luvo-core:0.1"], tags(["ministral-3:8b"])).available()).toBe(false);
    const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect(await boostProbe("http://127.0.0.1:11436", ["x"], down).available()).toBe(false);
  });
});
