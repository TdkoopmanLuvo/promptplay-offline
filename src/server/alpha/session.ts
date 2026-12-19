import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { alphaConfig, type AlphaConfig } from "./config";

/**
 * Invite codes and signed session cookies for the private alpha.
 *
 * - Codes: 128 random bits, shown once, stored only as
 *   HMAC-SHA256(PROMPTPLAY_INVITE_PEPPER, normalised code). Comparison is
 *   constant-time and always checks every entry.
 * - Session: `base64url(payload).base64url(HMAC-SHA256(PROMPTPLAY_SESSION_SECRET, payload))`.
 *   No server-side session store. By default a session is valid only while its
 *   tester id is still listed in PROMPTPLAY_INVITES (revocation = remove the
 *   entry). The gate passes `sessionActive` (accounts.ts), which also accepts
 *   personal invitations and honours revocations made in /admin/access.
 */

export const SESSION_COOKIE = "pp_session";
export const SESSION_TTL_SEC = 14 * 24 * 60 * 60;
const SESSION_VERSION = 1;

export interface Session {
  v: number;
  tid: string;
  /** Issued at, seconds. */
  iat: number;
  /** Expires at, seconds. */
  exp: number;
  /** When the tester confirmed 18+ and read the privacy notice, seconds. */
  consentAt: number;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const hmac = (key: string, data: string) => createHmac("sha256", key).update(data).digest();

/** Upper-case, strip separators and look-alike noise so "abcd-efgh" == "ABCDEFGH". */
export function normaliseCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashCode(code: string, pepper: string): string {
  return hmac(pepper, normaliseCode(code)).toString("hex");
}

/** 26 base32 characters (130 bits; ≥ 128 bits of entropy), grouped for reading aloud. */
export function newInviteCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols, no 0/O/1/I
  const bytes = randomBytes(26);
  const chars = [...bytes].map((b) => alphabet[b % 32]).join("");
  return chars.match(/.{1,4}/g)!.join("-");
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** Tester id for a code, or null. Checks every entry so timing does not reveal position. */
export function testerForCode(code: string, cfg: AlphaConfig = alphaConfig()): string | null {
  if (!cfg.configured || !cfg.invitePepper) return null;
  const normalised = normaliseCode(code);
  if (normalised.length < 16 || normalised.length > 64) return null;
  const hash = hashCode(normalised, cfg.invitePepper);
  let found: string | null = null;
  for (const entry of cfg.invites) if (safeEqualHex(hash, entry.hash) && found === null) found = entry.tid;
  return found;
}

export function signSession(tid: string, nowSec: number, cfg: AlphaConfig = alphaConfig()): string {
  if (!cfg.configured || !cfg.sessionSecret) throw new Error("alpha access is not configured");
  const payload: Session = { v: SESSION_VERSION, tid, iat: nowSec, exp: nowSec + SESSION_TTL_SEC, consentAt: nowSec };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(hmac(cfg.sessionSecret, body))}`;
}

/** The verified session, or null for anything missing, malformed, tampered, expired or revoked. */
export function verifySession(
  cookie: string | undefined | null,
  nowSec: number,
  cfg: AlphaConfig = alphaConfig(),
  active: (s: Session, cfg: AlphaConfig) => boolean = (s, c) => c.invites.some((i) => i.tid === s.tid),
): Session | null {
  if (!cookie || !cfg.configured || !cfg.sessionSecret || cookie.length > 1024) return null;
  const [body, sig, extra] = cookie.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = hmac(cfg.sessionSecret, body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let s: Session;
  try {
    s = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Session;
  } catch {
    return null;
  }
  if (!s || s.v !== SESSION_VERSION || typeof s.tid !== "string" || typeof s.exp !== "number" || typeof s.iat !== "number") return null;
  if (s.exp <= nowSec || s.iat > nowSec + 60 || typeof s.consentAt !== "number") return null;
  if (!active(s, cfg)) return null; // revoked or not (or no longer) approved
  return s;
}

export function sessionCookieAttributes(maxAgeSec = SESSION_TTL_SEC) {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: maxAgeSec };
}
