/**
 * Offline mode (PROMPTPLAY_OFFLINE=true): PromptPlay runs on one computer with its own Ollama and
 * nothing may leave that computer. Two layers:
 *  1. offlineProblems(): refuses to start unless every AI endpoint is on this machine's loopback.
 *  2. installOfflineGuard(): from then on every server-side fetch to another host fails closed.
 * The real proof is still the demo itself: switch Wi-Fi off and make a game.
 */

type Env = Record<string, string | undefined>;

export function isOffline(env: Env = process.env): boolean {
  return env.PROMPTPLAY_OFFLINE === "true";
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname.toLowerCase()) || /^127(\.\d{1,3}){3}$/.test(hostname);
}

function loopbackUrl(raw: string | undefined): boolean {
  if (!raw) return true;
  try {
    const url = new URL(raw);
    return (url.protocol === "http:" || url.protocol === "https:") && isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/** Reasons offline mode must not start; empty when it is safe. */
export function offlineProblems(env: Env = process.env): string[] {
  if (!isOffline(env)) return [];
  const problems: string[] = [];
  if (env.PROMPTPLAY_LOCAL_AI_ONLY !== "true") problems.push("PROMPTPLAY_LOCAL_AI_ONLY must be true in offline mode");
  if (!loopbackUrl(env.OLLAMA_URL)) problems.push("OLLAMA_URL must point to this computer (127.0.0.1) in offline mode");
  if (!loopbackUrl(env.PROMPTPLAY_OLLAMA_BOOST_URL)) problems.push("PROMPTPLAY_OLLAMA_BOOST_URL must point to this computer in offline mode");
  if (env.GEMINI_API_KEY) problems.push("GEMINI_API_KEY must not be set in offline mode");
  return problems;
}

export class OfflineBlockedError extends Error {
  constructor(host: string) {
    super(`offline mode: request to ${host} blocked; nothing may leave this computer`);
    this.name = "OfflineBlockedError";
  }
}

const GUARD = Symbol.for("promptplay.offlineGuard");

function targetHost(input: unknown): string {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href
    : input && typeof input === "object" && "url" in input ? String((input as { url: unknown }).url) : "";
  try {
    return new URL(raw).hostname;
  } catch {
    return ""; // relative URL: served by this app itself
  }
}

/** Wraps globalThis.fetch so that only loopback hosts can be reached. Idempotent. */
export function installOfflineGuard(target: { fetch: typeof fetch } = globalThis): void {
  const current = target.fetch as typeof fetch & { [GUARD]?: true };
  if (current[GUARD]) return;
  const original = current.bind(target);
  const guarded = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const host = targetHost(input);
    if (host && !isLoopbackHost(host)) return Promise.reject(new OfflineBlockedError(host));
    return original(input, init);
  }) as typeof fetch & { [GUARD]?: true };
  guarded[GUARD] = true;
  target.fetch = guarded;
}
