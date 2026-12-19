/**
 * Dutch / English for the game studio (a tester retest, 3 Dec 2026: the studio was Dutch only since 30 Nov and
 * an English-speaking tester could not read it). One call per text, both languages side by side:
 *   t("Je game is niet veranderd.", "Your game has not changed.")
 * Which language: the `pp_lang` cookie, else PROMPTPLAY_DEFAULT_LANG on the server, else Dutch.
 * In the browser the server's choice arrives as <html lang>; on the server an API route sets it per request
 * (src/i18n/server.ts) and a page render sets it with <LangRoot>.
 */
export type Lang = "nl" | "en";
export const LANGS: readonly Lang[] = ["nl", "en"];
export const LANG_COOKIE = "pp_lang";

export function parseLang(value: string | null | undefined): Lang | null {
  const v = (value ?? "").trim().toLowerCase();
  return v === "en" || v === "nl" ? v : null;
}

/** The language of a request: cookie first, then the deployment default, then Dutch. */
export function langFromCookieHeader(cookieHeader: string | null | undefined, fallback: Lang = "nl"): Lang {
  const m = /(?:^|;\s*)pp_lang=([^;]*)/u.exec(cookieHeader ?? "");
  return parseLang(m?.[1]) ?? fallback;
}

let pageLang: Lang | null = null;
let serverDefault: Lang | null = null;
let resolver: (() => Lang | undefined) | null = null;

/** Server only: the per-request language (AsyncLocalStorage), consulted before the page language. */
export function setLangResolver(fn: () => Lang | undefined): void {
  resolver = fn;
}

/** Server only: PROMPTPLAY_DEFAULT_LANG, used outside a request that set its own language. */
export function setServerDefault(lang: Lang): void {
  serverDefault = lang;
}

/** The page's language (set during render by <LangRoot>, and in the browser from <html lang>). */
export function setPageLang(lang: Lang): void {
  pageLang = lang;
}

export function lang(): Lang {
  const fromRequest = resolver?.();
  if (fromRequest) return fromRequest;
  if (pageLang) return pageLang;
  if (typeof document !== "undefined") return parseLang(document.documentElement.lang) ?? "nl";
  return serverDefault ?? "nl";
}

/** The text in the current language. */
export function t(nl: string, en: string): string {
  return lang() === "en" ? en : nl;
}
