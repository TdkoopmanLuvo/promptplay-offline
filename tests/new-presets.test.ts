import { expect, test } from "vitest";
import { locallyValidSpec } from "@/pipeline/local-check";
import { playtest } from "@/engine/playtest";
import ijsbaan from "@/spec/examples/ijsbaan.json";
import lavaSprong from "@/spec/examples/lava-sprong.json";
import snoepjacht from "@/spec/examples/snoepjacht.json";
import { GAME_PRESETS } from "@/ui/quick-start";

/** Three more game types on the home page (11 Dec 2026), from existing, checked building blocks. */
for (const [name, raw] of [["ijsbaan", ijsbaan], ["lava-sprong", lavaSprong], ["snoepjacht", snoepjacht]] as const) {
  test(`${name} passes the Studio's example validation and the bot playtest`, () => {
    const spec = locallyValidSpec(raw);
    expect(spec).not.toBeNull();
    const report = playtest(spec!);
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });
}

test("every quick start passes validation and the bot playtest", () => {
  for (const p of GAME_PRESETS) {
    const spec = locallyValidSpec(p.spec);
    expect(spec, p.id).not.toBeNull();
    expect(playtest(spec!).issues, p.id).toEqual([]);
  }
}, 60_000);
