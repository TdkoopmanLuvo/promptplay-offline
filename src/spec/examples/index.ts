import coinRush from "./coin-rush.json";
import floorFrenzy from "./floor-frenzy.json";
import slimeBlaster from "./slime-blaster.json";
import sweeperSurvival from "./sweeper-survival.json";

/** Hand-authored golden specs: demo games, test fixtures and (later) AI few-shot examples. */
export const EXAMPLE_SPECS: Record<string, unknown> = {
  "floor-frenzy": floorFrenzy,
  "coin-rush": coinRush,
  "sweeper-survival": sweeperSurvival,
  "slime-blaster": slimeBlaster,
};
