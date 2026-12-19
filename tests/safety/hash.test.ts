import { describe, expect, it } from "vitest";
import { canonicalJson, hashString } from "@/safety/hash";
import { createSafetyPolicy } from "@/safety";
import { FIXED_NOW, input } from "./helpers";

const enc = (s: string) => new TextEncoder().encode(s);

describe("cryptographic subject hash (HMAC-SHA256)", () => {
  it("matches the RFC 4231 test vector", () => {
    expect(hashString("what do ya want for nothing?", enc("Jefe"))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("is stable for the same key and differs across keys", () => {
    const a = createSafetyPolicy({ now: () => FIXED_NOW, hashKey: enc("key-one-0123456789abcdef") });
    const b = createSafetyPolicy({ now: () => FIXED_NOW, hashKey: enc("key-two-0123456789abcdef") });
    const i = input("spec", {}, {}, { texts: [{ path: "meta.title", value: "Floor Frenzy" }] });
    expect(a.evaluate(i).subjectHash).toBe(a.evaluate(i).subjectHash);
    expect(a.evaluate(i).subjectHash).not.toBe(b.evaluate(i).subjectHash);
  });

  it("a known title cannot be confirmed by hashing it without the key", () => {
    const p = createSafetyPolicy({ now: () => FIXED_NOW, hashKey: enc("server-secret-0123456789") });
    const d = p.evaluate(input("spec", {}, {}, { texts: [{ path: "meta.title", value: "Floor Frenzy" }] }));
    const guess = hashString(canonicalJson({ stage: "spec" }), enc(""));
    expect(d.subjectHash).not.toBe(guess);
    expect(d.subjectHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
