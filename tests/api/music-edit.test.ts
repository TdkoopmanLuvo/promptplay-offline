import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/music-edit. The rules answer first; only an edit they cannot read reaches the local AI,
 * which may only pick from a fixed list. The AI client, safety check and config are stubbed here, so no
 * model or network is used.
 */
const ai = vi.hoisted(() => ({ calls: 0, reply: { change: "more_bass", part: "whole" } as unknown, fail: false, safety: "ALLOW" as string, provider: "ollama" }));
vi.mock("@/ai/luvo/core", () => ({
  LuvoClient: class {
    async execute() { ai.calls += 1; if (ai.fail) throw new Error("timeout"); return { data: ai.reply }; }
  },
}));
vi.mock("@/pipeline/run", () => ({
  checkPromptSafety: async () => ({ decision: { decision: ai.safety, reasons: ai.safety === "UNAVAILABLE" ? [{ code: "CLASSIFIER_UNAVAILABLE" }] : [] }, stats: {} }),
}));
vi.mock("@/server/deps", () => ({ pipelineDeps: () => ({}) }));
vi.mock("@/server/config", () => ({
  serverConfig: () => ({ provider: ai.provider, ollama: { url: "http://127.0.0.1:1", classifierModel: "stub", numCtx: 2048, think: false } }),
}));

const { POST } = await import("../../app/api/music-edit/route");
const post = (body: unknown, raw = false) => POST(new Request("http://localhost/api/music-edit", { method: "POST", body: raw ? (body as string) : JSON.stringify(body) }));
const json = async (body: unknown) => (await post(body)).json() as Promise<{ ok: boolean; source?: string; ops?: unknown[]; question?: { text: string } | null; notices?: unknown[]; kind?: string; note?: string }>;

beforeEach(() => { ai.calls = 0; ai.fail = false; ai.safety = "ALLOW"; ai.provider = "ollama"; ai.reply = { change: "more_bass", part: "whole" }; vi.stubEnv("PROMPTPLAY_AI_ENABLED", "true"); });
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/music-edit", () => {
  it("rejects malformed, empty and oversized requests", async () => {
    expect((await post("{nope", true)).status).toBe(400);
    expect((await post({ instruction: "" })).status).toBe(400);
    expect((await post({ instruction: "meer bas", song: "x" })).status).toBe(400);
    expect((await post({ instruction: "x".repeat(201) })).status).toBe(400);
    expect((await post("x".repeat(3000), true)).status).toBe(413);
  });

  it("blocks contact details before anything else", async () => {
    const r = await json({ instruction: "meer bas, volg me op insta @dj_tom" });
    expect(r).toMatchObject({ ok: false, kind: "blocked" });
    expect(ai.calls).toBe(0);
  });

  it("answers readable edits with the rules, without the AI", async () => {
    expect(await json({ instruction: "maak het rustiger" })).toMatchObject({ ok: true, source: "rules", ops: [{ op: "energy", dir: -1 }] });
    expect((await json({ instruction: "verander alleen het einde" })).question?.text).toBe("Wat wil je aan het einde veranderen?");
    expect(await json({ instruction: "voeg zang toe" })).toMatchObject({ ok: true, source: "rules", ops: [] });
    expect(ai.calls).toBe(0);
  });

  it("asks the local AI for edits the rules cannot read, and only accepts a pick from the list", async () => {
    ai.reply = { change: "part_fade", part: "end" };
    expect(await json({ instruction: "laat het als een zucht wegebben" })).toMatchObject({ ok: true, source: "ai", ops: [{ op: "feel", scope: "end", feel: "fade" }] });
    expect(ai.calls).toBe(1);
    ai.reply = { change: "unclear", part: "whole" };
    expect(await json({ instruction: "doe eens gek joh" })).toMatchObject({ ok: true, source: "none", ops: [] });
  });

  it("lets the maker's words decide the part, not a part the model made up", async () => {
    ai.reply = { change: "darker", part: "middle" };
    expect(await json({ instruction: "doe maar iets dromeriger" })).toMatchObject({ ok: true, source: "ai", ops: [{ op: "mood", to: "dark" }] });
  });

  it("falls back without an error when the AI is off, unsafe, unavailable or fails", async () => {
    vi.stubEnv("PROMPTPLAY_AI_ENABLED", "false");
    expect(await json({ instruction: "iets anders proberen" })).toMatchObject({ ok: true, source: "none", note: "ai_off" });
    vi.stubEnv("PROMPTPLAY_AI_ENABLED", "true");
    ai.fail = true;
    expect(await json({ instruction: "iets anders proberen" })).toMatchObject({ ok: true, source: "none", note: "ai_failed" });
    ai.fail = false;
    ai.safety = "UNAVAILABLE";
    expect(await json({ instruction: "iets anders proberen" })).toMatchObject({ ok: true, source: "none", note: "safety_unavailable" });
    ai.safety = "BLOCK";
    expect(await json({ instruction: "iets anders proberen" })).toMatchObject({ ok: false, kind: "blocked" });
    ai.safety = "ALLOW";
    ai.reply = { change: "delete_everything", part: "whole" };
    expect(await json({ instruction: "iets anders proberen" })).toMatchObject({ ok: true, source: "none", note: "ai_failed" });
  });
});
