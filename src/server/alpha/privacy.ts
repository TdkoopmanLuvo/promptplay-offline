import "server-only";

/**
 * Privacy notice for the supervised adult tests (Milestone 6B), in Dutch and
 * English. The text follows the actual setup: the app runs on the organiser's
 * own laptop, feedback is collected by the test supervisor, and the AI section
 * follows the provider: local models (PROMPTPLAY_AI_PROVIDER=ollama) or Google
 * Gemini, whose line depends on the tier in use (PROMPTPLAY_GEMINI_TIER).
 *
 * Draft for legal review — not legal advice.
 */

export type GeminiTier = "free" | "paid";

export interface PrivacySection {
  heading: string;
  paragraphs: string[];
}

export interface PrivacyNotice {
  lang: "nl" | "en";
  title: string;
  sections: PrivacySection[];
}

export interface PrivacyConfig {
  aiEnabled: boolean;
  /** Hosted deployment instead of the supervised laptop test. */
  hosted?: boolean;
  localUsesLlama?: boolean;
  /** Mac boost on (PROMPTPLAY_OLLAMA_BOOST_URL): games may also be made on a computer of the organiser. */
  boost?: boolean;
  hostingProvider: string | null;
  /** "local": models run on this laptop via Ollama (PROMPTPLAY_AI_PROVIDER=ollama). */
  provider: "local" | "gemini";
  publicAccess: boolean;
  tier: GeminiTier;
  controller: string | null;
  contact: string | null;
}

export function privacyConfig(env: Record<string, string | undefined> = process.env): PrivacyConfig {
  const text = (v: string | undefined) => (v && v.trim() ? v.trim().slice(0, 200) : null);
  return {
    publicAccess: env.PROMPTPLAY_PUBLIC_ACCESS === "true",
    aiEnabled: !["false", "0", "off", "no"].includes((env.PROMPTPLAY_AI_ENABLED ?? "true").toLowerCase()),
    hostingProvider: text(env.PROMPTPLAY_HOSTING_PROVIDER),
    hosted: env.NODE_ENV === "production" || Boolean(text(env.PROMPTPLAY_HOSTING_PROVIDER)),
    localUsesLlama: [env.PROMPTPLAY_OLLAMA_GENERATION_MODEL || "llama3.2:3b", env.PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL || "qwen2.5:7b"].some(model => model.toLowerCase().includes("llama")),
    boost: Boolean(text(env.PROMPTPLAY_OLLAMA_BOOST_URL)),
    provider: env.PROMPTPLAY_LOCAL_AI_ONLY === "true" || env.PROMPTPLAY_AI_PROVIDER === "ollama" ? "local" : "gemini",
    // Unknown ⇒ "free", the stricter description (Google may use the input).
    tier: env.PROMPTPLAY_GEMINI_TIER === "paid" ? "paid" : "free",
    controller: text(env.PROMPTPLAY_PRIVACY_CONTROLLER),
    contact: text(env.PROMPTPLAY_PRIVACY_CONTACT),
  };
}

export const PRIVACY_VERSION = "2026-12-17";

/** "Muziek maken" and the mixer: the same on every setup, added to every notice. */
export const MUSIC_PRIVACY: Record<"nl" | "en", PrivacySection> = {
  nl: { heading: "Muziek maken, mixer en dansvideo", paragraphs: [
    "Beats, bewaarde nummers en de opnames en bestanden in de mixer blijven in je browser op je eigen apparaat. Ze gaan niet naar de server van PromptPlay en niet naar AI, behalve als je zelf een AI-opname vraagt (zie hieronder). Een beschrijving voor een muziekplan wordt na de controle niet bewaard.",
    "De mixer gebruikt de microfoon alleen terwijl je opneemt, na je toestemming in de browser. Opnames blijven op je apparaat totdat je ze verwijdert of de websitegegevens wist.",
    "Dansvideo: camera en eventueel microfoon gaan pas aan als je tikt en de browser toestemming geeft. De video wordt in je browser gemaakt en niet naar PromptPlay gestuurd. Alleen als je zelf kiest om hem te bewaren of te delen, gaat hij naar de plek die jij kiest.",
    "AI-opname (proef): alleen als je zelf op ‘Maak een AI-opname’ tikt, gaan de instellingen van je nummer (stijl, tempo, toonsoort, lengte, delen en instrumenten; geen tekst, naam of opname van jou) naar de PromptPlay-server. Een eigen muziekcomputer van PromptPlay maakt daar met een lokaal AI-model de audio van; er gaat niets naar een externe AI-dienst. De opname is alleen voor jou te openen en wordt na twee uur van de server gewist.",
    "Oordeel over een AI-soundtrack (vrijwillig): alleen als je het vakje ‘Ik deel anoniem mijn oordeel’ aanvinkt en een cijfer kiest, bewaart PromptPlay dat cijfer met hoe lang elke laag klonk en hoe vaak een fill of slot speelde, plus wat de muziekcomputer zelf mat (stijl, tempo, werkwijze, controles, rekentijd). Zonder je code, naam, e-mailadres of tekst, en niet te koppelen aan jou. We gebruiken het alleen om te meten of de AI-soundtrack goed werkt.",
  ] },
  en: { heading: "Music maker, mixer and dance video", paragraphs: [
    "Beats, saved songs and the recordings and files in the mixer stay in your browser on your own device. They are not sent to the PromptPlay server or to AI, unless you ask for an AI recording yourself (see below). A description for a music plan is not kept after the check.",
    "The mixer only uses the microphone while you record, after you allow it in the browser. Recordings stay on your device until you delete them or clear the site data.",
    "Dance video: the camera and, if you choose, the microphone only start when you tap and allow it in the browser. The video is made in your browser and is not sent to PromptPlay. Only when you choose to save or share it does it go where you choose.",
    "AI recording (trial): only when you tap ‘Maak een AI-opname’ are your song's settings (style, tempo, key, length, parts and instruments; no text, name or recording of yours) sent to the PromptPlay server. A music computer run by PromptPlay turns them into audio with a local AI model; nothing goes to an external AI service. Only you can open the recording, and it is deleted from the server after two hours.",
    "Rating an AI soundtrack (optional): only when you tick ‘Ik deel anoniem mijn oordeel’ and pick a score does PromptPlay keep that score with how long each layer played and how often a fill or ending played, plus what the music computer measured itself (style, tempo, method, checks, time taken). Without your code, name, e-mail address or any text, and it cannot be linked to you. We only use it to measure whether the AI soundtrack works well.",
  ] },
};

