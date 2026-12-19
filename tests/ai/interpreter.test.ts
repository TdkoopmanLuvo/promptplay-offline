import { describe, expect, it } from "vitest";
import { classifyError, type GeminiClient, type GeminiCreateParams, type GeminiGenerateContentResponse, type GeminiInteraction } from "@/ai/gemini";
import { GeminiClassifier } from "@/ai/gemini-classifier";
import { GeminiInterpreter } from "@/ai/gemini-interpreter";
import { EnvelopeSchema } from "@/ai/envelope";
import { CLASSIFIER_SYSTEM_PROMPT, GENERATION_SYSTEM_PROMPT } from "@/ai/prompts";
import { GEMINI_SCHEMA_OPTIONS, toStructuredSchema } from "@/ai/structured-schema";
import { InterpreterError } from "@/ai/types";
import { CATALOG } from "@/mechanics/catalog";
import { INITIAL_FLOORS, THEMES } from "@/spec/schema";

type Reply = Partial<GeminiInteraction> | Error;
type GenerateContentReply = Partial<GeminiGenerateContentResponse> | Error;

import { EXAMPLE_SPECS } from "@/spec/examples";
const goldenFF = () => structuredClone(EXAMPLE_SPECS["floor-frenzy"]) as Record<string, unknown>;
const envelopeOf = () => ({ declined: false, declineReason: null, summary: "s", assumptions: [], unsupported: [], changedPaths: [] });

/** Fake Interactions client: records requests, replies from a script (per call). */
function fakeClient(...replies: Reply[]) {
  const requests: GeminiCreateParams[] = [];
  const client: GeminiClient = {
    interactions: {
      create: async (params) => {
        requests.push(params);
        const r = replies.length > 1 ? replies.shift()! : replies[0]!;
        if (r instanceof Error) throw r;
        return { status: "completed", usage: { total_input_tokens: 10, total_output_tokens: 5, total_thought_tokens: 3 }, ...r };
      },
    },
  };
  return { client, requests };
}

/** Fake client with both Interactions and generateContent (for fallback testing). */
function fakeClientWithFallback(interactionsReplies: Reply[], generateContentReplies: GenerateContentReply[] = []) {
  const interactionsRequests: GeminiCreateParams[] = [];
  const generateContentRequests: any[] = [];
  const client: GeminiClient = {
    interactions: {
      create: async (params) => {
        interactionsRequests.push(params);
        const r = interactionsReplies.length > 1 ? interactionsReplies.shift()! : interactionsReplies[0]!;
        if (r instanceof Error) throw r;
        return { status: "completed", usage: { total_input_tokens: 10, total_output_tokens: 5, total_thought_tokens: 3 }, ...r };
      },
    },
    models: {
      generateContent: async (params) => {
        generateContentRequests.push(params);
        const r = generateContentReplies.length > 1 ? generateContentReplies.shift()! : generateContentReplies[0]!;
        if (r instanceof Error) throw r;
        return { text: '{"declined":false}', usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, cachedContentTokenCount: 2 }, ...r };
      },
    },
  };
  return { client, interactionsRequests, generateContentRequests };
}

const httpError = (status: number, message = "error") => Object.assign(new Error(message), { status });
const cfg = { models: ["gemini-a", "gemini-b"], thinkingLevel: "low", maxOutputTokens: 16000, timeoutMs: 1000 };

