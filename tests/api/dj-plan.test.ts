import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** POST /api/dj-plan with the AI client, safety check and config stubbed (no model, no network). */
const ai = vi.hoisted(() => ({ calls: 0, reply: { style: "mixed", mood: "dark", start: "wild", end: "wild", transition: "cut" } as unknown, fail: false, safety: "ALLOW" }));
vi.mock("@/ai/luvo/core", () => ({ LuvoClient: class { async execute() { ai.calls += 1; if (ai.fail) throw new Error("timeout"); return { data: ai.reply }; } } }));
vi.mock("@/pipeline/run", () => ({ checkPromptSafety: async () => ({ decision: { decision: ai.safety, reasons: [] }, stats: {} }) }));
vi.mock("@/server/deps", () => ({ pipelineDeps: () => ({}) }));
vi.mock("@/server/config", () => ({ serverConfig: () => ({ provider: "ollama", ollama: { url: "http://127.0.0.1:1", classifierModel: "stub", numCtx: 2048, think: false } }) }));

const { POST } = await import("../../app/api/dj-plan/route");
const post = (body: unknown) => POST(new Request("http://localhost/api/dj-plan", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const json = async (body: unknown) => (await post(body)).json() as Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const IDEA = "Maak een energieke mix voor een zonnige autorit, met een rustige opbouw en een stevige overgang naar het einde.";

beforeEach(() => { ai.calls = 0; ai.fail = false; ai.safety = "ALLOW"; vi.stubEnv("PROMPTPLAY_AI_ENABLED", "true"); });
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/dj-plan", () => {
  it("the AI fills the plan, the idea's own words win, and the idea is not sent back", async () => {
    const r = await json({ idea: IDEA });
    expect(r).toMatchObject({ ok: true, source: "ai", plan: { mood: "bright", start: "calm", end: "wild", transition: "cut", lastTransition: "cut" }, origins: { mood: "words", start: "words", end: "words", transition: "ai" } });
    expect(JSON.stringify(r)).not.toContain("autorit");
    expect(ai.calls).toBe(1);
  });

  it("falls back to the word plan when the AI is off or fails; blocks contact details and bad input", async () => {
    vi.stubEnv("PROMPTPLAY_AI_ENABLED", "false");
    expect(await json({ idea: IDEA })).toMatchObject({ ok: true, source: "keywords", note: "ai_off", plan: { transition: "blend" } });
    vi.stubEnv("PROMPTPLAY_AI_ENABLED", "true");
    ai.fail = true;
    expect(await json({ idea: IDEA })).toMatchObject({ ok: true, source: "keywords", note: "ai_failed" });
    ai.fail = false;
    ai.reply = { style: "jazz", mood: "x", start: "wild", end: "wild", transition: "cut" };
    expect(await json({ idea: "iets" })).toMatchObject({ ok: true, source: "keywords", note: "ai_failed" });
    expect(await json({ idea: "mix voor mijn feest, app me op 0612345678" })).toMatchObject({ ok: false, kind: "blocked" });
    ai.safety = "BLOCK";
    expect(await json({ idea: "een mix" })).toMatchObject({ ok: false, kind: "blocked" });
    expect((await post("{x")).status).toBe(400);
    expect((await post({ idea: "x".repeat(241) })).status).toBe(400);
  });

  it("says what is not possible", async () => {
    const r = await json({ idea: "mix met de top 40 van Spotify" });
    expect(r.notices[0].message).toContain("streamingdiensten");
  });
});
