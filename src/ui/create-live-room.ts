import type { GameSpec } from "@/spec/schema";
import type { MusicSettings } from "@/music/settings";
import { t } from "@/i18n/lang";

/** A generated game can start a live room only when the server supports its rules. */
export async function createLiveRoom(spec: GameSpec, music: MusicSettings | null = null): Promise<void> {
  const response = await fetch("/api/rooms", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create", spec, music }),
  });
  const data = await response.json();
  if (response.status === 401) throw new Error(t("Een online kamer start je met een PromptPlay-code. Vraag degene die je de game stuurde om op \"Speel samen online\" te tikken en je de uitnodigingslink te sturen: dan doe je mee zonder code.", "You start an online room with a PromptPlay code. Ask the person who sent you the game to tap \"Play together online\" and send you the invite link: then you can join without a code."));
  if (!response.ok) throw new Error(data.error === "unsupported"
    ? t("Online samen spelen kan nu met games waarin je munten verzamelt. Maak een muntengame of voeg munten toe aan deze game.", "Playing together online works with games where you collect coins. Make a coin game or add coins to this game.")
    : t("De online kamer is nu niet beschikbaar. Probeer het later opnieuw.", "The online room is not available right now. Please try again later."));
  try { localStorage.setItem(`promptplay.room.${data.roomId}`, data.token); } catch { /* The private continuation link can still be copied. */ }
  window.location.href = `/room?r=${data.roomId}#resume=${data.token}`;
}
