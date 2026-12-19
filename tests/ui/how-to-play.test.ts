import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { HowToPlay } from "@/ui/HowToPlay";
import { GameSpecSchema } from "@/spec/schema";
import { EXAMPLE_SPECS } from "@/spec/examples";

const text = (spec: unknown) => renderToStaticMarkup(createElement(HowToPlay, { spec: GameSpecSchema.parse(spec) })).replace(/<[^>]+>/g, " ");

it("does not mention holes in a coin game with a solid floor (tester feedback 14 Nov)", () => {
  const spec = structuredClone(EXAMPLE_SPECS["coin-rush"]) as Record<string, any>;
  spec.events = [];
  spec.hazards = [];
  spec.players.controllers = ["human"];
  spec.players.count = 1;
  const html = text(spec);
  expect(html).not.toMatch(/gat/i);
  expect(html).toContain("In dit spel kun je geen leven verliezen.");
});

it("mentions holes and hits only when the game has them", () => {
  const html = text(EXAMPLE_SPECS["coin-rush"]); // floor collapses from the edges, plus a roamer
  expect(html).toContain("In een gat vallen of geraakt worden kost een leven.");
  const noHazards = structuredClone(EXAMPLE_SPECS["coin-rush"]) as Record<string, any>;
  noHazards.hazards = [];
  noHazards.events = noHazards.events.filter((e: { action: { kind: string } }) => e.action.kind !== "hazard.spawn");
  expect(text(noHazards)).toContain("In een gat vallen kost een leven.");
});
