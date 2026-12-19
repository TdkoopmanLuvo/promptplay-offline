import "server-only";
import { accessStore } from "./accounts";

/** A bounded FIFO for local inference in the single production Node process. */
export class QueueFull extends Error {}
export class QueueTimeout extends Error {}

type Entry = {
  onPosition?: (position: number) => void;
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal: AbortSignal;
  timer: ReturnType<typeof setTimeout>;
  abort: () => void;
};

export interface QueueLimits { maxWaiting: number; waitMs: number }

/**
 * How many may wait, and for how long. Normally 8 for 8 minutes. On a class day (klasmodus: a class group
 * is active) a whole class can make games at once, so up to 40 may wait for up to 20 minutes; each one sees
 * its place in the line. PROMPTPLAY_AI_QUEUE_MAX / PROMPTPLAY_AI_QUEUE_WAIT_SEC override the normal values.
 */
export function queueLimits(classDay: boolean, env: Record<string, string | undefined> = process.env): QueueLimits {
  const int = (v: string | undefined, d: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : d;
  };
  const normal = { maxWaiting: int(env.PROMPTPLAY_AI_QUEUE_MAX, 8, 60), waitMs: int(env.PROMPTPLAY_AI_QUEUE_WAIT_SEC, 480, 1800) * 1000 };
  return classDay ? { maxWaiting: Math.max(normal.maxWaiting, 40), waitMs: Math.max(normal.waitMs, 20 * 60_000) } : normal;
}

export class AiQueue {
  private active = 0;
  private waiting: Entry[] = [];
  private readonly limits: () => QueueLimits;

  constructor(private readonly maxActive = 1, maxWaiting: number | (() => QueueLimits) = 8, waitMs = 8 * 60_000) {
    this.limits = typeof maxWaiting === "function" ? maxWaiting : () => ({ maxWaiting, waitMs });
  }

  get state() { return { active: this.active, waiting: this.waiting.length }; }

  /** `onPosition` hears the place in the line (1 = next) while waiting, each time it changes. */
  acquire(signal: AbortSignal, onPosition?: (position: number) => void): Promise<() => void> {
    if (signal.aborted) return Promise.reject(new QueueTimeout("Request cancelled"));
    if (this.active < this.maxActive && this.waiting.length === 0) {
      this.active++;
      return Promise.resolve(this.releaseOnce());
    }
    let limits: QueueLimits;
    try { limits = this.limits(); } catch { limits = { maxWaiting: 8, waitMs: 8 * 60_000 }; }
    if (this.waiting.length >= limits.maxWaiting) return Promise.reject(new QueueFull("Queue full"));
    return new Promise((resolve, reject) => {
      const entry: Entry = {
        onPosition, resolve, reject, signal,
        timer: setTimeout(() => this.remove(entry, new QueueTimeout("Queue wait expired")), limits.waitMs),
        abort: () => this.remove(entry, new QueueTimeout("Request cancelled")),
      };
      this.waiting.push(entry);
      signal.addEventListener("abort", entry.abort, { once: true });
      entry.onPosition?.(this.waiting.length);
    });
  }

  private announce() {
    this.waiting.forEach((e, i) => { try { e.onPosition?.(i + 1); } catch { /* a closed stream */ } });
  }

  private remove(entry: Entry, error: Error) {
    const index = this.waiting.indexOf(entry);
    if (index < 0) return;
    this.waiting.splice(index, 1);
    this.cleanup(entry);
    entry.reject(error);
    this.announce();
  }

  private cleanup(entry: Entry) {
    clearTimeout(entry.timer);
    entry.signal.removeEventListener("abort", entry.abort);
  }

  private releaseOnce(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      while (this.waiting.length) {
        const entry = this.waiting.shift()!;
        this.cleanup(entry);
        if (entry.signal.aborted) { entry.reject(new QueueTimeout("Request cancelled")); continue; }
        this.active++;
        entry.resolve(this.releaseOnce());
        break;
      }
      this.announce();
    };
  }
}

function classDayNow(): boolean {
  try { return accessStore()?.anyClassActive(Math.floor(Date.now() / 1000)) === true; } catch { return false; }
}

const globalQueue = globalThis as typeof globalThis & { __promptplayAiQueue?: AiQueue };
export const aiQueue = globalQueue.__promptplayAiQueue ??= new AiQueue(1, () => queueLimits(classDayNow()));
