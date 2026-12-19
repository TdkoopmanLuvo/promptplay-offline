import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanContact, REQUESTS_PER_LABEL_PER_WEEK, ScoutStore } from "@/server/fan/scout";
import type { FanMeta, FanStore } from "@/server/fan/store";

const AT = Date.UTC(2026, 11, 6, 12);
const game = (g: Partial<FanMeta>): FanMeta => ({ id: "x", owner: "a", created: AT - 30 * 864e5, title: "Song", artist: "Jay", files: { normal: { bytes: 1 } }, plays: 0, clicks: {}, returning: 0, ...g } as FanMeta);
const GOLD = { plays: 600, returning: 60, clicks: { spotify: 30 }, weeks: { "2026-W49": 100, "2026-W48": 50, "2026-W47": 50, "2026-W46": 25 } };

function setup(games: FanMeta[]) {
  const fans = { all: () => games, read: (id: string) => games.find((m) => m.id === id) ?? null, speellijst: () => ({ week: "", entries: [] }) } as unknown as FanStore;
  return new ScoutStore(join(mkdtempSync(join(tmpdir(), "scout-")), "scout.json"), () => fans, () => AT);
}

describe("scout-omgeving", () => {
  it("lets a maker be visible only from Gold and only at 18+", () => {
    const s = setup([game({ id: "g1", owner: "gold", ...GOLD }), game({ id: "g2", owner: "new", plays: 20 })]);
    expect(s.setProfile("new", { visible: true, adult: true })).toBe("not_eligible");
    expect(s.setProfile("gold", { visible: true })).toBe("adult");
    expect(s.setProfile("gold", { visible: true, adult: true, genre: "pop", region: "Utrecht", about: "Zangeres" })).toMatchObject({ visible: true, genre: "pop" });
    // hiding is always allowed
    expect(s.setProfile("new", { visible: false })).toMatchObject({ visible: false });
  });

  it("shows labels only visible makers, with fair numbers and growth, never the owner code", () => {
    const s = setup([game({ id: "g1", owner: "gold", ...GOLD }), game({ id: "g3", owner: "hidden", ...GOLD })]);
    s.setProfile("gold", { visible: true, adult: true, genre: "pop" });
    const list = s.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: "g1", name: "Jay", level: "goud", plays: 600, returning: 60, followClicks: 30, recent: 150, before: 75, growth: 100 });
    expect(JSON.stringify(list)).not.toContain("gold\"");
  });

  it("lets a label ask once per maker, within a weekly limit, and only the maker sees it", () => {
    const games = Array.from({ length: REQUESTS_PER_LABEL_PER_WEEK + 1 }, (_, i) => game({ id: `g${i}`, owner: `m${i}`, ...GOLD }));
    const s = setup(games);
    games.forEach((g) => s.setProfile(g.owner, { visible: true, adult: true }));
    const msg = { labelName: "Nieuw Label", contact: "a&r@nieuwlabel.nl", message: "Wij willen graag kennismaken." };
    expect(s.request("lbl", "g0", msg)).toBe("not_label");
    s.setLabel("lbl", "Nieuw Label");
    expect(s.request("lbl", "g0", { ...msg, contact: "geen" })).toBe("invalid");
    expect(s.request("lbl", "g0", msg)).toMatchObject({ status: "new" });
    expect(s.request("lbl", "g0", msg)).toBe("duplicate");
    for (let i = 1; i < REQUESTS_PER_LABEL_PER_WEEK; i++) expect(typeof s.request("lbl", `g${i}`, msg)).toBe("object");
    expect(s.request("lbl", `g${REQUESTS_PER_LABEL_PER_WEEK}`, msg)).toBe("limit");
    const mine = s.requestsFor("m0");
    expect(mine).toHaveLength(1);
    expect(mine[0]).not.toHaveProperty("label");
    expect(mine[0]).not.toHaveProperty("maker");
    expect(s.requestsFor("m1")[0]!.message).toBe(msg.message);
    expect(s.setStatus("m1", mine[0]!.id, "interested")).toBe("not_found");
    expect(s.setStatus("m0", mine[0]!.id, "interested")).toMatchObject({ status: "interested" });
  });

  it("accepts an e-mail address or a https link as contact", () => {
    expect(cleanContact("a&r@label.nl")).toBe("a&r@label.nl");
    expect(cleanContact("https://label.nl/contact")).toBe("https://label.nl/contact");
    expect(cleanContact("http://label.nl")).toBeNull();
    expect(cleanContact("javascript:alert(1)")).toBeNull();
    expect(cleanContact("")).toBeNull();
  });

  it("marks and unmarks labels by code id", () => {
    const s = setup([]);
    expect(s.setLabel("p-1234abcd", "Nieuw Label")).toMatchObject({ name: "Nieuw Label" });
    expect(s.isLabel("p-1234abcd")).toBe(true);
    expect(s.setLabel("bad id!", "x")).toBe("invalid");
    expect(s.setLabel("p-1234abcd", null)).toBeNull();
    expect(s.isLabel("p-1234abcd")).toBe(false);
  });
});
