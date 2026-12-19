import { beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE_SPECS } from "@/spec/examples";

/**
 * HTTP boundary of POST /api/game. Every case here must be rejected before any
 * AI call, so the tests run without an API key (and would fail closed if one
 * were reached: the not-configured classifier blocks everything).
 */
let POST: (request: Request) => Promise<Response>;
beforeAll(async () => {
  delete process.env.GEMINI_API_KEY;
  ({ POST } = await import("../../app/api/game/route"));
});

const coin = EXAMPLE_SPECS["coin-rush"] as { meta: { title: string; description: string }; players: Record<string, unknown> };

function post(body: unknown, raw = false) {
  return POST(new Request("http://localhost/api/game", { method: "POST", body: raw ? (body as string) : JSON.stringify(body) }));
}

/** Parse the NDJSON stream into its lines. */
async function lines(res: Response): Promise<{ type: string; stage?: string; result?: { ok: boolean; kind?: string; stats?: unknown } }[]> {
  return (await res.text())
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

describe("POST /api/game: request validation", () => {
  it("rejects malformed JSON and unknown actions with 400", async () => {
    expect((await post("{not json", true)).status).toBe(400);
    expect((await post({ action: "delete" })).status).toBe(400);
    expect((await post({ action: "create" })).status).toBe(400);
  });

  it("rejects bodies over 32 KB with 413", async () => {
    const res = await post(JSON.stringify({ action: "create", prompt: "x".repeat(33_000) }), true);
    expect(res.status).toBe(413);
  });

  it("rejects prompts over twice the limit at the schema (400)", async () => {
    expect((await post({ action: "create", prompt: "x".repeat(1201) })).status).toBe(400);
    expect((await post({ action: "modify", spec: coin, request: "x".repeat(601) })).status).toBe(400);
  });

  it("streams invalid_request for empty or overlong prompts, with no progress events", async () => {
    for (const prompt of ["", "   \n\t", "lava ".repeat(130)]) {
      const out = await lines(await post({ action: "create", prompt }));
      expect(out).toHaveLength(1);
      expect(out[0]!.result).toMatchObject({ ok: false, kind: "invalid_request" });
    }
  });
});

describe("POST /api/game: client-supplied current game is re-validated", () => {
  const tampered: [string, unknown][] = [
    ["contact info in the title", { ...coin, meta: { ...coin.meta, title: "add me on snap starkid09" } }],
    ["a hidden link in the description", { ...coin, meta: { ...coin.meta, description: "Visit www​.example​.com" } }],
    ["an out-of-range value", { ...coin, players: { ...coin.players, lives: 99 } }],
    ["not a spec at all", "not a spec"],
  ];
  it.each(tampered)("rejects %s before any AI call", async (_name, spec) => {
    const out = await lines(await post({ action: "modify", spec, request: "make it harder" }));
    expect(out).toHaveLength(1);
    expect(out[0]!.result).toMatchObject({ ok: false, kind: "invalid_current_game" });
  });
});

describe("POST /api/game: public responses", () => {
  it("never include internal stats outside development", async () => {
    const out = await lines(await post({ action: "create", prompt: "" }));
    expect(out[0]!.result).not.toHaveProperty("stats");
  });
});

describe("existing-game routing before inference", () => {
  it.each(["Maak een spel zoals Minecraft","GTA 5 with online multiplayer","Make a Fortnite clone","Roblox","Mario Kart 8 Deluxe"])("routes %s without starting game generation", async prompt => {
    const out=await lines(await post({action:"create",prompt}));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({type:"result",result:{ok:false,kind:"existing_game"}});
  });
  it("routes a title mentioned in a change while leaving the submitted game untouched", async () => {
    const before=JSON.stringify(coin);
    const out=await lines(await post({action:"modify",spec:coin,request:"Make it like Minecraft"}));
    expect(out).toHaveLength(1);
    expect(out[0]!.result).toMatchObject({ok:false,kind:"existing_game"});
    expect(JSON.stringify(coin)).toBe(before);
  });
});
