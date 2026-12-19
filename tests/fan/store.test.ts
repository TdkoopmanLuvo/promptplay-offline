import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanLinks, FanStore, weekKey, songLinkOf, MAX_FILE_BYTES, MAX_PER_OWNER, publicView, sniffAudio, TTL_MS, type FanMeta } from "@/server/fan/store";
import { fanPagesEnabled, isPublicPath } from "@/server/alpha/guard";
import { privacyNotices } from "@/server/alpha/privacy";
import { encodeMusic, musicFromDescription } from "@/music/settings";
import { example } from "../helpers";

/** Fan games: an artist's game with their own song, playable without a code (3 Dec 2026). */
const music = encodeMusic(musicFromDescription("rock"));
const wav = (bytes = 2000) => { const b = new Uint8Array(bytes); b.set(new TextEncoder().encode("RIFF"), 0); b.set(new TextEncoder().encode("WAVE"), 8); return b; };
const input = () => ({ title: "Ballad run", artist: "Hunter", spec: example("floor-frenzy"), music, bpm: 120, rightsConfirmed: true });
const store = (now = () => Date.now()) => new FanStore(mkdtempSync(join(tmpdir(), "pp-fan-")), now);

afterEach(() => { delete process.env.PROMPTPLAY_FAN_PAGES; });

describe("fan store", () => {
  it("makes a fan game only with rights confirmed, a valid game, music, tempo and artist", () => {
    const s = store();
    expect(s.create("t1", { ...input(), rightsConfirmed: false })).toBe("rights");
    expect(s.create("t1", { ...input(), spec: { nope: 1 } })).toBe("invalid");
    expect(s.create("t1", { ...input(), artist: "  " })).toBe("invalid");
    expect(s.create("t1", { ...input(), bpm: 400 })).toBe("invalid");
    const m = s.create("t1", input()) as FanMeta;
    expect(m.id).toMatch(/^[a-z2-7]{12}$/);
    expect(m.artist).toBe("Hunter");
  });

  it("strips markup from names", () => {
    const m = store().create("t1", { ...input(), artist: "<b>Hunter</b>\u0000" }) as FanMeta;
    expect(m.artist).toBe("bHunter/b");
  });

  it("recognises audio by its first bytes, not its name", () => {
    expect(sniffAudio(wav())).toBe("audio/wav");
    expect(sniffAudio(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("audio/mpeg");
    expect(sniffAudio(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]))).toBe("audio/mp4");
    expect(sniffAudio(new TextEncoder().encode("<html><script>alert(1)</script>"))).toBeNull();
  });

  it("only the owner uploads or deletes; size and type are checked", () => {
    const s = store();
    const m = s.create("t1", input()) as FanMeta;
    expect(s.putAudio("t2", m.id, "normal", wav())).toBe("forbidden");
    expect(s.putAudio("t1", m.id, "lyrics", wav())).toBe("invalid");
    expect(s.putAudio("t1", m.id, "normal", new TextEncoder().encode("not audio at all"))).toBe("not_audio");
    expect(s.putAudio("t1", m.id, "normal", wav(MAX_FILE_BYTES + 1))).toBe("too_big");
    const ok = s.putAudio("t1", m.id, "normal", wav()) as FanMeta;
    expect(ok.files.normal).toEqual({ type: "audio/wav", bytes: 2000 });
    expect(s.audio(m.id, "normal")?.bytes).toBe(2000);
    expect(s.remove(m.id, "t2")).toBe("forbidden");
    expect(s.remove(m.id, "t1")).toBe(true);
    expect(s.read(m.id)).toBeNull();
  });

  it("limits fan games per maker", () => {
    const s = store();
    for (let i = 0; i < MAX_PER_OWNER; i++) expect(typeof s.create("t1", input())).toBe("object");
    expect(s.create("t1", input())).toBe("too_many");
    expect(typeof s.create("t2", input())).toBe("object");
  });

  it("what fans get has no owner; plays are only a counter", () => {
    const s = store();
    const m = s.create("t1", input()) as FanMeta;
    s.played(m.id); s.played(m.id);
    expect(s.read(m.id)!.plays).toBe(2);
    s.flush();
    expect(s.read(m.id)!.plays).toBe(2);
    const view = publicView(s.read(m.id)!);
    expect(view).not.toHaveProperty("owner");
    expect(JSON.stringify(view)).not.toContain("t1");
  });

  it("deletes fan games after 180 days", () => {
    let now = 1_000_000;
    const s = store(() => now);
    const m = s.create("t1", input()) as FanMeta;
    now += TTL_MS + 1;
    expect(s.read(m.id)).toBeNull();
  });

  it("rejects ids that could reach other folders", () => {
    const s = store();
    expect(s.read("../alpha.db")).toBeNull();
    expect(s.audio("../../etc", "normal")).toBeNull();
    expect(s.remove("..", "t1")).toBe("not_found");
  });
});

