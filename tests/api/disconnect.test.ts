import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  create: vi.fn(), finish: vi.fn(), release: vi.fn(), record: vi.fn(),
}));
vi.mock("@/server/alpha/guard", () => ({ requireTester: () => ({ ok: true, tid: "test" }), youthCloudAiBlocked: () => false }));
vi.mock("@/server/alpha/config", () => ({ alphaConfig: () => ({ gateEnabled: true }) }));
vi.mock("@/server/alpha/limits", () => ({ usageLimiter: () => ({ acquire: () => ({ ok: true, lease: { finish: state.finish, release: state.release } }) }) }));
vi.mock("@/server/deps", () => ({ pipelineDeps: (progress: unknown) => ({ progress }) }));
vi.mock("@/pipeline/dev-metrics", () => ({ devMetrics: { record: state.record } }));
vi.mock("@/pipeline/run", () => ({ PROMPT_LIMITS: { create: 600, modify: 300 }, createGame: state.create, modifyGame: vi.fn() }));
import { POST } from "../../app/api/game/route";

const result = { ok: false, kind: "ai_unavailable", message: "Try again", stats: { mode: "create", outcome: "ai_unavailable", latencyMs: 123, repairs: 0, usage: [], aiCalls: 1 } };
beforeEach(() => vi.clearAllMocks());

describe("game stream disconnects", () => {
  it("keeps accounting and the concurrency lease until in-flight work finishes", async () => {
    let complete!: (r: unknown) => void;
    let progress!: (stage: string, attempt: number) => void;
    state.create.mockImplementation((deps) => {
      progress = deps.progress;
      progress("generating", 1);
      return new Promise((resolve) => { complete = resolve; });
    });
    const response = await POST(new Request("http://localhost/api/game", { method: "POST", body: JSON.stringify({ action: "create", prompt: "coins" }) }));
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(state.release).not.toHaveBeenCalled();
    expect(() => progress("validating", 1)).not.toThrow();
    complete(result);
    await vi.waitFor(() => expect(state.record).toHaveBeenCalledOnce());
    expect(state.finish).toHaveBeenCalledOnce();
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("releases the lease even if the pipeline fails after disconnection", async () => {
    let reject!: (e: Error) => void;
    state.create.mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
    const response = await POST(new Request("http://localhost/api/game", { method: "POST", body: JSON.stringify({ action: "create", prompt: "coins" }) }));
    await response.body!.cancel();
    reject(new Error("model offline"));
    await vi.waitFor(() => expect(state.record).toHaveBeenCalledOnce());
    expect(state.release).toHaveBeenCalledOnce();
    expect(state.finish).not.toHaveBeenCalled();
  });
});
