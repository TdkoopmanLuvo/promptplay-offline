import "server-only";
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { locallyValidSpec } from "@/pipeline/local-check";
import { addToBoard, BOARD_KEEP, verifyRun } from "./board";
import { isBoardName, type BoardEntry } from "@/spec/board-names";
import { decodeMusic, encodeMusic } from "@/music/settings";
import type { GameSpec } from "@/spec/schema";

/**
 * Fan games (3 Dec 2026): an approved maker (an artist, or their manager) publishes one game with their own
 * song, and fans play it without an invitation code at /fan/<id>. Fans can only play; they cannot make games,
 * type text or open rooms. Off unless PROMPTPLAY_FAN_PAGES=true.
 *
 * Storage: `$PROMPTPLAY_DATA_DIR/fan/<id>/meta.json` plus one audio file per slot, exactly as uploaded (MP3,
 * M4A, WAV, OGG or FLAC, recognised by its first bytes). Nothing about fans is stored: plays are one counter.
 * The ranking (`board.json`) holds only made-up names (board.ts), points, level and day.
 * The song is used only to play this game; never for AI training. The owner can delete a campaign at any time;
 * after 180 days it is deleted automatically.
 */

export const FAN_SLOTS = ["normal", "calm", "intense", "fill", "ending"] as const;
export type FanSlot = (typeof FAN_SLOTS)[number];

/** Below Next's 10 MB proxy body buffer, so a body is never cut off on its way to the route. */
export const MAX_FILE_BYTES = 9 * 1024 * 1024;
export const MAX_CAMPAIGN_BYTES = 30 * 1024 * 1024;
export const MAX_PER_OWNER = 5;
export const MAX_CAMPAIGNS = 300;
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
export const TTL_MS = 180 * 24 * 3600_000;

/** Where fans can follow the artist. Platform links must be on that platform's own domain; a website may be any https address. */
export const FAN_LINKS = ["spotify", "apple", "youtube", "instagram", "tiktok", "website"] as const;
export type FanLink = (typeof FAN_LINKS)[number];
const LINK_HOSTS: Record<Exclude<FanLink, "website">, RegExp> = {
  spotify: /^(open\.spotify\.com|spotify\.link)$/,
  apple: /^music\.apple\.com$/,
  youtube: /^((www|m|music)\.)?youtube\.com$|^youtu\.be$/,
  instagram: /^(www\.)?instagram\.com$/,
  tiktok: /^(www\.)?tiktok\.com$/,
};

/** Valid follow links only: https, no credentials, the platform's own domain; anything else is dropped. */
export function cleanLinks(input: unknown): Partial<Record<FanLink, string>> {
  const out: Partial<Record<FanLink, string>> = {};
  if (!input || typeof input !== "object") return out;
  for (const kind of FAN_LINKS) {
    const raw = (input as Record<string, unknown>)[kind];
    if (typeof raw !== "string" || !raw.trim() || raw.length > 300) continue;
    let url: URL;
    try { url = new URL(raw.trim()); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password) continue;
    const host = url.hostname.toLowerCase();
    if (kind !== "website" && !LINK_HOSTS[kind].test(host)) continue;
    if (kind === "website" && (!host.includes(".") || /^[\d.]+$/.test(host))) continue;
    for (const k of [...url.searchParams.keys()]) if (/^(si|igsh|igshid|utm_[a-z]+|fbclid)$/i.test(k)) url.searchParams.delete(k);
    url.hash = "";
    out[kind] = url.toString().replace(/\?$/, "");
  }
  return out;
}

/** A link to the whole song: only on a music platform's own domain (Spotify, Apple Music, YouTube). */
export function songLinkOf(input: unknown): string | null {
  for (const kind of ["spotify", "apple", "youtube"] as const) {
    const found = cleanLinks({ [kind]: input })[kind];
    if (found) return found;
  }
  return null;
}

/**
 * Who published the game (4 Dec 2026): a musician (their song), a photographer (their photo behind the game) or a
 * dancer (their dance as the challenge). Games without a role are musicians' games from before.
 */
export const MAKER_ROLES = ["music", "photo", "dance"] as const;
export type MakerRole = (typeof MAKER_ROLES)[number];

/** Someone who made the game together with the publisher: name, role and one link where fans can follow them. */
export interface Credit { role: MakerRole; name: string; link?: string }
export const MAX_CREDITS = 3;

