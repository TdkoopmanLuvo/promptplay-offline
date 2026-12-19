import "server-only";
import { randomBytes } from "node:crypto";
import { alphaConfig, type AlphaConfig } from "./config";
import { hashCode, newInviteCode, normaliseCode, type Session } from "./session";
import { alphaStore, type AlphaStore } from "./store";

/**
 * Closed access (besloten toegang) with requests and personal invitations.
 *
 * 1. A visitor leaves an e-mail address and asks for access. That gives no access: the request goes to the
 *    admin list (/admin/access) and, when mail is set up, a note goes to info@getluvo.nl.
 * 2. The admin approves it: PromptPlay makes a personal invitation code (and link) that only the admin sees,
 *    once, and sends to the person. Or the admin rejects the request.
 * 3. The person signs in with that code. The admin can revoke it at any time; sessions end at once.
 *
 * Existing testers with a code in PROMPTPLAY_INVITES keep their access; the admin can revoke those too.
 *
 * Stored per request, and nothing else: the e-mail address, a status, when it changed, whether the
 * notification went out and how often the same address asked again. Personal codes only as an HMAC. No names,
 * no IP addresses, no device data. Rejected requests are deleted after 30 days.
 */

export type RequestStatus = "pending" | "approved" | "rejected";
export interface AccessRequest { id: string; email: string; status: RequestStatus; createdAt: number; decidedAt: number | null; notified: boolean; repeats: number }
export interface PersonalInvite { tid: string; requestId: string | null; createdAt: number; revokedAt: number | null; admin: boolean; classId: string | null }
/** A class group (klasmodus): a set of personal codes for a lesson or masterclass, with an end date. */
export interface ClassGroup { id: string; name: string; createdAt: number; expiresAt: number; revokedAt: number | null; codes: number; active: number; youth: boolean }

/** At most this many codes per class group, and active class groups at once. */
export const CLASS_MAX_CODES = 40;
export const CLASS_MAX_ACTIVE = 10;
/** A class group may stay valid for at most this long after it is made. */
export const CLASS_MAX_DAYS = 120;
/** Ended class groups (and their codes) are deleted this long after their end date. */
export const CLASS_KEEP_SEC = 30 * 86_400;

/** A class name as shown to the admin: letters, digits, spaces and - _ . ( ) only, 2–40 characters. */
export function normaliseClassName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const n = raw.replace(/\s+/g, " ").trim();
  return n.length >= 2 && n.length <= 40 && /^[\p{L}\p{N} ._()\-]+$/u.test(n) ? n : null;
}

export const REJECTED_KEEP_SEC = 30 * 86_400;
/** New requests per 24 hours; beyond that requests are answered the same way but not stored (abuse). */
export const REQUESTS_PER_DAY = 200;
/** At most this many waiting requests in the list at once. */
export const MAX_PENDING = 500;
/** Notification mails per day (Google Workspace allows 2,000 per mailbox per day). */
export const MAIL_PER_DAY = 200;

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Trimmed and lower-cased, or null when it does not look like an e-mail address. */
export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

/** The end (23:59:59) of a YYYY-MM-DD day in Amsterdam, as unix seconds; null when it is not a real date. */
export function endOfDayAmsterdam(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y = 0, m = 0, d = 0] = day.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d + 1);
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d) return null;
  // Amsterdam is UTC+1 in winter and UTC+2 in summer: find the offset at that moment.
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(utcMidnight));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "1");
  return Math.floor(utcMidnight / 1000) - hour * 3600 - 1;
}

const toRequest = (r: Record<string, unknown>): AccessRequest => ({
  id: String(r.id), email: String(r.email), status: r.status as RequestStatus, createdAt: Number(r.created_at),
  decidedAt: r.decided_at == null ? null : Number(r.decided_at), notified: Number(r.notified) === 1, repeats: Number(r.repeats),
});
const toInvite = (r: Record<string, unknown>): PersonalInvite => ({
  tid: String(r.tid), requestId: r.request_id == null ? null : String(r.request_id), createdAt: Number(r.created_at),
  revokedAt: r.revoked_at == null ? null : Number(r.revoked_at), admin: Number(r.admin) === 1,
  classId: r.class_id == null ? null : String(r.class_id),
});

