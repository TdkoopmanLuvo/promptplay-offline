"use client";

import { useEffect, useRef, useState } from "react";
import { nextQuery } from "./next-path";

/**
 * Closed access (besloten toegang): ask for access with an e-mail address. Asking gives no access: Tom
 * reviews the request and, if he approves, sends a personal invitation link or code. Testers with a code
 * use "Ik heb een uitnodigingscode".
 */

const MSG: Record<string, string> = {
  consent_required: "Bevestig beide verklaringen.",
  bad_request: "Vul een geldig e-mailadres in.",
  too_many_attempts: "Te veel aanvragen vanaf dit adres. Probeer het over een kwartier opnieuw.",
  unavailable: "Toegang aanvragen lukt nu even niet. Probeer het later opnieuw.",
  network: "Er ging iets mis met de verbinding. Probeer het opnieuw.",
  forbidden: "Dat lukte niet. Vernieuw de pagina en probeer het opnieuw.",
};

export function AccessFlow({ ai }: { ai: { en: string; nl: string } }) {
  const [email, setEmail] = useState("");
  const [adult, setAdult] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    // A personal invitation link (…/access#code=…): open the code route with the code filled in. Also when
    // the link is opened in a tab that already shows this page (only the #fragment changes).
    const toCodeRoute = () => { if (/[#&]code=/.test(window.location.hash)) window.location.replace(`/access?route=code${nextQuery(window.location.search)}${window.location.hash}`); };
    window.addEventListener("hashchange", toCodeRoute);
    if (/[#&]code=/.test(window.location.hash)) { toCodeRoute(); return () => window.removeEventListener("hashchange", toCodeRoute); }
    // Typed or ticked before the page finished loading (slow phone)? Keep it instead of clearing it.
    const input = document.querySelector<HTMLInputElement>("#access-email");
    const boxes = document.querySelectorAll<HTMLInputElement>('.access-flow input[type="checkbox"]');
    if (input?.value) setEmail(input.value);
    if (boxes[0]?.checked) setAdult(true);
    if (boxes[1]?.checked) setPrivacy(true);
    return () => window.removeEventListener("hashchange", toCodeRoute);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    if (!adult || !privacy) { setError(MSG.consent_required!); return; }
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const r = await fetch("/api/access/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, adult, privacy, website }) });
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      if (r.ok) setDone(true);
      else setError(MSG[String(data.error)] ?? MSG.network!);
    } catch {
      setError(MSG.network!);
    } finally { inFlight.current = false; setBusy(false); }
  }

  if (done) {
    return (
      <div className="access-flow">
        <div className="notice" role="status" data-testid="access-received">
          <p><b>Je aanvraag is ontvangen. Tom beoordeelt je toegang.</b></p>
          <p className="muted small">Krijg je toegang, dan stuurt Tom je een persoonlijke link of code. Tot dan kun je PromptPlay nog niet gebruiken.</p>
        </div>
        <p className="access-code-route"><a href="/access?route=code" onClick={(e) => { e.preventDefault(); window.location.assign(`/access?route=code${nextQuery(window.location.search)}`); }}>Ik heb een uitnodigingscode / I have an invitation code</a></p>
      </div>
    );
  }
  return (
    <div className="access-flow">
      <form onSubmit={submit} data-testid="access-request-form">
        <h2>Toegang aanvragen</h2>
        <label htmlFor="access-email">Je e-mailadres</label>
        <div className="row">
          <input id="access-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254}
            value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} required placeholder="naam@voorbeeld.nl" />
        </div>
        {/* Hidden from people; bots tend to fill it in. */}
        <div className="access-hp" aria-hidden="true">
          <label htmlFor="access-website">Website</label>
          <input id="access-website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </div>
        <p><label><input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} disabled={busy} /> Ik ben 18 jaar of ouder.</label></p>
        <p><label><input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} disabled={busy} /> Ik heb de <a href="/privacy" target="_blank" rel="noreferrer">privacyverklaring</a> gelezen en begrijp dat wat ik later typ {ai.nl}.</label></p>
        <p className="muted small">We bewaren alleen je e-mailadres en de status van je aanvraag. Een aanvraag geeft nog geen toegang: Tom beoordeelt hem eerst.</p>
        <div className="row">
          <button type="submit" className="primary-lg" disabled={busy || !email.trim()}>{busy ? "Bezig…" : "Vraag toegang aan"}</button>
        </div>
      </form>
      {error && <div className="notice" role="alert"><p>{error}</p></div>}
      <p className="access-code-route"><a href="/access?route=code" onClick={(e) => { e.preventDefault(); window.location.assign(`/access?route=code${nextQuery(window.location.search)}`); }}>Ik heb een uitnodigingscode / I have an invitation code</a></p>
    </div>
  );
}