/** Any follow link we accept (a platform's own domain, or any https website), cleaned; or null. */
export function anyLinkOf(input: unknown): string | null {
  for (const kind of FAN_LINKS) {
    const found = cleanLinks({ [kind]: input })[kind];
    if (found) return found;
  }
  return null;
}

/** A link to the dance itself: only on TikTok, Instagram or YouTube. */
export function danceLinkOf(input: unknown): string | null {
  for (const kind of ["tiktok", "instagram", "youtube"] as const) {
    const found = cleanLinks({ [kind]: input })[kind];
    if (found) return found;
  }
  return null;
}

export function cleanCredits(input: unknown): Credit[] {
  if (!Array.isArray(input)) return [];
  const out: Credit[] = [];
  for (const c of input.slice(0, MAX_CREDITS)) {
    if (!c || typeof c !== "object") continue;
    const r = c as Record<string, unknown>;
    const role = (MAKER_ROLES as readonly unknown[]).includes(r.role) ? (r.role as MakerRole) : null;
    const name = clean(r.name, 60);
    if (!role || !name) continue;
    const link = anyLinkOf(r.link);
    out.push(link ? { role, name, link } : { role, name });
  }
  return out;
}

/** Click counters: follow links, the whole song, the dance, and each credited maker's link. */
export type ClickKind = FanLink | "song" | "dance" | "credit0" | "credit1" | "credit2" | "make";

export interface FanMeta {
  id: string;
  owner: string;
  created: number;
  title: string;
  artist: string;
  spec: GameSpec;
  music: string;
  bpm: number;
  rightsConfirmed: true;
  files: Partial<Record<FanSlot, { type: string; bytes: number }>>;
  plays: number;
  links?: Partial<Record<FanLink, string>>;
  /** Clicks per follow link, and "song" for the whole-song link (counters only). */
  clicks?: Partial<Record<ClickKind, number>>;
  /** The song's own title and a link to the whole song (any platform from FAN_LINKS' domains). */
  songTitle?: string;
  songLink?: string;
  /** The artist's own score: fans are challenged to beat it. */
  artistScore?: number;
  /** Plays by people who played this game before on the same device (a counter; see the fan page). */
  returning?: number;
  /** Who published it; absent = "music" (games from before 4 Dec 2026). */
  role?: MakerRole;
  /** Made together with: shown with the game, each with a follow link (counted as credit0..2). */
  credits?: Credit[];
  /** The maker chose to show this game in the public gallery (/games, 5 Dec 2026). Off unless they tick it. */
  listed?: boolean;
  /** PromptPlay recommends this game in the gallery (admin's choice, 5 Dec 2026); only possible while it is listed. */
  featured?: boolean;
  /** Plays per ISO week ("2026-W49"), the last WEEKS_KEPT weeks only: for the Speellijst (5 Dec 2026). Counters only. */
  weeks?: Record<string, number>;
  /** A photographer's photo behind the game (JPEG, PNG or WebP, recognised by its first bytes). */
  photo?: { type: string; bytes: number };
  /** A dancer's video of the dance (TikTok, Instagram or YouTube) and the move in a few words. */
  danceLink?: string;
  danceMove?: string;
  /** The artist's colour for their game ("#rrggbb"), from their cover or picked by hand. */
  brandColor?: string;
}

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** The image type from the file's first bytes, or null (JPEG, PNG, WebP; never SVG: it can carry script). */
export function sniffImage(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const s = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
  if (s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "image/webp";
  return null;
}

/** Whether fans can open the game: a musician's needs their song; a photographer's their photo; a dancer's plays as is. */
export function playable(m: FanMeta): boolean {
  if (m.files.normal) return true;
  if (m.role === "photo") return Boolean(m.photo);
  return m.role === "dance";
}

/** What a fan's browser gets: no owner, nothing else. */
export type FanPublic = Omit<FanMeta, "owner" | "rightsConfirmed">;

type Env = Record<string, string | undefined>;
export { fanPagesEnabled } from "@/server/alpha/guard";
export const fanDir = (env: Env = process.env) => join(env.PROMPTPLAY_DATA_DIR || join(process.cwd(), ".data"), "fan");

const ID = /^[a-z2-7]{12}$/;
export const validId = (id: string) => ID.test(id);
const newId = () => Array.from(randomBytes(12), (b) => "abcdefghijklmnopqrstuvwxyz234567"[b & 31]).join("");

/** The audio type from the file's first bytes, or null. The uploaded name and Content-Type are not trusted. */
export function sniffAudio(b: Uint8Array): string | null {
  const s = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
  if (b.length < 12) return null;
  if (s(0, 4) === "RIFF" && s(8, 4) === "WAVE") return "audio/wav";
  if (s(0, 4) === "fLaC") return "audio/flac";
  if (s(0, 4) === "OggS") return "audio/ogg";
  if (s(4, 4) === "ftyp") return "audio/mp4";
  if (s(0, 3) === "ID3" || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return "audio/mpeg";
  return null;
}

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f<>]/gu, "").trim().slice(0, max) : "");