describe("follow links", () => {
  it("keeps only https links on the platform's own domain", () => {
    expect(cleanLinks({
      spotify: "https://open.spotify.com/artist/123",
      instagram: "https://evil.example/instagram.com",
      tiktok: "javascript:alert(1)",
      youtube: "http://youtube.com/@hunter",
      apple: "https://user:pw@music.apple.com/x",
      website: "https://hunterofficial.music",
      other: "https://x.com",
    })).toEqual({ spotify: "https://open.spotify.com/artist/123", website: "https://hunterofficial.music/" });
    expect(cleanLinks({ website: "https://127.0.0.1/" })).toEqual({});
    expect(cleanLinks({ spotify: "https://open.spotify.com/artist/1?si=abc&utm_source=x" })).toEqual({ spotify: "https://open.spotify.com/artist/1" });
  });

  it("counts clicks only on links the game has, as numbers", () => {
    const s = store();
    const m = s.create("t1", { ...input(), links: { spotify: "https://open.spotify.com/artist/1" } }) as FanMeta;
    s.clicked(m.id, "spotify"); s.clicked(m.id, "spotify"); s.clicked(m.id, "instagram"); s.clicked(m.id, "nonsense");
    expect(s.read(m.id)!.clicks).toEqual({ spotify: 2 });
    s.flush();
    expect(s.read(m.id)!.clicks).toEqual({ spotify: 2 });
    expect(publicView(s.read(m.id)!).links).toEqual({ spotify: "https://open.spotify.com/artist/1" });
  });
});

describe("challenge, whole song and returning players", () => {
  it("keeps a song title, a whole-song link on a music platform and a sensible artist score", () => {
    const s = store();
    const m = s.create("t1", { ...input(), songTitle: "Nachtlicht<script>", songLink: "open.spotify.com/track/abc?si=x", artistScore: 30 }) as FanMeta;
    expect(m.songTitle).toBe("Nachtlichtscript");
    expect(m.songLink).toBeUndefined(); // without https the server does not guess; the page sends a cleaned link
    const n = s.create("t1", { ...input(), songLink: "https://open.spotify.com/track/abc?si=x", artistScore: 30 }) as FanMeta;
    expect(n.songLink).toBe("https://open.spotify.com/track/abc");
    expect(n.artistScore).toBe(30);
    expect((s.create("t1", { ...input(), artistScore: -5 }) as FanMeta).artistScore).toBeUndefined();
    expect(songLinkOf("https://evil.example/track")).toBeNull();
  });

  it("counts whole-song clicks and plays by returning players, as numbers only", () => {
    const s = store();
    const m = s.create("t1", { ...input(), songLink: "https://music.apple.com/nl/album/x" }) as FanMeta;
    s.played(m.id); s.played(m.id, true); s.clicked(m.id, "song");
    expect(s.read(m.id)).toMatchObject({ plays: 2, returning: 1, clicks: { song: 1 } });
    s.flush();
    expect(s.read(m.id)).toMatchObject({ plays: 2, returning: 1, clicks: { song: 1 } });
  });
});

