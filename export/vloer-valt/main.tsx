/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import "../../app/globals.css";
import "./vloer-valt.css";
import { setLangResolver, setPageLang, type Lang } from "@/i18n/lang";
import { App } from "./App";
import { BRAND } from "./brand";

for (const [k, v] of Object.entries(BRAND.css)) document.documentElement.style.setProperty(k, v);
document.title = BRAND.title.en;
const LANG_KEY = BRAND.id === "promptplay" ? "vloerValt.lang" : `${BRAND.id}.lang`;

const stored = (() => { try { return localStorage.getItem(LANG_KEY); } catch { return null; } })();
// Portals such as CrazyGames require English as the default; build with VITE_VV_DEFAULT_LANG=en for those.
const forceEnglish = import.meta.env.VITE_VV_DEFAULT_LANG === "en";
const initial: Lang = stored === "nl" || stored === "en" ? stored : !forceEnglish && (navigator.language || "en").toLowerCase().startsWith("nl") ? "nl" : "en";
let current: Lang = initial;
setLangResolver(() => current);
setPageLang(initial);
document.documentElement.lang = initial;

const root = createRoot(document.getElementById("root")!);
const render = () => root.render(<App lang={current} setLang={(l) => { current = l; setPageLang(l); document.documentElement.lang = l; try { localStorage.setItem(LANG_KEY, l); } catch { /* private mode */ } render(); }} />);
render();
