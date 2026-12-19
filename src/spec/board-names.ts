/** Made-up names for the ranking per fan game (4 Dec 2026): fans never type a name, so nothing about them is on the list. */
export const NAME_ADJECTIVES = ["Snelle", "Dappere", "Vrolijke", "Slimme", "Stille", "Wilde", "Gouden", "Zilveren", "Felle", "Koele", "Gekke", "Vlotte", "Sterke", "Kleine", "Grote", "Blije"] as const;
export const NAME_ANIMALS = ["Vos", "Uil", "Panda", "Tijger", "Otter", "Haai", "Kat", "Wolf", "Valk", "Egel", "Dolfijn", "Leeuw", "Koala", "Pinguïn", "Draak", "Eekhoorn"] as const;

export function isBoardName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const m = /^(\S+) (\S+) ([1-9]\d)$/u.exec(name);
  return Boolean(m && (NAME_ADJECTIVES as readonly string[]).includes(m[1]!) && (NAME_ANIMALS as readonly string[]).includes(m[2]!));
}

export function randomBoardName(random: () => number = Math.random): string {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(random() * xs.length) % xs.length]!;
  return `${pick(NAME_ADJECTIVES)} ${pick(NAME_ANIMALS)} ${10 + Math.floor(random() * 90) % 90}`;
}

export interface BoardEntry { name: string; points: number; level: number; day: string }

