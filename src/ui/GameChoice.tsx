import type { ExistingGame } from "./game-choice";
import { t } from "@/i18n/lang";

export function GameChoice({ choices, onOriginal, mode = "create" }: {
  choices: readonly ExistingGame[];
  onOriginal: (prompt: string) => void;
  mode?: "create" | "modify";
}) {
  return (
    <section className="game-choice" aria-labelledby={`game-choice-title-${mode}`}>
      <h2 id={`game-choice-title-${mode}`}>{t("Bestaande game genoemd", "Existing game mentioned")}</h2>
      <p>{t("Je noemt een bestaande game of een bestaand platform. Kies de officiële website, of beschrijf een eigen idee voor PromptPlay.", "Your request mentions an existing game or platform. Choose the official website, or describe an original idea for PromptPlay.")}</p>
      <div className="game-choice-options">
        {choices.map(choice => (
          <article key={choice.id}>
            <h3>{choice.title}</h3>
            <p>{t(`Open de officiële website van ${choice.publisher} in een nieuw tabblad. PromptPlay draait of verkoopt deze game of dit platform niet.`, `Open the official ${choice.publisher} website in a new tab. PromptPlay does not run or sell this game or platform.`)}</p>
            <a href={choice.officialUrl} target="_blank" rel="noopener noreferrer">{t(`Bekijk ${choice.title} bij ${choice.publisher}`, `View ${choice.title} at ${choice.publisher}`)}</a>
          </article>
        ))}
        <article>
          <h3>{t("Een eigen PromptPlay-game", "An original PromptPlay game")}</h3>
          <p>{t("Beschrijf je eigen regels. PromptPlay maakt kleine 2D-arenagames, zonder de personages, tekeningen of werelden van de originele game. Rijden, bouwen en online multiplayer kunnen nog niet.", "Describe your own rules. PromptPlay makes small 2D arena games, without the original game's characters, artwork or worlds. Driving, building and online multiplayer are not possible yet.")}</p>
          {mode === "create" ? (
            <>
              <p>{t("Dit vervangt je verzoek door een nieuw idee met munten en ontwijken. Lees en pas het aan voordat je het maakt.", "This replaces your request with a new idea with coins and dodging. Read and edit it before you make it.")}</p>
              <button type="button" onClick={() => onOriginal(choices[0]!.originalPrompt)}>{t("Gebruik een eigen arena-idee", "Use an original arena idea")}</button>
            </>
          ) : (
            <>
              <p>{t("Je game blijft zoals hij is. Schrijf de regel die je wilt veranderen; alleen het wijzigingsveld wordt leeggemaakt.", "Your game stays as it is. Write the rule you want to change; only the change box is cleared.")}</p>
              <button type="button" onClick={() => onOriginal("")}>{t("Beschrijf een eigen wijziging", "Describe an original change")}</button>
            </>
          )}
        </article>
      </div>
    </section>
  );
}
