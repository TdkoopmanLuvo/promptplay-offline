import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { aiConsentText } from "@/server/alpha/privacy";
import { AccessFlow } from "@/ui/AccessFlow";
import { AccessForm } from "@/ui/AccessForm";

export const metadata: Metadata = { title: "PromptPlay — toegang", robots: { index: false, follow: false } };

// The consent text names the configured AI provider, read at request time.
export const dynamic = "force-dynamic";

export default async function AccessPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const codeRoute = (await searchParams).route === "code";
  if (process.env.PROMPTPLAY_PUBLIC_ACCESS === "true") redirect("/");
  return (
    <main className="page studio">
      <header className="studio-top">
        <p className="eyebrow">promptplay · besloten</p>
      </header>
      <section className="create">
        <h1>PromptPlay is besloten</h1>
        <p className="lede">
          Maak games, beats en dansvideo’s. PromptPlay is nu alleen open voor mensen die toegang hebben gekregen. Laat je e-mailadres achter om toegang aan te vragen, of gebruik je persoonlijke uitnodigingscode.
          <br />
          <span className="muted small">PromptPlay is closed for now. Leave your e-mail address to ask for access, or use your personal invitation code.</span>
        </p>
        {codeRoute ? (
          <>
            <AccessForm ai={aiConsentText()} />
            <p className="access-code-route"><a href="/access">Terug: toegang met e-mail / Back: access by e-mail</a></p>
          </>
        ) : (
          <>
            <p className="access-code-first"><a className="button primary-lg" href="/access?route=code" data-testid="access-have-code">Ik heb een code (van school of een uitnodiging)</a></p>
            <AccessFlow ai={aiConsentText()} />
          </>
        )}
      </section>
    </main>
  );
}
