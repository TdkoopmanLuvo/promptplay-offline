import "server-only";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makerLevel, type MakerLevel } from "@/ui/maker-level";
import { lastWeeks, makerStats, followClicksOf } from "./stats";
import { fanDir, fanStore, playable, type FanMeta, type FanStore, type MakerRole } from "./store";

/**
 * De scout-omgeving (6 Dec 2026): makers from Zilver ("opkomend") up can choose to be seen by labels; labels
 * (a label is an access code the admin marks as label) see those makers with their real-fan numbers and can ask for
 * contact. The maker decides whether to answer. Labels never see anything about fans, nor the maker's access code:
 * a maker is shown by the id of their most played game. Contracts are between label and maker; PromptPlay only
 * makes the introduction.
 */

/** From this level a maker can make themselves visible to labels. */
export const SCOUT_FROM: MakerLevel[] = ["zilver", "goud", "label"];
export const REQUESTS_PER_LABEL_PER_WEEK = 20;
export const REQUEST_DAYS_KEPT = 180;

export interface ScoutProfile { visible: boolean; genre: string; region: string; about: string; updated: number }
export interface LabelInfo { name: string; added: number }
export type RequestStatus = "new" | "interested" | "declined";
export interface ContactRequest { id: string; label: string; labelName: string; contact: string; message: string; maker: string; created: number; status: RequestStatus }
interface ScoutData { profiles: Record<string, ScoutProfile>; labels: Record<string, LabelInfo>; requests: ContactRequest[] }

export type ScoutError = "invalid" | "not_eligible" | "adult" | "not_found" | "limit" | "duplicate" | "not_label";

/** What a label sees of one maker. */
export interface ScoutEntry {
  key: string;
  name: string;
  role: MakerRole;
  genre: string;
  region: string;
  about: string;
  level: MakerLevel;
  plays: number;
  returning: number;
  followClicks: number;
  /** Plays in the last two weeks and in the two weeks before. */
  recent: number;
  before: number;
  /** % growth of recent over before; null when there was nothing before. */
  growth: number | null;
  games: { id: string; title: string; plays: number }[];
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max) : "");
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

/** A label's contact: an e-mail address or a https link (their site or socials). */
export function cleanContact(v: unknown): string | null {
  const s = clean(v, 200);
  if (EMAIL.test(s)) return s;
  try { const u = new URL(s); return u.protocol === "https:" ? u.toString() : null; } catch { return null; }
}

export class ScoutStore {
  constructor(private readonly path: string, private readonly fans: () => FanStore, private readonly now: () => number = Date.now) {}

  private read(): ScoutData {
    try {
      const d = JSON.parse(readFileSync(this.path, "utf8")) as Partial<ScoutData>;
      return { profiles: d.profiles ?? {}, labels: d.labels ?? {}, requests: d.requests ?? [] };
    } catch { return { profiles: {}, labels: {}, requests: [] }; }
  }

