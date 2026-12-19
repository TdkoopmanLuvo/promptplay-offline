/**
 * Something to play for in a live room (13 Dec 2026): where you stand during the round, and your own record on
 * this device. The record stays in this browser only (localStorage), like saved games; nothing goes to a server.
 */

export function roomStandings(points: number[], me: number, ended = false): { place: number; text: string } | null {
  if (me < 0 || me >= points.length || points.length < 2) return null;
  const mine = points[me] ?? 0;
  const top = Math.max(...points);
  const place = 1 + points.filter((p) => p > mine).length;
  const others = points.filter((_, i) => i !== me);
  const bestOther = Math.max(...others);
  const coins = (n: number) => `${n} munt${n === 1 ? "" : "en"}`;
  if (ended) {
    if (mine === top && mine > bestOther) return { place: 1, text: `Je eindigde eerste, ${coins(mine - bestOther)} voor.` };
    if (mine === top) return { place: 1, text: "Je eindigde gelijk aan de kop." };
    return { place, text: `Je eindigde ${place}e, ${coins(top - mine)} achter de eerste plek.` };
  }
  if (mine === top && mine > bestOther) return { place: 1, text: `Je staat eerste, ${coins(mine - bestOther)} voor. Houd vol!` };
  if (mine === top) return { place: 1, text: top === 0 ? "Nog niemand heeft een munt. Pak de eerste!" : "Gelijk aan de kop! Pak de volgende munt." };
  return { place, text: `Je staat ${place}e. Nog ${coins(top - mine)} tot de eerste plek.` };
}

const BEST_KEY = "promptplay.roombest.v1";
const seen = new Map<string, { best: number; isNew: boolean }>();

/** Record the coins of one finished round (once per round) and return the device record for this game. */
export function recordBest(title: string, round: number, coins: number, storage: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage === "undefined" ? null : localStorage): { best: number; isNew: boolean } {
  const key = `${title}#${round}`;
  const done = seen.get(key);
  if (done) return done;
  let all: Record<string, number> = {};
  try { all = JSON.parse(storage?.getItem(BEST_KEY) ?? "{}") as Record<string, number>; } catch { all = {}; }
  const before = Number(all[title]) || 0;
  const isNew = coins > before && coins > 0;
  const best = Math.max(before, coins);
  if (isNew) { all[title] = best; try { storage?.setItem(BEST_KEY, JSON.stringify(all)); } catch { /* private mode */ } }
  const out = { best, isNew };
  seen.set(key, out);
  return out;
}
