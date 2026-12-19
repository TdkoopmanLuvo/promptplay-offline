"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Admin: which access codes (by id) belong to a label. A label sees /scout and can ask makers for contact. */
export function AdminLabels({ labels, known }: { labels: { tid: string; name: string }[]; known: string[] }) {
  const router = useRouter();
  const [tid, setTid] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");

  async function save(t: string, n: string | null) {
    setMsg("");
    const r = await fetch("/api/admin/labels", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tid: t, name: n }) }).catch(() => null);
    if (!r?.ok) { setMsg("Dat lukte niet. Controleer de code-id en de naam."); return; }
    setTid(""); setName("");
    router.refresh();
  }

  return (
    <section data-testid="admin-labels">
      <h2>Labels (scouten)</h2>
      <p className="muted small">Maak eerst een uitnodigingscode voor het label. Zet daarna hier de id van die code (bijvoorbeeld p-1234abcd) met de naam van het label. Het label kan dan /scout openen en makers om contact vragen.</p>
      {labels.length > 0 && (
        <ul className="small">
          {labels.map((l) => <li key={l.tid}>{l.name} · <code>{l.tid}</code> <button type="button" className="secondary" onClick={() => void save(l.tid, null)}>Geen label meer</button></li>)}
        </ul>
      )}
      <div className="row">
        <input aria-label="Id van de code" placeholder="id van de code" list="admin-label-tids" value={tid} onChange={(e) => setTid(e.target.value)} data-testid="admin-label-tid" />
        <datalist id="admin-label-tids">{known.map((k) => <option key={k} value={k} />)}</datalist>
        <input aria-label="Naam van het label" placeholder="naam van het label" value={name} onChange={(e) => setName(e.target.value)} data-testid="admin-label-name" />
        <button type="button" disabled={!tid.trim() || !name.trim()} onClick={() => void save(tid.trim(), name.trim())} data-testid="admin-label-save">Zet als label</button>
      </div>
      {msg && <p className="small" role="alert">{msg}</p>}
      <p className="small"><a href="/scout">Scout-pagina bekijken</a></p>
    </section>
  );
}
