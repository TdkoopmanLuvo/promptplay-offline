"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Row { id: string; email: string; status: string; createdAt: number; decidedAt: number | null; notified: boolean; repeats: number; invite: string | null }
const LABEL: Record<string, string> = { pending: "Wacht op jou", approved: "Toegang", rejected: "Geweigerd" };
const when = (s: number) => new Date(s * 1000).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * The admin list: approve a request (a personal invitation code and link, shown once, which the admin sends
 * to the person), reject it, take access away again, or delete the data. Testers with an older code can be
 * revoked and restored here too.
 */
export function AdminAccess({ me, requests, testers }: { me: string; requests: Row[]; testers: { tid: string; revoked: boolean }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [fresh, setFresh] = useState<{ id: string; email: string; code: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState("");
  const [signIn, setSignIn] = useState(false);

  async function act(body: Record<string, string>, confirmText?: string): Promise<Record<string, unknown> | null> {
    if (confirmText && !window.confirm(confirmText)) return null;
    setBusy(true); setMsg(""); setDone("");
    try {
      const r = await fetch("/api/admin/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) {
        // Never refresh into a page that no longer opens: say what went wrong and stay here.
        setMsg(r.status === 409 ? "Dat kan niet: het is je eigen toegang."
          : r.status === 403 && data.error === "not_admin" ? "Je bent niet (meer) ingelogd met een beheercode. Log opnieuw in met je beheercode; er is niets veranderd."
          : r.status === 401 || r.status === 404 ? "Je bent niet meer ingelogd als beheerder. Log opnieuw in met je beheercode; er is niets veranderd."
          : "Dat lukte niet; er is niets veranderd. Probeer het opnieuw.");
        if (r.status === 401 || r.status === 403 || r.status === 404) setSignIn(true);
        return null;
      }
      router.refresh();
      return data;
    } catch {
      setMsg("Geen verbinding met PromptPlay; er is niets veranderd. Probeer het opnieuw.");
      return null;
    } finally { setBusy(false); }
  }
  async function approve(row: Row) {
    const data = await act({ action: "approve", id: row.id }, row.status === "approved" ? `Nieuwe code voor ${row.email}? De oude code werkt dan niet meer.` : undefined);
    if (data?.code) {
      setFresh({ id: row.id, email: row.email, code: String(data.code) }); setCopied(false);
      setDone(data.mailed
        ? `Goedgekeurd: ${row.email} heeft nu toegang. De persoonlijke link en code zijn naar dit adres gemaild; je hoeft niets meer te sturen.`
        : `Goedgekeurd: ${row.email} heeft nu toegang. Mailen lukte niet: stuur de persoonlijke link of code hieronder zelf naar deze persoon.`);
    }
  }
  async function reject(row: Row, confirmText?: string) {
    const was = row.status;
    if (await act({ action: "reject", id: row.id }, confirmText)) {
      setFresh((f) => (f?.id === row.id ? null : f));
      setDone(was === "approved" ? `Toegang ingetrokken: de code van ${row.email} werkt niet meer.` : `Geweigerd: ${row.email} krijgt geen toegang. Er is geen code gemaakt.`);
    }
  }
  async function remove(row: Row) {
    if (await act({ action: "delete", id: row.id }, `Alle gegevens van ${row.email} verwijderen? Ook de toegang vervalt.`)) {
      setFresh((f) => (f?.id === row.id ? null : f));
      setDone(`Verwijderd: de gegevens van ${row.email} zijn weg.`);
    }
  }
  // The address this page is open on (live or a preview), so the link works where it was made.
  const site = typeof window === "undefined" ? "" : window.location.origin;
  const link = fresh ? `${site}/access#code=${encodeURIComponent(fresh.code)}` : "";
  const mailto = fresh ? `mailto:${fresh.email}?subject=${encodeURIComponent("Je toegang tot PromptPlay")}&body=${encodeURIComponent(`Hoi,\n\nJe hebt toegang tot PromptPlay. Open deze persoonlijke link op je telefoon of computer:\n${link}\n\nOf ga naar ${site}/access, kies "Ik heb een uitnodigingscode" en vul deze code in:\n${fresh.code}\n\nDeel de link en de code niet met anderen.\n\nGroet,\nTom`)}` : "";

  const order = ["pending", "approved", "rejected"];
  const rows = [...requests].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.createdAt - a.createdAt);
  const waiting = requests.filter((r) => r.status === "pending").length;
  return (
    <>
      <p className="lede">{waiting ? `${waiting} aanvra${waiting === 1 ? "ag wacht" : "gen wachten"} op je besluit.` : "Er wachten geen aanvragen."} Bij goedkeuren maakt PromptPlay een persoonlijke code en link en mailt die één keer naar de persoon. Je ziet ze hier ook één keer, voor als mailen niet lukt. Intrekken werkt direct, ook als iemand al is ingelogd.</p>
      {done && <p className="notice admin-done" role="status" data-testid="admin-done">{done}</p>}
      {msg && <p className="notice" role="alert" data-testid="admin-error">{msg}</p>}
      {signIn && <AdminSwitch />}

      {fresh && (
        <div className="notice admin-fresh" data-testid="admin-fresh" role="status">
          <p><b>Persoonlijke toegang voor {fresh.email}</b> (alleen nu zichtbaar):</p>
          <p>Code: <code data-testid="admin-fresh-code">{fresh.code}</code></p>
          <p>Link: <code data-testid="admin-fresh-link">{link}</code></p>
          <div className="row">
            <button type="button" className="primary" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? "Link gekopieerd" : "Kopieer link"}</button>
            <a className="ghost" href={mailto}>Open in je mail</a>
            <button type="button" className="ghost" onClick={() => setFresh(null)}>Klaar</button>
          </div>
        </div>
      )}

      <h2>Aanvragen</h2>
      {rows.length === 0 ? <p className="muted">Nog geen aanvragen.</p> : (
        <table data-testid="admin-requests">
          <thead><tr><th>E-mail</th><th>Status</th><th>Sinds</th><th>Actie</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-email={r.email}>
                <td>{r.email}{r.repeats > 0 && <span className="muted small"> · nog {r.repeats}× aangevraagd</span>}{!r.notified && r.status === "pending" && <span className="muted small"> · geen notificatie verstuurd</span>}</td>
                <td><span className={`status ${r.status}`}>{LABEL[r.status] ?? r.status}</span></td>
                <td>{when(r.decidedAt ?? r.createdAt)}</td>
                <td><div className="row">
                  {r.status === "pending" && <>
                    <button type="button" className="primary" disabled={busy} onClick={() => void approve(r)}>Goedkeuren</button>
                    <button type="button" className="ghost" disabled={busy} onClick={() => void reject(r)}>Weigeren</button>
                  </>}
                  {r.status === "approved" && r.invite !== me && <>
                    <button type="button" className="ghost" disabled={busy} onClick={() => void reject(r, `Toegang van ${r.email} intrekken? Dit werkt direct.`)}>Toegang intrekken</button>
                    <button type="button" className="ghost" disabled={busy} onClick={() => void approve(r)}>Nieuwe code</button>
                  </>}
                  {r.status === "rejected" && <button type="button" className="ghost" disabled={busy} onClick={() => void approve(r)}>Toch toegang geven</button>}
                  {r.invite !== me && <button type="button" className="ghost" disabled={busy} onClick={() => void remove(r)}>Verwijder gegevens</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Testers met een uitnodigingscode</h2>
      <p className="muted small">Bestaande testers houden hun toegang. Intrekken werkt direct; herstellen kan altijd.</p>
      <table data-testid="admin-testers">
        <tbody>
          {testers.map((t) => (
            <tr key={t.tid} data-tid={t.tid}>
              <td>{t.tid}{t.tid === me ? " (jij)" : ""}</td>
              <td><span className={`status ${t.revoked ? "rejected" : "approved"}`}>{t.revoked ? "Ingetrokken" : "Toegang"}</span></td>
              <td>{t.tid !== me && (t.revoked
                ? <button type="button" className="ghost" disabled={busy} onClick={() => void act({ action: "restore-tester", tid: t.tid })}>Herstellen</button>
                : <button type="button" className="ghost" disabled={busy} onClick={() => void act({ action: "revoke-tester", tid: t.tid }, `Toegang van tester ${t.tid} intrekken?`)}>Intrekken</button>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Sign out and sign in again with the admin code, then come back to this page. */
export function AdminSwitch() {
  const [busy, setBusy] = useState(false);
  return (
    <p className="row" data-testid="admin-switch">
      <button type="button" className="primary" disabled={busy} onClick={async () => {
        setBusy(true);
        await fetch("/api/access", { method: "DELETE" }).catch(() => null);
        window.location.assign("/access?route=code&next=%2Fadmin%2Faccess");
      }}>Log in met je beheercode</button>
    </p>
  );
}
