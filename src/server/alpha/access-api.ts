import "server-only";
import { FailureThrottle } from "./throttle";

/** Shared bits of the access APIs: JSON replies, same-origin check, small bodies, throttles. */

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });

/** Browsers send Origin on POST; a request from another site is refused (CSRF). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser clients; the session cookie is SameSite=Lax anyway
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try { return !!host && new URL(origin).host === host; } catch { return false; }
}

export async function readJson(request: Request, max = 2_000): Promise<Record<string, unknown> | null> {
  const text = await request.text().catch(() => "");
  if (text.length > max) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

const g = globalThis as unknown as { __ppRequestIp?: FailureThrottle };
/** Access requests: 5 per client address per 15 min, 60 per hour in total. */
export const requestThrottle = (g.__ppRequestIp ??= new FailureThrottle({ max: 5, windowMs: 15 * 60_000 }, { max: 60, windowMs: 60 * 60_000 }));