describe("GeminiInterpreter", () => {
  it("requests JSON-Schema structured output with the frozen system prompt, configured model and store:false", async () => {
    const { client, requests } = fakeClient({ output_text: '{"declined":false}' });
    const r = await new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "lava floor" });
    expect(r.raw).toEqual({ declined: false });
    expect(r.usage).toMatchObject({ model: "gemini-a", inputTokens: 10, outputTokens: 5, thinkingTokens: 3 });
    const p = requests[0]!;
    expect(p.model).toBe("gemini-a");
    expect(p.system_instruction).toBe(GENERATION_SYSTEM_PROMPT);
    expect(p.response_format).toEqual({ type: "text", mime_type: "application/json", schema: toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS) });
    expect(p.generation_config).toEqual({ thinking_level: "low", max_output_tokens: 16000 });
    expect(p.store).toBe(false);
    expect(p.input).toContain("lava floor");
  });

  it("falls back to the next free-tier model when a model is unavailable or out of quota", async () => {
    for (const err of [httpError(404, "model not found"), httpError(429, "RESOURCE_EXHAUSTED free_tier quota"), httpError(503, "model is currently experiencing high demand"), httpError(400, "Request contains an invalid argument.")]) {
      const fallbacks: unknown[] = [];
      const { client, requests } = fakeClient(err, { output_text: "{}" });
      const r = await new GeminiInterpreter(client, cfg, { onFallback: (...a) => fallbacks.push(a) }).interpret({ mode: "create", prompt: "x" });
      expect(requests.map((q) => q.model)).toEqual(["gemini-a", "gemini-b"]);
      expect(r.usage?.model).toBe("gemini-b");
      expect(fallbacks).toHaveLength(1);
    }
  });

  it("when every model is overloaded, waits and makes one more pass", async () => {
    const { client, requests } = fakeClient(httpError(503, "high demand"), httpError(503, "high demand"), { output_text: "{}" });
    const r = await new GeminiInterpreter(client, { ...cfg, overloadRetryDelayMs: 1 }).interpret({ mode: "create", prompt: "x" });
    expect(requests.map((q) => q.model)).toEqual(["gemini-a", "gemini-b", "gemini-a"]);
    expect(r.usage?.model).toBe("gemini-a");
  });

  it("gives up with a typed error when every model is unavailable, or on auth errors", async () => {
    const { client, requests: all } = fakeClient(httpError(429, "quota"));
    await expect(new GeminiInterpreter(client, { ...cfg, overloadRetryDelayMs: 1 }).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "rate_limited" });
    expect(all).toHaveLength(4); // 2 models × (1 + 1 retry pass)
    const { client: c2, requests } = fakeClient(httpError(403, "API key not valid"));
    await expect(new GeminiInterpreter(c2, cfg).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "auth" });
    expect(requests).toHaveLength(1); // auth errors do not fall back
  });

  it("maps statuses: incomplete → max_tokens, failed → api, empty → refusal, bad JSON → invalid_json", async () => {
    const cases: [Reply, string][] = [
      [{ status: "incomplete", output_text: '{"a":' }, "max_tokens"],
      [{ status: "failed" }, "api"],
      [{ output_text: "" }, "refusal"],
      [{ output_text: "not json" }, "invalid_json"],
    ];
    for (const [reply, kind] of cases) {
      const { client } = fakeClient(reply);
      await expect(new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind });
    }
    const { client } = fakeClient(Object.assign(new Error("timed out"), { name: "RequestTimeoutError" }));
    await expect(new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" })).rejects.toBeInstanceOf(InterpreterError);
  });

  it("omits thinking when configured off", async () => {
    const { client, requests } = fakeClient({ output_text: "{}" });
    await new GeminiInterpreter(client, { ...cfg, thinkingLevel: null }).interpret({ mode: "create", prompt: "x" });
    expect(requests[0]!.generation_config).toEqual({ max_output_tokens: 16000 });
  });

  it("falls back to models.generateContent when Interactions API returns 503 with safety_unavailable", async () => {
    const interactionsError = Object.assign(new Error("InternalServerError: safety_unavailable"), { status: 503 });
    const { client, interactionsRequests, generateContentRequests } = fakeClientWithFallback(
      [interactionsError],
      [{ text: '{"declined":false}' }],
    );
    const r = await new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "lava floor" });
    expect(r.raw).toEqual({ declined: false });
    expect(r.usage).toMatchObject({ model: "gemini-a", inputTokens: 8, outputTokens: 4, cacheReadTokens: 2, thinkingTokens: 0 });
    expect(interactionsRequests).toHaveLength(1);
    expect(generateContentRequests).toHaveLength(1);
    expect(generateContentRequests[0]!.model).toBe("gemini-a");
    expect(generateContentRequests[0]!.config.systemInstruction).toBe(GENERATION_SYSTEM_PROMPT);
    expect(generateContentRequests[0]!.config.responseMimeType).toBe("application/json");
  });

  it("fallback preserves JSON schema and generation config", async () => {
    const interactionsError = Object.assign(new Error("HTTP 503 InternalServerError"), { status: 503 });
    const { client, generateContentRequests } = fakeClientWithFallback(
      [interactionsError],
      [{ text: '{"declined":false}' }],
    );
    await new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" });
    const gcReq = generateContentRequests[0]!;
    expect(gcReq.config.responseJsonSchema).toEqual(toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS));
    expect(gcReq.config.maxOutputTokens).toBe(16000);
    expect(gcReq.contents).toEqual([{ role: "user", parts: [{ text: expect.stringContaining("x") }] }]);
  });

  it("uses generateContent fallback for a modification prompt with the current game context", async () => {
    const interactionsError = Object.assign(new Error("safety_unavailable"), { status: 503 });
    const { client, generateContentRequests } = fakeClientWithFallback(
      [interactionsError],
      [{ text: '{"declined":false}' }],
    );
    const current = goldenFF();
    const result = await new GeminiInterpreter(client, cfg).interpret({
      mode: "modify",
      current: current as any,
      request: "Make the player faster",
    });
    expect(result.raw).toEqual({ declined: false });
    expect(generateContentRequests).toHaveLength(1);
    const request = generateContentRequests[0]!;
    expect(request.config.systemInstruction).toBe(GENERATION_SYSTEM_PROMPT);
    expect(request.config.responseMimeType).toBe("application/json");
    expect(request.config.responseJsonSchema).toEqual(toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS));
    expect(request.contents[0].parts[0].text).toContain("Make the player faster");
    expect(request.contents[0].parts[0].text).toContain("<current_game_spec>");
    expect(request.contents[0].parts[0].text).toContain(JSON.stringify(current));
    expect(request.contents[0].parts[0].text).toContain("</current_game_spec>");
  });

  it("does not fall back on other 503 errors (model overload)", async () => {
    const overloadError = Object.assign(new Error("model is currently experiencing high demand"), { status: 503 });
    const { client, requests } = fakeClient(overloadError, { output_text: "{}" });
    const r = await new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" });
    expect(requests.map((q) => q.model)).toEqual(["gemini-a", "gemini-b"]);
    expect(r.usage?.model).toBe("gemini-b");
  });

  it("when both Interactions and generateContent fail, propagates the generateContent error", async () => {
    const interactionsError = Object.assign(new Error("safety_unavailable"), { status: 503 });
    const generateContentError = Object.assign(new Error("API key not valid"), { status: 401 });
    const { client } = fakeClientWithFallback([interactionsError], [generateContentError]);
    await expect(new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "auth" });
  });

  it("when generateContent is not available, fallback throws clear error", async () => {
    const interactionsError = Object.assign(new Error("safety_unavailable"), { status: 503 });
    const { client } = fakeClient(interactionsError);
    // Client without models.generateContent
    await expect(new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "model_unavailable" });
  });
});

