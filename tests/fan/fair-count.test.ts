import { describe, expect, it } from "vitest";
import { FairCounter, PLAYS_PER_ADDRESS, deviceOf } from "@/server/fan/fair-count";

describe("eerlijke telling", () => {
  it("counts a device once per game per day", () => {
    let now = Date.UTC(2026, 11, 6, 10);
    const c = new FairCounter(() => now);
    expect(c.allow("1.2.3.4", "Safari", "game1", "play")).toBe(true);
    expect(c.allow("1.2.3.4", "Safari", "game1", "play")).toBe(false);
    expect(c.allow("1.2.3.4", "Safari", "game2", "play")).toBe(true);
    expect(c.allow("1.2.3.4", "Chrome", "game1", "play")).toBe(true);
    // a click is counted on its own, once per kind
    expect(c.allow("1.2.3.4", "Safari", "game1", "click:spotify")).toBe(true);
    expect(c.allow("1.2.3.4", "Safari", "game1", "click:spotify")).toBe(false);
    expect(c.allow("1.2.3.4", "Safari", "game1", "click:instagram")).toBe(true);
    // the next day counts again
    now += 24 * 3_600_000;
    expect(c.allow("1.2.3.4", "Safari", "game1", "play")).toBe(true);
  });

  it("limits one address per game per day, so a script cannot inflate plays", () => {
    const c = new FairCounter(() => Date.UTC(2026, 11, 6, 10));
    let counted = 0;
    for (let i = 0; i < 100; i++) if (c.allow("5.6.7.8", `agent-${i}`, "game1", "play")) counted++;
    expect(counted).toBe(PLAYS_PER_ADDRESS);
    expect(c.allow("5.6.7.8", "agent-new", "game2", "play")).toBe(true);
    expect(c.allow("9.9.9.9", "agent-1", "game1", "play")).toBe(true);
  });

  it("reads the client address behind the proxy", () => {
    const r = new Request("http://x/api", { headers: { "x-forwarded-for": "8.8.8.8, 10.0.0.1", "user-agent": "UA" } });
    expect(deviceOf(r)).toEqual({ address: "8.8.8.8", agent: "UA" });
    expect(deviceOf(new Request("http://x/api")).address).toBe("unknown");
  });
});
