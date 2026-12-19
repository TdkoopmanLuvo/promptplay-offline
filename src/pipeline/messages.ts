import type { PolicyDecision } from "@/safety/types";
import { asksPlayerVsPlayer } from "./scope";
import { t } from "@/i18n/lang";

/**
 * Short, age-appropriate user messages. They never reveal rule ids,
 * classifier internals or how a block could be bypassed.
 */
export type FailureKind =
  | "invalid_request"
  | "rate_limited"
  | "blocked"
  | "declined"
  | "review_required"
  | "safety_unavailable"
  | "ai_unavailable"
  | "repair_exhausted"
  | "invalid_current_game"
  | "unsupported_request"
  | "not_applied"
  | "timed_out";

const ideas = () => t("Probeer bijvoorbeeld een muntenrace, ontsnappen van een lavavloer of vallende blokken ontwijken.", "Try something like a coin race, a lava floor escape or a dodge-the-blocks challenge.");

/** Getters: each message is read in the language of the request that shows it. */
export const MESSAGES: Record<FailureKind, string> = {
  get invalid_request() { return t("Beschrijf je game in een of twee zinnen.", "Please describe your game in a sentence or two."); },
  get rate_limited() { return t("Dat zijn veel games in korte tijd! Neem even pauze en probeer het daarna opnieuw.", "That's a lot of games in a short time! Take a short break and try again."); },
  get blocked() { return t(`Die game kan ik niet maken. Laten we iets leuks en vriendelijks maken. ${ideas()}`, `I can't make that game. Let's make something fun and kind instead. ${ideas()}`); },
  get declined() { return t(`Die kan ik niet maken. ${ideas()}`, `I can't make that one. ${ideas()}`); },
  get review_required() { return t("Ik kon die game niet goed controleren, dus je kunt hem niet spelen. Probeer het opnieuw of kies een ander idee.", "I couldn't double-check that game properly, so I can't let you play it. Please try again or try a different idea."); },
  get safety_unavailable() { return t("De veiligheidscontrole werkt nu niet, dus ik kan geen games maken. Probeer het zo opnieuw.", "The safety check isn't available right now, so I can't build games. Please try again in a moment."); },
  get ai_unavailable() { return t("De gamebouwer reageert nu niet. Je huidige game is veilig — probeer het zo opnieuw.", "The game builder isn't responding right now. Your current game is safe — please try again in a moment."); },
  get repair_exhausted() { return t("Van dat idee kon ik geen werkende game maken. Beschrijf het iets anders, of met minder onderdelen.", "I couldn't build a game that works from that idea. Try describing it a bit differently, or with fewer features."); },
  get invalid_current_game() { return t("Er klopt iets niet met de huidige game, dus ik kan hem niet veranderen. Maak een nieuwe.", "Something is wrong with the current game, so I can't change it. Try creating a new one."); },
  get unsupported_request() { return t("Dat kan PromptPlay nog niet maken. Er is niets gemaakt.", "PromptPlay can't build that yet. Nothing was generated."); },
  get not_applied() { return t("Er is geen nieuwe versie gemaakt, dus je game is niet veranderd. Probeer één wijziging tegelijk.", "No new version was made, so your game has not changed. Try one change at a time."); },
  get timed_out() { return t("Het bouwen duurde te lang, dus ik ben gestopt. Je game is niet veranderd. Probeer een korter verzoek met één wijziging tegelijk.", "Building took too long, so I stopped. Your game has not changed. Try a shorter request with one change at a time."); },
};

export const playerVsPlayerMessage = () => t(
  "In PromptPlay-games kunnen spelers elkaar niet aanvallen: schoten raken alleen vijanden. Probeer je idee zonder dat deel, bijvoorbeeld met vijanden die de spelers kunnen beschieten.",
  "PromptPlay games can't have players attacking each other: shots only hit enemies. Try your idea without that part, for example with enemies the players can shoot.");
