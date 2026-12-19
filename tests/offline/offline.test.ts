import { describe, expect, it } from "vitest";
import { installOfflineGuard, isLoopbackHost, isOffline, OfflineBlockedError, offlineProblems } from "@/offline";

const ok = { PROMPTPLAY_OFFLINE: "true", PROMPTPLAY_LOCAL_AI_ONLY: "true", OLLAMA_URL: "http://127.0.0.1:11434" };

describe("offline mode settings", () => {
  it("is off unless explicitly enabled", () => {
    expect(isOffline({})).toBe(false);
    expect(isOffline({ PROMPTPLAY_OFFLINE: "1" })).toBe(false);
    expect(offlineProblems({ OLLAMA_URL: "http://example.com" })).toEqual([]);
  });

  it("accepts a fully local setup", () => {
    expect(offlineProblems(ok)).toEqual([]);
    expect(offlineProblems({ ...ok, OLLAMA_URL: undefined })).toEqual([]);
    expect(offlineProblems({ ...ok, PROMPTPLAY_OLLAMA_BOOST_URL: "http://localhost:11436" })).toEqual([]);
  });

  it("refuses anything that could reach another machine", () => {
    expect(offlineProblems({ ...ok, PROMPTPLAY_LOCAL_AI_ONLY: undefined })).toHaveLength(1);
    expect(offlineProblems({ ...ok, OLLAMA_URL: "http://192.168.1.20:11434" })).toHaveLength(1);
    expect(offlineProblems({ ...ok, OLLAMA_URL: "not a url" })).toHaveLength(1);
    expect(offlineProblems({ ...ok, PROMPTPLAY_OLLAMA_BOOST_URL: "http://203.0.113.7:11436" })).toHaveLength(1);
    expect(offlineProblems({ ...ok, GEMINI_API_KEY: "x" })).toHaveLength(1);
  });

  it("recognises loopback hosts only", () => {
    for (const h of ["127.0.0.1", "127.1.2.3", "localhost", "LOCALHOST", "[::1]", "::1"]) expect(isLoopbackHost(h)).toBe(true);
    for (const h of ["10.0.0.1", "example.com", "127.0.0.1.example.com", "localhost.evil.com"]) expect(isLoopbackHost(h)).toBe(false);
  });
});

describe("offline fetch guard", () => {
  const target = () => {
    const calls: string[] = [];
    const t = { fetch: (async (input: Parameters<typeof fetch>[0]) => { calls.push(String(input instanceof Request ? input.url : input)); return new Response("ok"); }) as typeof fetch };
    return { t, calls };
  };

  it("lets loopback and relative requests through", async () => {
    const { t, calls } = target();
    installOfflineGuard(t);
    await t.fetch("http://127.0.0.1:11434/api/tags");
    await t.fetch(new URL("http://localhost:3200/api/health"));
    await t.fetch("/api/game");
    expect(calls).toHaveLength(3);
  });

  it("blocks every other host without sending anything", async () => {
    const { t, calls } = target();
    installOfflineGuard(t);
    await expect(t.fetch("https://api.mistral.ai/v1/chat")).rejects.toBeInstanceOf(OfflineBlockedError);
    await expect(t.fetch(new Request("https://fonts.googleapis.com/css2"))).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(calls).toEqual([]);
  });

  it("is installed only once", async () => {
    const { t, calls } = target();
    installOfflineGuard(t);
    const first = t.fetch;
    installOfflineGuard(t);
    expect(t.fetch).toBe(first);
    await t.fetch("http://127.0.0.1/");
    expect(calls).toHaveLength(1);
  });
});
