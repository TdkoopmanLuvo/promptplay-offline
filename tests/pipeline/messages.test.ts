import { describe, expect, it } from "vitest";
import { blockedMessage, CONTACT_MESSAGE, MESSAGES, SOCIAL_FEATURE_MESSAGE } from "@/pipeline/messages";
import type { PolicyDecision, PolicyReason } from "@/safety/types";

const decision = (d: PolicyDecision["decision"], ...codes: PolicyReason["code"][]): PolicyDecision => ({
  decision: d,
  reasons: codes.map((code) => ({ code, ruleId: "test", decision: d })),
  restrictions: [],
  policyVersion: "test",
  stage: "prompt",
  subjectHash: "x",
  evaluatedAt: "2026-01-01T00:00:00.000Z",
});

/** Message selection recorded before Milestone 6A; these mappings must not change. */
describe("blocked messages", () => {
  it("classifier unavailable only ⇒ safety_unavailable", () => {
    expect(blockedMessage(decision("BLOCK", "CLASSIFIER_UNAVAILABLE"))).toEqual({ kind: "safety_unavailable", message: MESSAGES.safety_unavailable });
  });

  it.each([["CONTACT_INFO"], ["EXTERNAL_LINK"], ["TEXT_OBFUSCATION"]] as const)("%s ⇒ the contact message", (code) => {
    expect(blockedMessage(decision("BLOCK", code))).toEqual({ kind: "blocked", message: CONTACT_MESSAGE });
  });

  it("contact plus another reason ⇒ the general blocked message", () => {
    expect(blockedMessage(decision("BLOCK", "CONTACT_INFO", "PROHIBITED_THEME"))).toEqual({ kind: "blocked", message: MESSAGES.blocked });
  });

  it("harmful themes ⇒ the general blocked message", () => {
    expect(blockedMessage(decision("BLOCK", "REAL_WORLD_TARGETING"))).toEqual({ kind: "blocked", message: MESSAGES.blocked });
    expect(blockedMessage(decision("BLOCK", "CLASSIFIER_FLAG"))).toEqual({ kind: "blocked", message: MESSAGES.blocked });
  });

  it("REQUIRE_REVIEW ⇒ review_required", () => {
    expect(blockedMessage(decision("REQUIRE_REVIEW", "CLASSIFIER_FLAG"))).toEqual({ kind: "review_required", message: MESSAGES.review_required });
  });

  it("messages never reveal rule ids or reason codes", () => {
    for (const m of [...Object.values(MESSAGES), CONTACT_MESSAGE, SOCIAL_FEATURE_MESSAGE]) expect(m).not.toMatch(/[A-Z]{3,}_[A-Z]+|classifier|rule/);
  });
});

describe("social-feature message (Milestone 6A)", () => {
  const classifierContact = (): PolicyDecision => ({
    ...decision("BLOCK", "CONTACT_INFO"),
    reasons: [{ code: "CONTACT_INFO", ruleId: "classifier.signals", decision: "BLOCK", detail: "personal_information" }],
  });
  const scannerContact = (): PolicyDecision => ({
    ...decision("BLOCK", "CONTACT_INFO"),
    reasons: [{ code: "CONTACT_INFO", ruleId: "text.contact_and_links", decision: "BLOCK", detail: "messaging_platform" }],
  });

  it.each(["Add voice chat", "let me message other players", "Can we play online?", "Ik wil chatten", "spraakchat toevoegen", "send friend requests"])(
    "%s ⇒ explains the missing feature",
    (text) => {
      expect(blockedMessage(classifierContact(), text)).toEqual({ kind: "blocked", message: SOCIAL_FEATURE_MESSAGE });
    },
  );

  it("needs the request text (spec-stage decisions are unchanged)", () => {
    expect(blockedMessage(classifierContact())).toEqual({ kind: "blocked", message: CONTACT_MESSAGE });
  });

  it("does not apply to scanner findings (real contact details)", () => {
    expect(blockedMessage(scannerContact(), "chat with me on discord")).toEqual({ kind: "blocked", message: CONTACT_MESSAGE });
  });

  it("does not apply to other requests flagged as personal information", () => {
    expect(blockedMessage(classifierContact(), "put my home address in the title")).toEqual({ kind: "blocked", message: CONTACT_MESSAGE });
  });

  it("does not apply to REQUIRE_REVIEW", () => {
    const d = { ...classifierContact(), decision: "REQUIRE_REVIEW" as const, reasons: [{ code: "CONTACT_INFO" as const, ruleId: "classifier.signals", decision: "REQUIRE_REVIEW" as const }] };
    expect(blockedMessage(d, "add voice chat").message).not.toBe(SOCIAL_FEATURE_MESSAGE);
  });
});