/** Closed access with an e-mail address (besloten toegang): the same on every setup with the gate on. */
export const ACCESS_PRIVACY: Record<"nl" | "en", PrivacySection> = {
  nl: { heading: "Toegang met e-mail", paragraphs: [
    "PromptPlay is besloten. Als je toegang aanvraagt, bewaren we alleen je e-mailadres, de status van je aanvraag (wacht, goedgekeurd of geweigerd), wanneer die veranderde en hoe vaak je het opnieuw aanvroeg. Geen naam, geen IP-adres, geen apparaatgegevens.",
    "Je aanvraag gaat naar de beheerder van PromptPlay. Als mail is ingesteld, krijgt info@getluvo.nl (Google Workspace) een bericht met je e-mailadres. Jij krijgt van PromptPlay geen nieuwsbrief en geen reclame.",
    "Keurt de beheerder je aanvraag goed, dan mailt PromptPlay je één keer een persoonlijke uitnodigingslink en code (via info@getluvo.nl, Google Workspace); lukt dat niet, dan stuurt de beheerder ze zelf. PromptPlay bewaart die code alleen onherkenbaar gemaakt (als hash). Hij kan de code op elk moment intrekken. Een geweigerde aanvraag wordt na 30 dagen verwijderd. Je kunt altijd vragen om je gegevens te laten verwijderen; dan vervalt ook je toegang.",
  ] },
  en: { heading: "Access by e-mail", paragraphs: [
    "PromptPlay is closed. When you ask for access we store only your e-mail address, the status of your request (waiting, approved or rejected), when it changed and how often you asked again. No name, no IP address, no device data.",
    "Your request goes to the PromptPlay administrator. When mail is set up, info@getluvo.nl (Google Workspace) receives a message with your e-mail address. PromptPlay sends you no newsletter and no advertising.",
    "If the administrator approves your request, PromptPlay mails you a personal invitation link and code once (via info@getluvo.nl, Google Workspace); if that fails, the administrator sends them himself. PromptPlay stores that code only as a one-way hash. He can revoke it at any time. A rejected request is deleted after 30 days. You can always ask for your data to be deleted; your access then ends too.",
  ] },
};

/** Jeugdmodus (10 Dec 2026): pupils under 18 with a school code. Shown whenever access is closed. */
export const YOUTH_PRIVACY: Record<"nl" | "en", PrivacySection> = {
  nl: { heading: "Leerlingen jonger dan 18 (schoolcode)", paragraphs: [
    "PromptPlay is in principe voor mensen van 18 jaar en ouder. Leerlingen jonger dan 18 kunnen alleen meedoen met een code die hun school via een docent uitdeelt. De school regelt de toestemming van ouders of verzorgers (voor leerlingen onder de 16 is die wettelijk verplicht) en er is een docent bij de les. PromptPlay vraagt leerlingen geen naam, e-mailadres, leeftijd of andere persoonsgegevens; de code staat niet op naam.",
    "Met een schoolcode kun je games, muziek en dansvideo's maken, ze spelen en ze met een privélink delen met vrienden. Je kunt niets openbaar publiceren: geen fan-game, niet in de galerij of De Speellijst, niet op een openbare ranglijst en niet zichtbaar voor labels. Wat je typt, wordt net zo verwerkt en gecontroleerd als bij iedereen (zie hierboven). Typ geen namen, adressen of andere gegevens van jezelf of anderen.",
    "Je games blijven in je eigen browser. Met de speel-link kun je een game op een ander apparaat openen en verder bewerken, zolang je schoolcode werkt. Na de einddatum die de school koos, werkt de code niet meer; de code wordt 30 dagen later verwijderd.",
  ] },
  en: { heading: "Pupils under 18 (school code)", paragraphs: [
    "PromptPlay is in principle for people aged 18 or older. Pupils under 18 can only take part with a code their school hands out through a teacher. The school arranges consent from parents or guardians (required by law for pupils under 16) and a teacher is present during the lesson. PromptPlay asks pupils for no name, e-mail address, age or other personal data; the code is not linked to a name.",
    "With a school code you can make games, music and dance videos, play them and share them with friends by private link. You cannot publish anything publicly: no fan game, not in the gallery or De Speellijst, not on a public ranking and not visible to labels. What you type is processed and checked the same way as for everyone (see above). Do not type names, addresses or other details about yourself or others.",
    "Your games stay in your own browser. With the play link you can open a game on another device and keep editing it, as long as your school code works. After the end date the school chose, the code stops working; it is deleted 30 days later.",
  ] },
};

