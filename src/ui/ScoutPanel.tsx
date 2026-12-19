"use client";

import { useEffect, useState } from "react";
import { t } from "@/i18n/lang";

interface Profile { visible: boolean; genre: string; region: string; about: string }
interface Req { id: string; labelName: string; contact: string; message: string; created: number; status: "new" | "interested" | "declined" }

/**
 * In the studio: from level Zilver a maker can choose to be visible to labels (18+), and sees labels' contact
 * requests. The maker decides whether to get in touch; PromptPlay passes nothing on by itself.
 */
export function ScoutPanel() {
  const [eligible, setEligible] = useState(false);
  const [profile, setProfile] = useState<Profile>({ visible: false, genre: "", region: "", about: "" });
  const [adult, setAdult] = useState(false);
  const [requests, setRequests] = useState<Req[]>([]);
  const [msg, setMsg] = useState("");
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const r = await fetch("/api/scout/profile", { cache: "no-store" }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as { profile: Profile | null; eligible: boolean; requests: Req[] } | null) : null;
    if (!j) return;
    setEligible(j.eligible);
    if (j.profile) { setProfile(j.profile); setAdult(j.profile.visible); }
    setRequests(j.requests);
    setLoaded(true);
  }
  useEffect(() => { void load(); }, []);

  async function save(visible: boolean) {
    setMsg("");
    const r = await fetch("/api/scout/profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...profile, visible, adult }) }).catch(() => null);
    const err = r && !r.ok ? ((await r.json().catch(() => ({}))) as { error?: string }).error : r ? null : "network";
    if (err) { setMsg(err === "adult" ? t("Zichtbaar voor labels kan alleen vanaf 18 jaar.", "Being visible to labels is only possible from 18.") : err === "not_eligible" ? t("Dit kan vanaf niveau Zilver.", "This is possible from level Silver.") : t("Opslaan lukte niet.", "Saving did not work.")); return; }
    setProfile((p) => ({ ...p, visible }));
    setMsg(visible ? t("Je bent zichtbaar voor labels.", "You are visible to labels.") : t("Je bent niet meer zichtbaar voor labels.", "You are no longer visible to labels."));
  }

  async function answer(id: string, status: "interested" | "declined") {
    const r = await fetch("/api/scout/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) }).catch(() => null);
    if (r?.ok) setRequests((rs) => rs.map((x) => (x.id === id ? { ...x, status } : x)));
  }

  if (!loaded || (!eligible && !profile.visible && requests.length === 0)) return null;
  return (
    <section className="maker-level" data-testid="scout-panel">
      <h3>{t("Gezien worden door labels", "Being seen by labels")}</h3>
      {eligible || profile.visible ? (
        <>
          <p className="small">{t("Labels zien je naam, je games en je cijfers van echte fans. Niets over je fans, en niet je code. Jij beslist of er contact komt.", "Labels see your name, your games and your numbers from real fans. Nothing about your fans, and not your code. You decide whether there is contact.")}</p>
          <label className="small">{t("Genre of stijl", "Genre or style")}<input value={profile.genre} maxLength={40} onChange={(e) => setProfile({ ...profile, genre: e.target.value })} /></label>
          <label className="small">{t("Regio", "Region")}<input value={profile.region} maxLength={40} onChange={(e) => setProfile({ ...profile, region: e.target.value })} /></label>
          <label className="small">{t("Over jou (kort)", "About you (short)")}<textarea value={profile.about} maxLength={280} rows={3} onChange={(e) => setProfile({ ...profile, about: e.target.value })} /></label>
          <label className="small"><input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} data-testid="scout-adult" /> {t("Ik ben 18 jaar of ouder", "I am 18 or older")}</label>
          <div className="row">
            {profile.visible
              ? <><button type="button" onClick={() => void save(true)}>{t("Opslaan", "Save")}</button> <button type="button" className="secondary" onClick={() => void save(false)} data-testid="scout-hide">{t("Niet meer zichtbaar", "Stop being visible")}</button></>
              : <button type="button" disabled={!adult} onClick={() => void save(true)} data-testid="scout-show">{t("Zichtbaar maken voor labels", "Make me visible to labels")}</button>}
          </div>
        </>
      ) : <p className="small muted">{t("Vanaf niveau Zilver kun je zichtbaar worden voor labels.", "From level Silver you can become visible to labels.")}</p>}
      {msg && <p className="small" role="status">{msg}</p>}
      {requests.length > 0 && (
        <>
          <h4>{t("Aanvragen van labels", "Requests from labels")}</h4>
          <ul className="small" data-testid="scout-requests">
            {requests.map((r) => (
              <li key={r.id}>
                <b>{r.labelName}</b> · {new Date(r.created).toLocaleDateString("nl-NL")}<br />
                {r.message}<br />
                {t("Contact", "Contact")}: {r.contact.startsWith("https://") ? <a href={r.contact} target="_blank" rel="noopener noreferrer">{r.contact}</a> : <a href={`mailto:${r.contact}`}>{r.contact}</a>}
                <br />
                {r.status === "new"
                  ? <><button type="button" onClick={() => void answer(r.id, "interested")}>{t("Interessant", "Interested")}</button> <button type="button" className="secondary" onClick={() => void answer(r.id, "declined")}>{t("Nee, bedankt", "No, thanks")}</button></>
                  : <span className="muted">{r.status === "interested" ? t("Je vond dit interessant. Neem zelf contact op.", "You marked this interesting. Get in touch yourself.") : t("Afgewezen.", "Declined.")}</span>}
              </li>
            ))}
          </ul>
          <p className="small muted">{t("Teken nooit zomaar: lees een contract goed of laat iemand meekijken.", "Never sign without care: read a contract well or have someone look with you.")}</p>
        </>
      )}
    </section>
  );
}
