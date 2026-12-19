import Link from "next/link";
import { START_EXAMPLES, exampleHref, type StartExample } from "./start-examples";
import { WAITS } from "./error-help";

const KIND_LABEL: Record<StartExample["kind"], string> = { game: "Game", soundtrack: "Game + muziek", song: "Muziek", dj: "AI-DJ" };

function ExampleCard({ e }: { e: StartExample }) {
  return (
    <li className="start-example" data-example={e.id}>
      <Link className="quick-btn" href={exampleHref(e)} prefetch={false} data-testid={`start-${e.id}`}>
        <strong>{KIND_LABEL[e.kind]} · {e.label}</strong>
        <span>{e.expect}</span>
      </Link>
      <p className="muted small">Daarna bijvoorbeeld: {e.then.map((t, i) => <span key={t}>{i > 0 && " · "}“{t}”</span>)}</p>
    </li>
  );
}

/** Start guide for new makers: pick an idea, make it, play or listen, then change it. */
export function StartGuide({ limits }: { limits: { perWindow: number; perDay: number } }) {
  const games = START_EXAMPLES.filter((e) => e.kind === "game");
  const music = START_EXAMPLES.filter((e) => e.kind !== "game");
  return (
    <main className="page start-guide" data-testid="start-guide">
      <p className="eyebrow"><Link href="/" prefetch={false}>PromptPlay games</Link> · <Link href="/music" prefetch={false}>Muziek maken</Link></p>
      <h1>Startgids</h1>
      <p className="lede">In een paar minuten je eerste game of nummer. Kies een voorbeeld: het wordt met één tik ingevuld, jij drukt zelf op maken.</p>

      <section aria-labelledby="steps">
        <h2 id="steps">Zo werkt het</h2>
        <ol className="start-steps">
          <li><b>Kies een idee.</b> Tik op een voorbeeld hieronder, of typ zelf in één of twee zinnen wat je doet en hoe je wint.</li>
          <li><b>Maak het.</b> Druk op <i>Maak game</i> of <i>Maak een nummer</i>. {WAITS.game} {WAITS.song} Laat de pagina open; je ziet de stappen meelopen.</li>
          <li><b>Speel of luister.</b> Games speel je met de pijltjes of WASD, op een telefoon met de knoppen onder het spel. Muziek speelt meteen in je browser.</li>
          <li><b>Pas het aan.</b> Typ één verandering tegelijk, bijvoorbeeld “Laat de munten bewegen” of “meer bas in het refrein”. {WAITS.change} Met Terug ga je een versie terug.</li>
        </ol>
      </section>

      <section aria-labelledby="ex-games">
        <h2 id="ex-games">Games die werken</h2>
        <ul className="start-examples">{games.map((e) => <ExampleCard key={e.id} e={e} />)}</ul>
        <p className="muted small">Zonder wachten? Op de <Link href="/" prefetch={false}>startpagina</Link> staan ook kant-en-klare games die direct speelbaar zijn.</p>
      </section>

      <section aria-labelledby="ex-music">
        <h2 id="ex-music">Muziek die werkt</h2>
        <ul className="start-examples">{music.map((e) => <ExampleCard key={e.id} e={e} />)}</ul>
      </section>

      <section aria-labelledby="can">
        <h2 id="can">Wat PromptPlay wel en nog niet kan</h2>
        <div className="start-can">
          <div>
            <h3>Wel</h3>
            <ul>
              <li>Kleine 2D-games van bovenaf gezien, voor 1 tot 4 spelers (jij, vrienden op hetzelfde toestel of computerspelers).</li>
              <li>Munten (ook rode van 5 punten en munten die bewegen), snelheid en schild, vijanden, vallende blokken, een vloer die verschuift of verdwijnt, thema’s als ijs, lava, neon, bos en snoep.</li>
              <li>Schaatsen met vaart en zwak ijs dat scheurt.</li>
              <li>Instrumentale muziek in 13 stijlen, soundtracks bij je game, AI-DJ-mixen van PromptPlay-nummers of je eigen bestand, en een muziekvideo.</li>
            </ul>
          </div>
          <div>
            <h3>Nog niet</h3>
            <ul>
              <li>Games van opzij gezien: platforms, springen op richels, zwaartekracht. Ook geen 3D, vliegen, bouwen of meerdere levels na elkaar.</li>
              <li>Chat, praten of online met vreemden; eigen tekeningen of foto’s als figuur.</li>
              <li>Meer dan 4 spelers, groter worden of elkaar wegduwen, water dat vertraagt.</li>
              <li>Zang, songteksten, echte instrumenten of bestaande nummers nadoen. De muziek is gecomponeerd met vaste regels en synthesizers, niet door AI als geluid gegenereerd.</li>
            </ul>
            <p className="muted small">Vraag je iets wat nog niet kan, dan zegt PromptPlay dat, maakt niets en stelt waar mogelijk iets voor dat wel werkt. Dat is geen mislukte game. Spelvormen die PromptPlay niet heeft (platforms, zwaartekracht, chat, 3D, levels, bouwen, vliegen, eigen tekeningen) worden al in je browser herkend: die tellen niet mee voor je limiet.</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="who">
        <h2 id="who">Wie doet wat?</h2>
        <ul>
          <li><b>De lokale AI</b> (een klein open taalmodel op onze eigen server) leest je beschrijving en kiest uit vaste lijsten: bij een game de onderdelen (doel, gevaren, vijanden, thema, titel), bij muziek het plan (stijl, sfeer, energie, tempo, opbouw). Bij een aanpassing die de vaste regels niet herkennen, kiest de AI één wijziging uit een lijst.</li>
          <li><b>Vaste regels</b> bouwen daarna de game en testen hem automatisch, en schrijven bij muziek de noten: opbouw, akkoorden, baslijn, drums en melodie. Veel aanpassingen (“meer bas”, “laat de munten bewegen”) gaan meteen met vaste regels, zonder AI.</li>
          <li><b>Synthesizers in je browser</b> maken het geluid. De muziek is dus niet volledig door AI gegenereerd: de AI kiest het plan, de componist en synthesizers maken het nummer. Echte instrumenten, zang en AI-geluid zitten er niet in.</li>
        </ul>
      </section>

      <section aria-labelledby="wait">
        <h2 id="wait">Wachten, limieten en meldingen</h2>
        <ul>
          <li>De AI draait op onze eigen server. Is het druk, dan wacht je verzoek even op zijn beurt; je ziet dat in beeld.</li>
          <li>Je kunt {limits.perWindow} games of game-aanpassingen per 10 minuten laten maken, en {limits.perDay} per dag. Voorbeeldgames, spelen, muziek maken en muziekaanpassingen tellen daar niet voor mee.</li>
          <li>Gaat iets mis, dan blijft je game of nummer zoals het was. De melding zegt wat er gebeurde en wat je kunt doen: opnieuw proberen, even wachten, of een eenvoudiger idee.</li>
          <li>Typ geen namen, adressen of contactgegevens. De server bewaart je ideeën niet; je games en nummers bewaart je eigen browser.</li>
        </ul>
      </section>
    </main>
  );
}
