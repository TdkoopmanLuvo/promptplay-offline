"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface ClassRow { id: string; name: string; createdAt: number; expiresAt: number; revokedAt: number | null; codes: number; active: number; youth?: boolean }

const day = (s: number) => new Date(s * 1000).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Amsterdam" });

/** The default end date: two days from today, so codes made in advance still work on the day itself. */
function defaultUntil(): string {
  const d = new Date(Date.now() + 2 * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Klasmodus (7 Dec 2026): make personal codes for a whole class or masterclass at once. The codes are shown
 * here once, as a list to copy and as cards to print and hand out. They carry no names. After the end date
 * they stop working by themselves; "Beëindigen" stops them at once.
 */
export function AdminClasses({ groups }: { groups: ClassRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [count, setCount] = useState(25);
  const [until, setUntil] = useState(defaultUntil);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [fresh, setFresh] = useState<{ name: string; until: string; codes: string[]; youth: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  // Jeugdmodus: a group for pupils under 18; only with the school's confirmation that consent is arranged.
  const [youth, setYouth] = useState(false);
  const [schoolConsent, setSchoolConsent] = useState(false);

  const site = typeof window === "undefined" ? "" : window.location.origin;
  const linkFor = (code: string) => `${site}/access?route=code#code=${encodeURIComponent(code)}`;

  async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/admin/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) {
        setMsg(data.error === "invalid" ? "Controleer de naam (2–40 tekens), het aantal (1–40) en de einddatum (vanaf vandaag, hoogstens 120 dagen vooruit)."
          : data.error === "too_many" ? "Er lopen al 10 klassen. Beëindig eerst een oude klas."
          : "Dat lukte niet; er is niets veranderd. Probeer het opnieuw.");
        return null;
      }
      router.refresh();
      return data;
    } catch {
      setMsg("Geen verbinding met PromptPlay; er is niets veranderd.");
      return null;
    } finally { setBusy(false); }
  }

  async function create() {
    const data = await post({ action: "create-class", name, count, until, youth, schoolConsent: youth && schoolConsent });
    if (data && Array.isArray(data.codes)) {
      setFresh({ name, until, codes: data.codes.map(String), youth }); setCopied(false); setName(""); setYouth(false); setSchoolConsent(false);
    }
  }
  async function end(g: ClassRow) {
    if (!window.confirm(`Klas "${g.name}" beëindigen? Alle ${g.active} codes werken dan direct niet meer.`)) return;
    await post({ action: "revoke-class", id: g.id });
  }
  const list = fresh ? fresh.codes.map((c, i) => `${i + 1}. ${c}  ${linkFor(c)}`).join("\n") : "";

  return (
    <section className="admin-classes" data-testid="admin-classes">
      <h2>Klas of masterclass</h2>
      <p className="muted small">Maak in één keer persoonlijke codes voor een hele groep. Ze staan niet op naam: jij deelt ze uit. Standaard zijn ze voor mensen van 18 jaar en ouder. Voor leerlingen jonger dan 18 kies je &ldquo;Leerlingen onder 18&rdquo;: die kunnen maken, spelen en delen met een privélink, maar niets openbaar publiceren, niet op openbare ranglijsten en niet zichtbaar voor labels. Na de einddatum werken ze vanzelf niet meer. Een game maken van een eigen nummer gebruikt geen AI en gaat dus ook met een hele klas tegelijk snel.</p>
      <div className="admin-class-form">
        <label>Naam van de groep<input value={name} maxLength={40} placeholder="Herman Brood HipHop 16-2" onChange={(e) => setName(e.target.value)} data-testid="class-name" /></label>
        <label>Aantal codes<input type="number" min={1} max={40} value={count} onChange={(e) => setCount(Number(e.target.value))} data-testid="class-count" /></label>
        <label>Werkt tot en met<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="class-until" /></label>
        <label className="admin-class-youth"><input type="checkbox" checked={youth} onChange={(e) => { setYouth(e.target.checked); if (!e.target.checked) setSchoolConsent(false); }} data-testid="class-youth" /> Leerlingen onder 18</label>
        {youth && <label className="admin-class-youth"><input type="checkbox" checked={schoolConsent} onChange={(e) => setSchoolConsent(e.target.checked)} data-testid="class-school-consent" /> De school heeft bevestigd dat zij toestemming van ouders of verzorgers regelt (bij leerlingen onder 16 verplicht) en dat een docent erbij is.</label>}
        <button type="button" className="primary" disabled={busy || name.trim().length < 2 || (youth && !schoolConsent)} onClick={() => void create()} data-testid="class-create">Maak codes</button>
      </div>
      {msg && <p className="notice" role="alert" data-testid="class-error">{msg}</p>}

      {fresh && (
        <div className="notice admin-class-fresh" role="status" data-testid="class-fresh">
          <p><b>{fresh.codes.length} codes voor {fresh.name}</b>, geldig tot en met {fresh.until}. Alleen nu zichtbaar: kopieer of print ze voordat je deze pagina verlaat.</p>
          <div className="row no-print">
            <button type="button" className="primary" onClick={() => { void navigator.clipboard?.writeText(list).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? "Lijst gekopieerd" : "Kopieer lijst"}</button>
            <button type="button" className="ghost" onClick={() => window.print()}>Print kaartjes</button>
            <button type="button" className="ghost" onClick={() => setFresh(null)}>Klaar</button>
          </div>
          <ol className="class-cards" data-testid="class-cards">
            {fresh.codes.map((c) => (
              <li key={c} className="class-card">
                <b>PromptPlay</b>
                <span>Ga naar <b>{site.replace(/^https?:\/\//, "")}/access</b>, tik op &ldquo;Ik heb een code&rdquo; en vul in:</span>
                <code data-testid="class-code">{c}</code>
                <span className="muted small">{fresh.youth ? "Schoolcode: vink aan dat je hem van school kreeg. Deel je code niet. Gebruik alleen je eigen muziek en typ geen namen of adressen." : "Voor 18 jaar en ouder. Deel je code niet. Gebruik alleen je eigen muziek."}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {groups.length > 0 && (
        <table data-testid="class-groups">
          <thead><tr><th>Groep</th><th>Codes</th><th>Tot en met</th><th>Actie</th></tr></thead>
          <tbody>
            {groups.map((g) => {
              const ended = g.revokedAt !== null || g.expiresAt * 1000 < Date.now();
              return (
                <tr key={g.id} data-class={g.id}>
                  <td>{g.name}{g.youth && <span className="status pending"> onder 18</span>}</td>
                  <td>{g.active} van {g.codes} actief</td>
                  <td>{day(g.expiresAt)} <span className={`status ${ended ? "revoked" : "approved"}`}>{ended ? "Afgelopen" : "Loopt"}</span></td>
                  <td>{!ended && <button type="button" className="ghost" disabled={busy} onClick={() => void end(g)}>Beëindigen</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
