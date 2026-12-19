import { describe, expect, it } from "vitest";
import { scanText } from "@/safety/text/scanners";
import {
  buildEpisode, episodesAvailable, heroNameProblem, HERO_KINDS, newSeries, nextEpisodeAt, parseSeries, POWERS, SIDEKICKS, WORLDS, type Hero,
} from "@/story/story";

const WEEK = 7 * 86_400_000;
const hero: Hero = { name: "Pip", kind: "kat", power: "vliegen", sidekick: "een pratende uil", world: "ruimte" };

describe("wekelijkse verhalen", () => {
  it("builds the same episode on every device", () => {
    expect(buildEpisode(hero, 3, ["a", "b"])).toEqual(buildEpisode({ ...hero }, 3, ["a", "b"]));
  });

  it("every hero combination gives complete, clean episodes with no leftover placeholders", () => {
    for (const kind of HERO_KINDS) for (const power of POWERS) for (const sidekick of SIDEKICKS) for (const world of WORLDS) {
      const h: Hero = { name: "Mo", kind, power, sidekick, world };
      for (const n of [1, 2, 5]) for (const prev of ["a", "b"] as const) {
        const e = buildEpisode(h, n, [prev, prev, prev, prev]);
        const texts = [e.title, e.choice.question, e.choice.a, e.choice.b, e.songIdea, ...e.pages.map((p) => p.text)];
        expect(e.pages).toHaveLength(6);
        for (const text of texts) {
          expect(text).not.toMatch(/[{}]|undefined|null/u);
          expect(scanText("story", text)).toEqual([]);
        }
      }
    }
  });

  it("the choice made shapes the next episode", () => {
    const a = buildEpisode(hero, 2, ["a"]);
    const b = buildEpisode(hero, 2, ["b"]);
    expect(a.pages[0]!.text).not.toEqual(b.pages[0]!.text);
  });

  it("hero names are short plain names: no links, numbers or contact details", () => {
    expect(heroNameProblem("Pip")).toBeNull();
    expect(heroNameProblem("Anne-Fleur")).toBeNull();
    expect(heroNameProblem("")).not.toBeNull();
    expect(heroNameProblem("Pip123")).not.toBeNull();
    expect(heroNameProblem("pip.nl")).not.toBeNull();
    expect(heroNameProblem("a@b")).not.toBeNull();
    expect(heroNameProblem("x".repeat(21))).not.toBeNull();
    expect(heroNameProblem("Pi​p")).not.toBeNull();
  });

  it("one episode at the start, then one per week, never ahead of the choices made", () => {
    const s = newSeries(hero, 0);
    expect(episodesAvailable(s, 0)).toBe(1);
    expect(episodesAvailable(s, 3 * WEEK)).toBe(1);
    const chose = { ...s, choices: ["a" as const] };
    expect(episodesAvailable(chose, WEEK - 1)).toBe(1);
    expect(episodesAvailable(chose, WEEK)).toBe(2);
    expect(nextEpisodeAt(chose)).toBe(2 * WEEK);
  });

  it("stored data from the browser is checked, never trusted", () => {
    const s = newSeries(hero, 5);
    expect(parseSeries(JSON.stringify(s))).toEqual(s);
    expect(parseSeries("{")).toBeNull();
    expect(parseSeries(JSON.stringify({ ...s, hero: { ...hero, name: "www.example.com" } }))).toBeNull();
    expect(parseSeries(JSON.stringify({ ...s, hero: { ...hero, world: "hel" } }))).toBeNull();
  });
});
