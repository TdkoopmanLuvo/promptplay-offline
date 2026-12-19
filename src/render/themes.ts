import type { Theme } from "@/spec/schema";

export interface Palette {
  background: string;
  tile: string;
  tileAlt: string;
  edge: string;
  warning: string;
  hazard: string;
  sweeper: string;
  coin: string;
  speed: string;
  shield: string;
  players: [string, string, string, string];
  /** How a coin looks: the default spinning coin, or a small cabin suitcase (branded games, e.g. Luvo Rental). */
  coinShape?: "coin" | "suitcase";
}

const PLAYERS: Palette["players"] = ["#3b82f6", "#f97316", "#22c55e", "#e11d48"];

export const PALETTES: Record<Theme, Palette> = {
  neon: { background: "#0b0b1a", tile: "#27235a", tileAlt: "#2f2a6b", edge: "#4c3fb3", warning: "#ff3df2", hazard: "#ff4d6d", sweeper: "#00f0ff", coin: "#ffd60a", speed: "#7cff6b", shield: "#7df9ff", players: PLAYERS },
  lava: { background: "#2a0a05", tile: "#5b4636", tileAlt: "#66503e", edge: "#8a6a50", warning: "#ffb703", hazard: "#ff3b1f", sweeper: "#ffd166", coin: "#ffe066", speed: "#90e0ef", shield: "#caf0f8", players: PLAYERS },
  ice: { background: "#06243a", tile: "#cfe8f7", tileAlt: "#bcdcf0", edge: "#8fbcd9", warning: "#ff5d8f", hazard: "#e63946", sweeper: "#1d3557", coin: "#f4a261", speed: "#2a9d8f", shield: "#4361ee", players: PLAYERS },
  forest: { background: "#0f1f12", tile: "#3a6b35", tileAlt: "#427a3c", edge: "#5c9a52", warning: "#f6bd60", hazard: "#d62828", sweeper: "#fefae0", coin: "#ffd000", speed: "#80ffdb", shield: "#a2d2ff", players: PLAYERS },
  candy: { background: "#2b1031", tile: "#ffc8dd", tileAlt: "#ffafcc", edge: "#cdb4db", warning: "#7b2cbf", hazard: "#ef233c", sweeper: "#3a0ca3", coin: "#ffbe0b", speed: "#06d6a0", shield: "#118ab2", players: PLAYERS },
};
