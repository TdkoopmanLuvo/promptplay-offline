"use client";

import { useState } from "react";

/** A label asks for contact with one maker: who they are, how to reach them, and a short message. */
export function ScoutRequest({ makerKey, name }: { makerKey: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [labelName, setLabelName] = useState("");
  const [contact, setContact] = useState("");
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | string>("idle");

  async function send() {
    setState("busy");
    const r = await fetch("/api/scout/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: makerKey, labelName, contact, message }) }).catch(() => null);
    if (r?.ok) { setState("sent"); return; }
    const err = r ? ((await r.json().catch(() => ({}))) as { error?: string }).error : "network";
    setState(err === "invalid" ? "Vul een e-mailadres of https-link in en een bericht van minstens 10 tekens."
      : err === "duplicate" ? "Je hebt deze maker al een aanvraag gestuurd."
      : err === "limit" ? "Je hebt deze week al 20 aanvragen gestuurd. Probeer het volgende week weer."
      : "Dat lukte niet. Probeer het opnieuw.");
  }

  if (state === "sent") return <p className="small" role="status" data-testid={`scout-sent-${makerKey}`}>Verstuurd. {name} ziet je aanvraag in de studio en beslist zelf of hij of zij contact opneemt.</p>;
  if (!open) return <button type="button" className="secondary" onClick={() => setOpen(true)} data-testid={`scout-ask-${makerKey}`}>Contact aanvragen</button>;
  return (
    <div className="scout-form">
      <label>Naam van je label<input value={labelName} maxLength={80} onChange={(e) => setLabelName(e.target.value)} /></label>
      <label>Hoe kan {name} je bereiken? (e-mail of https-link)<input value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} data-testid={`scout-contact-${makerKey}`} /></label>
      <label>Bericht<textarea value={message} maxLength={600} rows={4} onChange={(e) => setMessage(e.target.value)} data-testid={`scout-message-${makerKey}`} /></label>
      <p className="muted small">De maker ziet je labelnaam, je contactgegevens en je bericht. Hij of zij beslist zelf of er contact komt.</p>
      <div className="row">
        <button type="button" disabled={state === "busy"} onClick={() => void send()} data-testid={`scout-send-${makerKey}`}>Verstuur aanvraag</button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>Annuleer</button>
      </div>
      {state !== "idle" && state !== "busy" && <p className="small" role="alert">{state}</p>}
    </div>
  );
}