describe("fan pages behind a flag", () => {
  it("stay closed unless PROMPTPLAY_FAN_PAGES=true; only play paths open", () => {
    expect(fanPagesEnabled()).toBe(false);
    expect(isPublicPath("/fan/abcdefghijkl")).toBe(false);
    process.env.PROMPTPLAY_FAN_PAGES = "true";
    expect(isPublicPath("/fan/abcdefghijkl")).toBe(true);
    expect(isPublicPath("/api/fan-public/abcdefghijkl/audio/normal")).toBe(true);
    expect(isPublicPath("/api/fan-campaigns")).toBe(false);
    expect(isPublicPath("/fanfare")).toBe(false);
    expect(isPublicPath("/api/game")).toBe(false);
    // "Maak er zelf een" (4 Dec 2026): the explanation page is public too, the maker pages are not
    expect(isPublicPath("/maak")).toBe(true);
    expect(isPublicPath("/maker")).toBe(false);
    expect(isPublicPath("/artiest")).toBe(false);
    // the gallery (5 Dec 2026) is public too
    expect(isPublicPath("/games")).toBe(true);
    expect(isPublicPath("/gamesx")).toBe(false);
    expect(isPublicPath("/speellijst")).toBe(true);
    expect(isPublicPath("/speellijst/live")).toBe(true);
  });

  it("counts fans who tap \"Maak er zelf een\" for the maker (a counter only)", () => {
    const s = new FanStore(mkdtempSync(join(tmpdir(), "pp-make-")));
    const m = s.create("t1", input()) as FanMeta;
    s.clicked(m.id, "make");
    s.clicked(m.id, "make");
    s.clicked(m.id, "nonsense");
    expect(s.read(m.id)!.clicks).toEqual({ make: 2 });
  });

  it("the privacy notice explains fan games only when they are on", () => {
    const headings = () => privacyNotices().flatMap((n) => n.sections.map((s) => s.heading));
    expect(headings().some((h) => /Fan/.test(h))).toBe(false);
    process.env.PROMPTPLAY_FAN_PAGES = "true";
    expect(headings()).toEqual(expect.arrayContaining(["Fan-games van artiesten, fotografen en dansers", "Fan games by artists, photographers and dancers"]));
  });
});

describe("public gallery (/games)", () => {
  it("shows only playable games whose maker ticked it, and only what a fan may see", () => {
    let now = 1_000;
    const s = store(() => now);
    const hidden = s.create("t1", input()) as FanMeta;
    s.putAudio("t1", hidden.id, "normal", wav());
    now += 1;
    const shown = s.create("t1", { ...input(), title: "Shown", listed: true }) as FanMeta;
    s.putAudio("t1", shown.id, "normal", wav());
    now += 1;
    const silent = s.create("t2", { ...input(), listed: true }) as FanMeta; // no audio yet: not playable
    expect(silent.listed).toBe(true);
    expect(s.create("t1", { ...input(), listed: "yes" }) as FanMeta).not.toHaveProperty("listed");
    const g = s.gallery();
    expect(g.map((x) => x.id)).toEqual([shown.id]);
    expect(Object.keys(g[0]!).sort()).toEqual(["artist", "brandColor", "featured", "id", "photo", "plays", "role", "songLink", "songTitle", "title"]);
  });

  it("only the owner lists or unlists a game, with a real true or false", () => {
    let now = 1_000;
    const s = store(() => now);
    const a = s.create("t1", input()) as FanMeta;
    s.putAudio("t1", a.id, "normal", wav());
    now += 1;
    const b = s.create("t1", input()) as FanMeta;
    s.putAudio("t1", b.id, "normal", wav());
    expect(s.setListed("t2", a.id, true)).toBe("forbidden");
    expect(s.setListed("t1", a.id, "true")).toBe("invalid");
    expect(s.setListed("t1", "nope", true)).toBe("not_found");
    expect((s.setListed("t1", a.id, true) as FanMeta).listed).toBe(true);
    expect((s.setListed("t1", b.id, true) as FanMeta).listed).toBe(true);
    expect(s.gallery().map((x) => x.id)).toEqual([b.id, a.id]);
    expect(s.setListed("t1", b.id, false) as FanMeta).not.toHaveProperty("listed");
    expect(s.gallery().map((x) => x.id)).toEqual([a.id]);
    s.remove(a.id, "t1");
    expect(s.gallery()).toEqual([]);
  });
});

