import { describe, expect, it } from "vitest";
import { scanText } from "@/safety";
import { START_EXAMPLES } from "@/ui/start-examples";

/**
 * A sentence that starts with a word that is also a TLD ("De", "In", "It", "To", "Me" …) right after a full
 * stop is not a link (fix 30 Nov 2026). Real links, written in any of the ways the scanner knew, still are.
 */
const urls = (s: string) => scanText("prompt", s).filter((f) => f.kind === "url");

describe("ordinary Dutch (and English) sentences are accepted", () => {
  it.each([
    "De vloer verandert in ijs. De spelers glijden door",
    "Munten verschijnen op het ijs. De spelers zijn schaatsers die optrekken en doorglijden.",
    "Je bent af. In de volgende ronde begin je opnieuw.",
    "Pak de munten. Me lukt het niet. Es gaat snel.",
    "Wezens jagen op je. De vloer verdwijnt langzaam.",
    "Het spel duurt 60 seconden. AI kiest de regels.",
    "Run fast. It is a race. To win, grab coins. Be quick. Us against the bots.",
    "De vloer verandert in ijs. De 3 bots glijden door",
  ])("%s", (s) => expect(scanText("prompt", s)).toEqual([]));

  it("every start example passes, including a tester's skating idea with its full stops", () => {
    for (const e of START_EXAMPLES) {
      expect(scanText("prompt", e.prompt), e.id).toEqual([]);
      for (const t of e.then) expect(scanText("prompt", t), t).toEqual([]);
    }
    expect(START_EXAMPLES.find((e) => e.id === "schaatsen")!.prompt).toMatch(/ijs\. De spelers/u);
  });
});

describe("real links are still blocked", () => {
  it.each([
    "kijk op mijnsite.de",
    "kijk op mijnsite .de",
    "kijk op mijnsite. de",
    "mijnsite. de/spel",
    "ga naar spel. de?",
    "mijnsite. nl voor meer",
    "discord. gg",
    "example . com",
    "speel op coolgame. io nu",
    "mijnsite.de met levels",
    "mijnsite dot de",
    "mijnsite (dot) de",
    "mijnsite[.]de",
    "www.mijnsite.de",
    "https://mijnsite.de/spel",
    "coolgame.in levels",
    "coolgame.ai",
    "ｍｉｊｎｓｉｔｅ．ｄｅ",
  ])("%s", (s) => expect(urls(s).length, s).toBe(1));

  it("the other checks are untouched: email, phone and handles in Dutch sentences", () => {
    expect(scanText("p", "De vloer is ijs. Mail me op kid@voorbeeld.nl").map((f) => f.kind)).toContain("email");
    expect(scanText("p", "De vloer is ijs. Bel 06 1234 5678").map((f) => f.kind)).toContain("phone");
    expect(scanText("p", "De vloer is ijs. Volg @coolkid99").map((f) => f.kind)).toContain("social_handle");
  });
});
