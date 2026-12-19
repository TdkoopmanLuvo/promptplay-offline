import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { LangRoot } from "@/i18n/LangRoot";
import { parseLang } from "@/i18n/lang";
import { defaultLang } from "@/i18n/server";
import "./globals.css";

export const metadata: Metadata = {
  title: "promptplay",
  description: "AI-native game creation prototype",
  // On the phone's home screen PromptPlay opens full screen, like an app (app/manifest.ts).
  appleWebApp: { capable: true, title: "PromptPlay", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0e0c1c" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = parseLang((await cookies()).get("pp_lang")?.value) ?? defaultLang();
  return (
    <html lang={lang}>
      <body>
        <LangRoot lang={lang}>{children}</LangRoot>
      </body>
    </html>
  );
}
