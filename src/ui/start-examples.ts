/**
 * Examples of the start guide (/start). Each one was tried with the real local AI before it was listed
 * (see docs/start-guide-2026-11-30.md): only prompts that work with the current game and music features.
 * One tap fills the idea in on the right page; nothing is sent until the maker presses the button there.
 * Only the example id travels in the URL fragment (never the text, and the fragment never reaches a server).
 */

export type ExampleKind = "game" | "soundtrack" | "song" | "dj";

export interface StartExample {
  id: string;
  kind: ExampleKind;
  label: string;
  /** The exact text that is filled in. */
  prompt: string;
  /** What to expect, in one short line. */
  expect: string;
  /** Changes that work afterwards (exact text, also tested). */
  then: readonly string[];
}

export const START_EXAMPLES: readonly StartExample[] = [
  {
    id: "munten",
    kind: "game",
    label: "Muntenrace tegen 2 bots",
    prompt: "Een muntenrace tegen 2 bots: wie in een minuut de meeste munten pakt, wint. Met vallende blokken om te ontwijken en snelheids- en schildbonussen.",
    expect: "Een speelbare game met munten, vallende blokken, snelheid en schild.",
    then: ["Laat de munten bewegen", "Voeg rode munten toe die 5 punten waard zijn", "Laat het spel 90 seconden duren"],
  },
  {
    id: "schaatsen",
    kind: "game",
    label: "Schaatsen op zwak ijs",
    // a tester's skating idea from his playtest (29 Nov), in Dutch.
    prompt:
      "Munten verschijnen op het ijs. De spelers zijn schaatsers die optrekken en doorglijden. Sommige plekken in het ijs zijn zwak en gaan scheuren: ga je er te vaak overheen, dan zak je door het ijs en ben je af in de wedstrijd. Wie de meeste munten heeft als de tijd om is, wint. Je hebt 2 minuten.",
    expect: "Schaatsen met vaart, scheurend ijs, munten en computerschaatsers.",
    then: ["Laat de munten bewegen", "Voeg rode munten toe die 5 punten waard zijn", "Meer tegenstanders"],
  },
  {
    id: "blokken",
    kind: "game",
    label: "Vallende blokken ontwijken",
    prompt: "Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.",
    expect: "Overleef 60 seconden; schilden vangen een klap op.",
    then: ["Laat de speler sneller bewegen", "Laat het spel 90 seconden duren"],
  },
  {
    id: "soundtrack",
    kind: "soundtrack",
    label: "Soundtrack bij je game",
    prompt: "Een muntenrace tegen 2 bots: wie in een minuut de meeste munten pakt, wint. Met vallende blokken om te ontwijken en snelheids- en schildbonussen.",
    expect: "Tik onder het idee op “🎮 Passend bij deze game”: de AI kiest een stijl die past.",
    then: ["Kies een andere stijl of energie", "Exporteer de soundtrack als WAV (tot 10 minuten)"],
  },
  {
    id: "dance",
    kind: "song",
    label: "Een dance-nummer",
    prompt: "Een vrolijk dance-nummer van 30 seconden met veel bas",
    expect: "Een eigen instrumentaal nummer dat meteen speelt.",
    then: ["minder bas", "maak het einde rustiger"],
  },
  {
    id: "dj",
    kind: "dj",
    label: "AI-DJ-mix",
    prompt: "Een energieke mix voor een zonnige autorit, met een rustige opbouw en een stevige finale",
    expect: "De AI kiest PromptPlay-nummers en mixt ze vloeiend in elkaar.",
    then: ["maak de overgang langer", "vervang nummer 2"],
  },
];

export const exampleById = (id: string | null | undefined): StartExample | null =>
  START_EXAMPLES.find((e) => e.id === id) ?? null;

/** The page where an example is filled in, with only its id in the fragment. */
export function exampleHref(e: StartExample): string {
  if (e.kind === "song") return `/music#voorbeeld=${e.id}`;
  if (e.kind === "dj") return `/music/dj#voorbeeld=${e.id}`;
  return `/#voorbeeld=${e.id}`;
}

/** The example named in the current URL fragment (#voorbeeld=id), if it is of one of these kinds. */
export function exampleFromHash(hash: string, kinds: readonly ExampleKind[]): StartExample | null {
  const e = exampleById(new URLSearchParams(hash.replace(/^#/, "")).get("voorbeeld"));
  return e && kinds.includes(e.kind) ? e : null;
}
