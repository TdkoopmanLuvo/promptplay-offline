import { describe, expect, it } from "vitest";
import { checkMusicDescription, musicDescriptionFindings } from "@/music/description-safety";
import { scanTexts } from "@/safety/text/scanners";

const ok = (t: string) => musicDescriptionFindings(t).length === 0;

describe("music description check", () => {
  it("allows a platform named as the purpose of the music", () => {
    for (const t of [
      "Een dansbare hook voor een TikTok-dans",
      "Een dansbare hook voor TikTok",
      "tiktok dans met een grote drop, 120 bpm",
      "Achtergrondmuziek voor een Instagram reel van 30 sec",
      "Rustige intro voor mijn YouTube-kanaal",
      "Upbeat music for a YouTube short",
      "een dansje voor op TikTok",
    ]) expect(ok(t)).toBe(true);
  });

  it("still blocks accounts, contact details and everything the shared check blocks", () => {
    for (const t of [
      "volg me op TikTok",
      "TikTok-dans, mijn account is lisa_2010",
      "TikTok dans van lisa2010",
      "tiktok: dansqueen",
      "TikTok-dans @dansqueen",
      "add me on tiktok",
      "TikTok-dans, bel 0612345678",
      "TikTok-dans, kijk op https://example.com",
      "TikTok-dans, mail me op a@b.nl",
      "TikTok-dans en snapchat",
      "t i k t o k dans",
      "mijn tiktok naam is dansqueen",
      "Een TikTok-dans, mijn kanaal heet dansqueen",
    ]) expect(ok(t)).toBe(false);
  });

  it("passes the full text to later checks, with only the purpose phrase replaced", () => {
    expect(checkMusicDescription("Een dansbare hook voor een TikTok-dans").checkedText).toBe("Een dansbare hook voor een video");
    expect(scanTexts([{ path: "prompt", value: checkMusicDescription("Rustige intro voor mijn YouTube-kanaal").checkedText }])).toEqual([]);
    expect(checkMusicDescription("Stoere metal").checkedText).toBe("Stoere metal");
    expect(checkMusicDescription("volg me op TikTok").checkedText).toBe("volg me op TikTok");
  });

  it("leaves the shared check itself unchanged", () => {
    expect(scanTexts([{ path: "prompt", value: "Een TikTok-dans" }]).map((f) => f.kind)).toEqual(["messaging_platform"]);
    expect(musicDescriptionFindings("Rustige pianomuziek")).toEqual([]);
  });
});
