import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ run: vi.fn(), record: vi.fn() }));
vi.mock("@/server/alpha/guard", () => ({ requireTester: (request: Request) => ({ ok: true, tid: request.headers.get("x-tester") ?? "a" }), youthCloudAiBlocked: () => false }));
vi.mock("@/server/alpha/config", () => ({ alphaConfig: () => ({ gateEnabled: false }) }));
vi.mock("@/server/config", () => ({ serverConfig: () => ({ provider: "ollama" }) }));
vi.mock("@/server/deps", () => ({ pipelineDeps: () => ({}) }));
vi.mock("@/pipeline/dev-metrics", () => ({ devMetrics: { record: state.record } }));
vi.mock("@/pipeline/run", () => ({ PROMPT_LIMITS: { create: 600, modify: 300 }, createGame: state.run, modifyGame: state.run }));
import { POST } from "../../app/api/game/route";

const result = { ok: false, kind: "ai_unavailable", message: "Synthetic", stats: { mode: "create", outcome: "ai_unavailable", latencyMs: 1, repairs: 0, usage: [], aiCalls: 0 } };
const call = (tid: string) => POST(new Request("http://localhost/api/game", { method: "POST", headers: { "x-tester": tid }, body: JSON.stringify({ action: "create", prompt: "An original coin game" }) }));
const lines = async (response: Response) => (await response.text()).trim().split("\n").map(line => JSON.parse(line));

beforeEach(() => { state.run.mockReset(); state.record.mockReset(); state.run.mockResolvedValue(result); });

describe("game route with local inference queue", () => {
  it("holds a second visitor, sends waiting progress, then runs in order", async () => {
    let finish!: (value: typeof result) => void;
    state.run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = await call("a");
    const second = await call("b");
    const reader = second.body!.getReader();
    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain('"stage":"waiting"');
    expect(state.run).toHaveBeenCalledTimes(1);
    finish(result);
    await first.text();
    const remaining = new TextDecoder().decode((await reader.read()).value);
    expect(remaining).toContain('"type":"result"');
    expect(state.run).toHaveBeenCalledTimes(2);
    await reader.cancel();
  });

  it("removes a visitor who stops waiting and serves the next visitor", async () => {
    let finish!: (value: typeof result) => void;
    state.run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = await call("a");
    const cancelled = await call("b");
    await cancelled.body!.cancel();
    const third = await call("c");
    finish(result);
    await first.text();
    expect((await lines(third)).at(-1)).toMatchObject({ type: "result", result: { kind: "ai_unavailable" } });
    expect(state.run).toHaveBeenCalledTimes(2);
  });
});
