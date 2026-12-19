import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { playtest } from "@/engine";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { parseGameSpec, type GameSpec } from "@/spec/schema";
import QA_SPECS from "./fixtures/qa-2026-10-09-specs.json";

/**
 * Characterisation of the automated playtest (pipeline stage S7), recorded
 * before Milestone 6A. Golden specs plus real specs generated during the QA
 * run of 2026-10-09. Regenerate only deliberately:
 *   UPDATE_PLAYTEST_BASELINE=1 npx vitest run tests/engine/playtest-baseline.test.ts
 */
const BASELINE = new URL("./fixtures/playtest-baseline.json", import.meta.url);

export function baselineSpecs(): Record<string, GameSpec> {
  const raw: Record<string, unknown> = { ...EXAMPLE_SPECS, ...QA_SPECS };
  return Object.fromEntries(
    Object.entries(raw).map(([name, s]) => {
      const parsed = parseGameSpec(s);
      if (!parsed.ok) throw new Error(`fixture ${name} is not a valid spec`);
      return [name, parsed.spec];
    }),
  );
}

/** The pipeline runs 6 rounds (src/pipeline/run.ts). The beginner check (Milestone 6A) is compared separately. */
const report = (spec: GameSpec) => {
  const { beginner: _beginner, ...r } = playtest(spec, { rounds: 6 });
  return { ...r, issues: r.issues.filter((i) => i.code !== "TOO_HARD_FOR_BEGINNERS"), ok: undefined };
};
type Report = ReturnType<typeof report>;

/**
 * Milestone 6A changed one thing in the all-bot run: human slots keep their
 * "human" role, so enemies with target "human" chase them as in a real game.
 * Only specs where that changes the measured outcome are listed here.
 */
const CHANGED_BY_HUMAN_TARGETING = new Set(["M2-add-enemies"]);

describe("playtest baseline (recorded before Milestone 6A)", () => {
  const specs = baselineSpecs();
  if (process.env.UPDATE_PLAYTEST_BASELINE) {
    writeFileSync(BASELINE, JSON.stringify(Object.fromEntries(Object.entries(specs).map(([n, s]) => [n, report(s)])), null, 1));
  }
  const baseline = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Record<string, Report>) : {};
  const unchanged = Object.keys(specs).filter((n) => !CHANGED_BY_HUMAN_TARGETING.has(n));

  it.each(unchanged)("%s: all-bot run unchanged", (name) => {
    const { ok: _ok, ...base } = baseline[name]!;
    expect(report(specs[name]!)).toEqual({ ...base, ok: undefined });
  });

  it("M2-add-enemies: chasers now pursue the human slot, so its round plays out differently", () => {
    const { ok: _ok, ...base } = baseline["M2-add-enemies"]!;
    expect(report(specs["M2-add-enemies"]!)).not.toEqual({ ...base, ok: undefined });
  });
});
