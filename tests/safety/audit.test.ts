import { describe, expect, it } from "vitest";
import { InMemoryAuditSink, MultiAuditSink, SafetyMetrics, toSafetyEvent, type AuditSink } from "@/safety";
import { PermissiveLocalAbuseControls } from "@/boundaries/abuse";
import { NoAccountsAgeContext } from "@/boundaries/accounts";
import { DisabledCommerce } from "@/boundaries/commerce";
import { DisabledCommunication, PRESET_MESSAGES } from "@/boundaries/communication";
import { DisabledPublishing } from "@/boundaries/publishing";
import { resolveProfile } from "@/safety";
import { input, policy } from "./helpers";

describe("privacy-preserving audit", () => {
  const texts = [{ path: "meta.title", value: "Jamie from Oak School 555 123 4567" }];
  const d = policy.evaluate(input("spec", {}, {}, { texts }));

  it("records policy version, rules, decision, timestamp and subject id — and no text", () => {
    const e = toSafetyEvent(d, { subjectId: "game-1", actorRef: "anon-7f3a" });
    expect(e).toMatchObject({ policyVersion: d.policyVersion, stage: "spec", decision: "BLOCK", subjectId: "game-1", actorRef: "anon-7f3a" });
    expect(e.ruleIds).toContain("text.contact_and_links");
    expect(e.reasonCodes).toContain("CONTACT_INFO");
    const json = JSON.stringify(e);
    for (const fragment of ["Jamie", "Oak", "555", "4567"]) expect(json).not.toContain(fragment);
  });

  it("a failing sink never breaks auditing to other sinks", () => {
    const good = new InMemoryAuditSink();
    const bad: AuditSink = { record: () => { throw new Error("disk full"); } };
    new MultiAuditSink([bad, good]).record(toSafetyEvent(d));
    expect(good.events).toHaveLength(1);
  });

  it("metrics aggregate counts and rates without text", () => {
    const m = new SafetyMetrics();
    m.record(policy.evaluate(input("play")));
    m.record(d);
    m.record(policy.evaluate(input("spec", {}, {}, { signals: { status: "unavailable" } })));
    const s = m.snapshot();
    expect(s.total).toBe(3);
    expect(s.byDecision.BLOCK).toBe(1);
    expect(s.requireReviewRate).toBeCloseTo(1 / 3);
    expect(s.classifierUnavailableRate).toBeCloseTo(1 / 3);
    expect(s.evaluatorErrorRate).toBe(0);
    expect(JSON.stringify(s)).not.toContain("Jamie");
  });
});

describe("future-system boundaries ship disabled", () => {
  it("abuse controls: permissive local implementation", async () => {
    expect(await new PermissiveLocalAbuseControls().checkGeneration({ actorRef: "a", kind: "generate" })).toEqual({ allowed: true });
  });
  it("accounts: no accounts ⇒ unknown age ⇒ CHILD", () => {
    const ctx = new NoAccountsAgeContext().current();
    expect(resolveProfile(ctx).ageTier).toBe("CHILD");
  });
  it("communication, commerce and publishing refuse every call", async () => {
    expect(await new DisabledCommunication().sendPreset("a", "g", "GG")).toEqual({ ok: false, reason: "DISABLED" });
    expect(await new DisabledCommerce().purchase("a", { id: "x", receives: "hat", price: { currency: "EUR", amountMinor: 100, period: "month" }, duration: "permanent" })).toEqual({ ok: false, reason: "DISABLED" });
    expect(await new DisabledPublishing().requestState("g", "PUBLIC")).toEqual({ ok: false, reason: "DISABLED" });
    expect(PRESET_MESSAGES).toEqual(["GG", "Again?", "Nice!", "Go!", "Help!", "Ready?"]);
  });
});
