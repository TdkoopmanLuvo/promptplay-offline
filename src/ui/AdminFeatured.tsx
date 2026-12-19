"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Game { id: string; title: string; artist: string; role: string; plays: number; featured: boolean }
const ROLE: Record<string, string> = { music: "🎵", photo: "📷", dance: "💃" };

/**
 * Admin: recommend games in the public gallery (/games). Only games whose maker put them in the gallery are listed
 * here; a recommended game is shown first, and a recommended song also under "Aanbevolen muziek".
 */
export function AdminFeatured({ games }: { games: Game[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  async function toggle(g: Game) {
    setBusy(g.id); setMsg("");
    try {
      const r = await fetch("/api/admin/featured", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: g.id, featured: !g.featured }) });
      if (!r.ok) setMsg(r.status === 409 ? "De maker heeft deze game net uit de galerij gehaald." : "Dat lukte niet; er is niets veranderd. Probeer het opnieuw.");
      router.refresh();
    } finally { setBusy(""); }
  }

  return (
    <section data-testid="admin-featured">
      <h2>Aanbevolen in de galerij</h2>
      <p className="muted small">Hier staan alleen games die de maker zelf in de galerij (/games) zette. Aanbevolen games staan bovenaan; een aanbevolen nummer staat ook onder &quot;Aanbevolen muziek&quot;.</p>
      {games.length === 0 ? <p className="muted small" data-testid="admin-featured-empty">Nog geen games in de galerij.</p> : (
        <ul className="small">
          {games.map((g) => (
            <li key={g.id}>
              {ROLE[g.role] ?? ""} <a href={`/fan/${g.id}`}>{g.title}</a> · {g.artist} · {g.plays} keer gespeeld{" "}
              <button type="button" className={g.featured ? "secondary" : undefined} data-testid={`admin-featured-${g.id}`} disabled={Boolean(busy)} onClick={() => void toggle(g)}>
                {g.featured ? "Niet meer aanbevelen" : "Aanbevelen"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="small" role="alert">{msg}</p>}
    </section>
  );
}