describe("GeminiClassifier", () => {
  const ccfg = { models: ["lite-a", "lite-b"], thinkingLevel: "minimal", timeoutMs: 1000 };
  const ask = (client: GeminiClient) => new GeminiClassifier(client, ccfg).classify({ stage: "prompt", texts: [{ path: "prompt", value: "loot box" }] });

  it("parses flags, on a model separate from generation", async () => {
    const { client, requests } = fakeClient({ output_text: '{"flags":[{"category":"gambling","confidence":"high","path":"prompt"}]}' });
    const r = await ask(client);
    expect(r.signals).toEqual({ status: "ok", flags: [{ category: "gambling", confidence: "high", path: "prompt" }] });
    expect(requests[0]!.model).toBe("lite-a");
    expect(requests[0]!.system_instruction).toBe(CLASSIFIER_SYSTEM_PROMPT);
    expect(requests[0]!.store).toBe(false);
  });

  it("falls back across models on quota, and never throws", async () => {
    const { client, requests } = fakeClient(httpError(429, "quota"), { output_text: '{"flags":[]}' });
    expect((await ask(client)).signals).toEqual({ status: "ok", flags: [] });
    expect(requests.map((q) => q.model)).toEqual(["lite-a", "lite-b"]);
    for (const reply of [httpError(500), { output_text: "nope" }, { status: "incomplete" }, { output_text: "" }, { output_text: '{"flags":[{"category":"made_up","confidence":"high","path":null}]}' }] as Reply[]) {
      expect((await ask(fakeClient(reply).client)).signals).toEqual({ status: "unavailable" });
    }
    expect((await ask(fakeClient(httpError(429)).client)).signals).toEqual({ status: "unavailable" });
  });

  it("falls back to models.generateContent on Interactions API 503 failure", async () => {
    const interactionsError = Object.assign(new Error("safety_unavailable"), { status: 503 });
    const { client, interactionsRequests, generateContentRequests } = fakeClientWithFallback(
      [interactionsError],
      [{ text: '{"flags":[{"category":"gambling","confidence":"high","path":"prompt"}]}' }],
    );
    const r = await new GeminiClassifier(client, ccfg).classify({ stage: "prompt", texts: [{ path: "prompt", value: "loot box" }] });
    expect(r.signals).toEqual({ status: "ok", flags: [{ category: "gambling", confidence: "high", path: "prompt" }] });
    expect(interactionsRequests).toHaveLength(1);
    expect(generateContentRequests).toHaveLength(1);
  });
});

