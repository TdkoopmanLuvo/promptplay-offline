import { AsyncLocalStorage } from "node:async_hooks";
import { langFromCookieHeader, parseLang, setLangResolver, setServerDefault, type Lang } from "./lang";

/** Server side of src/i18n/lang.ts: the language of the request being handled. */
const store = new AsyncLocalStorage<Lang>();
setLangResolver(() => store.getStore());

/** PROMPTPLAY_DEFAULT_LANG (nl | en); Dutch when unset. A tester's own choice (cookie) always wins. */
export function defaultLang(): Lang {
  return parseLang(process.env.PROMPTPLAY_DEFAULT_LANG) ?? "nl";
}
setServerDefault(defaultLang());

/**
 * Wraps a route handler so all its texts are in the requester's language. Route handlers never rely on the
 * page language: a page render elsewhere in this process must not decide the language of an API answer.
 */
export function langRoute<R extends Request, A extends unknown[]>(handler: (request: R, ...rest: A) => Promise<Response>) {
  return (request: R, ...rest: A) => withLang(requestLang(request), () => handler(request, ...rest));
}

export function requestLang(request: Request): Lang {
  return langFromCookieHeader(request.headers.get("cookie"), defaultLang());
}

/** Runs fn (and everything it starts, streams included) in the given language. */
export function withLang<T>(lang: Lang, fn: () => T): T {
  return store.run(lang, fn);
}
