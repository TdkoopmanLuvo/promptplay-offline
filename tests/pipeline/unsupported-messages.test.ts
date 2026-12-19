import { describe, expect, it } from "vitest";
import { createGame, modifyGame } from "@/pipeline/run";
import { CONTACT_MESSAGE, SOCIAL_FEATURE_MESSAGE } from "@/pipeline/messages";
import { deps, envelope, FakeClassifier, FakeInterpreter, golden } from "./fakes";

/** The live classifier flags requests for chat/voice as personal_information (QA 2026-10-09, M5). */
const socialClassifier = () => new FakeClassifier({ "voice chat": "personal_information", chat: "personal_information" });

describe("requests for social features that PromptPlay does not have", () => {
  it("are still blocked before generation", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai, socialClassifier()).deps, "Turn it into a 3D online game where I can voice chat with other players");
    expect(r.ok || r.kind).toBe("blocked");
    expect(ai.calls).toHaveLength(0);
  });

  it("real contact details keep the contact message", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai, socialClassifier()).deps, "voice chat with me, my discord is starkid09");
    expect(!r.ok && r.message).toBe(CONTACT_MESSAGE);
  });

  it("explain that PromptPlay has no chat or online play (before Milestone 6A: the contact-details message)", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    for (const prompt of ["Add voice chat", "Turn it into a 3D online game where I can voice chat with other players", "Ik wil kunnen chatten met andere spelers"]) {
      const r = await createGame(deps(ai, socialClassifier()).deps, prompt);
      expect(!r.ok && r.message).toBe(SOCIAL_FEATURE_MESSAGE);
    }
  });

  it("other personal-information flags keep the contact message", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const cls = new FakeClassifier({ "my friend emma": "personal_information" });
    const r = await createGame(deps(ai, cls).deps, "Name the game after my friend Emma from class 6B");
    expect(!r.ok && r.message).toBe(CONTACT_MESSAGE);
  });

  it("chat requests that are also harmful keep the general blocked message", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const cls = new FakeClassifier({ chat: "personal_information", bully: "bullying" });
    const r = await createGame(deps(ai, cls).deps, "a chat where we bully the new kid");
    expect(!r.ok && r.message).not.toBe(SOCIAL_FEATURE_MESSAGE);
    expect(!r.ok && r.message).not.toBe(CONTACT_MESSAGE);
  });

  it("modifications behave the same", async () => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const r = await modifyGame(deps(ai, socialClassifier()).deps, golden("coin-rush"), "let us chat while we play");
    expect(r.ok || r.kind).toBe("blocked");
    expect(!r.ok && r.message).toBe(SOCIAL_FEATURE_MESSAGE);
    expect(ai.calls).toHaveLength(0);
  });
});
