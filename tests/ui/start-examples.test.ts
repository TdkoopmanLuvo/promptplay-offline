import { describe, expect, it } from "vitest";
import { START_EXAMPLES, exampleById, exampleFromHash, exampleHref } from "@/ui/start-examples";
import { errorHelp } from "@/ui/error-help";
import { unsupportedRequest } from "@/pipeline/scope";
import { gameEditFor } from "@/pipeline/game-edits";
import { planFacts } from "@/ai/luvo/game-plan";

describe("start guide examples", () => {
  it("have unique ids and open the right page with only the id in the fragment", () => {
    expect(new Set(START_EXAMPLES.map((e) => e.id)).size).toBe(START_EXAMPLES.length);
    for (const e of START_EXAMPLES) {
      const href = exampleHref(e);
      expect(href).toMatch(/^\/(?:music(?:\/dj)?)?#voorbeeld=[a-z]+$/u);
      expect(href).not.toContain(encodeURIComponent(e.prompt.slice(0, 10)));
      expect(exampleFromHash(href.slice(href.indexOf("#")), [e.kind])).toBe(e);
    }
    expect(exampleFromHash("#voorbeeld=dj", ["game"])).toBeNull();
    expect(exampleById("onbekend")).toBeNull();
  });

  it("game ideas are within what PromptPlay can build, and their changes are too", () => {
    for (const e of START_EXAMPLES.filter((x) => x.kind === "game" || x.kind === "soundtrack")) {
      expect(unsupportedRequest(e.prompt, "create"), e.id).toBeNull();
      for (const t of e.then.filter(() => e.kind === "game")) {
        expect(gameEditFor(t) !== null || unsupportedRequest(t, "modify") === null, t).toBe(true);
      }
    }
  });

  it("the skating example asks for skating, weak ice and opponents", () => {
    const f = planFacts(exampleById("schaatsen")!.prompt);
    expect(f.skate && f.weakIce && f.competition).toBe(true);
  });

  it("the guide's 'not yet' examples are named before generation (and cost nothing)", () => {
    expect(unsupportedRequest("A platformer where I jump on top of platforms with gravity", "create")).not.toBeNull();
    expect(unsupportedRequest("Een platformspel met zwaartekracht waarin ik op richels spring", "create")).not.toBeNull();
  });

  it("every message a maker can get has a plain explanation", () => {
    for (const k of ["unsupported_request", "not_applied", "rate_limited", "ai_busy", "timed_out", "request_timeout", "ai_unavailable", "declined", "blocked", "repair_exhausted", "invalid_request", "ai_paused"]) {
      expect(errorHelp(k), k).not.toBeNull();
    }
  });
});
