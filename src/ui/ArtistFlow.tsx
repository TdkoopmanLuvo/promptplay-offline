"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { GameSpec } from "@/spec/schema";
import { goalText } from "@/spec/describe";
import { locallyValidSpec } from "@/pipeline/local-check";
import { encodeMusic, musicFromDescription } from "@/music/settings";
import { adaptivePackFor, onAdaptivePacks } from "@/music/adaptive";
import { musicPlayer } from "@/music/player";
import { GAME_PRESETS } from "./quick-start";
import { ArtistStems } from "./ArtistStems";
import { FanPublish } from "./FanPublish";
import { recogniseLink, roleFromQuery, type MakerRole } from "./fan-links";
import { dominantColorOfFile } from "./brand";
import { GameView } from "./GameView";
import { prefersTouchControls } from "./touch";
import { t } from "@/i18n/lang";

/**
 * /artiest: the route for artists (4 Dec 2026). Three steps on one page, in the order an artist thinks:
 * 1. your song, 2. a game for it, 3. try it and publish it for your fans. Everything else in the studio stays
 * where it is; this page only puts the artist's tools first. The song stays on the device until step 3.
 */
const ARTIST_MUSIC = musicFromDescription("dance", "artist song");
const MAX_PHOTO = 4 * 1024 * 1024;


