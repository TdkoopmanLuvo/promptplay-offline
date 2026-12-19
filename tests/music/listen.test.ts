import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultListenQuery, LISTEN_SERVICES } from "@/music/listen";

const read = (p: string) => readFileSync(join(import.meta.dirname, "../..", p), "utf8");

describe("Luister op jouw muziekdienst", () => {
  it("has one search link per service, https only, with the query safely encoded and capped", () => {
    expect(LISTEN_SERVICES.map((s) => s.name)).toEqual(["Spotify", "Apple Music", "YouTube Music", "Deezer", "SoundCloud", "TIDAL"]);
    for (const s of LISTEN_SERVICES) {
      const url = new URL(s.url(`Daft Punk & "co" <x> ${"a".repeat(300)}`));
      expect(url.protocol).toBe("https:");
      expect(url.href).not.toMatch(/[<>"\s]/);
      expect(url.href.length).toBeLessThan(400);
    }
    expect(LISTEN_SERVICES[0]!.url("lofi beats")).toBe("https://open.spotify.com/search/lofi%20beats");
    expect(defaultListenQuery("funk")).toBe("funk");
    expect(defaultListenQuery(undefined)).toBe("dance");
  });

  it("is a link, not an account connection, and nothing from a service reaches the beat, mix or video", () => {
    const ui = read("src/ui/ListenOnService.tsx");
    expect(ui).toMatch(/rel="noopener noreferrer"/);
    expect(ui).toMatch(/geen accountkoppeling/);
    expect(ui).not.toMatch(/fetch\(|XMLHttpRequest|<iframe|<audio|<video|oauth|authorize|client_id/i);
    for (const f of ["src/music/render.ts", "src/music/mix.ts", "src/music/mix-render.ts", "src/music/video.ts", "src/ui/DanceVideo.tsx", "src/ui/MusicMixer.tsx"]) {
      const src = read(f);
      expect(src, f).not.toMatch(/music\/listen|ListenOnService|open\.spotify\.com|music\.apple\.com|music\.youtube\.com|deezer\.com|soundcloud\.com|tidal\.com/);
    }
  });
});