export type FanError = "disabled" | "invalid" | "rights" | "too_many" | "full" | "not_found" | "too_big" | "not_audio" | "not_image" | "forbidden";

export class FanStore {
  private counts = new Map<string, number>();
  private clickCounts = new Map<string, Partial<Record<ClickKind, number>>>();
  private returnCounts = new Map<string, number>();
  private flushTimer: NodeJS.Timeout | null = null;
  constructor(private readonly dir: string, private readonly now: () => number = Date.now) {
    mkdirSync(dir, { recursive: true });
  }

  private metaPath = (id: string) => join(this.dir, id, "meta.json");

  read(id: string): FanMeta | null {
    if (!validId(id)) return null;
    try {
      const m = JSON.parse(readFileSync(this.metaPath(id), "utf8")) as FanMeta;
      if (this.now() - m.created > TTL_MS) { this.remove(id); return null; }
      const pending = this.clickCounts.get(id) ?? {};
      const clicks = { ...(m.clicks ?? {}) };
      for (const [k, n] of Object.entries(pending)) clicks[k as ClickKind] = (clicks[k as ClickKind] ?? 0) + (n ?? 0);
      const weeks = { ...(m.weeks ?? {}) };
      const now = weekKey(this.now());
      const pendingPlays = this.counts.get(id) ?? 0;
      if (pendingPlays) weeks[now] = (weeks[now] ?? 0) + pendingPlays;
      return { ...m, plays: m.plays + pendingPlays, clicks, returning: (m.returning ?? 0) + (this.returnCounts.get(id) ?? 0), weeks };
    } catch { return null; }
  }

  private write(m: FanMeta): void {
    const tmp = this.metaPath(m.id) + ".tmp";
    writeFileSync(tmp, JSON.stringify(m));
    renameSync(tmp, this.metaPath(m.id));
  }

  all(): FanMeta[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter(validId).flatMap((id) => { const m = this.read(id); return m ? [m] : []; });
  }

  private totalBytes(): number {
    return this.all().reduce((n, m) => n + (m.photo?.bytes ?? 0) + Object.values(m.files).reduce((k, f) => k + (f?.bytes ?? 0), 0), 0);
  }

