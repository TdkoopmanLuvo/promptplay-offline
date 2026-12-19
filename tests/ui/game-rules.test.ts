import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GameRules } from "@/ui/GameRules";
import { GameSpecSchema } from "@/spec/schema";
import { EXAMPLE_SPECS } from "@/spec/examples";
it("renders the actual saved rules, not assumptions about pixels or fixed coin positions", () => {
  const spec = GameSpecSchema.parse(EXAMPLE_SPECS["coin-rush"]);
  spec.players.moveSpeed = 6;
  const html = renderToStaticMarkup(createElement(GameRules, {spec}));
  expect(html).toContain("6 tegels per seconde");
  expect(html).toContain(`${spec.arena.width} bij ${spec.arena.height} tegels`);
  expect(html).toContain("elke 2 seconden");
  expect(html).not.toContain("pixels");
  expect(html).not.toContain("ik besloot");
});
