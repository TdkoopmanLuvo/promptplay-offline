import { describe, expect, it } from "vitest";
import { NEWS, shortUrl } from "@/ui/news";
import { isPublicPath } from "@/server/alpha/guard";

describe("het verhaal van PromptPlay", () => {
  it("starts with the SRC article and links it rather than copying it", () => {
    const first = NEWS.at(-1)!;
    expect(first.title).toContain("Het begin");
    expect(first.link?.url).toMatch(/^https:\/\/src\.fm\//);
    for (const n of NEWS) expect(n.text.length).toBeLessThan(500);
  });

  it("only accepts real YouTube links for Shorts", () => {
    expect(shortUrl("https://youtube.com/shorts/abc123")).toBe("https://youtube.com/shorts/abc123");
    expect(shortUrl("https://www.youtube.com/shorts/abc123")).toBe("https://www.youtube.com/shorts/abc123");
    expect(shortUrl("https://youtu.be/abc123")).toBe("https://youtu.be/abc123");
    expect(shortUrl("https://evil.example/youtube.com")).toBeNull();
    expect(shortUrl("http://youtube.com/x")).toBeNull();
    expect(shortUrl(undefined)).toBeNull();
  });

  it("is public with the fan pages", () => {
    const before = process.env.PROMPTPLAY_FAN_PAGES;
    process.env.PROMPTPLAY_FAN_PAGES = "true";
    expect(isPublicPath("/nieuws")).toBe(true);
    process.env.PROMPTPLAY_FAN_PAGES = before;
  });
});
