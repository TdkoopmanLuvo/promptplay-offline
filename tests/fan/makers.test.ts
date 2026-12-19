import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanCredits, danceLinkOf, FanStore, MAX_IMAGE_BYTES, playable, publicView, sniffImage, type FanMeta } from "@/server/fan/store";
import { encodeMusic, musicFromDescription } from "@/music/settings";
import { creditLabel, roleFromQuery, shareText } from "@/ui/fan-links";
import { withLang } from "@/i18n/server";
import { example } from "../helpers";

/** Fan games by photographers and dancers, and games made together (4 Dec 2026). */
const music = encodeMusic(musicFromDescription("rock"));
const base = () => ({ title: "Run", artist: "Lena", spec: example("floor-frenzy"), music, bpm: 120, rightsConfirmed: true });
const store = () => new FanStore(mkdtempSync(join(tmpdir(), "pp-makers-")));
const jpeg = (n = 2000) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const png = () => { const b = new Uint8Array(100); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };

describe("photographers", () => {
  it("recognises JPEG, PNG and WebP by their first bytes; never SVG or HTML", () => {
    expect(sniffImage(jpeg())).toBe("image/jpeg");
    expect(sniffImage(png())).toBe("image/png");
    const webp = new Uint8Array(20); webp.set(new TextEncoder().encode("RIFF"), 0); webp.set(new TextEncoder().encode("WEBP"), 8);
    expect(sniffImage(webp)).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<html><body>hi</body></html>"))).toBeNull();
  });

  it("a photo game opens for fans only once its photo is uploaded; only the owner can upload", () => {
    const s = store();
    const m = s.create("t1", { ...base(), role: "photo" }) as FanMeta;
    expect(m.role).toBe("photo");
    expect(playable(m)).toBe(false);
    expect(s.putImage("t2", m.id, jpeg())).toBe("forbidden");
    expect(s.putImage("t1", m.id, new TextEncoder().encode("not an image at all"))).toBe("not_image");
    expect(s.putImage("t1", m.id, jpeg(MAX_IMAGE_BYTES + 1))).toBe("too_big");
    const after = s.putImage("t1", m.id, jpeg()) as FanMeta;
    expect(after.photo).toEqual({ type: "image/jpeg", bytes: 2000 });
    expect(playable(after)).toBe(true);
    expect(s.image(m.id)?.type).toBe("image/jpeg");
    expect(publicView(after)).not.toHaveProperty("owner");
    s.remove(m.id, "t1");
    expect(s.image(m.id)).toBeNull();
  });

  it("an unknown role is a musician's game, which still needs its song", () => {
    const m = store().create("t1", { ...base(), role: "painter" }) as FanMeta;
    expect(m.role).toBe("music");
    expect(playable(m)).toBe(false);
  });
});

describe("dancers", () => {
  it("need a link to their dance on TikTok, Instagram or YouTube; the game plays without a song", () => {
    const s = store();
    expect(s.create("t1", { ...base(), role: "dance" })).toBe("invalid");
    expect(s.create("t1", { ...base(), role: "dance", danceLink: "https://example.com/dance" })).toBe("invalid");
    expect(s.all()).toHaveLength(0);
    const m = s.create("t1", { ...base(), role: "dance", danceLink: "https://www.tiktok.com/@lena/video/123?is_from_webapp=1&utm_source=x", danceMove: "de draai <op> de drop" }) as FanMeta;
    expect(m.danceLink).toBe("https://www.tiktok.com/@lena/video/123?is_from_webapp=1");
    expect(m.danceMove).toBe("de draai op de drop");
    expect(playable(m)).toBe(true);
    expect(danceLinkOf("javascript:alert(1)")).toBeNull();
  });

  it("counts clicks on the dance video only when the game has one", () => {
    const s = store();
    const dance = s.create("t1", { ...base(), role: "dance", danceLink: "https://youtu.be/abc" }) as FanMeta;
    const music = s.create("t1", base()) as FanMeta;
    s.clicked(dance.id, "dance");
    s.clicked(music.id, "dance");
    expect(s.read(dance.id)?.clicks?.dance).toBe(1);
    expect(s.read(music.id)?.clicks?.dance).toBeUndefined();
  });
});

