import "server-only";
/**
 * Private-alpha configuration (Milestone 6B), read from environment variables
 * at call time so tests and restarts pick up changes.
 *
 * The access gate is ALWAYS on in production. If its secrets are missing or
 * too short, nobody can sign in (fail closed) — the app never falls back to
 * being open. In development and tests the gate is only active once
 * PROMPTPLAY_INVITES is set, so local work is unaffected.
 */

export const MIN_SECRET_LENGTH = 32;

export interface InviteEntry {
  /** Pseudonymous tester id, e.g. "t1". Never a name or e-mail address. */
  tid: string;
  /** HMAC-SHA256(PROMPTPLAY_INVITE_PEPPER, normalised code), hex. */
  hash: string;
}

export interface AlphaConfig {
  gateEnabled: boolean;
  /** Secrets and invites are present and valid; otherwise sign-in is impossible. */
  configured: boolean;
  problems: string[];
  sessionSecret: string | null;
  invitePepper: string | null;
  invites: InviteEntry[];
}

const TID = /^[a-z0-9-]{1,16}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export function parseInvites(raw: string | undefined): { invites: InviteEntry[]; problems: string[] } {
  const invites: InviteEntry[] = [];
  const problems: string[] = [];
  for (const part of (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [tid, hash, extra] = part.split(":");
    if (extra !== undefined || !tid || !hash || !TID.test(tid) || !HEX64.test(hash)) {
      problems.push("PROMPTPLAY_INVITES contains a malformed entry");
      continue;
    }
    if (invites.some((i) => i.tid === tid)) {
      problems.push(`PROMPTPLAY_INVITES contains tester id ${tid} twice`);
      continue;
    }
    invites.push({ tid, hash });
  }
  return { invites, problems };
}

export function alphaConfig(env: Record<string, string | undefined> = process.env): AlphaConfig {
  const production = env.NODE_ENV === "production";
  const gateEnabled = env.PROMPTPLAY_PUBLIC_ACCESS !== "true" && (production || Boolean(env.PROMPTPLAY_INVITES));
  const problems: string[] = [];
  const secret = env.PROMPTPLAY_SESSION_SECRET ?? "";
  const pepper = env.PROMPTPLAY_INVITE_PEPPER ?? "";
  if (secret.length < MIN_SECRET_LENGTH) problems.push(`PROMPTPLAY_SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  if (pepper.length < MIN_SECRET_LENGTH) problems.push(`PROMPTPLAY_INVITE_PEPPER must be at least ${MIN_SECRET_LENGTH} characters`);
  if (secret && secret === pepper) problems.push("PROMPTPLAY_SESSION_SECRET and PROMPTPLAY_INVITE_PEPPER must differ");
  const parsed = parseInvites(env.PROMPTPLAY_INVITES);
  problems.push(...parsed.problems);
  if (parsed.invites.length === 0) problems.push("PROMPTPLAY_INVITES has no valid entries");
  return {
    gateEnabled,
    configured: problems.length === 0,
    problems,
    sessionSecret: secret.length >= MIN_SECRET_LENGTH ? secret : null,
    invitePepper: pepper.length >= MIN_SECRET_LENGTH ? pepper : null,
    invites: parsed.invites,
  };
}