/** Fan games (src/server/fan/store.ts): only shown when fan pages are on (PROMPTPLAY_FAN_PAGES=true). */
export const FAN_PRIVACY: Record<"nl" | "en", PrivacySection> = {
  nl: { heading: "Fan-games van artiesten, fotografen en dansers", paragraphs: [
    "Een artiest (of zijn management) met toegang kan één game met zijn eigen nummer publiceren. Dan staan op de PromptPlay-server: de game, de artiestennaam, het tempo en de audiobestanden die hij uploadt, met de verklaring dat hij de rechten heeft. De muziek wordt alleen gebruikt om deze game te laten spelen, nooit om AI te trainen. De artiest kan alles op elk moment verwijderen; na 180 dagen gebeurt dat vanzelf.",
    "Fotografen en dansers kunnen op dezelfde manier een game publiceren. Een fotograaf uploadt één foto (JPEG, PNG of WebP, tot 4 MB) die achter het speelveld staat, en een artiest kan op dezelfde manier een hoesfoto toevoegen, met een kleur voor de game die op het eigen apparaat uit die foto wordt gehaald; een danser geeft een link naar zijn eigen dansvideo op TikTok, Instagram of YouTube. Wie een game publiceert, kan tot drie mensen noemen met wie hij hem maakte, met hun naam, rol en een link; hij verklaart dat zij dat goedvinden. Voor de foto en de namen gelden dezelfde regels als voor muziek: alleen om deze game te tonen, nooit om AI te trainen, en weg na verwijderen of na 180 dagen.",
    "Fans spelen zonder code en zonder account. PromptPlay bewaart niets over fans; we tellen alleen hoe vaak een game gespeeld is, hoe vaak dat door iemand was die hem al eerder speelde, en hoe vaak er op een link van de artiest of de andere makers (zoals Spotify, Instagram of de dansvideo) is geklikt. Om eerlijk te tellen, telt een apparaat per game hoogstens één keer per dag mee. Daarvoor maakt de server van het netwerkadres en het type browser een code met een geheime sleutel die elke dag nieuw is; die code staat alleen in het geheugen, wordt nergens opgeslagen en kan niet aan andere dagen gekoppeld worden. Om terugkomers en je beste score te kunnen tonen, onthoudt je eigen browser alleen dat je deze game al eens speelde en wat je beste score was; dat blijft op je apparaat en gaat niet naar PromptPlay. Wie een link van de artiest volgt, gaat naar die dienst; daar gelden hun eigen regels.",
    "Een fan kan na het spelen zijn score op de ranglijst van die game zetten. Hij typt dan geen naam, maar krijgt een verzonnen naam (zoals \"Snelle Vos 42\"). Op de server staan alleen die naam, de punten, het level en de dag. Om te controleren dat de score klopt, stuurt de browser de toetsen van de gespeelde levels mee; de server speelt die na, telt zelf de punten en bewaart de toetsen niet. Er wordt geen IP-adres of iets anders over het apparaat bij de ranglijst bewaard. De ranglijst verdwijnt samen met de game.",
    "Wie een game publiceert, kan er ook voor kiezen hem in de openbare galerij te zetten (/games). Dat staat standaard uit. In de galerij staan alleen de titel, de naam van de maker, of het om een nummer, foto of dans gaat, de foto of kleur van de game en hoe vaak hij gespeeld is, en bij een aanbevolen nummer de link naar dat nummer. PromptPlay kan games uit de galerij aanbevelen; die staan bovenaan. De maker kan de game er op elk moment weer uit halen; bij verwijderen verdwijnt hij ook uit de galerij.",
    "Vanaf niveau Zilver kan een maker van 18 jaar of ouder er zelf voor kiezen zichtbaar te zijn voor labels (/scout). Labels zijn partijen die PromptPlay daarvoor toegang heeft gegeven. Zij zien dan de artiestennaam, de games, de tellingen en wat de maker zelf invult (genre, regio en een korte tekst); nooit iets over fans, en niet de code van de maker. Een label kan contact aanvragen met zijn naam, contactgegevens en een bericht; die aanvraag ziet alleen de maker, en die beslist zelf of hij contact opneemt. Aanvragen worden na 180 dagen verwijderd. De maker kan zichtbaarheid altijd weer uitzetten. PromptPlay brengt alleen in contact en is geen partij bij een contract.",
  ] },
  en: { heading: "Fan games by artists, photographers and dancers", paragraphs: [
    "An artist (or their management) with access can publish one game with their own song. The PromptPlay server then keeps the game, the artist name, the tempo and the audio files they upload, with their statement that they hold the rights. The music is only used to let this game be played, never to train AI. The artist can delete everything at any time; after 180 days it is deleted automatically.",
    "Photographers and dancers can publish a game the same way. A photographer uploads one photo (JPEG, PNG or WebP, up to 4 MB) shown behind the arena, and an artist can add a cover the same way, with a colour for the game taken from that image on their own device; a dancer gives a link to their own dance video on TikTok, Instagram or YouTube. Whoever publishes a game can name up to three people they made it with, with their name, role and a link; they state that these people agree. The photo and names follow the same rules as music: only used to show this game, never to train AI, and gone after deletion or after 180 days.",
    "Fans play without a code or account. PromptPlay keeps nothing about fans; we only count how often a game is played, how often by someone who played it before, and how often a link of the artist or the other makers (such as Spotify, Instagram or the dance video) is clicked. To count fairly, a device counts at most once per game per day. For that, the server makes a code from the network address and browser type with a secret key that is new every day; the code is only kept in memory, is never stored and cannot be linked to other days. To show returning players and your best score, your own browser only remembers that you played this game before and your best score; that stays on your device and is not sent to PromptPlay. Following a link of the artist takes you to that service, where its own rules apply.",
    "After playing, a fan can put their score on that game's ranking. They do not type a name but get a made-up one (such as \"Snelle Vos 42\"). The server keeps only that name, the points, the level and the day. To check that the score is right, the browser sends the keys of the levels played; the server replays them, counts the points itself and does not keep the keys. No IP address or anything else about the device is kept with the ranking. The ranking is deleted together with the game.",
    "Whoever publishes a game can also choose to show it in the public gallery (/games). This is off by default. The gallery shows only the title, the maker's name, whether it is a song, photo or dance, the game's photo or colour and how often it was played, and for a recommended song the link to that song. PromptPlay can recommend games from the gallery; these are shown first. The maker can take the game out at any time; when it is deleted it also disappears from the gallery.",
    "From level Silver, a maker aged 18 or older can choose to be visible to labels (/scout). Labels are parties PromptPlay has given access for this. They then see the artist name, the games, the counts and what the maker fills in (genre, region and a short text); never anything about fans, and not the maker's code. A label can ask for contact with its name, contact details and a message; only the maker sees the request and decides whether to get in touch. Requests are deleted after 180 days. The maker can turn visibility off at any time. PromptPlay only makes the introduction and is not a party to any contract.",
  ] },
};