describe("made together", () => {
  it("keeps at most three credits with a valid role and name, and only safe links", () => {
    const c = cleanCredits([
      { role: "music", name: "Hunter", link: "https://open.spotify.com/artist/x?si=1" },
      { role: "photo", name: "Mo", link: "javascript:alert(1)" },
      { role: "chef", name: "Nope" },
      { role: "dance", name: "  " },
      { role: "dance", name: "Lena", link: "instagram.com/lena" },
      { role: "music", name: "Fourth" },
    ]);
    expect(c).toEqual([
      { role: "music", name: "Hunter", link: "https://open.spotify.com/artist/x" },
      { role: "photo", name: "Mo" },
    ]);
    expect(cleanCredits("nope")).toEqual([]);
  });

  it("counts a click per credited maker, only for credits with a link", () => {
    const s = store();
    const m = s.create("t1", { ...base(), role: "dance", danceLink: "https://youtu.be/abc", credits: [{ role: "music", name: "Hunter", link: "https://open.spotify.com/artist/x" }, { role: "photo", name: "Mo" }] }) as FanMeta;
    s.clicked(m.id, "credit0");
    s.clicked(m.id, "credit0");
    s.clicked(m.id, "credit1");
    s.clicked(m.id, "credit7");
    s.flush();
    expect(s.read(m.id)?.clicks).toMatchObject({ credit0: 2 });
    expect(s.read(m.id)?.clicks?.credit1).toBeUndefined();
  });
});

describe("maker texts", () => {
  it("share text names the photographer or dancer", () => {
    const r = { won: false, score: 24, seconds: 40 };
    expect(withLang("nl", () => shareText("Mo", "Coin Rush", r, undefined, "photo"))).toBe("Ik haalde 24 punten in Coin Rush, met foto's van Mo. Kun jij het beter?");
    expect(withLang("en", () => shareText("Lena", "Coin Rush", r, undefined, "dance"))).toBe("I got 24 points in Coin Rush, with the dance by Lena. Can you beat it?");
  });

  it("the maker's click list names the person behind a credit", () => {
    expect(withLang("nl", () => creditLabel("credit1", [{ name: "Hunter" }, { name: "Mo" }]))).toBe("Mo");
    expect(withLang("nl", () => creditLabel("dance"))).toBe("dansvideo");
    expect(withLang("nl", () => creditLabel("instagram"))).toBe("Instagram");
  });

  it("an outreach link opens the right route", () => {
    expect(roleFromQuery("?rol=fotograaf")).toBe("photo");
    expect(roleFromQuery("?rol=Dans")).toBe("dance");
    expect(roleFromQuery("?rol=muziek")).toBe("music");
    expect(roleFromQuery("?rol=x")).toBeNull();
  });
});

describe("artist in the game", () => {
  it("keeps a valid brand colour (lower case) and ignores anything else", () => {
    const s = store();
    const ok = s.create("t1", { ...base(), brandColor: "#FF3366" }) as FanMeta;
    expect(ok.brandColor).toBe("#ff3366");
    expect(publicView(ok).brandColor).toBe("#ff3366");
    const bad = s.create("t1", { ...base(), brandColor: "red; background:url(x)" }) as FanMeta;
    expect(bad.brandColor).toBeUndefined();
  });

  it("a musician can add a cover; the game still needs its song to open", () => {
    const s = store();
    const m = s.create("t1", base()) as FanMeta;
    const withCover = s.putImage("t1", m.id, jpeg()) as FanMeta;
    expect(withCover.photo?.type).toBe("image/jpeg");
    expect(playable(withCover)).toBe(false);
  });
});
