import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { LuvoClient } from "@/ai/luvo/core";

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const cfg = { url: "http://127.0.0.1:11434", model: "test", timeoutMs: 1000, maxOutputTokens: 200, numCtx: 4096 };
const request = { system: "Return JSON", user: "Synthetic data", schema: z.object({ answer: z.string() }) };

it("uses one total deadline for delayed headers and a stalled body", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(900);
  const cancel = vi.fn();
  const client = new LuvoClient(cfg, vi.fn(async () => new Response(new ReadableStream({ start() {}, cancel }))));
  let outcome: unknown;
  const pending = client.execute(request).catch(error => { outcome = error; });
  try {
    await vi.advanceTimersByTimeAsync(101);
    expect(outcome).toMatchObject({ kind: "timeout" });
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    await vi.advanceTimersByTimeAsync(1001);
    await pending;
  }
});

it("cancels an already expired response before trying to parse it", async () => {
  vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(1001);
  const cancel = vi.fn();
  const client = new LuvoClient(cfg, vi.fn(async () => new Response(new ReadableStream({ start() {}, cancel }))));
  await expect(client.execute(request)).rejects.toMatchObject({ kind: "timeout" });
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([null, { message: null }, { message: { content: 42 } }, { message: { content: '{"answer":"ok"}' }, eval_count: -1 }])("rejects malformed provider envelopes with a controlled error", async provider => {
  const client = new LuvoClient(cfg, vi.fn(async () => Response.json(provider)));
  await expect(client.execute(request)).rejects.toMatchObject({ kind: "invalid_json" });
});

it("rejects token-truncated output even when the partial content is valid JSON", async () => {
  const client = new LuvoClient(cfg, vi.fn(async () => Response.json({ message: { content: '{"answer":"partial"}' }, done_reason: "length" })));
  await expect(client.execute(request)).rejects.toMatchObject({ kind: "invalid_json" });
});

it("rejects invalid generation settings before any model call", async () => {
  const transport = vi.fn();
  const client = new LuvoClient(cfg, transport);
  await expect(client.execute({ ...request, temperature: Number.NaN })).rejects.toMatchObject({ kind: "schema_validation_error" });
  expect(transport).not.toHaveBeenCalled();
});

it.each([["AbortError", "timeout"], ["TypeError", "http_error"]])("normalizes an interrupted response body with %s", async (name, kind) => {
  const error = new Error("internal connection details");
  error.name = name;
  const client = new LuvoClient(cfg, vi.fn(async () => new Response(new ReadableStream({ start(c) { c.error(error); } }))));
  await expect(client.execute(request)).rejects.toMatchObject({ kind });
  await expect(client.execute(request)).rejects.not.toThrow("internal connection details");
});
