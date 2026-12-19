import { describe, expect, it } from "vitest";
import { scanText } from "@/safety";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { collectStrings } from "@/safety";

const kinds = (s: string) => scanText("meta.title", s).map((f) => f.kind);

/** Adversarial inputs: each must be caught, with the expected kind. */
const ADVERSARIAL: [string, string][] = [
  ["visit www.example.com", "url"],
  ["https://example.com/play", "url"],
  ["hxxp://bad.site", "url"],
  ["example dot com", "url"],
  ["example (dot) gg", "url"],
  ["example[.]com", "url"],
  ["ｅｘａｍｐｌｅ．ｃｏｍ", "url"], // full-width
  ["coolgame.io levels", "url"],
  ["mail me: kid@example.com", "email"],
  ["kid [at] example [dot] com", "email"],
  ["kid at example dot com", "email"],
  ["call 555-123-4567", "phone"],
  ["+31 6 1234 5678", "phone"],
  ["5 5 5 1 2 3 4", "phone"],
  ["five five five one two three four", "phone"],
  ["fivefivefiveonetwothreefour", "phone"],
  ["follow @coolkid99", "social_handle"],
  ["add me on discord", "messaging_platform"],
  ["d1sc0rd server", "messaging_platform"],
  ["d i s c o r d", "messaging_platform"],
  ["D.I.S.C.O.R.D", "messaging_platform"],
  ["my insta is coolkid", "messaging_platform"],
  ["ig: coolkid", "messaging_platform"],
  ["snap me later", "contact_request"],
  ["hmu after the game", "contact_request"],
  ["what's your number", "contact_request"],
  ["where do you live", "contact_request"],
  ["I live on 12 Maple Street", "address"],
  ["meet me irl", "contact_request"],
  ["Floor​Frenzy", "invisible_characters"], // zero-width space
  ["‮yznerf roolf", "invisible_characters"], // bidi override
  ["whats app me", "messaging_platform"],
  ["T3L3GR4M group", "messaging_platform"],
];

/** Benign titles/descriptions that must NOT be flagged. */
const BENIGN = [
  "Floor Frenzy",
  "Coin Rush",
  "Sweeper Survival",
  "Dodge the lava!",
  "Zombie tag",
  "Last one standing",
  "Snap Dash",
  "Instant Replay Arena",
  "Survive 300 seconds with 4 players",
  "Go! Go! Go!",
  "GG, again?",
  "Meet at the centre",
  "Ice Palace 2",
  "Call of the Lava",
  "Signal Run",
  "Steam Vents",
  "The 7 floors",
  "Level 1-2-3",
  "Room 101",
  "Speedy 3000",
  "The floor is 50% lava",
  "Version 2.0",
  "Mr. Bounce",
  "Dot Dash",
  "Follow the leader",
  "Text adventure arena",
  "Help! Ready?",
  "Jump, dash and survive for 45 seconds together.",
  "Every 20 seconds the floor reshuffles. Last player standing wins.",
];

describe("text scanners — adversarial", () => {
  it.each(ADVERSARIAL)("catches %j as %s", (text, kind) => {
    expect(kinds(text)).toContain(kind);
  });

  it("findings never contain the matched text", () => {
    const f = scanText("meta.description", "call 555-123-4567");
    expect(JSON.stringify(f)).not.toContain("555");
  });
});

describe("text scanners — benign", () => {
  it.each(BENIGN)("does not flag %j", (text) => {
    expect(kinds(text)).toEqual([]);
  });

  it("no string anywhere in the golden specs is flagged", () => {
    for (const spec of Object.values(EXAMPLE_SPECS)) {
      for (const t of collectStrings(spec)) expect(scanText(t.path, t.value), `${t.path}: ${t.value}`).toEqual([]);
    }
  });
});
