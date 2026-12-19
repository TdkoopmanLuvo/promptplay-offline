import "server-only";
/**
 * In-memory throttle for failed sign-in attempts. Keys are client IPs (kept
 * only in memory, never stored or logged) plus one global bucket, so a
 * distributed guesser is slowed down too. A restart clears it, which is
 * acceptable: codes carry ≥128 bits, the throttle only adds friction.
 */
export class FailureThrottle {
  private failures = new Map<string, number[]>();
  constructor(
    private readonly perKey: { max: number; windowMs: number } = { max: 10, windowMs: 15 * 60_000 },
    private readonly global: { max: number; windowMs: number } = { max: 50, windowMs: 60 * 60_000 },
  ) {}

  private recent(key: string, windowMs: number, now: number): number[] {
    const list = (this.failures.get(key) ?? []).filter((t) => now - t < windowMs);
    this.failures.set(key, list);
    return list;
  }

  blocked(key: string, now = Date.now()): boolean {
    return this.recent(key, this.perKey.windowMs, now).length >= this.perKey.max || this.recent("*", this.global.windowMs, now).length >= this.global.max;
  }

  fail(key: string, now = Date.now()): void {
    this.recent(key, this.perKey.windowMs, now).push(now);
    this.recent("*", this.global.windowMs, now).push(now);
    if (this.failures.size > 10_000) this.failures.clear(); // bound memory
  }
}

/** Client address behind Fly.io's proxy, else the first X-Forwarded-For hop. */
export function clientKey(request: Request): string {
  return request.headers.get("fly-client-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

/** One throttle per server process (survives Next dev hot reloads). */
const g = globalThis as unknown as { __promptplayAccessThrottle?: FailureThrottle };
export const accessThrottle = (g.__promptplayAccessThrottle ??= new FailureThrottle());
