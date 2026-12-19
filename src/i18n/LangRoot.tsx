"use client";
import { useEffect, useState } from "react";
import { LANG_COOKIE, lang, setPageLang, t, type Lang } from "./lang";

/**
 * Sets the page language before its children render (on the server and in the browser), so the server HTML
 * and the browser agree. A ?lang=en or ?lang=nl in the address is remembered as the tester's choice.
 */
export function LangRoot({ lang: value, children }: { lang: Lang; children: React.ReactNode }) {
  setPageLang(value);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("lang");
    if ((asked === "en" || asked === "nl") && asked !== value) chooseLang(asked);
  }, [value]);
  return <>{children}</>;
}

export function chooseLang(next: Lang): void {
  document.cookie = `${LANG_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  const url = new URL(window.location.href);
  url.searchParams.delete("lang");
  window.location.replace(url.toString());
}

/** A small NL | EN switch. */
export function LangSwitch() {
  const [current, setCurrent] = useState<Lang>("nl");
  useEffect(() => setCurrent(lang()), []);
  return (
    <div className="lang-switch" role="group" aria-label={t("Taal", "Language")}>
      {(["nl", "en"] as const).map((l) => (
        <button key={l} type="button" className="link-btn" aria-pressed={current === l} lang={l} onClick={() => l !== current && chooseLang(l)}>
          {l === "nl" ? "Nederlands" : "English"}
        </button>
      ))}
    </div>
  );
}
