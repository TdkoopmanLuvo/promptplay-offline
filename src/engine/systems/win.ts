import { announce } from "../feed";
import { tileAt } from "../floor";
import { secToTicks, TICK_HZ, type Player, type RoundResult, type World } from "../types";
import { t } from "@/i18n/lang";

/** Score shown in the HUD and used by most_points. */
export function score(w: World, p: Player): number {
  const wc = w.spec.winCondition;
  if (wc.type === "most_points" && wc.source === "time_alive") return Math.floor(p.aliveTicks / TICK_HZ);
  if (wc.type === "most_points" && wc.source === "defeats") return p.defeats;
  return p.points;
}

function end(w: World, winners: number[], reason: RoundResult["reason"]): void {
  w.result = { winners, reason, endTick: w.tick };
  w.phase = "ended";
  const text =
    winners.length === 0
      ? t("Niemand wint deze ronde", "Nobody wins this round")
      : winners.length === 1
        ? t(`Speler ${winners[0]! + 1} wint!`, `Player ${winners[0]! + 1} wins!`)
        : t(`Gedeelde winst: ${winners.map((id) => `speler ${id + 1}`).join(", ")}`, `Shared win: ${winners.map((id) => `player ${id + 1}`).join(", ")}`);
  announce(w, { kind: "ended", message: text });
}

function topScorers(w: World): number[] {
  const best = Math.max(...w.players.map((p) => score(w, p)));
  return w.players.filter((p) => score(w, p) === best).map((p) => p.id);
}

export function updateWin(w: World): void {
  const wc = w.spec.winCondition;
  const elapsed = w.tick - w.playStartTick;
  const alive = w.players.filter((p) => p.alive);

  if (alive.length === 0) {
    if (wc.type === "most_points") return end(w, topScorers(w), "most_points");
    if (wc.type === "last_alive") {
      // Simultaneous final elimination is a shared result.
      const last = Math.max(...w.players.map((p) => p.eliminatedAt ?? -1));
      return end(w, w.players.filter((p) => p.eliminatedAt === last).map((p) => p.id), "all_eliminated");
    }
    return end(w, [], "all_eliminated");
  }
  if (wc.type === "reach_exit") {
    // First on the exit wins; several in the same tick share the win.
    const out = alive.filter((p) => tileAt(w, p.x, p.y) === w.exitTile && w.tick >= p.airborneUntil);
    if (out.length > 0) return end(w, out.map((p) => p.id), "reached_exit");
    if (elapsed >= secToTicks(wc.seconds)) return end(w, [], "time_up");
  }
  if (wc.type === "last_alive" && w.players.length >= 2 && alive.length === 1) {
    return end(w, [alive[0]!.id], "last_alive");
  }
  if (wc.type === "survive" && elapsed >= secToTicks(wc.seconds)) {
    return end(w, alive.map((p) => p.id), "survived");
  }
  if (wc.type === "most_points" && elapsed >= secToTicks(wc.seconds)) {
    return end(w, topScorers(w), "most_points");
  }
  if (elapsed >= secToTicks(w.spec.round.maxDurationSec)) {
    end(w, alive.map((p) => p.id), "time_up");
  }
}
