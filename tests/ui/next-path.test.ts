import { describe, expect, it } from "vitest";
import { nextQuery, safeNext } from "@/ui/next-path";

describe("after signing in: back to the asked page, only on this site", () => {
  it("keeps pages of this site", () => {
    expect(safeNext("/admin/access")).toBe("/admin/access");
    expect(safeNext("/music/dj?x=1")).toBe("/music/dj?x=1");
  });
  it("sends everything else to the start", () => {
    for (const v of [null, "", "https://evil.example", "//evil.example/x", "/\\evil", "/access", "/access?route=code", "/api/access", "admin", "/a b"]) expect(safeNext(v), String(v)).toBe("/");
  });
  it("carries next between the two access routes", () => {
    expect(nextQuery("?next=%2Fadmin%2Faccess")).toBe("&next=%2Fadmin%2Faccess");
    expect(nextQuery("?next=https%3A%2F%2Fevil.example")).toBe("");
    expect(nextQuery("")).toBe("");
  });
});
