import { describe, expect, it } from "vitest";
import { gameChoiceFor, gameReferencesFor, GTA_CHOICE, EXISTING_GAMES } from "@/ui/game-choice";

describe("official existing-game destinations", () => {
  it.each(["GTA 5","gta5","GTA V","Grand Theft Auto V","I want to play GTA 5","Can I play GTA V?","Ik wil GTA 5 spelen","Mag ik Grand Theft Auto 5 spelen?","  GTA ５  ","Play GTA 5!","Maak een spel zoals GTA 5","Make a GTA 5 clone","GTA 5 with online multiplayer"])("recognises GTA references without generating a substitute: %s", text => {
    expect(gameChoiceFor(text)).toBe(GTA_CHOICE);
  });
  it.each([
    ["Maak een spel zoals Minecraft","minecraft"],["Fortnite met munten","fortnite"],
    ["I want Roblox","roblox"],["Mario Kart 8 Deluxe","mario-kart-8"],["maak mario kart deluxe","mario-kart-8"],
  ])("recognises a curated title in %s", (text,id) => expect(gameChoiceFor(text)?.id).toBe(id));
  it.each(["GTA 50","GTA VI","not GTA 5","Don't play GTA 5","geen Minecraft","een arena, niet zoals Fortnite","Collect coins for 60 seconds","Minecraftish","Robloxy","a kart race","een blokkenwereld","Unknown Game 123"])("does not claim detection from exclusions, partial words or generic mechanics: %s", text => expect(gameChoiceFor(text)).toBeNull());
  it("offers every mentioned curated destination once", () => {
    expect(gameReferencesFor("GTA 5, Minecraft and GTA V").map(x=>x.id)).toEqual(["gta-v","minecraft"]);
  });
  it("never uses user-supplied destinations, scripts or affiliate codes", () => {
    expect(gameChoiceFor("Minecraft https://evil.example/?affiliate=private")?.officialUrl).toBe("https://www.minecraft.net/");
    expect(gameChoiceFor("Fortnite <script>alert(1)</script>")?.officialUrl).toBe("https://www.fortnite.com/");
    for(const game of EXISTING_GAMES) {
      const url=new URL(game.officialUrl);expect(url.protocol).toBe("https:");expect(url.search).toBe("");expect(url.hash).toBe("");
      expect(gameReferencesFor(game.originalPrompt)).toEqual([]);
    }
    expect(new Set(EXISTING_GAMES.map(x=>x.id)).size).toBe(EXISTING_GAMES.length);
  });
  it("still recognises a positive title after excluding another", () => {
    expect(gameReferencesFor("not GTA 5, make Fortnite").map(x=>x.id)).toEqual(["fortnite"]);
  });
});
