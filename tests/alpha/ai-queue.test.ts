import { describe, expect, it, vi } from "vitest";
import { AiQueue, QueueFull, QueueTimeout } from "@/server/alpha/ai-queue";

describe("local inference queue", () => {
  it("starts one request, then serves waiting requests in FIFO order", async () => {
    const queue = new AiQueue(1, 2, 1000);
    const first = await queue.acquire(new AbortController().signal);
    const second = queue.acquire(new AbortController().signal);
    const third = queue.acquire(new AbortController().signal);
    expect(queue.state).toEqual({ active: 1, waiting: 2 });
    await expect(queue.acquire(new AbortController().signal)).rejects.toBeInstanceOf(QueueFull);
    first();
    const releaseSecond = await second;
    expect(queue.state).toEqual({ active: 1, waiting: 1 });
    releaseSecond();
    const releaseThird = await third;
    expect(queue.state).toEqual({ active: 1, waiting: 0 });
    releaseThird();
    releaseThird();
    expect(queue.state).toEqual({ active: 0, waiting: 0 });
  });

  it("removes cancelled waiters and lets later visitors start", async () => {
    const queue = new AiQueue(1, 2, 1000);
    const first = await queue.acquire(new AbortController().signal);
    const cancelled = new AbortController();
    const second = queue.acquire(cancelled.signal);
    cancelled.abort();
    await expect(second).rejects.toBeInstanceOf(QueueTimeout);
    const third = queue.acquire(new AbortController().signal);
    first();
    (await third)();
    expect(queue.state).toEqual({ active: 0, waiting: 0 });
  });

  it("expires waiting requests without stealing the active slot", async () => {
    vi.useFakeTimers();
    try {
      const queue = new AiQueue(1, 2, 1000);
      const first = await queue.acquire(new AbortController().signal);
      const second = queue.acquire(new AbortController().signal);
      const expired = expect(second).rejects.toBeInstanceOf(QueueTimeout);
      await vi.advanceTimersByTimeAsync(1000);
      await expired;
      expect(queue.state).toEqual({ active: 1, waiting: 0 });
      first();
      expect(queue.state).toEqual({ active: 0, waiting: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("klasmodus: place in the line and a bigger queue on class days", () => {
  it("tells each waiting request its place, and updates it as the line moves", async () => {
    const queue = new AiQueue(1, 5, 1000);
    const first = await queue.acquire(new AbortController().signal);
    const places: Record<string, number[]> = { a: [], b: [], c: [] };
    const a = queue.acquire(new AbortController().signal, (p) => places.a!.push(p));
    const cancel = new AbortController();
    const b = queue.acquire(cancel.signal, (p) => places.b!.push(p));
    const c = queue.acquire(new AbortController().signal, (p) => places.c!.push(p));
    expect([places.a!.at(-1), places.b!.at(-1), places.c!.at(-1)]).toEqual([1, 2, 3]);
    cancel.abort();
    await expect(b).rejects.toBeInstanceOf(QueueTimeout);
    expect(places.c!.at(-1)).toBe(2);
    first();
    const releaseA = await a;
    expect(places.c!.at(-1)).toBe(1);
    releaseA();
    (await c)();
    expect(queue.state).toEqual({ active: 0, waiting: 0 });
  });

  it("normal days: 8 waiting for 8 minutes; class days: up to 40 for 20 minutes; env overrides within bounds", async () => {
    const { queueLimits } = await import("@/server/alpha/ai-queue");
    expect(queueLimits(false, {})).toEqual({ maxWaiting: 8, waitMs: 480_000 });
    expect(queueLimits(true, {})).toEqual({ maxWaiting: 40, waitMs: 1_200_000 });
    expect(queueLimits(false, { PROMPTPLAY_AI_QUEUE_MAX: "500", PROMPTPLAY_AI_QUEUE_WAIT_SEC: "99999" })).toEqual({ maxWaiting: 60, waitMs: 1_800_000 });
    expect(queueLimits(false, { PROMPTPLAY_AI_QUEUE_MAX: "nope" })).toEqual({ maxWaiting: 8, waitMs: 480_000 });
  });

  it("reads its limits each time, so a class day takes effect without a restart", async () => {
    let classDay = false;
    const queue = new AiQueue(1, () => ({ maxWaiting: classDay ? 3 : 1, waitMs: 1000 }));
    const first = await queue.acquire(new AbortController().signal);
    const w1 = queue.acquire(new AbortController().signal);
    await expect(queue.acquire(new AbortController().signal)).rejects.toBeInstanceOf(QueueFull);
    classDay = true;
    const w2 = queue.acquire(new AbortController().signal);
    expect(queue.state.waiting).toBe(2);
    first(); (await w1)(); (await w2)();
  });
});
