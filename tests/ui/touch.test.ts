import { expect, it } from "vitest";
import { prefersTouchControls } from "@/ui/touch";

const win = (coarse: boolean) => ({ matchMedia: (q: string) => ({ matches: q === "(pointer: coarse)" && coarse }) });

it("shows the on-screen game buttons on touch screens only", () => {
  expect(prefersTouchControls(win(true))).toBe(true);
  expect(prefersTouchControls(win(false))).toBe(false);
});

it("falls back to the keyboard when the browser cannot tell", () => {
  expect(prefersTouchControls(undefined)).toBe(false);
  expect(prefersTouchControls({})).toBe(false);
  expect(prefersTouchControls({ matchMedia: () => { throw new Error("unsupported"); } })).toBe(false);
});