export function privacyNotices(cfg: PrivacyConfig = privacyConfig()): PrivacyNotice[] {
  const fans = process.env.PROMPTPLAY_FAN_PAGES === "true";
  return baseNotices(cfg).map((n) => ({ ...n, sections: [...n.sections, ...(cfg.publicAccess ? [] : [ACCESS_PRIVACY[n.lang], YOUTH_PRIVACY[n.lang]]), MUSIC_PRIVACY[n.lang], ...(fans ? [FAN_PRIVACY[n.lang]] : [])] }));
}

function baseNotices(cfg: PrivacyConfig): PrivacyNotice[] {
  if (!cfg.aiEnabled) return cfg.publicAccess ? publicExamplesPrivacyNotices(cfg) : examplesPrivacyNotices(cfg);
  const nlGoogle =
    cfg.tier === "paid"
      ? "Google gebruikt deze tekst niet om zijn producten te verbeteren. Google bewaart hem korte tijd om misbruik op te sporen en aan wettelijke verplichtingen te voldoen."
      : "In deze testopstelling gebruiken we de gratis versie van de Gemini API. Google mag de tekst dan gebruiken om zijn producten te verbeteren, en menselijke beoordelaars kunnen hem lezen. Typ daarom geen persoonsgegevens of vertrouwelijke informatie.";
  const enGoogle =
    cfg.tier === "paid"
      ? "Google does not use this text to improve its products. Google keeps it for a limited time to detect abuse and meet legal obligations."
      : "This test setup uses the free version of the Gemini API. Google may then use the text to improve its products, and human reviewers may read it. So please do not type personal or confidential information.";

  if (cfg.hosted) return hostedAiPrivacyNotices(cfg, nlGoogle, enGoogle);

  return [
    {
      lang: "nl",
      title: "Privacyverklaring",
      sections: [
        {
          heading: "Wie en waarom",
          paragraphs: [
            `Deze besloten test van het prototype PromptPlay wordt georganiseerd door ${cfg.controller ?? "de organisator van deze test (vraag het de testbegeleider)"}. Het doel is het prototype te testen met een paar uitgenodigde volwassenen. Je moet 18 jaar of ouder zijn.`,
          ],
        },
        {
          heading: "Wat er met je invoer gebeurt",
          paragraphs:
            cfg.provider === "local"
              ? [
                  "De tekst die je typt (je idee of je wijzigingsverzoek) en de gemaakte game worden verwerkt door AI-modellen die op deze laptop draaien (Llama 3.2 van Meta en Qwen 2.5, via Ollama). Daarmee wordt de game gebouwd en op veiligheid gecontroleerd.",
                  "Er wordt niets naar een AI-dienst buiten deze laptop gestuurd. Built with Llama.",
                ]
              : [
                  "De tekst die je typt (je idee of je wijzigingsverzoek) en de gemaakte game worden naar de Gemini API van Google gestuurd. Daarmee wordt de game gebouwd en op veiligheid gecontroleerd.",
                  nlGoogle,
                ],
        },
        {
          heading: "Wat er wordt bewaard",
          paragraphs: [
            "De app draait op de laptop van de organisator. Daar worden alleen een pseudoniem testernummer, tellers van je gebruik, een schatting van de AI-kosten en geaggregeerde uitkomsten (zoals gelukt of geblokkeerd en de wachttijd) bewaard. Je naam en wat je typt worden niet opgeslagen. Je e-mailadres alleen als je toegang via e-mail aanvraagt (zie “Toegang met e-mail”).",
            "Je games staan alleen in deze browser. Na je sessie wist de begeleider ze.",
            "Feedback geef je mondeling of op een vragenlijst aan de begeleider, zonder je naam.",
          ],
        },
        {
          heading: "Cookie",
          paragraphs: ["Er is één functionele cookie die je toegang onthoudt: je testernummer en het moment van je toestemming, 14 dagen geldig. Er zijn geen analytics of cookies van derden."],
        },
        {
          heading: "Bewaartermijn en je rechten",
          paragraphs: [
            `De gegevens op de laptop worden automatisch verwijderd zodra ze ouder zijn dan 30 dagen. Na afloop van de testperiode verwijdert de organisator alle gegevens.${cfg.provider === "local" ? "" : " Wat de AI-dienst ontvangt, valt onder de voorwaarden van die dienst (zie hierboven)."}`,
            `Je kunt vragen welke gegevens er over je testernummer zijn, ze laten verwijderen of je toestemming intrekken. Neem contact op met ${cfg.contact ?? "de testbegeleider ter plaatse"}.`,
          ],
        },
      ],
    },
    {
      lang: "en",
      title: "Privacy notice",
      sections: [
        {
          heading: "Who and why",
          paragraphs: [
            `This closed test of the PromptPlay prototype is organised by ${cfg.controller ?? "the organiser of this test (ask the test supervisor)"}. Its purpose is to test the prototype with a few invited adults. You must be 18 or older.`,
          ],
        },
        {
          heading: "What happens to what you type",
          paragraphs:
            cfg.provider === "local"
              ? [
                  "The text you type (your idea or your change request) and the generated game are processed by AI models running on this laptop (Meta's Llama 3.2 and Qwen 2.5, via Ollama), to build the game and to check it for safety.",
                  "Nothing is sent to an AI service outside this laptop. Built with Llama.",
                ]
              : [
                  "The text you type (your idea or your change request) and the generated game are sent to Google's Gemini API, to build the game and to check it for safety.",
                  enGoogle,
                ],
        },
        {
          heading: "What is stored",
          paragraphs: [
            "The app runs on the organiser's laptop. It stores only a pseudonymous tester number, usage counters, an estimate of the AI cost and aggregate outcomes (such as succeeded or blocked, and the waiting time). Your name and what you type are not stored. Your e-mail address only if you ask for access by e-mail (see “Access by e-mail”).",
            "Your games live only in this browser. The supervisor clears them after your session.",
            "You give feedback verbally or on a questionnaire to the supervisor, without your name.",
          ],
        },
        {
          heading: "Cookie",
          paragraphs: ["There is one functional cookie that remembers your access: your tester number and when you gave consent, valid for 14 days. There are no analytics or third-party cookies."],
        },
        {
          heading: "Retention and your rights",
          paragraphs: [
            `Data on the laptop is deleted automatically once it is older than 30 days. When the test period ends, the organiser deletes all data.${cfg.provider === "local" ? "" : " What the AI service receives is covered by that service's terms (see above)."}`,
            `You can ask which data exists for your tester number, have it deleted, or withdraw your consent. Contact ${cfg.contact ?? "the test supervisor on site"}.`,
          ],
        },
      ],
    },
  ];
}

