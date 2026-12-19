/**
 * Where to go after signing in: the page someone wanted before the access page (?next=…), if it is a page
 * of this site. Anything else (another site, //host, an API or the access page itself) goes to the start.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value || !/^\/(?![/\\])[^\s\\]*$/u.test(value)) return "/";
  const path = value.split(/[?#]/u)[0]!;
  if (path === "/access" || path.startsWith("/access/") || path.startsWith("/api/") || path.startsWith("/_next/")) return "/";
  return value;
}

/** The ?next= part to keep when moving between the access page's two routes. */
export function nextQuery(search: string): string {
  const next = new URLSearchParams(search).get("next");
  return next && safeNext(next) !== "/" ? `&next=${encodeURIComponent(next)}` : "";
}
