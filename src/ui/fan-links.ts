import { t } from "@/i18n/lang";

/** Follow links an artist can add to a fan game (validated again on the server: src/server/fan/store.ts). */
export const LINK_KINDS = ["spotify", "apple", "youtube", "instagram", "tiktok", "website"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const linkLabel = (k: LinkKind): string =>
  ({ spotify: "Spotify", apple: "Apple Music", youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", website: t("Website", "Website") })[k];

export const linkPlaceholder = (k: LinkKind): string =>
  ({ spotify: "https://open.spotify.com/artist/…", apple: "https://music.apple.com/…", youtube: "https://youtube.com/@…", instagram: "https://instagram.com/…", tiktok: "https://tiktok.com/@…", website: "https://…" })[k];

/** Who made a fan game: a musician, a photographer or a dancer (validated again on the server). */
export const MAKER_ROLES = ["music", "photo", "dance"] as const;
export type MakerRole = (typeof MAKER_ROLES)[number];
export const roleLabel = (r: MakerRole): string => ({ music: t("Muziek", "Music"), photo: t("Foto's", "Photos"), dance: t("Dans", "Dance") })[r];

/** A click counter's name for the maker's list: a platform, the whole song, the dance, or a credited maker. */
export function creditLabel(kind: string, credits?: { name: string }[]): string {
  if (kind === "song") return t("hele nummer", "whole song");
  if (kind === "dance") return t("dansvideo", "dance video");
  if (kind === "make") return t("wil er zelf een maken", "want to make one");
  const c = /^credit([0-2])$/.exec(kind);
  if (c) return credits?.[Number(c[1])]?.name ?? t("samen gemaakt", "made together");
  return (LINK_KINDS as readonly string[]).includes(kind) ? linkLabel(kind as LinkKind) : kind;
}

/** The text a fan shares after a round: their result, the maker and the link. No personal data. */
export function shareText(artist: string, title: string, r: { won: boolean; score: number; seconds: number }, songTitle?: string, role: MakerRole = "music"): string {
  const what = r.score > 0
    ? t(`${r.score} punten`, `${r.score} points`)
    : t(`${r.seconds} seconden`, `${r.seconds} seconds`);
  const music = role === "photo" ? t(`met foto's van ${artist}`, `with photos by ${artist}`)
    : role === "dance" ? t(`met de dans van ${artist}`, `with the dance by ${artist}`)
    : songTitle ? t(`op "${songTitle}" van ${artist}`, `to "${songTitle}" by ${artist}`) : t(`op muziek van ${artist}`, `to music by ${artist}`);
  return r.won
    ? t(`Ik won ${title} met ${what}, ${music}. Kun jij het beter?`, `I won ${title} with ${what}, ${music}. Can you beat it?`)
    : t(`Ik haalde ${what} in ${title}, ${music}. Kun jij het beter?`, `I got ${what} in ${title}, ${music}. Can you beat it?`);
}

// ── Easy entry: paste anything, the platforms are recognised ─────────────────────────────────────────────

const HOSTS: [RegExp, LinkKind][] = [
  [/^(open\.spotify\.com|spotify\.link)$/, "spotify"],
  [/^music\.apple\.com$/, "apple"],
  [/^((www|m|music)\.)?youtube\.com$|^youtu\.be$/, "youtube"],
  [/^(www\.)?instagram\.com$/, "instagram"],
  [/^(www\.|vm\.)?tiktok\.com$/, "tiktok"],
];
/** Tracking added by share buttons (Spotify's ?si=, Instagram's ?igsh=, utm_…): not needed to open the page. */
const TRACKING = /^(si|igsh|igshid|utm_[a-z]+|feature|fbclid|_t|_r|is_from_webapp|sender_device|nd|context)$/i;

/** One link as an artist might paste it ("instagram.com/nova", "spotify:artist:…"), as a clean https URL with its kind. */
export function recogniseLink(raw: string): { kind: LinkKind; url: string } | null {
  let s = raw.trim().replace(/[),.;!>]+$/, "").replace(/^[<(]+/, "");
  const uri = /^spotify:(artist|track|album|playlist):([A-Za-z0-9]{10,40})$/.exec(s);
  if (uri) return { kind: "spotify", url: `https://open.spotify.com/${uri[1]}/${uri[2]}` };
  if (!/^https?:\/\//i.test(s)) {
    if (!/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s)) return null;
    s = `https://${s}`;
  }
  let url: URL;
  try { url = new URL(s.replace(/^http:/i, "https:")); } catch { return null; }
  if (url.username || url.password || !url.hostname.includes(".") || /^[\d.]+$/.test(url.hostname)) return null;
  for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k);
  url.hash = "";
  const host = url.hostname.toLowerCase();
  const kind = HOSTS.find(([re]) => re.test(host))?.[1] ?? "website";
  return { kind, url: url.toString().replace(/\?$/, "") };
}

/**
 * Every link in pasted text (a Linktree bio, a list, links with labels): the first of each platform wins,
 * the first other address becomes the website. "@nova" alone is not enough: it could be any platform.
 */
export function detectLinks(text: string): Partial<Record<LinkKind, string>> {
  const out: Partial<Record<LinkKind, string>> = {};
  for (const token of text.split(/[\s,;|]+/)) {
    if (!token) continue;
    const found = recogniseLink(token);
    if (found && !out[found.kind]) out[found.kind] = found.url;
  }
  return out;
}

/** The artist's name and links, remembered on this device so the next game is filled in already. */
const PROFILE_KEY = "pp_artist_profile";
export type ArtistProfile = { artist: string; links: Partial<Record<LinkKind, string>> };
export function loadProfile(): ArtistProfile | null {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null") as ArtistProfile | null;
    return p && typeof p.artist === "string" && p.links && typeof p.links === "object" ? p : null;
  } catch { return null; }
}
export function saveProfile(p: ArtistProfile): void {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* private mode: not remembered */ }
}

/** ?rol=foto / fotograaf / dans / danser / muziek in a link from an outreach message opens the right route. */
export function roleFromQuery(search: string): MakerRole | null {
  const r = new URLSearchParams(search).get("rol")?.toLowerCase() ?? "";
  if (/^(foto|fotograaf|photo|photographer)$/.test(r)) return "photo";
  if (/^(dans|danser|danseres|dance|dancer)$/.test(r)) return "dance";
  if (/^(muziek|artiest|music|artist)$/.test(r)) return "music";
  return null;
}
