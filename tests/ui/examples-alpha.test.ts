import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { locallyValidSpec } from "@/pipeline/local-check";
import { current, reset, saveHistory, loadHistory, type Version } from "@/ui/history";
import { example, mutate, specWith } from "../helpers";

describe("example specs validation", () => {
  it("all four EXAMPLE_SPECS pass locallyValidSpec", () => {
    expect(locallyValidSpec(EXAMPLE_SPECS["floor-frenzy"])).not.toBeNull();
    expect(locallyValidSpec(EXAMPLE_SPECS["coin-rush"])).not.toBeNull();
    expect(locallyValidSpec(EXAMPLE_SPECS["sweeper-survival"])).not.toBeNull();
    expect(locallyValidSpec(EXAMPLE_SPECS["slime-blaster"])).not.toBeNull();
  });

  it("rejects spec with invalid structure", () => {
    const invalid = { notASpec: true };
    expect(locallyValidSpec(invalid)).toBeNull();
  });

  it("rejects spec with missing meta", () => {
    const noMeta = mutate("coin-rush", (s) => delete s.meta);
    expect(locallyValidSpec(noMeta)).toBeNull();
  });

  it("rejects spec with negative lives", () => {
    const negativeLives = mutate("coin-rush", (s) => (s.players.lives = -1));
    expect(locallyValidSpec(negativeLives)).toBeNull();
  });

  it("rejects spec with forbidden contact text", () => {
    expect(locallyValidSpec(specWith("coin-rush", (s) => (s.meta.title = "dm me on discord")))).toBeNull();
    expect(locallyValidSpec(specWith("coin-rush", (s) => (s.meta.description = "email me at test@example.com")))).toBeNull();
  });
});

describe("history persistence with localStorage", () => {
  // Store the original property descriptor or absence marker
  let originalDescriptor: PropertyDescriptor | undefined;
  let hadProperty: boolean;

  beforeEach(() => {
    // Capture the original state
    const target = globalThis as { localStorage?: unknown };
    hadProperty = Object.hasOwn(target, "localStorage");
    if (hadProperty) {
      originalDescriptor = Object.getOwnPropertyDescriptor(target, "localStorage");
    }

    // Install test stub
    const store = new Map<string, string>();
    Object.defineProperty(target, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
  });

  afterEach(() => {
    // Restore original state, even if test failed
    const target = globalThis as { localStorage?: unknown };
    if (hadProperty && originalDescriptor) {
      Object.defineProperty(target, "localStorage", originalDescriptor);
    } else {
      delete target.localStorage;
    }
  });

  it("specs retain their content through reset and current", () => {
    const spec = example("floor-frenzy");
    const v: Omit<Version, "id"> = {
      spec,
      summary: "test",
      assumptions: [],
      unsupported: [],
      changes: [],
      kind: "created",
    };
    const h = reset(v);
    expect(current(h)!.spec).toEqual(spec);
  });

  it("specs retain their content through saveHistory and loadHistory", () => {
    const specs = [
      example("floor-frenzy"),
      example("coin-rush"),
      example("sweeper-survival"),
      example("slime-blaster"),
    ];

    for (const spec of specs) {
      const v: Omit<Version, "id"> = {
        spec,
        summary: spec.meta.title,
        assumptions: [],
        unsupported: [],
        changes: [],
        kind: "created",
      };
      const h = reset(v);
      saveHistory(h);
      const loaded = loadHistory();
      expect(current(loaded)!.spec).toEqual(spec);
    }
  });
});
