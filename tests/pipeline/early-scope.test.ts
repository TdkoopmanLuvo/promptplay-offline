import { describe, expect, it } from "vitest";
import { unsupportedRequest } from "@/pipeline/scope";
import { START_EXAMPLES } from "@/ui/start-examples";
import { GAME_PRESETS } from "@/ui/quick-start";
import { CHANGE_IDEAS } from "@/ui/change-ideas";
import { scanText } from "@/safety/text/scanners";
import { compilePlan, mergePlan, planFacts } from "@/ai/luvo/game-plan";

/**
 * Game ideas PromptPlay cannot build are named in the browser before anything is sent (Studio uses the
 * same function), so they cost no AI time and do not count towards the usage limit (30 Nov 2026).
 */
describe("ideas that cannot be built are recognised early", () => {
  it.each([
    ["Een spel waarin we met elkaar kunnen chatten tijdens het spelen", "chat"],
    ["A game where players can voice chat and send messages", "chat"],
    ["Een 3D-race door de stad", "3D"],
    ["A first-person shooter in space", "3D"],
    ["Een spel met 5 levels die steeds moeilijker worden", "levels"],
    ["Na elke ronde ga je naar het volgende level", "levels"],
    ["Gebruik mijn eigen tekening als poppetje", "tekeningen"],
    ["Een spel waarin je huizen bouwt en muren maakt", "bouwen"],
    ["Minecraft-achtig craften van gereedschap", "craften"],
    ["Laat de spelers kunnen vliegen", "vliegen"],
  ])("%s", (idea, label) => {
    const stop = unsupportedRequest(idea, "create");
    expect(stop, idea).not.toBeNull();
    expect(stop!.unsupported.join(" ")).toContain(label);
    expect(stop!.message).toMatch(/telt niet mee voor je limiet/u);
    // The suggestion itself can be made.
    expect(unsupportedRequest(stop!.suggestion!, "create")).toBeNull();
  });

  it("does not stop the ideas PromptPlay offers itself", () => {
    for (const e of START_EXAMPLES.filter((x) => x.kind === "game" || x.kind === "soundtrack")) {
      expect(unsupportedRequest(e.prompt, "create"), e.id).toBeNull();
      for (const t of e.then) if (e.kind === "game") expect(unsupportedRequest(t, "modify"), t).toBeNull();
    }
    for (const p of GAME_PRESETS) expect(unsupportedRequest(p.prompt, "create"), p.id).toBeNull();
    for (const c of CHANGE_IDEAS) expect(unsupportedRequest(c, "modify"), c).toBeNull();
  });

  it("no example trips the text safety scanners (a sentence starting with \"De\" after a full stop reads as a .de link)", () => {
    for (const e of START_EXAMPLES) {
      expect(scanText("prompt", e.prompt), e.id).toEqual([]);
      for (const t of e.then) expect(scanText("prompt", t), t).toEqual([]);
    }
    // Fixed 30 Nov 2026 (tests/safety/dutch-sentences.test.ts): a sentence after a full stop is not a link.
    expect(scanText("prompt", "Munten op het ijs. De spelers schaatsen.")).toEqual([]);
  });

  it("does not stop ordinary game words", () => {
    for (const idea of [
      "Een muntenrace tegen 2 bots in de neon stad",
      "Ontsnap aan drones en pak een schild",
      "Speel samen met een vriend op één toetsenbord",
      "Een spel zonder chat, alleen munten pakken",
      "Overleef 60 seconden op een vloer die verdwijnt",
      "A race against bots where the floor crumbles",
      "Munten die rondvliegen en een vloer die verschuift",
    ]) expect(unsupportedRequest(idea, "create"), idea).toBeNull();
  });
});

describe("PromptPlay's own Dutch game texts pass the text scanners", () => {
  it("every plan description, whatever the AI picks", () => {
    const idea = "Overleef een minuut op een vloer die steeds verdwijnt, terwijl twee spoken op je jagen, en pak munten die bewegen op het ijs met zwakke plekken.";
    const facts = planFacts(idea);
    for (const goal of ["survive", "collect", "last_standing", "zap"] as const) for (const hazard of ["none", "falling_block", "sweeper", "roamer"] as const)
      for (const enemies of ["chase", "roam", "none"] as const) for (const floor of ["collapse", "shrink", "reshuffle", "none"] as const) {
        const plan = mergePlan({ title: "Spokenvloer", theme: "ice", goal, hazard, enemies, floor, boosts: true } as never, facts);
        const env = compilePlan(plan, facts, { safe: false });
        expect(scanText("meta.description", env.spec.meta.description), env.spec.meta.description).toEqual([]);
        expect(scanText("summary", env.summary), env.summary).toEqual([]);
      }
  });
});