describe("recommended in the gallery", () => {
  it("only games the maker listed can be recommended; they come first; unlisting ends it", () => {
    let now = 1_000;
    const s = store(() => now);
    const a = s.create("t1", { ...input(), listed: true, songTitle: "Ballad", songLink: "https://open.spotify.com/track/abc" }) as FanMeta;
    s.putAudio("t1", a.id, "normal", wav());
    now += 1;
    const b = s.create("t1", { ...input(), listed: true }) as FanMeta;
    s.putAudio("t1", b.id, "normal", wav());
    now += 1;
    const c = s.create("t1", input()) as FanMeta;
    s.putAudio("t1", c.id, "normal", wav());
    expect(s.setFeatured(c.id, true)).toBe("forbidden");
    expect(s.setFeatured(a.id, "yes")).toBe("invalid");
    expect(s.setFeatured("nope", true)).toBe("not_found");
    expect((s.setFeatured(a.id, true) as FanMeta).featured).toBe(true);
    const g = s.gallery();
    expect(g.map((x) => [x.id, x.featured])).toEqual([[a.id, true], [b.id, false]]);
    expect(g[0]!.songLink).toBe("https://open.spotify.com/track/abc");
    s.setListed("t1", a.id, false);
    expect(s.read(a.id)).not.toHaveProperty("featured");
    expect(s.gallery().map((x) => x.id)).toEqual([b.id]);
  });
});

describe("De Speellijst", () => {
  it("names ISO weeks the way a calendar does", () => {
    expect(weekKey(Date.UTC(2026, 11, 5))).toBe("2026-W49");
    expect(weekKey(Date.UTC(2027, 0, 1))).toBe("2026-W53");
    expect(weekKey(Date.UTC(2026, 0, 1))).toBe("2026-W01");
  });

  it("ranks gallery games by this week's plays, with last week's place, counters only", () => {
    let now = Date.UTC(2026, 10, 25); // week 48
    const s = store(() => now);
    const mk = (title: string, listed = true) => { const m = s.create("t1", { ...input(), title, listed }) as FanMeta; s.putAudio("t1", m.id, "normal", wav()); now += 1; return m; };
    const a = mk("A"), b = mk("B"), hidden = mk("Hidden", false);
    s.played(a.id); s.played(b.id); s.played(b.id); s.played(hidden.id);
    s.flush();
    expect(s.speellijst().entries.map((e) => [e.title, e.plays, e.last])).toEqual([["B", 2, null], ["A", 1, null]]);
    now = Date.UTC(2026, 11, 5); // week 49
    for (let i = 0; i < 3; i++) s.played(a.id);
    s.played(b.id);
    const list = s.speellijst(); // pending plays count before they are written
    expect(list.week).toBe("2026-W49");
    expect(list.entries.map((e) => [e.title, e.plays, e.place, e.last])).toEqual([["A", 3, 1, 2], ["B", 1, 2, 1]]);
    s.flush();
    expect(s.read(a.id)!.weeks).toEqual({ "2026-W48": 1, "2026-W49": 3 });
    expect(Object.keys(list.entries[0]!).sort()).toEqual(["artist", "id", "last", "place", "plays", "role", "songLink", "songTitle", "title"]);
  });
});

describe("fixture for the load test", () => {
  it("writes an example game and music settings when FAN_FIXTURE is set (scripts/fan-load.mjs)", () => {
    if (!process.env.FAN_FIXTURE) return;
    writeFileSync(process.env.FAN_FIXTURE, JSON.stringify({ spec: example("floor-frenzy"), music }));
  });
});
