import { expect, test } from "vitest";
import { locallyValidSpec } from "@/pipeline/local-check";
import neonEscape from "@/spec/examples/neon-escape.json";

test("Neon Escape passes the Studio's example validation", () => {
  const spec = locallyValidSpec(neonEscape);

  expect(spec?.winCondition).toMatchObject({ type: "survive", seconds: 45 });
  expect(spec?.enemies).toContainEqual(
    expect.objectContaining({ behavior: "chase", target: "human", count: 2 }),
  );
});
