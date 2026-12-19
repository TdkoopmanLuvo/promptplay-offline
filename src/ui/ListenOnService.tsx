"use client";

import { useState } from "react";
import { defaultListenQuery, LISTEN_SERVICES } from "@/music/listen";

/**
 * One clear block: "Luister op jouw muziekdienst". Per service a search link that opens that service (new tab
 * or its app). Not an account connection, and nothing from the service comes back into PromptPlay.
 */
export function ListenOnService({ style }: { style?: string }) {
  const [query, setQuery] = useState("");
  const search = query.trim() || defaultListenQuery(style);
  return (
    <section className="mm-card" aria-labelledby="mm-listen" data-testid="listen-services">
      <h2 id="mm-listen">Luister op jouw muziekdienst <span className="mm-tag">zoeklinks</span></h2>
      <p className="mm-note">Zoek een nummer of artiest om naar te luisteren of op te dansen. Elke knop is een zoeklink: hij opent de zoekresultaten bij die dienst zelf, in de app of de browser.</p>
      <label className="mm-field">Zoek naar
        <input type="search" value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} placeholder={defaultListenQuery(style)} aria-label="Zoek een nummer of artiest" />
      </label>
      <ul className="mm-listen">
        {LISTEN_SERVICES.map((s) => (
          <li key={s.id}>
            <a className="mm-ghost mm-linkbtn" href={s.url(search)} target="_blank" rel="noopener noreferrer" data-service={s.id}>Zoek op {s.name} ↗</a>
          </li>
        ))}
      </ul>
      <p className="mm-note">Een zoeklink is geen accountkoppeling: PromptPlay logt nergens in en haalt geen muziek op. Muziek van deze diensten komt nooit in je PromptPlay-beat, mix of dansvideo.</p>
    </section>
  );
}