export function ArtistFlow() {
  const code = encodeMusic(ARTIST_MUSIC);
  const pack = useSyncExternalStore(onAdaptivePacks, () => adaptivePackFor(code), () => null);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const [touch, setTouch] = useState(false);
  const [role, setRole] = useState<MakerRole>("music");
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [brand, setBrand] = useState<string | null>(null);
  const [danceLink, setDanceLink] = useState("");
  const [danceMove, setDanceMove] = useState("");
  useEffect(() => {
    setTouch(prefersTouchControls(window));
    const r = roleFromQuery(window.location.search);
    if (r) setRole(r);
  }, []);
  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);
  const preset = useMemo(() => GAME_PRESETS.find((p) => p.id === presetId) ?? null, [presetId]);
  // The same check the studio runs on a ready-made game: parsed (defaults filled in) and safe.
  const spec = useMemo<GameSpec | undefined>(() => (preset ? locallyValidSpec(preset.spec) ?? undefined : undefined), [preset]);
  const songReady = Boolean(pack?.artist);
  const dance = recogniseLink(danceLink);
  const danceReady = Boolean(dance && ["tiktok", "instagram", "youtube"].includes(dance.kind));
  const workReady = role === "music" ? songReady : role === "photo" ? Boolean(photo) : danceReady;

  function pickPhoto(file: File | undefined) {
    setPhotoError("");
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setPhotoError(t("Kies een JPEG, PNG of WebP.", "Choose a JPEG, PNG or WebP.")); return; }
    if (file.size > MAX_PHOTO) { setPhotoError(t("Deze foto is groter dan 4 MB. Exporteer hem kleiner, bijvoorbeeld 2000 pixels breed.", "This photo is larger than 4 MB. Export it smaller, for example 2000 pixels wide.")); return; }
    setPhoto(file);
    setPhotoUrl(URL.createObjectURL(file));
    void dominantColorOfFile(file).then(setBrand); // the artist's colour, taken from their own image on this device
  }

  function play() {
    musicPlayer().unlock();
    setRun((n) => n + 1);
  }

  return (
    <main className="studio" data-testid="artist-flow">
      <p className="eyebrow">promptplay · <Link href="/" prefetch={false}>{t("Studio", "Studio")}</Link> · <strong>{t("Voor makers", "For makers")}</strong></p>
      <h1>{role === "photo" ? t("Zet je foto's in een game die mensen spelen en delen", "Put your photos in a game people play and share") : role === "dance" ? t("Maak van je dans een game-uitdaging", "Turn your dance into a game challenge") : t("Zet je nummer in een game die je fans spelen", "Put your song in a game your fans play")}</h1>
      <p className="desc">{t("Drie stappen. Spelers hebben geen app of account nodig, zien altijd jouw naam en kunnen je met één tik volgen. Jij ziet hoeveel mensen speelden en doorklikten.", "Three steps. Players need no app or account, always see your name and can follow you with one tap. You see how many people played and clicked through.")}</p>
      <div className="row" role="radiogroup" aria-label={t("Wat maak jij?", "What do you make?")} data-testid="maker-role">
        {([["music", t("🎵 Ik maak muziek", "🎵 I make music")], ["photo", t("📷 Ik fotografeer", "📷 I take photos")], ["dance", t("💃 Ik dans", "💃 I dance")]] as const).map(([r, label]) => (
          <button key={r} type="button" role="radio" aria-checked={role === r} className={role === r ? "" : "secondary"} data-testid={`maker-role-${r}`} onClick={() => { setRole(r); setRun(0); }}>{label}</button>
        ))}
      </div>

      {role === "music" && (
        <section className="result" data-testid="artist-step-song">
          <h2>1. {t("Je nummer", "Your song")} {songReady && <span className="small" aria-label={t("klaar", "done")}>✓</span>}</h2>
          <p className="muted small">{t("Een MP3 van je nummer is genoeg. Heb je een rustige en een intense versie (bijvoorbeeld zonder en met drums)? Dan beweegt de muziek mee met het spel.", "An MP3 of your song is enough. Have a calm and an intense version (for example without and with drums)? Then the music moves with the game.")}</p>
          <ArtistStems value={ARTIST_MUSIC} onReady={() => {}} startOpen />
          <div data-testid="maker-cover" style={{ marginTop: 16 }}>
            <p className="small"><strong>{t("Je hoesfoto (optioneel)", "Your cover (optional)")}</strong> <span className="muted">{t("Dan staat je hoes in de game: groot op het startscherm, achter het speelveld, en de game krijgt de kleur van je hoes.", "Then your cover is in the game: big on the start screen, behind the arena, and the game takes the colour of your cover.")}</span></p>
            <input type="file" accept="image/jpeg,image/png,image/webp" data-testid="maker-cover-file" aria-label={t("Kies je hoesfoto", "Choose your cover")} onChange={(e) => pickPhoto(e.target.files?.[0])} />
            {photoError && <p className="small" role="alert">{photoError}</p>}
            {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, never sent anywhere */}
            {photoUrl && <img src={photoUrl} alt={t("Je hoesfoto", "Your cover")} data-testid="maker-cover-preview" style={{ width: 140, height: 140, objectFit: "cover", borderRadius: 12, marginTop: 8 }} />}
          </div>
        </section>
      )}
      {role === "photo" && (
        <section className="result" data-testid="maker-step-photo">
          <h2>1. {t("Je foto", "Your photo")} {photo && <span className="small" aria-label={t("klaar", "done")}>✓</span>}</h2>
          <p className="muted small">{t("Je foto komt achter het speelveld, met je naam erbij. Kies een foto met rust in het midden: een lucht, een straat, een portret met ruimte. JPEG, PNG of WebP, tot 4 MB.", "Your photo goes behind the arena, with your name next to it. Pick a photo that is calm in the middle: a sky, a street, a portrait with space. JPEG, PNG or WebP, up to 4 MB.")}</p>
          <input type="file" accept="image/jpeg,image/png,image/webp" data-testid="maker-photo" aria-label={t("Kies je foto", "Choose your photo")} onChange={(e) => pickPhoto(e.target.files?.[0])} />
          {photoError && <p className="small" role="alert">{photoError}</p>}
          {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, never sent anywhere */}
          {photoUrl && <img src={photoUrl} alt={t("Je gekozen foto", "Your chosen photo")} data-testid="maker-photo-preview" style={{ maxWidth: "100%", maxHeight: 220, borderRadius: 8, marginTop: 8 }} />}
          <p className="muted small">{t("Werk je samen met een muzikant? Zet hem of haar bij stap 3 onder \"Samen gemaakt?\". Zonder eigen nummer speelt de game zijn eigen muziek.", "Working with a musician? Add them in step 3 under \"Made together?\". Without a song of its own the game plays its own music.")}</p>
        </section>
      )}
      {role === "dance" && (
        <section className="result" data-testid="maker-step-dance">
          <h2>1. {t("Je dans", "Your dance")} {danceReady && <span className="small" aria-label={t("klaar", "done")}>✓</span>}</h2>
          <p className="muted small">{t("Plak de link naar je dansvideo op TikTok, Instagram of YouTube. Spelers krijgen na elke ronde de uitdaging om je dans na te doen, met jouw naam en video erbij. Zo weet iedereen van wie de move is.", "Paste the link to your dance video on TikTok, Instagram or YouTube. After every round players get the challenge to copy your dance, with your name and video next to it. That way everyone knows whose move it is.")}</p>
          <label className="row small"><span>{t("Link naar je dansvideo", "Link to your dance video")}</span><input type="url" inputMode="url" data-testid="maker-dance-link" maxLength={300} placeholder="tiktok.com/@jouwnaam/video/…" value={danceLink} onChange={(e) => setDanceLink(e.target.value)} /></label>
          {danceLink.trim() && !danceReady && <p className="small" role="alert">{t("Dit is geen link naar TikTok, Instagram of YouTube.", "This is not a link to TikTok, Instagram or YouTube.")}</p>}
          <label className="row small"><span>{t("De move in een paar woorden (optioneel)", "The move in a few words (optional)")}</span><input type="text" data-testid="maker-dance-move" maxLength={80} placeholder={t("bijv. de draai op de drop", "e.g. the spin on the drop")} value={danceMove} onChange={(e) => setDanceMove(e.target.value)} /></label>
        </section>
      )}

      <section className="result" data-testid="artist-step-game">
        <h2>2. {t("Kies een game", "Pick a game")} {spec && <span className="small" aria-label={t("klaar", "done")}>✓</span>}</h2>
        <div className="row" role="radiogroup" aria-label={t("Game", "Game")}>
          {GAME_PRESETS.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={presetId === p.id} className={presetId === p.id ? "" : "secondary"} data-testid={`artist-game-${p.id}`} onClick={() => { setPresetId(p.id); setRun(0); }}>
              {p.label}
            </button>
          ))}
        </div>
        {preset && <p className="muted small">{preset.prompt}</p>}
        <p className="muted small">{t("Liever een eigen idee, simpel of juist moeilijk? Beschrijf het in de ", "Rather your own idea, simple or really hard? Describe it in the ")}<Link href="/" prefetch={false}>{t("studio", "studio")}</Link>{t(" en kies daar bij Muziek \"Gebruik je eigen nummer\".", " and choose \"Use your own song\" under Music there.")}</p>
      </section>

      <section className="result" data-testid="artist-step-publish">
        <h2>3. {t("Probeer het en deel het met je fans", "Try it and share it with your fans")}</h2>
        {!spec || !workReady ? (
          <p className="muted small">{!workReady ? (role === "photo" ? t("Kies eerst je foto (stap 1).", "First choose your photo (step 1).") : role === "dance" ? t("Plak eerst de link naar je dansvideo (stap 1).", "First paste the link to your dance video (step 1).") : t("Zet eerst je nummer klaar (stap 1).", "First get your song ready (step 1).")) : t("Kies eerst een game (stap 2).", "First pick a game (step 2).")}</p>
        ) : (
          <>
            <p className="desc">{goalText(spec)}</p>
            <div className="row"><button type="button" className="primary-lg" data-testid="artist-try" onClick={play}>{run ? t("Opnieuw", "Restart") : t("Speel je game", "Play your game")}</button></div>
            {photo && role !== "dance" && (
              <label className="row small" data-testid="maker-brand">
                <span>{t("Kleur van je game", "Colour of your game")}</span>
                <input type="color" value={brand ?? "#6366f1"} aria-label={t("Kleur van je game", "Colour of your game")} onChange={(e) => setBrand(e.target.value)} />
                <span className="muted">{t("Gekozen uit je beeld; je kunt hem aanpassen.", "Picked from your image; you can change it.")}</span>
              </label>
            )}
            {run > 0 && <GameView key={run} spec={spec} touchControls={touch} revealArenaOnTouch music={ARTIST_MUSIC} backdrop={role !== "dance" ? photoUrl : null} brand={role !== "dance" && photo ? brand : null} />}
            <FanPublish key={role} spec={spec} music={ARTIST_MUSIC} role={role} work={{ photo: role === "dance" ? null : photo, danceLink, danceMove, brandColor: role !== "dance" && photo && brand ? brand : undefined }} />
          </>
        )}
      </section>
    </main>
  );
}
