import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/server/alpha/guard";
import { aiConsentText, privacyConfig, privacyNotices } from "@/server/alpha/privacy";

const text = (env: Record<string, string>) =>
  privacyNotices(privacyConfig(env))
    .map((n) => n.sections.flatMap((s) => [s.heading, ...s.paragraphs]).join("\n"))
    .join("\n\n");

describe("privacy notice (NL + EN)", () => {
  it("defaults to the stricter free-tier description unless the paid tier is configured", () => {
    expect(privacyConfig({}).tier).toBe("free");
    expect(privacyConfig({ PROMPTPLAY_GEMINI_TIER: "anything" }).tier).toBe("free");
    expect(privacyConfig({ PROMPTPLAY_GEMINI_TIER: "paid" }).tier).toBe("paid");
    expect(text({})).toMatch(/menselijke beoordelaars kunnen hem lezen/);
    expect(text({})).toMatch(/human reviewers may read it/);
    expect(text({ PROMPTPLAY_GEMINI_TIER: "paid" })).toMatch(/Google gebruikt deze tekst niet/);
    expect(text({ PROMPTPLAY_GEMINI_TIER: "paid" })).not.toMatch(/human reviewers/);
  });

  it("states the essentials in both languages", () => {
    const [nl, en] = privacyNotices(privacyConfig({}));
    expect([nl!.lang, en!.lang]).toEqual(["nl", "en"]);
    const all = text({});
    for (const re of [/18 jaar of ouder/, /18 or older/, /Gemini API/, /wat je typt worden niet opgeslagen/, /what you type are not stored/, /automatisch verwijderd zodra ze ouder zijn dan 30 dagen/, /deleted automatically once it is older than 30 days/, /één functionele cookie/, /one functional cookie/]) {
      expect(all).toMatch(re);
    }
  });

  it("uses the configured organiser and contact, with a safe fallback", () => {
    expect(text({ PROMPTPLAY_PRIVACY_CONTROLLER: "Test Organiser", PROMPTPLAY_PRIVACY_CONTACT: "privacy@example.test" })).toMatch(/Test Organiser[\s\S]*privacy@example\.test/);
    expect(text({})).toMatch(/vraag het de testbegeleider/);
  });

  it("is reachable without a session (public path)", () => {
    expect(isPublicPath("/privacy")).toBe(true);
  });
});


describe("hosted example-game privacy", () => {
  it.each(["false", "0", "off", "no", "FALSE"])("describes disabled AI for %s without requesting AI consent", (value) => {
    const cfg = privacyConfig({ PROMPTPLAY_AI_ENABLED: value, PROMPTPLAY_HOSTING_PROVIDER: "Test Host" });
    const all = privacyNotices(cfg).flatMap(n => n.sections.flatMap(s => s.paragraphs)).join("\n");
    expect(all).toContain("Test Host");
    expect(all).toContain("AI generation and AI changes are disabled");
    expect(all).toContain("Signing out does not remove them");
    expect(all).toContain("The organiser must therefore run cleanup");
    expect(all).not.toContain("Google may then use");
    expect(all).not.toContain("runs on the organiser's laptop");
    expect(aiConsentText(cfg).en).toContain("not processed by an AI service");
    expect(aiConsentText(cfg).nl).toContain("niet door een AI-dienst");
  });
});
