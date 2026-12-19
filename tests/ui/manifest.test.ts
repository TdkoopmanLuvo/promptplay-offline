import { describe, expect, it } from "vitest";
import manifest from "../../app/manifest";

describe("web app manifest", () => {
  it("installs PromptPlay full screen with its own icons", () => {
    const m = manifest();
    expect(m.name).toBe("PromptPlay");
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.icons?.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(m.icons?.some((i) => i.purpose === "maskable")).toBe(true);
  });
});
