"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { GameSpec } from "@/spec/schema";
import { encodeMusic, type MusicSettings } from "@/music/settings";
import { adaptivePackFor, onAdaptivePacks } from "@/music/adaptive";
import { artistSourceFor } from "@/music/artist-stems";
import { t } from "@/i18n/lang";
import { levelName, levelReward, missingText, type LevelResult } from "./maker-level";
import { ScoutPanel } from "./ScoutPanel";
import { creditLabel, detectLinks, LINK_KINDS, linkLabel, linkPlaceholder, loadProfile, MAKER_ROLES, recogniseLink, roleLabel, saveProfile, type LinkKind, type MakerRole } from "./fan-links";

/**
 * "Deel met je fans": publish this game with the artist's own song, so fans play it without a code at /fan/<id>
 * (src/server/fan/store.ts). Only shown when the server has fan pages on and the game plays the artist's song.
 */
type Mine = { id: string; title: string; artist: string; plays: number; clicks?: Partial<Record<string, number>>; returning?: number; role?: MakerRole; credits?: { name: string }[]; listed?: boolean };
type CreditRow = { role: MakerRole; name: string; link: string };
/** What a photographer or dancer brings instead of a song (the /artiest route, 4 Dec 2026). */
export type MakerWork = { photo?: File | null; danceLink?: string; danceMove?: string; brandColor?: string };
const SLOTS = ["normal", "calm", "intense", "fill", "ending"] as const;

