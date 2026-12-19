import { describe, expect, it } from "vitest";
import { shareText } from "@/ui/fan-links";
import { withLang } from "@/i18n/server";

describe("fan share text", () => {
  it("names the result, the game and the artist, in the page language", () => {
    expect(withLang("nl", () => shareText("Hunter", "Coin Rush", { won: true, score: 12, seconds: 40 }))).toBe("Ik won Coin Rush met 12 punten, op muziek van Hunter. Kun jij het beter?");
    expect(withLang("en", () => shareText("Hunter", "Coin Rush", { won: false, score: 0, seconds: 31 }))).toBe("I got 31 seconds in Coin Rush, to music by Hunter. Can you beat it?");
    expect(withLang("nl", () => shareText("Nova", "Coin Rush", { won: false, score: 24, seconds: 40 }, "Nachtlicht"))).toBe('Ik haalde 24 punten in Coin Rush, op "Nachtlicht" van Nova. Kun jij het beter?');
  });
});

import { detectLinks, recogniseLink } from "@/ui/fan-links";

describe("easy link entry", () => {
  it("recognises a pasted bio with labels, missing https and share tracking", () => {
    const bio = `🎸 Nieuwe single uit!
      Spotify: https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb?si=AbC123
      insta → instagram.com/nova.music?igsh=xyz
      tiktok.com/@novamusic, YouTube: youtu.be/dQw4w9WgXcQ
      Alles: linktr.ee/nova`;
    expect(detectLinks(bio)).toEqual({
      spotify: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb",
      instagram: "https://instagram.com/nova.music",
      tiktok: "https://tiktok.com/@novamusic",
      youtube: "https://youtu.be/dQw4w9WgXcQ",
      website: "https://linktr.ee/nova",
    });
  });

  it("turns a Spotify URI into a link and upgrades http", () => {
    expect(recogniseLink("spotify:artist:4Z8W4fKeB5YxbusRsdQVPb")).toEqual({ kind: "spotify", url: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb" });
    expect(recogniseLink("http://www.instagram.com/nova/")?.url).toBe("https://www.instagram.com/nova/");
  });

  it("ignores handles, words, ip addresses and links with a password", () => {
    expect(detectLinks("@nova volg me! 10.0.0.1/x https://a:b@instagram.com/x")).toEqual({});
  });

  it("keeps the first link per platform", () => {
    expect(detectLinks("instagram.com/one instagram.com/two").instagram).toBe("https://instagram.com/one");
  });
});