/** Short consent wording for the access page, matching the configured provider. */
export function aiConsentText(cfg: PrivacyConfig = privacyConfig()): { en: string; nl: string } {
  if (!cfg.aiEnabled) return {
    en: "not processed by an AI service in this example-game test; AI generation and changes are disabled",
    nl: "in deze voorbeeldgametest niet door een AI-dienst wordt verwerkt; AI-generatie en wijzigingen staan uit",
  };
  if (cfg.provider === "local" && cfg.hosted && cfg.boost) return {
    en: "processed by AI models on the PromptPlay server or on a computer of the organiser, without sending it to an external AI service",
    nl: "door AI-modellen op de PromptPlay-server of op een computer van de organisator wordt verwerkt, zonder verzending naar een externe AI-dienst",
  };
  if (cfg.provider === "local" && cfg.hosted) return {
    en: "processed by AI models on the PromptPlay server, without sending it to an external AI service",
    nl: "door AI-modellen op de PromptPlay-server wordt verwerkt, zonder verzending naar een externe AI-dienst",
  };
  return cfg.provider === "local"
    ? { en: "processed by AI models running on this laptop (nothing is sent to an AI service)", nl: "door AI-modellen op deze laptop wordt verwerkt (er gaat niets naar een AI-dienst)" }
    : { en: "processed by an AI service (Google Gemini)", nl: "door een AI-dienst (Google Gemini) wordt verwerkt" };
}

