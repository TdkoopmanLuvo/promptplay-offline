import type { PlaytestSummary } from "@/pipeline/run";
import { t } from "@/i18n/lang";

/**
 * What the automated playtest found, in plain words. Every game PromptPlay makes or changes is played by bots
 * first (normal bots, and a beginner in the player's place); a game that is unfair is not made. Numbers only,
 * from the engine's own simulation: nothing here is written by a model.
 */
export function BotTest({ result }: { result: PlaytestSummary }) {
  const { rounds, medianSec, roundSec, earlyOutRate, beginnerRounds, beginnerMedianSec, beginnerSurvived, comparedWithPrevious } = result;
  const s = (n: number) => `${Math.round(n)} s`;
  const early = Math.round(earlyOutRate * 100);
  return (
    <div className="notes" data-testid="bot-test">
      <h2>{t("Getest door bots", "Tested by bots")}</h2>
      <ul>
        <li>
          {t(`${rounds} rondes gespeeld door computerspelers: een ronde duurde gemiddeld ${s(medianSec)} van de ${s(roundSec)}.`,
             `${rounds} rounds played by computer players: a round lasted ${s(medianSec)} of the ${s(roundSec)} on average.`)}
        </li>
        <li>
          {early === 0
            ? t("Niemand lag in de eerste 5 seconden al uit het spel.", "Nobody was out within the first 5 seconds.")
            : t(`${early}% van de spelers lag in de eerste 5 seconden uit het spel.`, `${early}% of the players were out within the first 5 seconds.`)}
        </li>
        {beginnerRounds > 0 && (
          <li>
            {beginnerSurvived === beginnerRounds
              ? t(`Een beginner op jouw plek hield het in alle ${beginnerRounds} rondes vol tot het eind.`, `A beginner in your place lasted to the end in all ${beginnerRounds} rounds.`)
              : t(`Een beginner op jouw plek hield het gemiddeld ${s(beginnerMedianSec)} vol (${beginnerSurvived} van de ${beginnerRounds} rondes tot het eind).`,
                  `A beginner in your place lasted ${s(beginnerMedianSec)} on average (to the end in ${beginnerSurvived} of ${beginnerRounds} rounds).`)}
          </li>
        )}
      </ul>
      <p className="muted small">
        {comparedWithPrevious
          ? t("Deze game zat al dicht bij de grens van eerlijk; de wijziging maakte hem niet minder eerlijk dan de vorige versie.",
              "This game was already close to the fairness limit; the change did not make it less fair than the previous version.")
          : t("Een game die te snel afloopt of beginners meteen uitschakelt, maakt PromptPlay niet.",
              "PromptPlay does not make a game that ends too quickly or knocks beginners out at once.")}
      </p>
    </div>
  );
}