export function FanPublish({ spec, music, role = "music", work = {} }: { spec: GameSpec; music: MusicSettings | null; role?: MakerRole; work?: MakerWork }) {
  const code = music ? encodeMusic(music) : "";
  const pack = useSyncExternalStore(onAdaptivePacks, () => (code ? adaptivePackFor(code) : null), () => null);
  const [enabled, setEnabled] = useState(false);
  const [mine, setMine] = useState<Mine[]>([]);
  const [level, setLevel] = useState<LevelResult | null>(null);
  const [artist, setArtist] = useState("");
  const [agree, setAgree] = useState(false);
  const [listed, setListed] = useState(false);
  const [links, setLinks] = useState<Partial<Record<LinkKind, string>>>({});
  const [busy, setBusy] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [paste, setPaste] = useState("");
  const [songTitle, setSongTitle] = useState("");
  const [songLink, setSongLink] = useState("");
  const [artistScore, setArtistScore] = useState("");
  const [editLinks, setEditLinks] = useState(false);
  const [remembered, setRemembered] = useState(false);
  const [credits, setCredits] = useState<CreditRow[]>([]);

  async function refresh() {
    const r = await fetch("/api/fan-campaigns", { cache: "no-store" }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as { campaigns?: Mine[]; level?: LevelResult } | null) : null;
    setEnabled(Boolean(j));
    setMine(j?.campaigns ?? []);
    setLevel(j?.level ?? null);
  }
  useEffect(() => {
    void refresh();
    const p = loadProfile();
    if (p) { setArtist(p.artist); setLinks(p.links); setRemembered(Object.keys(p.links).length > 0 || Boolean(p.artist)); }
  }, []);

  /** What is pasted wins over remembered or typed links of the same platform; it is read again on every change. */
  const all: Partial<Record<LinkKind, string>> = { ...links, ...detectLinks(paste) };
  function removeLink(k: LinkKind) {
    setLinks((p) => { const n = { ...p }; delete n[k]; return n; });
    setPaste((text) => text.split(/(\s+)/).filter((w) => recogniseLink(w)?.kind !== k).join("").trim());
  }
  const handle = paste.split(/[\s,;|]+/).find((w) => w.startsWith("@") && w.length > 1);

  if (!enabled) return null;
  const source = code ? artistSourceFor(code) : null;
  const defaultTitle = source?.files.normal?.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ") ?? "";
  const songReady = Boolean(pack?.artist && source?.files.normal);
  const danceLink = work.danceLink ? recogniseLink(work.danceLink) : null;
  const danceOk = Boolean(danceLink && ["tiktok", "instagram", "youtube"].includes(danceLink.kind));
  // A photographer or dancer may still add a musician's song; without one the game plays its own music.
  const ready = Boolean(music) && (role === "music" ? songReady : role === "photo" ? Boolean(work.photo) : danceOk);
  const withSong = songReady && Boolean(source);

  async function publish() {
    if (!music || !ready) return;
    setError(""); setLink("");
    try {
      setBusy(t("Game opslaan…", "Saving the game…"));
      const r = await fetch("/api/fan-campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: spec.meta.title, artist, spec, music: encodeMusic(music), bpm: withSong && source ? source.bpm : music.bpm, rightsConfirmed: agree, links: cleanForSend(all), songTitle: withSong ? songTitle.trim() || defaultTitle : "", songLink: withSong ? recogniseLink(songLink)?.url ?? "" : "", artistScore: Number(artistScore) || undefined, role, credits: credits.filter((c) => c.name.trim()).map((c) => ({ role: c.role, name: c.name.trim(), link: recogniseLink(c.link)?.url ?? "" })), danceLink: danceLink?.url ?? "", danceMove: work.danceMove?.trim() ?? "", brandColor: work.brandColor ?? "", listed }) });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; id?: string; path?: string; error?: string } | null;
      if (!j?.ok || !j.id) throw new Error(j?.error ?? "invalid");
      if (work.photo) { // a photographer's photo, or an artist's cover
        setBusy(role === "photo" ? t("Foto uploaden…", "Uploading photo…") : t("Hoes uploaden…", "Uploading cover…"));
        const u = await fetch(`/api/fan-campaigns/${j.id}/image`, { method: "PUT", body: work.photo });
        const uj = (await u.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!uj?.ok) {
          await fetch(`/api/fan-campaigns/${j.id}`, { method: "DELETE" }).catch(() => {});
          throw new Error(uj?.error ?? "upload");
        }
      }
      for (const slot of withSong ? SLOTS : []) {
        const f = source?.files[slot];
        if (!f) continue;
        setBusy(t(`Muziek uploaden (${slot})…`, `Uploading music (${slot})…`));
        const u = await fetch(`/api/fan-campaigns/${j.id}/audio/${slot}`, { method: "PUT", body: f });
        const uj = (await u.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!uj?.ok) {
          await fetch(`/api/fan-campaigns/${j.id}`, { method: "DELETE" }).catch(() => {});
          throw new Error(uj?.error ?? "upload");
        }
      }
      setLink(window.location.origin + j.path);
      saveProfile({ artist: artist.trim(), links: cleanForSend(all) });
      await refresh();
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      setError(code === "too_big" && role === "photo" && !withSong ? t("De foto is te groot (max 4 MB). Exporteer hem kleiner, bijvoorbeeld 2000 pixels breed.", "The photo is too big (max 4 MB). Export it smaller, for example 2000 pixels wide.")
        : code === "too_big" ? t("Een bestand is te groot (max 9 MB per bestand, 30 MB samen). Gebruik MP3 of M4A.", "A file is too big (max 9 MB per file, 30 MB together). Use MP3 or M4A.")
        : code === "not_image" ? t("De foto is geen JPEG, PNG of WebP. Exporteer hem als JPEG en probeer opnieuw.", "The photo is not a JPEG, PNG or WebP. Export it as JPEG and try again.")
        : code === "not_audio" ? t("Een bestand is geen audio die we herkennen (MP3, M4A, WAV, OGG of FLAC).", "A file is not audio we recognise (MP3, M4A, WAV, OGG or FLAC).")
        : code === "too_many" ? t("Je hebt al 5 fan-games. Verwijder er eerst een.", "You already have 5 fan games. Delete one first.")
        : code === "full" ? t("De server is vol. Probeer het later opnieuw.", "The server is full. Try again later.")
        : code === "youth_not_public" ? t("Met een schoolcode kun je niets openbaar publiceren. Deel je game met de speel-link: die werkt alleen voor wie de link heeft.", "With a school code you cannot publish anything publicly. Share your game with the play link: only people with the link can open it.")
        : t("Publiceren is niet gelukt. Probeer het opnieuw.", "Publishing did not work. Try again."));
    } finally { setBusy(""); }
  }

  async function toggleListed(id: string, next: boolean) {
    await fetch(`/api/fan-campaigns/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listed: next }) }).catch(() => {});
    await refresh();
  }

  async function remove(id: string) {
    await fetch(`/api/fan-campaigns/${id}`, { method: "DELETE" }).catch(() => {});
    if (link.endsWith(id)) setLink("");
    await refresh();
  }

  return (
    <div className="notes" data-testid="fan-publish">
      <p className="small"><strong>{t("Deel met je fans", "Share with your fans")}</strong></p>
      {!ready ? (
        <p className="muted small">{role === "photo" ? t("Kies eerst je foto (stap 1).", "First choose your photo (step 1).") : role === "dance" ? t("Plak eerst de link naar je dansvideo (stap 1).", "First paste the link to your dance video (step 1).") : t("Kies bij Muziek eerst \"Gebruik je eigen nummer\". Dan kunnen fans deze game met jouw nummer spelen, zonder code.", "First choose \"Use your own song\" under Music. Then fans can play this game with your song, without a code.")}</p>
      ) : (
        <>
          <p className="muted small">{role === "photo" ? t("Fans spelen deze game met jouw foto erachter, via een openbare link. Je naam staat er altijd bij. Je foto wordt alleen hiervoor gebruikt, nooit voor AI-training, en je kunt hem altijd verwijderen (na 180 dagen gebeurt dat vanzelf).", "Fans play this game with your photo behind it, through a public link. Your name is always shown. Your photo is only used for this, never for AI training, and you can delete it at any time (after 180 days it is deleted automatically).")
            : role === "dance" ? t("Fans spelen deze game met jouw dans als uitdaging, via een openbare link. Je naam en je dansvideo staan er altijd bij, dus wie de move overneemt, weet van wie hij is.", "Fans play this game with your dance as the challenge, through a public link. Your name and your dance video are always shown, so whoever copies the move knows whose it is.")
            : t("Fans spelen deze game met jouw nummer via een openbare link. Ze kunnen alleen spelen, niets maken. Je nummer wordt alleen hiervoor gebruikt, nooit voor AI-training, en je kunt het altijd verwijderen (na 180 dagen gebeurt dat vanzelf).", "Fans play this game with your song through a public link. They can only play, not make anything. Your song is only used for this, never for AI training, and you can delete it at any time (after 180 days it is deleted automatically).")}</p>
          <label className="row small"><span>{role === "music" ? t("Artiestennaam", "Artist name") : t("Je naam (zoals fans je kennen)", "Your name (as fans know you)")}</span><input type="text" data-testid="fan-artist" maxLength={60} value={artist} onChange={(e) => setArtist(e.target.value)} /></label>
          <p className="muted small">{t("Waar kunnen spelers je volgen? Ze zien deze knoppen bij de game en na elke ronde. Je ziet hoe vaak erop geklikt is.", "Where can players follow you? They see these buttons with the game and after every round. You see how often they were clicked.")}</p>
          {withSong && <>
          <label className="row small"><span>{t("Titel van je nummer", "Title of your song")}</span><input type="text" data-testid="fan-song-title" maxLength={80} value={songTitle} placeholder={defaultTitle} onChange={(e) => setSongTitle(e.target.value)} /></label>
          <label className="row small"><span>{t("Link naar dit nummer (Spotify, Apple Music of YouTube)", "Link to this song (Spotify, Apple Music or YouTube)")}</span><input type="url" inputMode="url" data-testid="fan-song-link" maxLength={300} value={songLink} placeholder="open.spotify.com/track/…" onChange={(e) => setSongLink(e.target.value)} /></label>
          <p className="muted small">{t("Spelers krijgen een knop \"Luister het hele nummer\". Zo leren ze je nummer kennen, niet alleen een stukje.", "Players get a \"Listen to the whole song\" button. That way they get to know your song, not just a snippet.")}</p>
          </>}
          <label className="row small"><span>{t("Jouw score als uitdaging (optioneel)", "Your score as a challenge (optional)")}</span><input type="number" inputMode="numeric" min={1} max={99999} data-testid="fan-artist-score" value={artistScore} placeholder={t("bijv. 30", "e.g. 30")} onChange={(e) => setArtistScore(e.target.value)} /></label>
          <p className="muted small">{t("Speel je game zelf en vul je score in. Fans zien: \"Kun jij hem verslaan?\"", "Play your game yourself and enter your score. Fans see: \"Can you beat it?\"")}</p>
          <label className="small" style={{ display: "block" }}>
            <span>{t("Plak je links: los, allemaal tegelijk, of je hele Linktree- of Instagram-bio", "Paste your links: one by one, all at once, or your whole Linktree or Instagram bio")}</span>
            <textarea data-testid="fan-links-paste" rows={3} maxLength={2000} value={paste} placeholder={t("bijv. open.spotify.com/artist/…  instagram.com/jouwnaam  tiktok.com/@jouwnaam", "e.g. open.spotify.com/artist/…  instagram.com/yourname  tiktok.com/@yourname")} onChange={(e) => setPaste(e.target.value)} style={{ width: "100%" }} />
          </label>
          {handle && <p className="muted small">{t(`"${handle}" alleen is niet genoeg: plak de hele link, bijvoorbeeld instagram.com/${handle.slice(1)}.`, `"${handle}" alone is not enough: paste the whole link, e.g. instagram.com/${handle.slice(1)}.`)}</p>}
          <div className="row small" data-testid="fan-links-found">
            {LINK_KINDS.filter((k) => all[k]).map((k) => (
              <span key={k} className="chip-btn" data-testid={`fan-link-chip-${k}`} title={all[k]}>
                ✓ {linkLabel(k)} <button type="button" className="link-btn" aria-label={t(`${linkLabel(k)} weghalen`, `Remove ${linkLabel(k)}`)} onClick={() => removeLink(k)}>✕</button>
              </span>
            ))}
            {!LINK_KINDS.some((k) => all[k]) && <span className="muted">{t("Nog geen links herkend.", "No links recognised yet.")}</span>}
          </div>
          {remembered && <p className="muted small">{t("Je naam en links van de vorige keer staan al klaar (onthouden op dit apparaat).", "Your name and links from last time are filled in (remembered on this device).")}</p>}
          <button type="button" className="link-btn small" onClick={() => setEditLinks((v) => !v)}>{editLinks ? t("Klaar met aanpassen", "Done editing") : t("Links één voor één aanpassen", "Edit links one by one")}</button>
          {editLinks && LINK_KINDS.map((k) => (
            <label key={k} className="row small"><span>{linkLabel(k)}</span><input type="url" inputMode="url" data-testid={`fan-link-${k}`} placeholder={linkPlaceholder(k)} maxLength={300} value={all[k] ?? ""} onChange={(e) => { const v = e.target.value; setPaste((text) => text.split(/(\s+)/).filter((w) => recogniseLink(w)?.kind !== k).join("").trim()); setLinks((p) => ({ ...p, [k]: v })); }} /></label>
          ))}
          <div data-testid="fan-credits">
            <p className="small"><strong>{t("Samen gemaakt?", "Made together?")}</strong> <span className="muted">{t("Zet een muzikant, fotograaf of danser erbij. Iedereen krijgt een eigen volg-knop, zo bereik je elkaars fans.", "Add a musician, photographer or dancer. Everyone gets their own follow button, so you reach each other's fans.")}</span></p>
            {credits.map((c, i) => (
              <div key={i} className="row small">
                <select aria-label={t("Rol", "Role")} data-testid={`fan-credit-role-${i}`} value={c.role} onChange={(e) => setCredits((p) => p.map((x, j) => (j === i ? { ...x, role: e.target.value as MakerRole } : x)))}>
                  {MAKER_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                </select>
                <input type="text" aria-label={t("Naam", "Name")} data-testid={`fan-credit-name-${i}`} maxLength={60} placeholder={t("Naam", "Name")} value={c.name} onChange={(e) => setCredits((p) => p.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input type="url" inputMode="url" aria-label={t("Link (Instagram, TikTok, website…)", "Link (Instagram, TikTok, website…)")} data-testid={`fan-credit-link-${i}`} maxLength={300} placeholder="instagram.com/…" value={c.link} onChange={(e) => setCredits((p) => p.map((x, j) => (j === i ? { ...x, link: e.target.value } : x)))} />
                <button type="button" className="link-btn" aria-label={t("Weghalen", "Remove")} onClick={() => setCredits((p) => p.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            {credits.length < 3 && <button type="button" className="link-btn small" data-testid="fan-credit-add" onClick={() => setCredits((p) => [...p, { role: role === "music" ? "photo" : "music", name: "", link: "" }])}>+ {t("Iemand toevoegen", "Add someone")}</button>}
          </div>
          <label className="row small"><input type="checkbox" data-testid="fan-agree" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{rightsText(role, withSong, credits.some((c) => c.name.trim()), role !== "photo" && Boolean(work.photo))}</label>
          <label className="row small"><input type="checkbox" data-testid="fan-listed" checked={listed} onChange={(e) => setListed(e.target.checked)} />{t("Zet mijn game ook in de openbare galerij (play.getluvo.nl/games), zodat nieuwe fans hem vinden. Je kunt hem er altijd weer uit halen.", "Also show my game in the public gallery (play.getluvo.nl/games), so new fans can find it. You can take it out at any time.")}</label>
          <div className="row"><button type="button" data-testid="fan-publish-go" disabled={Boolean(busy) || !agree || !artist.trim()} onClick={() => void publish()}>{busy || t("Publiceer voor fans", "Publish for fans")}</button></div>
        </>
      )}
      {error && <p className="small" role="alert">{error}</p>}
      {link && <p className="small" data-testid="fan-link">{t("Link voor je fans", "Link for your fans")}: <input readOnly aria-label={t("Fan-link", "Fan link")} value={link} onFocus={(e) => e.currentTarget.select()} /></p>}
      {level && mine.length > 0 && <MakerLevelPanel result={level} />}
      {mine.length > 0 && <ScoutPanel />}
      {mine.length > 0 && (
        <ul className="muted small" data-testid="fan-mine">
          {mine.map((m) => <li key={m.id}><a href={`/fan/${m.id}`}>{m.title}</a> · {m.artist} · {m.plays} {t("keer gespeeld", "plays")}{m.returning ? t(` (${m.returning}× door terugkomers)`, ` (${m.returning}× by returning players)`) : ""}{Object.entries(m.clicks ?? {}).filter(([, n]) => n).map(([k, n]) => ` · ${n}× ${creditLabel(k, m.credits)}`).join("")} <a className="secondary" href={`/fan/${m.id}/clip`} data-testid={`fan-clip-link-${m.id}`}>{t("Maak een clip", "Make a clip")}</a> <button type="button" className="secondary" data-testid={`fan-listed-toggle-${m.id}`} onClick={() => void toggleListed(m.id, !m.listed)}>{m.listed ? t("Uit de galerij", "Remove from gallery") : t("In de galerij", "Show in gallery")}</button> <button type="button" className="secondary" onClick={() => void remove(m.id)}>{t("Verwijder", "Delete")}</button></li>)}
        </ul>
      )}
    </div>
  );
}

/** Typed or pasted links as clean https addresses (tracking removed); what is not a link is left out. */
function cleanForSend(links: Partial<Record<LinkKind, string>>): Partial<Record<LinkKind, string>> {
  const out: Partial<Record<LinkKind, string>> = {};
  for (const k of LINK_KINDS) {
    const v = links[k]?.trim();
    if (!v) continue;
    const found = recogniseLink(v);
    if (found) out[k] = found.url;
  }
  return out;
}

/** The rights a maker confirms: for what they upload, and that the people they credit agree to be named. */
function rightsText(role: MakerRole, withSong: boolean, credited: boolean, cover = false): string {
  const own = role === "photo"
    ? t("Ik heb de rechten op deze foto, en wie erop staat vindt het goed dat hij openbaar in een game staat.", "I hold the rights to this photo, and whoever is in it agrees to it being shown publicly in a game.")
    : role === "dance"
      ? t("Dit is mijn eigen dans (of ik mag hem zo gebruiken), en de video is van mij.", "This is my own dance (or I may use it this way), and the video is mine.")
      : t("Ik heb de rechten op dit nummer (opname en compositie) en mag het zo openbaar laten spelen.", "I hold the rights to this song (recording and composition) and may let it be played publicly this way.");
  const song = role !== "music" && withSong ? t(" Voor het nummer heb ik toestemming van wie de rechten heeft.", " For the song I have permission from whoever holds the rights.") : "";
  const names = credited ? t(" Wie ik erbij noem, vindt dat goed.", " The people I name agree to it.") : "";
  const art = cover ? t(" De hoesfoto mag ik ook zo gebruiken.", " I may use the cover this way too.") : "";
  return own + song + names + art;
}

/** "Jouw niveau": where the maker stands and what the next level asks. */
function MakerLevelPanel({ result }: { result: LevelResult }) {
  return (
    <section className="maker-level" data-testid="maker-level" aria-label={t("Jouw niveau", "Your level")}>
      <p className="maker-level-now">
        <span className={`maker-badge maker-badge-${result.level}`} data-testid="maker-level-name">{levelName(result.level)}</span>{" "}
        <span className="small">{levelReward(result.level)}</span>
      </p>
      {result.next && (
        <>
          <div className="maker-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(result.progress * 100)} aria-label={t(`Op weg naar ${levelName(result.next)}`, `On the way to ${levelName(result.next)}`)}>
            <span style={{ width: `${Math.round(result.progress * 100)}%` }} />
          </div>
          <p className="small">{t("Op weg naar", "On the way to")} <b>{levelName(result.next)}</b>: {result.missing.map(missingText).join(" · ")}</p>
          <p className="small muted">{levelReward(result.next)}</p>
        </>
      )}
      <p className="small muted">{t("Niveaus haal je met echte fans: spelen, terugkomen, doorklikken en De Speellijst. Er wordt niets over je fans bewaard, alleen tellingen.", "You reach levels with real fans: playing, coming back, clicking through and De Speellijst. Nothing about your fans is stored, only counts.")}</p>
    </section>
  );
}