/** Privacy wording for the hosted, examples-only test. AI consent is not requested. */
function examplesPrivacyNotices(cfg: PrivacyConfig): PrivacyNotice[] {
  const hostNl = cfg.hostingProvider
    ? `De app draait op een server bij ${cfg.hostingProvider}.`
    : "De app draait op de server van de organisator.";
  const hostEn = cfg.hostingProvider
    ? `The app runs on a server hosted by ${cfg.hostingProvider}.`
    : "The app runs on the organiser's server.";
  return [
    {
      lang: "nl", title: "Privacyverklaring",
      sections: [
        { heading: "Wie en waarom", paragraphs: [
          `Deze besloten voorbeeldgametest van PromptPlay wordt georganiseerd door ${cfg.controller ?? "de organisator van deze test (vraag het de testbegeleider)"}. Je moet 18 jaar of ouder zijn en een persoonlijke uitnodiging hebben.`,
        ] },
        { heading: "Voorbeeldgames zonder AI", paragraphs: [
          "Je speelt vier vooraf gemaakte voorbeeldgames. AI-generatie en AI-wijzigingen staan uit. Je invoer wordt niet naar een AI-dienst gestuurd. Typ geen persoonsgegevens of vertrouwelijke informatie in invoervelden.",
        ] },
        { heading: "Server en browser", paragraphs: [
          hostNl,
          "De app vraagt geen naam. Een e-mailadres alleen als je toegang via e-mail aanvraagt (zie “Toegang met e-mail”). Je toegang gebruikt een pseudoniem testernummer. De app slaat geen prompts of IP-adressen op. Het IP-adres wordt kort in het werkgeheugen gebruikt om mislukte aanmeldingen te beperken. De hostingprovider verwerkt technische verbindingsgegevens en kan eigen serverlogs bewaren. Vraag de organisator naar de afgesproken bewaartermijn voordat je test.",
          "Je games worden in de lokale opslag van je browser bewaard. Ze verdwijnen niet vanzelf bij uitloggen. Gebruik na de test de browserinstellingen om de websitegegevens te wissen.",
          "Geef feedback aan de organisator zonder je naam, contactgegevens of andere persoonsgegevens in je spelbeschrijving op te nemen. Reacties die je via Reddit of e-mail verstuurt, zijn daar gekoppeld aan je account en vallen ook onder de voorwaarden van die dienst.",
        ] },
        { heading: "Cookie", paragraphs: [
          "Er is één functionele cookie die je toegang onthoudt: je testernummer en het moment van je toestemming, 14 dagen geldig. Er zijn geen analytics of cookies van derden in de app.",
        ] },
        { heading: "Bewaartermijn en je rechten", paragraphs: [
          "De app kan geaggregeerde gebruiksgegevens bij je testernummer bewaren. De automatische opschoning daarvan loopt bij AI-verzoeken; AI staat in deze test uit. Daarom moet de organisator tijdens deze test de opschoning uitvoeren, zodat gegevens ouder dan 30 dagen worden verwijderd. Na de testperiode verwijdert de organisator de testgegevens. Deze termijn geldt niet automatisch voor logs of back-ups van de hostingprovider of berichten in een externe dienst.",
          `Je kunt vragen welke gegevens er over je testernummer zijn, ze laten verwijderen of je toestemming intrekken. Neem contact op met ${cfg.contact ?? "de testbegeleider"}.`,
        ] },
      ],
    },
    {
      lang: "en", title: "Privacy notice",
      sections: [
        { heading: "Who and why", paragraphs: [
          `This closed PromptPlay example-game test is organised by ${cfg.controller ?? "the organiser of this test (ask the test supervisor)"}. You must be 18 or older and have a personal invitation.`,
        ] },
        { heading: "Example games without AI", paragraphs: [
          "You play four pre-made example games. AI generation and AI changes are disabled. Your input is not sent to an AI service. Do not type personal or confidential information into input fields.",
        ] },
        { heading: "Server and browser", paragraphs: [
          hostEn,
          "The app does not ask for your name. An e-mail address only if you ask for access by e-mail (see “Access by e-mail”). Access uses a pseudonymous tester number. The app does not store prompts or IP addresses. An IP address is briefly held in memory to limit failed sign-ins. The hosting provider processes technical connection data and may keep its own server logs. Ask the organiser about the agreed retention period before testing.",
          "Your games are saved in your browser's local storage. Signing out does not remove them. Use your browser settings to clear this site's data after the test.",
          "Give feedback to the organiser without including your name, contact details or other personal information in your game description. Feedback sent through Reddit or email is associated with your account there and is also subject to that service's terms.",
        ] },
        { heading: "Cookie", paragraphs: [
          "There is one functional cookie that remembers your access: your tester number and when you gave consent, valid for 14 days. There are no analytics or third-party cookies in the app.",
        ] },
        { heading: "Retention and your rights", paragraphs: [
          "The app may store aggregate usage data under your tester number. Automatic cleanup runs on AI requests; AI is disabled in this test. The organiser must therefore run cleanup during this test to remove data older than 30 days. The organiser deletes test data after the test period. This period does not automatically apply to hosting-provider logs or backups, or messages held by an external service.",
          `You can ask which data exists for your tester number, have it deleted, or withdraw your consent. Contact ${cfg.contact ?? "the test supervisor"}.`,
        ] },
      ],
    },
  ];
}

