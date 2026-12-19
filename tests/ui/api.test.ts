import { afterEach, describe, expect, it, vi } from "vitest";
import { GAME_REQUEST_TIMEOUT_MS, runGameRequest } from "@/ui/api";
import { locallyValidSpec } from "@/pipeline/local-check";
import { EXAMPLE_SPECS } from "@/spec/examples";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const body = { action: "create" as const, prompt: "A coin race" };
const coin = locallyValidSpec(EXAMPLE_SPECS["coin-rush"]);
if (!coin) throw new Error("Coin Rush fixture must be valid");
const success = { ok: true, spec: coin, summary: "Café", assumptions: [], unsupported: [], changes: [], missing: [] };
const failure = { ok: false, kind: "rate_limited", message: "Another game is being built. Please try again shortly." };
const line = (result: unknown) => JSON.stringify({ type: "result", result });
function serve(response: Response) { vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response)); }

describe("streamed game requests", () => {
  it("shows a terminal result without waiting for EOF and cancels the reader", async () => {
    const cancel = vi.fn();
    serve(new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(line(success) + "\n")); }, cancel })));
    expect(await runGameRequest(body, vi.fn())).toEqual({ ...success, spec: locallyValidSpec(success.spec) });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("accepts a final result without a newline and split UTF-8 bytes", async () => {
    const bytes = new TextEncoder().encode(line(success));
    serve(new Response(new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(Uint8Array.of(b)); c.close(); } })));
    expect(await runGameRequest(body, vi.fn())).toEqual({ ...success, spec: locallyValidSpec(success.spec) });
  });

  it("preserves server denial messages and ignores everything after the result", async () => {
    const progress = vi.fn();
    serve(new Response(line(failure) + '\n{"type":"progress","stage":"done"}\n'));
    expect(await runGameRequest(body, progress)).toEqual(failure);
    expect(progress).not.toHaveBeenCalled();
  });

  it("ignores malformed lines and invalid stages, while reporting real stages", async () => {
    const progress = vi.fn();
    serve(new Response('null\n{broken\n{"type":"result","result":{"ok":true}}\n{"type":"progress","stage":"unknown"}\n{"type":"progress","stage":"repairing","attempt":2}\n' + line(success) + "\n"));
    expect(await runGameRequest(body, progress)).toEqual({ ...success, spec: locallyValidSpec(success.spec) });
    expect(progress.mock.calls).toEqual([["repairing", 2]]);
  });

  it.each([
    { ...success, spec: {} },
    { ...success, assumptions: [{}] },
    { ...success, changes: [42] },
    { ...success, unsupported: [{ request: {}, substitution: null }] },
    { ...success, unsupported: [null] },
    { ...success, spec: { ...success.spec, players: { ...success.spec.players, lives: 999 } } },
  ])("rejects an invalid game or display text without replacing history", async (bad) => {
    serve(new Response(line(bad) + "\n"));
    expect(await runGameRequest(body, vi.fn())).toMatchObject({ ok: false, kind: "ai_unavailable" });
  });

  it("returns a recoverable error for a truncated result", async () => {
    serve(new Response('{"type":"result","result":'));
    expect(await runGameRequest(body, vi.fn())).toMatchObject({ ok: false, kind: "ai_unavailable" });
  });

  it("returns a recoverable error for a disconnected stream", async () => {
    serve(new Response(new ReadableStream({ start(c) { c.error(new Error("connection lost")); } })));
    expect(await runGameRequest(body, vi.fn())).toMatchObject({ ok: false, kind: "ai_unavailable" });
  });

  it("returns a recoverable error when fetch fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await runGameRequest(body, vi.fn())).toMatchObject({ ok: false, kind: "ai_unavailable" });
  });

  it.each([[401, "unauthorized"], [403, "unauthorized"], [400, "invalid_request"], [413, "invalid_request"], [429, "rate_limited"], [502, "ai_unavailable"]])("explains HTTP %i without exposing a proxy response", async (status, kind) => {
    serve(new Response("internal proxy details", { status: status as number }));
    const result = await runGameRequest(body, vi.fn());
    expect(result).toMatchObject({ ok: false, kind });
    expect(JSON.stringify(result)).not.toContain("internal proxy details");
  });
});

describe("local AI slot retry", () => {
  const busy = { ok: false, kind: "ai_busy", message: "AI is busy" };

  it("waits and retries automatically after the active game finishes", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(line(busy) + "\n"))
      .mockResolvedValueOnce(new Response(line(success) + "\n"));
    vi.stubGlobal("fetch", fetch);
    const progress = vi.fn();
    const pending = runGameRequest(body, progress);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toMatchObject({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenCalledWith("waiting", 1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting on request and leaves the current game alone", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response(line(busy) + "\n"));
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const pending = runGameRequest(body, vi.fn(), controller.signal);
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, kind: "cancelled" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("bounded connection recovery", () => {
  it("unlocks after a connection that never returns headers, without retrying", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetch);
    const pending = runGameRequest(body, vi.fn());
    await vi.advanceTimersByTimeAsync(GAME_REQUEST_TIMEOUT_MS);
    expect(await pending).toMatchObject({ ok: false, kind: "request_timeout" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a stream that stops sending data and keeps the current game recoverable", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    serve(new Response(new ReadableStream({ start() {}, cancel })));
    const pending = runGameRequest(body, vi.fn());
    await vi.advanceTimersByTimeAsync(GAME_REQUEST_TIMEOUT_MS);
    expect(await pending).toMatchObject({ ok: false, kind: "request_timeout" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the deadline as soon as a valid result arrives", async () => {
    vi.useFakeTimers();
    serve(new Response(line(success) + "\n"));
    expect(await runGameRequest(body, vi.fn())).toMatchObject({ ok: true });
    expect(vi.getTimerCount()).toBe(0);
  });
});