  create(owner: string, input: { title?: unknown; artist?: unknown; spec?: unknown; music?: unknown; bpm?: unknown; rightsConfirmed?: unknown; links?: unknown; songTitle?: unknown; songLink?: unknown; artistScore?: unknown; role?: unknown; credits?: unknown; danceLink?: unknown; danceMove?: unknown; brandColor?: unknown; listed?: unknown }): FanMeta | FanError {
    if (input.rightsConfirmed !== true) return "rights";
    const spec = locallyValidSpec(input.spec);
    const music = typeof input.music === "string" ? decodeMusic(input.music) : null;
    const bpm = Number(input.bpm);
    const title = clean(input.title, 80) || spec?.meta.title || "";
    const artist = clean(input.artist, 60);
    if (!spec || !music || !Number.isFinite(bpm) || bpm < 50 || bpm > 220 || !artist) return "invalid";
    const all = this.all();
    if (all.filter((m) => m.owner === owner).length >= MAX_PER_OWNER) return "too_many";
    if (all.length >= MAX_CAMPAIGNS || this.totalBytes() > MAX_TOTAL_BYTES - MAX_CAMPAIGN_BYTES) return "full";
    const id = newId();
    mkdirSync(join(this.dir, id), { recursive: true });
    const m: FanMeta = { id, owner, created: this.now(), title, artist, spec, music: encodeMusic(music), bpm: Math.round(bpm * 10) / 10, rightsConfirmed: true, files: {}, plays: 0, links: cleanLinks(input.links), clicks: {}, returning: 0 };
    const songTitle = clean(input.songTitle, 80);
    if (songTitle) m.songTitle = songTitle;
    const songLink = songLinkOf(input.songLink);
    if (songLink) m.songLink = songLink;
    const score = Number(input.artistScore);
    if (Number.isInteger(score) && score > 0 && score <= 99_999) m.artistScore = score;
    const role = (MAKER_ROLES as readonly unknown[]).includes(input.role) ? (input.role as MakerRole) : "music";
    m.role = role;
    if (typeof input.brandColor === "string" && /^#[0-9a-f]{6}$/i.test(input.brandColor)) m.brandColor = input.brandColor.toLowerCase();
    const credits = cleanCredits(input.credits);
    if (credits.length) m.credits = credits;
    if (input.listed === true) m.listed = true;
    if (role === "dance") {
      const danceLink = danceLinkOf(input.danceLink);
      if (!danceLink) { rmSync(join(this.dir, id), { recursive: true, force: true }); return "invalid"; }
      m.danceLink = danceLink;
      const move = clean(input.danceMove, 80);
      if (move) m.danceMove = move;
    }
    this.write(m);
    return m;
  }

  putAudio(owner: string, id: string, slot: string, data: Uint8Array): FanMeta | FanError {
    const m = this.read(id);
    if (!m) return "not_found";
    if (m.owner !== owner) return "forbidden";
    if (!(FAN_SLOTS as readonly string[]).includes(slot)) return "invalid";
    if (data.length > MAX_FILE_BYTES) return "too_big";
    const type = sniffAudio(data);
    if (!type) return "not_audio";
    const others = Object.entries(m.files).filter(([k]) => k !== slot).reduce((n, [, f]) => n + (f?.bytes ?? 0), 0);
    if (others + data.length > MAX_CAMPAIGN_BYTES) return "too_big";
    writeFileSync(join(this.dir, id, `${slot}.audio`), data);
    const raw = JSON.parse(readFileSync(this.metaPath(id), "utf8")) as FanMeta;
    raw.files[slot as FanSlot] = { type, bytes: data.length };
    this.write(raw);
    return this.read(id)!;
  }

  /** The photographer's photo (at most 4 MB, JPEG/PNG/WebP by its first bytes); replaces an earlier one. */
  putImage(owner: string, id: string, data: Uint8Array): FanMeta | FanError {
    const m = this.read(id);
    if (!m) return "not_found";
    if (m.owner !== owner) return "forbidden";
    if (data.length > MAX_IMAGE_BYTES) return "too_big";
    const type = sniffImage(data);
    if (!type) return "not_image";
    writeFileSync(join(this.dir, id, "photo.image"), data);
    const raw = JSON.parse(readFileSync(this.metaPath(id), "utf8")) as FanMeta;
    raw.photo = { type, bytes: data.length };
    this.write(raw);
    return this.read(id)!;
  }

  image(id: string): { stream: ReadableStream<Uint8Array>; type: string; bytes: number } | null {
    const m = this.read(id);
    if (!m?.photo) return null;
    const path = join(this.dir, id, "photo.image");
    try { if (statSync(path).size !== m.photo.bytes) return null; } catch { return null; }
    return { stream: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>, type: m.photo.type, bytes: m.photo.bytes };
  }

  /** Stream a slot's audio (never buffered whole: many fans at once must not fill the server's memory). */
  audio(id: string, slot: string): { stream: ReadableStream<Uint8Array>; type: string; bytes: number } | null {
    const m = this.read(id);
    const f = m && (FAN_SLOTS as readonly string[]).includes(slot) ? m.files[slot as FanSlot] : undefined;
    if (!m || !f) return null;
    const path = join(this.dir, id, `${slot}.audio`);
    try { if (statSync(path).size !== f.bytes) return null; } catch { return null; }
    return { stream: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>, type: f.type, bytes: f.bytes };
  }

  /** A play: one counter in memory, written to disk at most every 20 s. */
  played(id: string, returning = false): void {
    if (!validId(id) || !existsSync(this.metaPath(id))) return;
    this.counts.set(id, (this.counts.get(id) ?? 0) + 1);
    if (returning) this.returnCounts.set(id, (this.returnCounts.get(id) ?? 0) + 1);
    this.flushTimer ??= setTimeout(() => this.flush(), 20_000);
    this.flushTimer.unref?.();
  }

  /** A click on a follow link the game has: one counter per link, like plays. */
  clicked(id: string, kind: string): void {
    const m = this.read(id);
    const credit = /^credit([0-2])$/.exec(kind);
    // "make": a fan tapped "Maak er zelf een" (to /maak); always counted, it says how many fans want to make one too
    const ok = kind === "make" ? true
      : kind === "song" ? Boolean(m?.songLink)
      : kind === "dance" ? Boolean(m?.danceLink)
      : credit ? Boolean(m?.credits?.[Number(credit[1])]?.link)
      : (FAN_LINKS as readonly string[]).includes(kind) && Boolean(m?.links?.[kind as FanLink]);
    if (!m || !ok) return;
    const c = this.clickCounts.get(id) ?? {};
    c[kind as ClickKind] = (c[kind as ClickKind] ?? 0) + 1;
    this.clickCounts.set(id, c);
    this.flushTimer ??= setTimeout(() => this.flush(), 20_000);
    this.flushTimer.unref?.();
  }

  flush(): void {
    this.flushTimer = null;
    const ids = new Set([...this.counts.keys(), ...this.clickCounts.keys(), ...this.returnCounts.keys()]);
    for (const id of ids) {
      try {
        const m = JSON.parse(readFileSync(this.metaPath(id), "utf8")) as FanMeta;
        const added = this.counts.get(id) ?? 0;
        m.plays += added;
        if (added) m.weeks = keepWeeks({ ...(m.weeks ?? {}), [weekKey(this.now())]: (m.weeks?.[weekKey(this.now())] ?? 0) + added });
        m.returning = (m.returning ?? 0) + (this.returnCounts.get(id) ?? 0);
        m.clicks ??= {};
        for (const [k, n] of Object.entries(this.clickCounts.get(id) ?? {})) m.clicks[k as ClickKind] = (m.clicks[k as ClickKind] ?? 0) + (n ?? 0);
        this.write(m);
      } catch { /* deleted meanwhile */ }
    }
    this.counts.clear();
    this.clickCounts.clear();
    this.returnCounts.clear();
  }

  private boardPath = (id: string) => join(this.dir, id, "board.json");
  private submits = new Map<string, number[]>();

  /** The ranking of a game (made-up names, points, level, day; nothing else). Empty when there is none yet. */
  board(id: string): BoardEntry[] {
    if (!this.read(id)) return [];
    try { return (JSON.parse(readFileSync(this.boardPath(id), "utf8")) as BoardEntry[]).slice(0, BOARD_KEEP); } catch { return []; }
  }

  /**
   * A fan's run for the ranking: the server replays the recorded keys (board.ts) and counts the points itself.
   * At most 30 runs per game per 10 minutes (in memory only; no addresses are kept).
   */
  submitRun(id: string, input: { name?: unknown; levels?: unknown }): { entry: BoardEntry; place: number; board: BoardEntry[] } | FanError {
    const m = this.read(id);
    if (!m || !playable(m)) return "not_found";
    if (!isBoardName(input.name)) return "invalid";
    const now = this.now();
    const recent = (this.submits.get(id) ?? []).filter((t) => now - t < 600_000);
    if (recent.length >= 30) return "too_many";
    recent.push(now);
    this.submits.set(id, recent);
    const run = verifyRun(m.spec, input.levels);
    if (!run || run.points <= 0) return "invalid";
    const entry: BoardEntry = { name: input.name, points: run.points, level: run.level, day: new Date(now).toISOString().slice(0, 10) };
    const { board, place } = addToBoard(this.board(id), entry);
    const tmp = this.boardPath(id) + ".tmp";
    writeFileSync(tmp, JSON.stringify(board));
    renameSync(tmp, this.boardPath(id));
    return { entry, place, board };
  }

  /** The owner puts a game in the public gallery or takes it out again (only an explicit true lists it). */
  setListed(owner: string, id: string, listed: unknown): FanMeta | FanError {
    const m = this.read(id);
    if (!m) return "not_found";
    if (m.owner !== owner) return "forbidden";
    if (typeof listed !== "boolean") return "invalid";
    const raw = JSON.parse(readFileSync(this.metaPath(id), "utf8")) as FanMeta;
    if (listed) raw.listed = true; else { delete raw.listed; delete raw.featured; }
    this.write(raw);
    return this.read(id)!;
  }

  /**
   * The admin recommends a game in the gallery, or stops recommending it. Only a game whose maker put it in the
   * gallery can be recommended: PromptPlay never puts a game in the shop window without the maker's choice.
   */
  setFeatured(id: string, featured: unknown): FanMeta | FanError {
    const m = this.read(id);
    if (!m) return "not_found";
    if (typeof featured !== "boolean") return "invalid";
    if (featured && m.listed !== true) return "forbidden";
    const raw = JSON.parse(readFileSync(this.metaPath(id), "utf8")) as FanMeta;
    if (featured) raw.featured = true; else delete raw.featured;
    this.write(raw);
    return this.read(id)!;
  }

  /**
   * The Speellijst: the ten most played gallery games of a week (plays that week), with each game's place the week
   * before. Only games whose maker put them in the gallery; nothing about fans, only the play counters.
   */
  speellijst(at = this.now()): Speellijst {
    const week = weekKey(at), prev = weekKey(at - 7 * 864e5);
    const games = this.all().filter((m) => m.listed === true && playable(m));
    const rank = (key: string) => games.filter((m) => (m.weeks?.[key] ?? 0) > 0)
      .sort((a, b) => (b.weeks![key]! - a.weeks![key]!) || a.created - b.created)
      .slice(0, SPEELLIJST_SIZE);
    const before = new Map(rank(prev).map((m, i) => [m.id, i + 1]));
    return {
      week,
      entries: rank(week).map((m, i) => ({ place: i + 1, id: m.id, title: m.title, artist: m.artist, role: m.role ?? "music", plays: m.weeks![week]!, last: before.get(m.id) ?? null, songTitle: m.songTitle ?? null, songLink: m.songLink ?? null })),
    };
  }

  /** The public gallery: only playable games whose maker chose to list them; recommended ones first, then newest first. */
  gallery(limit = GALLERY_MAX): GalleryItem[] {
    return this.all()
      .filter((m) => m.listed === true && playable(m))
      .sort((a, b) => Number(b.featured === true) - Number(a.featured === true) || b.created - a.created)
      .slice(0, limit)
      .map((m) => ({ id: m.id, title: m.title, artist: m.artist, role: m.role ?? "music", plays: m.plays, photo: Boolean(m.photo), brandColor: m.brandColor ?? null, featured: m.featured === true, songTitle: m.songTitle ?? null, songLink: m.songLink ?? null }));
  }

  remove(id: string, owner?: string): boolean | FanError {
    if (!validId(id)) return "not_found";
    if (owner !== undefined) {
      const m = this.read(id);
      if (!m) return "not_found";
      if (m.owner !== owner) return "forbidden";
    }
    this.counts.delete(id);
    this.clickCounts.delete(id);
    this.returnCounts.delete(id);
    rmSync(join(this.dir, id), { recursive: true, force: true });
    return true;
  }
}

/** What the gallery shows of a game: never the owner, the files or the counters per link. */
export interface GalleryItem { id: string; title: string; artist: string; role: MakerRole; plays: number; photo: boolean; brandColor: string | null; featured: boolean; songTitle: string | null; songLink: string | null }
export const GALLERY_MAX = 60;
export const SPEELLIJST_SIZE = 10;
export const WEEKS_KEPT = 10;
export interface SpeellijstEntry { place: number; id: string; title: string; artist: string; role: MakerRole; plays: number; last: number | null; songTitle: string | null; songLink: string | null }
export interface Speellijst { week: string; entries: SpeellijstEntry[] }

/** The ISO week of a moment in UTC, as "2026-W49" (weeks start on Monday; week 1 holds the year's first Thursday). */
export function weekKey(ms: number): string {
  const d = new Date(ms);
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - dow);
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 864e5 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Only the most recent WEEKS_KEPT weeks ("YYYY-Www" sorts in time order). */
function keepWeeks(w: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(w).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, WEEKS_KEPT));
}

export function publicView(m: FanMeta): FanPublic {
  const { owner: _o, rightsConfirmed: _r, ...rest } = m;
  return rest;
}

const g = globalThis as { __ppFanStore?: { dir: string; store: FanStore } };
export function fanStore(env: Env = process.env): FanStore {
  const dir = fanDir(env);
  if (g.__ppFanStore?.dir !== dir) g.__ppFanStore = { dir, store: new FanStore(dir) };
  return g.__ppFanStore.store;
}
