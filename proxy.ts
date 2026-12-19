import { NextResponse, type NextRequest } from "next/server";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession, isPublicPath } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";

/**
 * Closed-access gate. Pages without an active session (signed, unexpired, and still approved or a
 * non-revoked code tester: checked against the database on every request) redirect to /access, APIs get
 * 401. Every API that does work ALSO verifies the session itself (src/server/alpha/guard.ts).
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // A page link tapped or pasted with punctuation after it ("…/admin/access." from a sentence in a mail) goes
  // to the page itself instead of a 404.
  const trimmed = path.replace(/(?:[.,;:!?)\]'"]|%2[eE]|%2[cC])+$/u, "");
  if (trimmed !== path && trimmed.length > 1 && !path.startsWith("/api/") && !path.startsWith("/_next/") && (request.method === "GET" || request.method === "HEAD")) {
    const url = request.nextUrl.clone();
    url.pathname = trimmed;
    return NextResponse.redirect(url, 308);
  }
  const cfg = alphaConfig();
  if (!cfg.gateEnabled || isPublicPath(path)) return NextResponse.next();
  const session = activeSession(request.cookies.get(SESSION_COOKIE)?.value, Math.floor(Date.now() / 1000), cfg);
  if (session) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  // After signing in, the access page goes back to the page that was asked for (src/ui/next-path.ts).
  const target = new URL("/access", request.url);
  if (path !== "/") target.searchParams.set("next", path + request.nextUrl.search);
  return NextResponse.redirect(target);
}

export const config = {
  // Everything except Next's static assets; public paths are allowed in code (isPublicPath).
  matcher: ["/((?!_next/static|_next/image).*)"],
};
