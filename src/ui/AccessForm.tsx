"use client";

import { useEffect, useRef, useState } from "react";
import { safeNext } from "./next-path";
import { requestAccess } from "./access-request";

const ERRORS: Record<string, string> = {
  invalid_code: "That invitation code is not valid. / Deze uitnodigingscode is niet geldig.",
  consent_required: "Please confirm both statements. / Bevestig beide verklaringen.",
  adult_required: "This code is for people aged 18 or older. / Deze code is voor mensen van 18 jaar en ouder. Kreeg je hem van school? Vraag je docent om een schoolcode.",
  too_many_attempts: "Too many attempts. Please wait a while and try again. / Te veel pogingen. Probeer het later opnieuw.",
  timeout: "The connection took too long. Your code and confirmations are still here. Try again. / De verbinding duurde te lang. Je code en bevestigingen staan er nog. Probeer opnieuw.",
  network: "Something went wrong. Please try again. / Er ging iets mis. Probeer het opnieuw.",
};

/** Invitation code + adult and privacy confirmation. No other personal data is asked. */
export function AccessForm({ ai }: { ai: { en: string; nl: string } }) {
  const inFlight = useRef(false);
  const [code, setCode] = useState("");
  const [adult, setAdult] = useState(false);
  // Jeugdmodus: a pupil under 18 signs in with a code from school instead of confirming 18+.
  const [school, setSchool] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  // Typed or ticked before the page finished loading (slow phone)? Keep it instead of clearing it.
  useEffect(() => {
    const f = form.current;
    if (!f) return;
    const input = f.querySelector<HTMLInputElement>("#invite-code");
    const boxes = f.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    if (input?.value) setCode(input.value);
    // A personal invitation link carries the code in the #fragment (never sent to the server or its logs).
    const fromLink = new URLSearchParams(window.location.hash.slice(1)).get("code");
    if (fromLink && !input?.value) setCode(fromLink);
    if (boxes[0]?.checked) setAdult(true);
    if (boxes[1]?.checked) setSchool(true);
    if (boxes[2]?.checked) setPrivacy(true);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    if ((!adult && !school) || !privacy) {
      setError(ERRORS.consent_required!);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await requestAccess({ code, adult, school: !adult && school, privacy });
      if (result.ok) {
        // Back to the page that asked for a sign-in (for example the admin page from the notification mail).
        window.location.assign(safeNext(new URLSearchParams(window.location.search).get("next")));
        return;
      }
      setError(ERRORS[result.error] ?? ERRORS.network!);
    } catch {
      setError(ERRORS.network!);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} ref={form}>
      <label htmlFor="invite-code">Je code / Your code</label>
      <div className="row">
        <input
          id="invite-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={64}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX"
          disabled={busy}
        />
      </div>
      <p>
        <label>
          <input type="checkbox" checked={adult} onChange={(e) => { setAdult(e.target.checked); if (e.target.checked) setSchool(false); }} disabled={busy} /> Ik ben 18 jaar of ouder. / I am 18 or older.
        </label>
      </p>
      <p>
        <label>
          <input type="checkbox" checked={school} onChange={(e) => { setSchool(e.target.checked); if (e.target.checked) setAdult(false); }} disabled={busy} data-testid="school-code" /> Ik ben jonger dan 18 en kreeg deze code van school. / I am under 18 and got this code from school.
        </label>
      </p>
      <p>
        <label>
          <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} disabled={busy} /> I have read the{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">
            privacy notice
          </a>{" "}
          and understand that what I type is {ai.en}. / Ik heb de{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">
            privacyverklaring
          </a>{" "}
          gelezen en begrijp dat wat ik typ {ai.nl}.
        </label>
      </p>
      <div className="row">
        <button type="submit" className="primary-lg" disabled={busy || !code.trim()}>
          {busy ? "Checking… / Controleren…" : "Continue / Verder"}
        </button>
      </div>
      {error && (
        <div className="notice" role="alert">
          <p>{error}</p>
        </div>
      )}
    </form>
  );
}