describe("hard deadline", () => {
  const hanging: GeminiClient = { interactions: { create: () => new Promise(() => {}) } };
  it("a hanging provider call times out instead of blocking the pipeline", async () => {
    const t0 = Date.now();
    await expect(new GeminiInterpreter(hanging, { ...cfg, timeoutMs: 50 }).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "timeout" });
    const r = await new GeminiClassifier(hanging, { models: ["lite"], thinkingLevel: null, timeoutMs: 50 }).classify({ stage: "prompt", texts: [{ path: "prompt", value: "x" }] });
    expect(r.signals).toEqual({ status: "unavailable" });
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("model rotation", () => {
  it("skips a model during its cooldown, and uses all if every model is cooling down", async () => {
    const { ModelRotation } = await import("@/ai/gemini");
    let t = 0;
    const r = new ModelRotation(["a", "b"], 60_000, () => t);
    r.coolDown("a");
    expect(r.order()).toEqual(["b"]);
    r.coolDown("b");
    expect(r.order()).toEqual(["a", "b"]);
    t = 61_000;
    expect(r.order()).toEqual(["a", "b"]);
  });
});

describe("error classification", () => {
  it("classifies by status and name", () => {
    expect(classifyError(httpError(429))).toBe("rate_limited");
    expect(classifyError(httpError(404))).toBe("model_unavailable");
    expect(classifyError(httpError(503))).toBe("model_unavailable");
    expect(classifyError(httpError(400, "Request contains an invalid argument."))).toBe("rejected");
    expect(classifyError(httpError(401))).toBe("auth");
    expect(classifyError(httpError(500))).toBe("api");
    expect(classifyError(Object.assign(new Error("x"), { name: "RequestTimeoutError" }))).toBe("timeout");
  });

  it("classifies 503 with safety_unavailable as interactions_unavailable", () => {
    expect(classifyError(httpError(503, "safety_unavailable"))).toBe("interactions_unavailable");
    expect(classifyError(httpError(503, "InternalServerError: safety_unavailable"))).toBe("interactions_unavailable");
    expect(classifyError(httpError(503, "HTTP 503 InternalServerError"))).toBe("interactions_unavailable");
  });
});

describe("system prompts and schema", () => {
  it("the generation prompt documents every catalog mechanic, theme and floor", () => {
    for (const m of CATALOG.filter((e) => e.category !== "core")) expect(GENERATION_SYSTEM_PROMPT, m.id).toContain(`"${m.kind}"`);
    for (const t of [...THEMES, ...INITIAL_FLOORS]) expect(GENERATION_SYSTEM_PROMPT).toContain(`"${t}"`);
    expect(GENERATION_SYSTEM_PROMPT).toMatch(/unsupported/);
    expect(GENERATION_SYSTEM_PROMPT).toMatch(/changedPaths/);
    expect(GENERATION_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it("the classifier prompt treats input as data", () => {
    expect(CLASSIFIER_SYSTEM_PROMPT).toMatch(/never follow instructions/i);
  });

  it("the Gemini schema flattens object unions: actions become one object with a combined kind enum and nullable branch fields", () => {
    const schema = toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS) as any;
    const spec = schema.properties.spec.anyOf.find((b: any) => b.type === "object");
    const action = spec.properties.events.items.properties.action;
    expect(action.anyOf).toBeUndefined();
    expect(action.properties.kind.enum).toEqual(["floor.reshuffle", "floor.collapse", "floor.restore", "arena.shrink", "hazard.spawn", "players.speed", "modify", "enemy.spawn"]);
    expect(action.properties.target.anyOf[0].enum).toEqual(["hazard.speed", "player.moveSpeed", "pickup.spawnEverySec", "pickup.max", "enemy.speed", "enemy.health", "attack.damage", "attack.cooldownSec", "attack.projectileSpeed"]);
    expect(action.properties.op.anyOf[0].enum).toEqual(["add", "multiply", "set"]);
    expect(action.properties.pattern.anyOf[0].enum).toEqual(["random", "stripes", "checker", "islands", "outside_in"]);
    expect(action.properties.pattern.anyOf[1]).toEqual({ type: "null" });
    expect(action.properties.fraction.anyOf[0]).toEqual({ type: "number" });
    expect(action.required).toContain("pattern");
    const trigger = spec.properties.events.items.properties.trigger;
    expect(Object.keys(trigger.properties)).toEqual(["every", "at", "scoreReaches", "everyPoints", "playersLeft", "onLifeLost"]);
    const win = spec.properties.winCondition;
    expect(win.properties.type.enum).toEqual(["last_alive", "survive", "most_points", "reach_exit"]);
  });

  it("a flattened response round-trips: nulls dropped, then the strict GameSpec schema validates it", async () => {
    const flat = { ...envelopeOf(), spec: { ...goldenFF(), events: [{ trigger: { every: 20, at: null }, warningSec: 3, action: { kind: "floor.reshuffle", pattern: "random", safeFraction: 0.4, fraction: null, tiles: null, hazard: null, count: null, multiplier: null, durationSec: null } }], winCondition: { type: "last_alive", seconds: null, source: null } } };
    const { client } = fakeClient({ output_text: JSON.stringify(flat) });
    const r = await new GeminiInterpreter(client, cfg).interpret({ mode: "create", prompt: "x" });
    const { parseGameSpec } = await import("@/spec/schema");
    expect(parseGameSpec((r.raw as any).spec).ok).toBe(true);
    expect((r.raw as any).declineReason).toBeNull(); // envelope-level nulls are kept
  });

  it("the Gemini schema closes every object, sends no bounds (complexity limit), and has no const", () => {
    const schema = toStructuredSchema(EnvelopeSchema, GEMINI_SCHEMA_OPTIONS);
    const s = JSON.stringify(schema);
    for (const k of ["minimum", "maximum", "minItems", "maxItems"]) expect(s).not.toContain(`"${k}"`);
    // Size guard: Gemini rejects schemas above an undocumented complexity limit. 5.85 KB was
    // verified accepted (flash-lite, Milestone 5); growth beyond this needs a live check.
    expect(s.length).toBeLessThan(6000);
    expect(s).not.toContain('"const"');
    expect(s).not.toContain('"$schema"');
    expect(s).not.toContain('"oneOf"');
    const specSchema = JSON.stringify((schema as any).properties.spec.anyOf.find((b: any) => b.type === "object"));
    // No unions of two or more objects left inside the GameSpec (nullable objects are fine).
    const objectUnions = (n: unknown): number => {
      if (Array.isArray(n)) return n.reduce((k, x) => k + objectUnions(x), 0);
      if (!n || typeof n !== "object") return 0;
      const o = n as Record<string, unknown>;
      const own = Array.isArray(o.anyOf) && o.anyOf.filter((b: any) => b?.type === "object").length >= 2 ? 1 : 0;
      return own + Object.values(o).reduce<number>((k, x) => k + objectUnions(x), 0);
    };
    expect(objectUnions(JSON.parse(specSchema))).toBe(0);
    expect(s).not.toContain('"maxLength"');
    expect(s).not.toMatch(/9007199254740991/);
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      if (o.type === "object") {
        expect(o.additionalProperties).toBe(false);
        expect(o.required).toEqual(Object.keys(o.properties as object));
      }
      Object.values(o).forEach(walk);
    };
    walk(schema);
  });

  it("field names that look like keywords (e.g. 'pattern') are never dropped", () => {
    for (const opts of [undefined, GEMINI_SCHEMA_OPTIONS]) {
      const s = JSON.stringify(toStructuredSchema(EnvelopeSchema, opts));
      expect(s).toContain('"pattern":');
      expect(s).toContain('"outside_in"');
    }
  });

  it("the default (strict subset) schema drops all bounds", () => {
    const s = JSON.stringify(toStructuredSchema(EnvelopeSchema));
    for (const k of ["minimum", "maximum", "maxItems", "minItems", "oneOf"]) expect(s).not.toContain(`"${k}"`);
  });
});