  private write(d: ScoutData): void {
    const cutoff = this.now() - REQUEST_DAYS_KEPT * 864e5;
    d.requests = d.requests.filter((r) => r.created >= cutoff);
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmp, JSON.stringify(d));
    renameSync(tmp, this.path);
  }

  // Labels (admin)
  labels(): Record<string, LabelInfo> { return this.read().labels; }
  isLabel(tid: string): boolean { return Boolean(this.read().labels[tid]); }
  setLabel(tid: string, name: string | null): LabelInfo | null | ScoutError {
    const t = clean(tid, 80);
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(t)) return "invalid";
    const d = this.read();
    if (name === null) { delete d.labels[t]; this.write(d); return null; }
    const n = clean(name, 80);
    if (!n) return "invalid";
    d.labels[t] = { name: n, added: d.labels[t]?.added ?? this.now() };
    this.write(d);
    return d.labels[t]!;
  }

  // Makers
  private ownGames(owner: string): FanMeta[] { return this.fans().all().filter((m) => m.owner === owner && playable(m)); }

  levelOf(owner: string): MakerLevel {
    const store = this.fans();
    const at = this.now();
    const inList = new Set([...store.speellijst(at).entries, ...store.speellijst(at - 7 * 864e5).entries].map((e) => e.id));
    return makerLevel(makerStats(this.ownGames(owner), inList)).level;
  }

  profile(owner: string): ScoutProfile | null { return this.read().profiles[owner] ?? null; }

  setProfile(owner: string, input: Record<string, unknown>): ScoutProfile | ScoutError {
    const visible = input.visible === true;
    if (visible && !SCOUT_FROM.includes(this.levelOf(owner))) return "not_eligible";
    if (visible && input.adult !== true) return "adult";
    const d = this.read();
    const p: ScoutProfile = { visible, genre: clean(input.genre, 40), region: clean(input.region, 40), about: clean(input.about, 280), updated: this.now() };
    d.profiles[owner] = p;
    this.write(d);
    return p;
  }

  requestsFor(owner: string): Omit<ContactRequest, "label" | "maker">[] {
    return this.read().requests.filter((r) => r.maker === owner).sort((a, b) => b.created - a.created)
      .map(({ label: _l, maker: _m, ...r }) => r);
  }

  setStatus(owner: string, id: string, status: unknown): ContactRequest | ScoutError {
    if (status !== "interested" && status !== "declined") return "invalid";
    const d = this.read();
    const r = d.requests.find((x) => x.id === id && x.maker === owner);
    if (!r) return "not_found";
    r.status = status;
    this.write(d);
    return r;
  }

  // Labels looking
  /** Visible makers from Zilver up, most played in the last two weeks first. */
  list(): ScoutEntry[] {
    const store = this.fans();
    const at = this.now();
    const d = this.read();
    const weeks = lastWeeks(at, 4);
    const inList = new Set([...store.speellijst(at).entries, ...store.speellijst(at - 7 * 864e5).entries].map((e) => e.id));
    const byOwner = new Map<string, FanMeta[]>();
    for (const m of store.all()) if (playable(m) && d.profiles[m.owner]?.visible) byOwner.set(m.owner, [...(byOwner.get(m.owner) ?? []), m]);
    const out: ScoutEntry[] = [];
    for (const [owner, games] of byOwner) {
      const stats = makerStats(games, inList);
      const level = makerLevel(stats).level;
      if (!SCOUT_FROM.includes(level)) continue;
      const p = d.profiles[owner]!;
      const sorted = [...games].sort((a, b) => b.plays - a.plays);
      const sumWeeks = (keys: string[]) => games.reduce((n, m) => n + keys.reduce((k, w) => k + (m.weeks?.[w] ?? 0), 0), 0);
      const recent = sumWeeks(weeks.slice(2)), before = sumWeeks(weeks.slice(0, 2));
      out.push({
        key: sorted[0]!.id,
        name: sorted[0]!.artist,
        role: sorted[0]!.role ?? "music",
        genre: p.genre, region: p.region, about: p.about,
        level,
        plays: stats.plays, returning: stats.returning, followClicks: games.reduce((n, m) => n + followClicksOf(m), 0),
        recent, before, growth: before ? Math.round(((recent - before) / before) * 100) : null,
        games: sorted.slice(0, 3).map((m) => ({ id: m.id, title: m.title, plays: m.plays })),
      });
    }
    return out.sort((a, b) => b.recent - a.recent || b.plays - a.plays);
  }

  /** A label asks for contact with the maker shown under `key`. */
  request(label: string, key: unknown, input: Record<string, unknown>): ContactRequest | ScoutError {
    const d = this.read();
    const info = d.labels[label];
    if (!info) return "not_label";
    const entry = typeof key === "string" ? this.list().find((e) => e.key === key) : undefined;
    if (!entry) return "not_found";
    const maker = this.fans().read(entry.key)?.owner;
    if (!maker) return "not_found";
    const contact = cleanContact(input.contact);
    const message = clean(input.message, 600);
    if (!contact || message.length < 10) return "invalid";
    const week = this.now() - 7 * 864e5;
    if (d.requests.filter((r) => r.label === label && r.created >= week).length >= REQUESTS_PER_LABEL_PER_WEEK) return "limit";
    if (d.requests.some((r) => r.label === label && r.maker === maker && r.status !== "declined")) return "duplicate";
    const r: ContactRequest = { id: randomBytes(9).toString("base64url"), label, labelName: clean(input.labelName, 80) || info.name, contact, message, maker, created: this.now(), status: "new" };
    d.requests.push(r);
    this.write(d);
    return r;
  }
}

const g = globalThis as { __ppScout?: { path: string; store: ScoutStore } };
export function scoutStore(env: Record<string, string | undefined> = process.env): ScoutStore {
  const path = join(fanDir(env), "scout.json");
  if (g.__ppScout?.path !== path) g.__ppScout = { path, store: new ScoutStore(path, () => fanStore(env)) };
  return g.__ppScout.store;
}

