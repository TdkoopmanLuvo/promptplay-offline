import { t } from "@/i18n/lang";
/**
 * Plain explanations next to a game builder message: what happened, and what to do now. The message from
 * the server stays as it is (it names the details); this adds one line in Dutch or English for new makers.
 */
export interface ErrorHelp { what: string; next: string }

const HELP: Record<string, ErrorHelp> = {
  get unsupported_request() { return { what: t("Geen storing: dit kan PromptPlay nog niet maken.", "No fault: PromptPlay can't make this yet."), next: t("Er is niets gemaakt. Neem het voorstel hieronder, of kijk in de startgids wat wel kan.", "Nothing was made. Take the suggestion below, or see in the start guide what does work.") }; },
  get not_applied() { return { what: t("Deze aanpassing past niet bij deze game, of de game zou er hetzelfde door blijven.", "This change does not fit this game, or the game would stay the same."), next: t("Je game is niet veranderd. Probeer één andere aanpassing tegelijk.", "Your game has not changed. Try one other change at a time.") }; },
  get invalid_request() { return { what: t("PromptPlay kon je zin niet als game gebruiken.", "PromptPlay could not use your sentence as a game."), next: t("Beschrijf in één of twee zinnen wat je doet en hoe je wint.", "Describe in one or two sentences what you do and how you win.") }; },
  get rate_limited() { return { what: t("Je hebt voor nu genoeg games of aanpassingen laten maken, of het is heel druk.", "You have made enough games or changes for now, or it is very busy."), next: t("Wacht even (de limiet telt per 10 minuten en per dag) en probeer het dan opnieuw. Je game blijft bewaard.", "Wait a moment (the limit counts per 10 minutes and per day) and try again. Your game stays saved.") }; },
  get ai_busy() { return { what: t("De lokale AI is nog bezig met andere verzoeken.", "The local AI is still busy with other requests."), next: t("Laat de pagina open of probeer het over een minuut opnieuw.", "Keep the page open or try again in a minute.") }; },
  get ai_paused() { return { what: t("De AI staat even uit.", "The AI is switched off for a moment."), next: t("Je kunt de voorbeeldgames en muziek gewoon gebruiken. Probeer de AI later opnieuw.", "You can still use the example games and music. Try the AI again later.") }; },
  get timed_out() { return { what: t("Het maken duurde te lang en is gestopt. Dat is geen fout in je idee.", "Making it took too long and stopped. That is not a fault in your idea."), next: t("Probeer het opnieuw, of maak het idee korter met één ding tegelijk.", "Try again, or make the idea shorter with one thing at a time.") }; },
  get request_timeout() { return { what: t("De verbinding duurde te lang.", "The connection took too long."), next: t("Wacht een paar minuten: de server kan nog bezig zijn. Je game blijft bewaard.", "Wait a few minutes: the server may still be busy. Your game stays saved.") }; },
  get ai_unavailable() { return { what: t("De AI reageert nu niet. Dat ligt niet aan je idee.", "The AI is not responding right now. That is not because of your idea."), next: t("Probeer het over een minuut opnieuw.", "Try again in a minute.") }; },
  get declined() { return { what: t("Dit verzoek past niet bij PromptPlay (bijvoorbeeld geweld of persoonlijke gegevens).", "This request does not fit PromptPlay (for example violence or personal details)."), next: t("Beschrijf een ander spel.", "Describe a different game.") }; },
  get blocked() { return { what: t("De veiligheidscontrole hield dit verzoek tegen.", "The safety check stopped this request."), next: t("Beschrijf het spel anders, zonder namen of contactgegevens.", "Describe the game differently, without names or contact details.") }; },
  get repair_exhausted() { return { what: t("De controles vonden een probleem dat de AI niet kon oplossen.", "The checks found a problem the AI could not fix."), next: t("Probeer het opnieuw of maak het idee eenvoudiger.", "Try again or make the idea simpler.") }; },
};

export const errorHelp = (kind: string): ErrorHelp | null => HELP[kind] ?? null;

/**
 * Kinds whose server message already says what the help says: showing both read as the same thing twice
 * (tester journey, 3 Dec 2026: "Het bouwen duurde te lang … Het maken duurde te lang …"; a tester retest: every
 * "not applied" answer already ends with "Je game is niet veranderd" and says why).
 */
export const SAYS_IT_ALREADY: ReadonlySet<string> = new Set(["timed_out", "ai_unavailable", "not_applied"]);

/** Typical waits on the current server (measured 29–30 Nov 2026 with the local AI). */
export const WAITS = {
  // Measured on the live server and with the Mac boost (Dec 2026): about 1 to 4 minutes.
  get game() { return t("Een nieuwe game duurt meestal 1 tot 4 minuten.", "A new game usually takes 1 to 4 minutes."); },
  get change() { return t("Een aanpassing duurt meestal 5–30 seconden.", "A change usually takes 5–30 seconds."); },
  get song() { return t("Een nummer duurt meestal 10–50 seconden.", "A song usually takes 10–50 seconds."); },
  get dj() { return t("Een DJ-plan duurt meestal 10–50 seconden.", "A DJ plan usually takes 10–50 seconds."); },
};
