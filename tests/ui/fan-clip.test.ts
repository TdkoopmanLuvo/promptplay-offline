import { describe, expect, it } from "vitest";
import { clipLink, clipPhase, END_SECONDS, FAN_CLIP_SECONDS, fanClipFileName, fitTile, hookText, INTRO_SECONDS, wrapText } from "@/ui/fan-clip";

describe("fan clip", () => {
  it("writes the maker's line for each hook", () => {
    expect(hookText("challenge", { artist: "Jay", artistScore: 1200 })).toBe("Versla mijn score: 1200 punten");
    expect(hookText("challenge", { artist: "Jay" })).toBe("Versla mijn score");
    expect(hookText("release", { artist: "Jay", songTitle: " Love Again " })).toBe("Mijn nummer ‘Love Again’ is nu een game");
    expect(hookText("release", { artist: "Jay" })).toBe("Mijn nummer is nu een game");
    expect(hookText("release", { artist: "Noa", role: "dance" })).toBe("Mijn dans is nu een game");
    expect(hookText("release", { artist: "Ilka", role: "photo" })).toBe("Mijn foto is nu een game");
    expect(hookText("play", { artist: "Jay" })).toBe("Niet luisteren. Spelen.");
  });

  it("splits the clip into intro, game and end card", () => {
    expect(clipPhase(0)).toBe("intro");
    expect(clipPhase(INTRO_SECONDS)).toBe("game");
    expect(clipPhase(FAN_CLIP_SECONDS - END_SECONDS - 0.01)).toBe("game");
    expect(clipPhase(FAN_CLIP_SECONDS - END_SECONDS)).toBe("end");
    expect(INTRO_SECONDS + END_SECONDS).toBeLessThan(FAN_CLIP_SECONDS);
  });

  it("shows a link people can type", () => {
    expect(clipLink("https://play.getluvo.nl/", "abcdefghijkl")).toBe("play.getluvo.nl/fan/abcdefghijkl");
    expect(clipLink("play.getluvo.nl", "abcdefghijkl")).toBe("play.getluvo.nl/fan/abcdefghijkl");
  });

  it("names the file after the artist", () => {
    expect(fanClipFileName("Jayanna Linsey", "mp4")).toBe("promptplay-jayanna-linsey-clip.mp4");
    expect(fanClipFileName("Héléne & Co!", "webm")).toBe("promptplay-helene-co-clip.webm");
    expect(fanClipFileName("🎵", "mp4")).toBe("promptplay-game-clip.mp4");
  });

  it("wraps words by measured width", () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapText("Versla mijn score van vandaag", 120, measure)).toEqual(["Versla mijn", "score van", "vandaag"]);
    expect(wrapText("Supercalifragilistic", 50, measure)).toEqual(["Supercalifragilistic"]);
    expect(wrapText("  ", 50, measure)).toEqual([]);
  });

  it("fits the arena in its box", () => {
    expect(fitTile(16, 12, 660, 700)).toBe(41);
    expect(fitTile(10, 10, 660, 700, 50)).toBe(50);
    expect(fitTile(0, 10, 660, 700)).toBe(1);
  });
});
