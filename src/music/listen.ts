/**
 * "Luister op jouw muziekdienst": a search link per service. A link opens the service's own website or app
 * with the search filled in. It is not an account connection: PromptPlay does not sign in anywhere, calls no
 * service API, and never brings the service's audio into the beat, the mix or the dance video.
 *
 * Real account connections are not built: Spotify allows Web API apps in Development Mode only for a small,
 * named list of users (public use needs an approved Extended Quota), and Apple Music needs a paid Apple
 * Developer membership and MusicKit tokens. See docs/music-listen.md.
 */

export type ListenServiceId = "spotify" | "apple" | "youtube" | "deezer" | "soundcloud" | "tidal";
export interface ListenService { id: ListenServiceId; name: string; url: (query: string) => string }

const q = (s: string) => encodeURIComponent(s.trim().replace(/\s+/g, " ").slice(0, 100));

export const LISTEN_SERVICES: readonly ListenService[] = [
  { id: "spotify", name: "Spotify", url: (s) => `https://open.spotify.com/search/${q(s)}` },
  { id: "apple", name: "Apple Music", url: (s) => `https://music.apple.com/nl/search?term=${q(s)}` },
  { id: "youtube", name: "YouTube Music", url: (s) => `https://music.youtube.com/search?q=${q(s)}` },
  { id: "deezer", name: "Deezer", url: (s) => `https://www.deezer.com/search/${q(s)}` },
  { id: "soundcloud", name: "SoundCloud", url: (s) => `https://soundcloud.com/search?q=${q(s)}` },
  { id: "tidal", name: "TIDAL", url: (s) => `https://tidal.com/search?q=${q(s)}` },
];

/** A sensible search when the maker has not typed one: the style of the current beat. */
export function defaultListenQuery(style: string | undefined): string {
  const names: Record<string, string> = { dance: "dance", funk: "funk", ballad: "ballad", metal: "metal", ambient: "ambient", orchestral: "orchestral soundtrack", chiptune: "chiptune", rock: "rock", hiphop: "hip hop instrumental", lofi: "lofi", techno: "techno", dnb: "drum and bass", synthwave: "synthwave" };
  return style ? (names[style] ?? style) : "dance";
}