export function adminTesters(env: Record<string, string | undefined> = process.env): string[] {
  return (env.PROMPTPLAY_ADMIN_TESTERS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export class AccessStore {
  constructor(private readonly store: AlphaStore, private readonly pepper: string) {}
  private get db() { return this.store.db; }

  request(id: string): AccessRequest | null {
    const r = this.db.prepare("SELECT * FROM access_requests WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? toRequest(r) : null;
  }
  requestByEmail(email: string): AccessRequest | null {
    const r = this.db.prepare("SELECT * FROM access_requests WHERE email = ?").get(email) as Record<string, unknown> | undefined;
    return r ? toRequest(r) : null;
  }
  requests(): AccessRequest[] {
    return (this.db.prepare("SELECT * FROM access_requests ORDER BY created_at DESC LIMIT 1000").all() as Record<string, unknown>[]).map(toRequest);
  }
  invites(): PersonalInvite[] {
    return (this.db.prepare("SELECT tid, request_id, created_at, revoked_at, admin, class_id FROM personal_invites WHERE class_id IS NULL ORDER BY created_at DESC LIMIT 1000").all() as Record<string, unknown>[]).map(toInvite);
  }
  invite(tid: string): PersonalInvite | null {
    const r = this.db.prepare("SELECT tid, request_id, created_at, revoked_at, admin, class_id FROM personal_invites WHERE tid = ?").get(tid) as Record<string, unknown> | undefined;
    return r ? toInvite(r) : null;
  }

  purge(nowSec: number): void {
    this.db.prepare("DELETE FROM personal_invites WHERE class_id IN (SELECT id FROM class_groups WHERE expires_at <= ?)").run(nowSec - CLASS_KEEP_SEC);
    this.db.prepare("DELETE FROM class_groups WHERE expires_at <= ?").run(nowSec - CLASS_KEEP_SEC);
    this.db.prepare("DELETE FROM personal_invites WHERE request_id IN (SELECT id FROM access_requests WHERE status = 'rejected' AND decided_at <= ?)").run(nowSec - REJECTED_KEEP_SEC);
    this.db.prepare("DELETE FROM access_requests WHERE status = 'rejected' AND decided_at <= ?").run(nowSec - REJECTED_KEEP_SEC);
  }

  /**
   * Record a request. "new": stored, the admin should be notified. "repeat": the address already asked (or
   * already has access, or was rejected): nothing new is stored and nobody is notified again. "dropped": the
   * daily or pending limit is reached (abuse): nothing is stored. The visitor gets the same answer in all cases.
   */
  addRequest(email: string, nowSec: number): { kind: "new"; request: AccessRequest } | { kind: "repeat" } | { kind: "dropped" } {
    return this.store.tx(() => {
      this.purge(nowSec);
      const existing = this.requestByEmail(email);
      if (existing) {
        this.db.prepare("UPDATE access_requests SET repeats = MIN(repeats + 1, 1000) WHERE id = ?").run(existing.id);
        return { kind: "repeat" as const };
      }
      const today = this.db.prepare("SELECT COUNT(*) AS n FROM access_requests WHERE created_at > ?").get(nowSec - 86_400) as { n: number };
      const pending = this.db.prepare("SELECT COUNT(*) AS n FROM access_requests WHERE status = 'pending'").get() as { n: number };
      if (today.n >= REQUESTS_PER_DAY || pending.n >= MAX_PENDING) return { kind: "dropped" as const };
      const id = `r-${randomBytes(6).toString("hex")}`;
      this.db.prepare("INSERT INTO access_requests (id, email, status, created_at) VALUES (?, ?, 'pending', ?)").run(id, email, nowSec);
      return { kind: "new" as const, request: this.request(id)! };
    });
  }
  markNotified(id: string): void { this.db.prepare("UPDATE access_requests SET notified = 1 WHERE id = ?").run(id); }

  /**
   * Approve: a new personal invitation (an older one for this request is revoked). Returns the code, which is
   * shown to the admin once and never stored in plain text.
   */
  approve(id: string, nowSec: number): { code: string; invite: PersonalInvite } | null {
    return this.store.tx(() => {
      if (!this.request(id)) return null;
      this.db.prepare("UPDATE personal_invites SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL").run(nowSec, id);
      const made = this.createInvite(nowSec, id, false);
      this.db.prepare("UPDATE access_requests SET status = 'approved', decided_at = ? WHERE id = ?").run(nowSec, id);
      return made;
    });
  }
  /** Reject a request (or take access away from an approved one): its invitation stops working at once. */
  reject(id: string, nowSec: number): boolean {
    return this.store.tx(() => {
      if (!this.request(id)) return false;
      this.db.prepare("UPDATE personal_invites SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL").run(nowSec, id);
      this.db.prepare("UPDATE access_requests SET status = 'rejected', decided_at = ? WHERE id = ?").run(nowSec, id);
      return true;
    });
  }
  /** Delete the request and its invitations entirely (the person's data is gone, access ends). */
  deleteRequest(id: string): boolean {
    return this.store.tx(() => {
      this.db.prepare("DELETE FROM personal_invites WHERE request_id = ?").run(id);
      return this.db.prepare("DELETE FROM access_requests WHERE id = ?").run(id).changes > 0;
    });
  }
  createInvite(nowSec: number, requestId: string | null, admin: boolean): { code: string; invite: PersonalInvite } {
    const code = newInviteCode();
    const tid = `p-${randomBytes(6).toString("hex")}`;
    this.db.prepare("INSERT INTO personal_invites (tid, request_id, hash, created_at, admin) VALUES (?, ?, ?, ?, ?)").run(tid, requestId, hashCode(code, this.pepper), nowSec, admin ? 1 : 0);
    return { code, invite: this.invite(tid)! };
  }
  /**
   * Klasmodus: make `count` personal codes for one class group that work until `expiresAt` (unix seconds).
   * The codes are returned once (for the admin to hand out) and stored only as HMACs. The codes carry no
   * names: who gets which code is up to the teacher, PromptPlay never knows.
   */
  createClass(name: string, count: number, expiresAt: number, nowSec: number, youth = false): { group: ClassGroup; codes: { tid: string; code: string }[] } | "invalid" | "too_many" {
    const n = normaliseClassName(name);
    if (!n || !Number.isInteger(count) || count < 1 || count > CLASS_MAX_CODES) return "invalid";
    if (!Number.isFinite(expiresAt) || expiresAt <= nowSec || expiresAt > nowSec + CLASS_MAX_DAYS * 86_400) return "invalid";
    return this.store.tx(() => {
      this.purge(nowSec);
      const active = this.db.prepare("SELECT COUNT(*) AS n FROM class_groups WHERE revoked_at IS NULL AND expires_at > ?").get(nowSec) as { n: number };
      if (active.n >= CLASS_MAX_ACTIVE) return "too_many" as const;
      const id = `k-${randomBytes(5).toString("hex")}`;
      this.db.prepare("INSERT INTO class_groups (id, name, created_at, expires_at, youth) VALUES (?, ?, ?, ?, ?)").run(id, n, nowSec, Math.floor(expiresAt), youth ? 1 : 0);
      const codes: { tid: string; code: string }[] = [];
      for (let i = 0; i < count; i++) {
        const made = this.createInvite(nowSec, null, false);
        this.db.prepare("UPDATE personal_invites SET class_id = ? WHERE tid = ?").run(id, made.invite.tid);
        codes.push({ tid: made.invite.tid, code: made.code });
      }
      return { group: this.classGroup(id)!, codes };
    });
  }
  classGroup(id: string): ClassGroup | null {
    const r = this.db.prepare(
      "SELECT g.*, (SELECT COUNT(*) FROM personal_invites p WHERE p.class_id = g.id) AS codes, (SELECT COUNT(*) FROM personal_invites p WHERE p.class_id = g.id AND p.revoked_at IS NULL) AS active FROM class_groups g WHERE g.id = ?",
    ).get(id) as Record<string, unknown> | undefined;
    return r ? { id: String(r.id), name: String(r.name), createdAt: Number(r.created_at), expiresAt: Number(r.expires_at), revokedAt: r.revoked_at == null ? null : Number(r.revoked_at), codes: Number(r.codes), active: Number(r.active), youth: Number(r.youth) === 1 } : null;
  }
  classGroups(): ClassGroup[] {
    const ids = this.db.prepare("SELECT id FROM class_groups ORDER BY created_at DESC LIMIT 100").all() as { id: string }[];
    return ids.map((r) => this.classGroup(r.id)!).filter(Boolean);
  }
  /** End a class group now: all its codes stop working at once, also for open sessions. */
  revokeClass(id: string, nowSec: number): boolean {
    return this.store.tx(() => {
      const changed = this.db.prepare("UPDATE class_groups SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(nowSec, id).changes > 0;
      if (changed) this.db.prepare("UPDATE personal_invites SET revoked_at = ? WHERE class_id = ? AND revoked_at IS NULL").run(nowSec, id);
      return changed;
    });
  }
  /** Is any class group running right now (klasmodus: a bigger AI queue)? */
  anyClassActive(nowSec: number): boolean {
    return !!this.db.prepare("SELECT 1 FROM class_groups WHERE revoked_at IS NULL AND expires_at > ? AND created_at <= ? LIMIT 1").get(nowSec, nowSec);
  }
  /** Is this class group still usable at `nowSec` (not ended by the admin, not past its end date)? */
  classActive(id: string, nowSec: number): boolean {
    const g = this.db.prepare("SELECT expires_at, revoked_at FROM class_groups WHERE id = ?").get(id) as { expires_at: number; revoked_at: number | null } | undefined;
    return !!g && g.revoked_at === null && Number(g.expires_at) > nowSec;
  }

  /**
   * Jeugdmodus: does this tester sign in with a code from a class group for pupils under 18? Those sessions can
   * make and play games, music and dance videos and share them by private link, but cannot put anything in public
   * (fan pages, gallery, Speellijst, public rankings) and cannot make a talent profile for labels.
   */
  youthTester(tid: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM personal_invites p JOIN class_groups g ON g.id = p.class_id WHERE p.tid = ? AND g.youth = 1").get(tid);
  }

  revokeInvite(tid: string, nowSec: number): boolean {
    return this.db.prepare("UPDATE personal_invites SET revoked_at = ? WHERE tid = ? AND revoked_at IS NULL").run(nowSec, tid).changes > 0;
  }
  /** The tester id of an active personal invitation with this code, or null. */
  tidForCode(code: string): string | null {
    const n = normaliseCode(code);
    if (n.length < 16 || n.length > 64) return null;
    const r = this.db.prepare("SELECT tid, class_id FROM personal_invites WHERE hash = ? AND revoked_at IS NULL").get(hashCode(n, this.pepper)) as { tid: string; class_id: string | null } | undefined;
    if (!r) return null;
    if (r.class_id && !this.classActive(r.class_id, Math.floor(Date.now() / 1000))) return null;
    return r.tid;
  }

  testerRevoked(tid: string): boolean { return !!this.db.prepare("SELECT 1 FROM revoked_testers WHERE tid = ?").get(tid); }
  revokedTesters(): string[] { return (this.db.prepare("SELECT tid FROM revoked_testers").all() as { tid: string }[]).map((r) => r.tid); }
  setTesterRevoked(tid: string, revoked: boolean, nowSec: number): void {
    if (revoked) this.db.prepare("INSERT OR IGNORE INTO revoked_testers (tid, revoked_at) VALUES (?, ?)").run(tid, nowSec);
    else this.db.prepare("DELETE FROM revoked_testers WHERE tid = ?").run(tid);
  }

  /** Count one outgoing mail against the daily cap; false when the cap is reached. */
  takeMail(nowSec: number): boolean {
    const key = `mail_count_${new Date(nowSec * 1000).toISOString().slice(0, 10)}`;
    return this.store.tx(() => {
      const n = Number(this.store.getSetting(key) ?? "0");
      if (n >= MAIL_PER_DAY) return false;
      this.store.setSetting(key, String(n + 1));
      return true;
    });
  }
}

/** The access store for this process, or null when access is not configured (callers fail closed). */
export function accessStore(cfg: AlphaConfig = alphaConfig()): AccessStore | null {
  if (!cfg.invitePepper) return null;
  return new AccessStore(alphaStore(), cfg.invitePepper);
}

/**
 * Is a (signature-checked) session still allowed? Testers in PROMPTPLAY_INVITES: not revoked by the admin.
 * Personal invitations: not revoked. Any storage problem denies (fail closed).
 */
export function sessionActive(s: Session, cfg: AlphaConfig = alphaConfig()): boolean {
  try {
    const store = accessStore(cfg);
    if (!store) return false;
    if (cfg.invites.some((i) => i.tid === s.tid)) return !store.testerRevoked(s.tid);
    if (!s.tid.startsWith("p-")) return false;
    const inv = store.invite(s.tid);
    if (!inv || inv.revokedAt !== null) return false;
    return inv.classId === null || store.classActive(inv.classId, Math.floor(Date.now() / 1000));
  } catch {
    return false;
  }
}

/** Admins: testers in PROMPTPLAY_ADMIN_TESTERS (and still allowed), or an active admin invitation. */
export function isAdmin(s: Session | null, cfg: AlphaConfig = alphaConfig()): boolean {
  if (!s || !sessionActive(s, cfg)) return false;
  if (adminTesters().includes(s.tid) && cfg.invites.some((i) => i.tid === s.tid)) return true;
  try { return accessStore(cfg)?.invite(s.tid)?.admin === true; } catch { return false; }
}

/**
 * Jeugdmodus: is this tester a pupil from a class group for under-18s? When the gate is off (development) nobody
 * is. When the store cannot answer, the tester is treated as a pupil (fail closed: no public features).
 */
export function isYouth(tid: string, cfg: AlphaConfig = alphaConfig()): boolean {
  if (!tid.startsWith("p-")) return false;
  try {
    const store = accessStore(cfg);
    return store ? store.youthTester(tid) : false;
  } catch {
    return true;
  }
}
