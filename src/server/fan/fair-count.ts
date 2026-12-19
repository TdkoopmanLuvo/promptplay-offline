import "server-only";
import { createHmac, randomBytes } from "node:crypto";

/**
 * Eerlijke telling (6 Dec 2026): a play or click on a fan game counts at most once per device per game per day, and
 * one network address adds at most PLAYS_PER_ADDRESS plays to a game per day (a school class on one connection
 * still counts, a script does not). So a maker cannot raise their own numbers by playing again and again, and labels
 * can trust "Label-klaar". Privacy: the device is a code made from the network address and browser type with a
 * secret that is new every day and only in memory; nothing is written to disk and yesterday's codes cannot be
 * linked to today's.
 */
export const PLAYS_PER_ADDRESS = 25;
/** Most device codes kept per day; past this nothing more is counted that day (a guard against floods). */
export const MAX_SEEN = 300_000;

export class FairCounter {
  private day = "";
  private salt = randomBytes(32);
  private seen = new Set<string>();
  private perAddress = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  private roll(): void {
    const d = new Date(this.now()).toISOString().slice(0, 10);
    if (d === this.day) return;
    this.day = d;
    this.salt = randomBytes(32);
    this.seen.clear();
    this.perAddress.clear();
  }

  private code(s: string): string {
    return createHmac("sha256", this.salt).update(s).digest("base64url").slice(0, 22);
  }

  /**
   * Whether this counts: `what` is "play" or a click kind. True the first time today for this device, game and
   * what; for plays also only while the address is under its daily limit for this game.
   */
  allow(address: string, agent: string, gameId: string, what: string): boolean {
    this.roll();
    const key = `${this.code(`${address}\n${agent}`)}:${gameId}:${what}`;
    if (this.seen.has(key) || this.seen.size >= MAX_SEEN) return false;
    if (what === "play") {
      const a = `${this.code(address)}:${gameId}`;
      const n = this.perAddress.get(a) ?? 0;
      if (n >= PLAYS_PER_ADDRESS) return false;
      this.perAddress.set(a, n + 1);
    }
    this.seen.add(key);
    return true;
  }
}

/** The network address and browser type of a request (behind Caddy, the first X-Forwarded-For entry). */
export function deviceOf(request: Request): { address: string; agent: string } {
  const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  return { address, agent: (request.headers.get("user-agent") ?? "").slice(0, 300) };
}

const g = globalThis as { __ppFairCounter?: FairCounter };
export function fairCounter(): FairCounter {
  g.__ppFairCounter ??= new FairCounter();
  return g.__ppFairCounter;
}