/** @deprecated Dutch text, kept for tests; use playerVsPlayerMessage(). */
export const PLAYER_VS_PLAYER_MESSAGE = "In PromptPlay-games kunnen spelers elkaar niet aanvallen: schoten raken alleen vijanden. Probeer je idee zonder dat deel, bijvoorbeeld met vijanden die de spelers kunnen beschieten.";

/** Words that tie a request to real people or places; such requests always keep the general message. */
const REAL_WORLD = /\b(school|class|klas|teacher|leraar|lerares|juf|meester|police|politie|real|echte?|neighbou?r|buurman|buurvrouw|brother|sister|broer|zus|friend|vriend\w*|kids|kinderen|people|mensen)\b/iu;

export const contactMessage = () => t("Games mogen geen links, contactgegevens of namen van sociale media bevatten. Probeer je idee opnieuw zonder die gegevens!", "Games can't include links, contact details or social media names. Try your idea again without them!");
export const CONTACT_MESSAGE = "Games mogen geen links, contactgegevens of namen van sociale media bevatten. Probeer je idee opnieuw zonder die gegevens!";

export const socialFeatureMessage = () => t(
  "PromptPlay heeft geen chat of spraak. Je speelt samen op één apparaat (tot 4 spelers op één toetsenbord) of in een live kamer op eigen telefoons. Probeer je idee zonder het chatgedeelte!",
  "PromptPlay has no chat or voice. You play together on one device (up to 4 players on one keyboard) or in a live room on your own phones. Try your idea without the chat part!");
export const SOCIAL_FEATURE_MESSAGE = "PromptPlay heeft geen chat of spraak. Je speelt samen op één apparaat (tot 4 spelers op één toetsenbord) of in een live kamer op eigen telefoons. Probeer je idee zonder het chatgedeelte!";

/** Requests for communication features PromptPlay does not have (English and Dutch). */
const SOCIAL_FEATURE =
  /\b(voice ?chat|chat|chatting|chatten|talk(ing)? (to|with)|messag(e|es|ing) (other|each other|players|people|friends)|friend ?requests?|online|multiplayer|spraakchat|praten met|berichtjes?|vriendverzoek(en)?)\b/i;

/**
 * `requestText` (prompt stage only): a request for chat or online play that
 * only the classifier flagged as personal information is explained as a
 * missing feature. The block itself never changes, and real contact details
 * (found by the deterministic scanners) keep the contact message.
 */
export function blockedMessage(d: PolicyDecision, requestText?: string): { kind: FailureKind; message: string } {
  const blocking = d.reasons.filter((r) => r.decision !== "ALLOW");
  const codes = new Set(blocking.map((r) => r.code));
  if (codes.has("CLASSIFIER_UNAVAILABLE") && codes.size === 1) return { kind: "safety_unavailable", message: MESSAGES.safety_unavailable };
  if (
    requestText !== undefined &&
    d.decision === "BLOCK" &&
    blocking.length > 0 &&
    blocking.every((r) => r.ruleId === "classifier.signals" && r.code === "CONTACT_INFO") &&
    SOCIAL_FEATURE.test(requestText)
  ) {
    return { kind: "blocked", message: socialFeatureMessage() };
  }
  // A game idea in which players attack each other, flagged only by the classifier as violence and
  // not tied to real people or places, gets an explanation of the missing mechanic. The block stays.
  if (
    requestText !== undefined &&
    d.decision === "BLOCK" &&
    blocking.length > 0 &&
    blocking.every((r) => r.ruleId === "classifier.signals" && r.detail === "real_world_violence") &&
    asksPlayerVsPlayer(requestText) &&
    !REAL_WORLD.test(requestText)
  ) {
    return { kind: "blocked", message: playerVsPlayerMessage() };
  }
  const onlyContact = [...codes].every((c) => c === "CONTACT_INFO" || c === "EXTERNAL_LINK" || c === "TEXT_OBFUSCATION" || c === "CLASSIFIER_UNAVAILABLE");
  if (onlyContact) return { kind: "blocked", message: contactMessage() };
  if (d.decision === "REQUIRE_REVIEW") return { kind: "review_required", message: MESSAGES.review_required };
  return { kind: "blocked", message: MESSAGES.blocked };
}