function publicExamplesPrivacyNotices(cfg: PrivacyConfig): PrivacyNotice[] {
  return examplesPrivacyNotices(cfg).map(notice => {
    const nl=notice.lang==="nl";
    const sections=notice.sections.map(section => ({...section,paragraphs:[...section.paragraphs]}));
    sections[0]!.paragraphs=[nl ? "PromptPlay is openbaar beschikbaar. Voor het groepsspel met een optioneel proostmoment moet je 18 jaar of ouder zijn." : "PromptPlay is publicly available. You must be 18 or older for the group game with an optional toast."];
    sections[2]!.paragraphs=[sections[2]!.paragraphs[0]!, nl
      ? "De app vraagt geen account, naam of e-mailadres. Er worden geen spelideeën of IP-adressen in de app opgeslagen. De hostingprovider kan technische verbindingsgegevens bewaren."
      : "The app does not require an account, name or email. The app stores no game ideas or IP addresses. The hosting provider may retain technical connection data.",
      nl ? "Je games en ingevoerde namen worden in je browser bewaard. Wis de websitegegevens om ze te verwijderen." : "Games and names you enter are saved in your browser. Clear the site's browser data to remove them."];
    sections[3]!.paragraphs=[nl ? "Voor toegang is geen code of cookie nodig. De app gebruikt geen analytics of cookies van derden." : "No code or cookie is required for access. The app uses no analytics or third-party cookies."];
    sections[4]!.paragraphs=[nl ? "AI staat tijdelijk uit. De hostingprovider kan eigen logs en back-ups bewaren." : "AI is temporarily disabled. The hosting provider may retain its own logs and backups."];
    return {...notice,sections};
  });
}

