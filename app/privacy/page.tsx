import type { Metadata } from "next";
import { PRIVACY_VERSION, privacyNotices } from "@/server/alpha/privacy";

export const metadata: Metadata = { title: "promptplay — privacy", robots: { index: false, follow: false } };

// Read the configuration at request time (tier, controller, contact).
export const dynamic = "force-dynamic";

export default function PrivacyPage() {
  const notices = privacyNotices();
  return (
    <main className="page studio">
      <header className="studio-top">
        <p className="eyebrow">promptplay</p>
      </header>
      {notices.map((n) => (
        <section key={n.lang} lang={n.lang} className="create">
          <h1>{n.title}</h1>
          {n.sections.map((s) => (
            <div key={s.heading} className="notes">
              <h2>{s.heading}</h2>
              {s.paragraphs.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
          ))}
        </section>
      ))}
      <p className="muted small">
        Versie / version: {PRIVACY_VERSION}. <a href="/">Terug / Back</a>
      </p>
    </main>
  );
}