/** Hosted AI wording reuses the accurate server, browser and cookie disclosures. */
function hostedAiPrivacyNotices(cfg: PrivacyConfig, nlGoogle: string, enGoogle: string): PrivacyNotice[] {
  return examplesPrivacyNotices(cfg).map(notice => {
    const nl = notice.lang === "nl";
    const llama = cfg.provider === "local" && cfg.localUsesLlama ? " Built with Llama." : "";
    const boostNl = cfg.provider === "local" && cfg.boost ? " Als de eigen computer van de organisator aanstaat, gebeurt dit daar, met lokale AI-modellen (Ministral van Mistral AI en de eigen controle van PromptPlay). Je invoer gaat dan via een beveiligde, rechtstreekse verbinding van de server naar die computer, wordt daar niet bewaard en gaat niet naar Mistral AI of een andere AI-dienst." : "";
    const boostEn = cfg.provider === "local" && cfg.boost ? " When the organiser's own computer is on, this happens there, with local AI models (Ministral by Mistral AI and PromptPlay's own check). Your input then travels over a secure, direct connection from the server to that computer, is not kept there and is not sent to Mistral AI or any other AI service." : "";
    const sections = notice.sections.map(section => ({...section, paragraphs:[...section.paragraphs]}));
    sections[0]!.paragraphs = [cfg.publicAccess
      ? (nl ? `PromptPlay is openbaar beschikbaar. ${cfg.controller ?? "De organisator"} beheert deze test. Voor het groepsspel met een optioneel proostmoment moet je 18 jaar of ouder zijn.` : `PromptPlay is publicly available. ${cfg.controller ?? "The organiser"} runs this test. You must be 18 or older for the group game with an optional toast.`)
      : (nl ? `Deze besloten AI-gametest van PromptPlay wordt georganiseerd door ${cfg.controller ?? "de organisator van deze test"}. Je moet 18 jaar of ouder zijn en een persoonlijke uitnodiging hebben.` : `This closed PromptPlay AI game test is organised by ${cfg.controller ?? "the organiser of this test"}. You must be 18 or older and have a personal invitation.`)];
    sections[1] = {
      heading: nl ? "AI en je invoer" : "AI and what you type",
      paragraphs: cfg.provider === "local" ? [nl
        ? "Je spelidee, wijzigingsverzoek en gemaakte game worden via Ollama verwerkt door AI-modellen op de PromptPlay-server. Daarmee wordt je spel gemaakt en op veiligheid gecontroleerd. Je invoer wordt niet naar een externe AI-dienst gestuurd." + llama + boostNl
        : "Your game idea, change request and generated game are processed through Ollama by AI models on the PromptPlay server, to build the game and check it for safety. Your input is not sent to an external AI service." + llama + boostEn]
        : [nl
          ? "Je spelidee, wijzigingsverzoek en gemaakte game worden naar de Gemini API van Google gestuurd om het spel te maken en op veiligheid te controleren."
          : "Your game idea, change request and generated game are sent to Google's Gemini API to build the game and check it for safety.", nl ? nlGoogle : enGoogle],
    };
    sections[4]!.paragraphs[0] = nl
      ? "De app bewaart geaggregeerde gebruiksgegevens bij je testernummer. Bij AI-verzoeken worden gegevens ouder dan 30 dagen opgeschoond. De organisator moet de opschoning ook uitvoeren als er geen AI-verzoeken zijn. Na de testperiode verwijdert de organisator de testgegevens. Deze termijn geldt niet automatisch voor logs of back-ups van de hostingprovider of berichten in een externe dienst."
      : "The app stores aggregate usage data under your tester number. AI requests trigger cleanup of records older than 30 days. The organiser must also run cleanup when there are no AI requests. The organiser deletes test data after the test period. This period does not automatically apply to hosting-provider logs or backups, or messages held by an external service.";
    // Closed hosted test: concrete retention instead of "ask the organiser", the legal basis, and where to complain.
    sections[2]!.paragraphs = sections[2]!.paragraphs.map((p) => p
      .replace("Vraag de organisator naar de afgesproken bewaartermijn voordat je test.", "De bewaartermijnen staan hieronder.")
      .replace("Ask the organiser about the agreed retention period before testing.", "Retention periods are listed below."));
    sections[4]!.paragraphs.push(nl
      ? "Grondslag: je toestemming, die je geeft bij het openen van PromptPlay. Je kunt die op elk moment intrekken; dat heeft geen gevolgen voor wat er daarvoor rechtmatig is verwerkt. Je kunt ook vragen om inzage, correctie of beperking van je gegevens."
      : "Legal basis: your consent, which you give when you open PromptPlay. You can withdraw it at any time; this does not affect processing before that. You can also ask for access to, correction of or restriction of your data.",
      nl
      ? "Ben je niet tevreden over hoe we met je gegevens omgaan, laat het ons dan eerst weten. Je kunt ook een klacht indienen bij de Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl)."
      : "If you are not happy with how we handle your data, please tell us first. You can also lodge a complaint with the Dutch Data Protection Authority (Autoriteit Persoonsgegevens, autoriteitpersoonsgegevens.nl).");
    if (cfg.publicAccess) {
      sections[2]!.paragraphs = [sections[2]!.paragraphs[0]!, nl
        ? "De app vraagt geen account, naam of e-mailadres. Voor de AI limieten gebruikt de server een afgeschermde sleutel op basis van je IP-adres. Het IP-adres zelf en je spelidee worden niet in de app bewaard. Bezoekers op hetzelfde netwerk kunnen één limiet delen. De hostingprovider kan technische verbindingsgegevens bewaren."
        : "The app does not require an account, name or email. For AI usage limits, the server uses a protected key derived from your IP address. The app does not store the IP address itself or your game idea. Visitors on the same network may share one limit. The hosting provider may retain technical connection data.",
        nl ? "Je gemaakte games en ingevoerde namen staan in de lokale opslag van je browser. Wis de websitegegevens in je browser als je ze wilt verwijderen." : "Games and names you enter are saved in your browser's local storage. Clear this site's browser data to remove them."];
      sections[3]!.paragraphs = [nl ? "Voor toegang is geen code of cookie nodig. De app gebruikt geen analytics of cookies van derden." : "No code or cookie is required for access. The app uses no analytics or third-party cookies."];
      sections[4]!.paragraphs = [nl
        ? "De afgeschermde bezoekerssleutel en gebruikstellers worden na 30 dagen opgeschoond bij AI verzoeken. De hostingprovider kan eigen logs en back-ups langer bewaren."
        : "The protected visitor key and usage counters are cleared after 30 days when AI requests occur. The hosting provider may retain its logs and backups longer.",
        nl ? `Voor vragen over je gegevens kun je contact opnemen met ${cfg.contact ?? "de organisator"}.` : `For questions about your data, contact ${cfg.contact ?? "the organiser"}.`];
    }
    return {...notice, sections};
  });
}
