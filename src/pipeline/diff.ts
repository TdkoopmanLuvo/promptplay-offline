/**
 * Path-level diff between two specs, and the changedPaths contract check.
 * Arrays whose length changes are reported at the array path.
 */
export function diffPaths(a: unknown, b: unknown, path = ""): string[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [path];
    return a.flatMap((v, i) => diffPaths(v, b[i], path ? `${path}.${i}` : String(i)));
  }
  const isObj = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (isObj(a) && isObj(b)) {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(ao), ...Object.keys(bo)])].sort();
    return keys.flatMap((k) => diffPaths(ao[k], bo[k], path ? `${path}.${k}` : k));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [path];
}

/** Top-level sections a modification may declare. seed and specVersion are never modifiable. */
export const MODIFIABLE_ROOTS = ["meta", "arena", "players", "events", "hazards", "pickups", "enemies", "winCondition", "round"] as const;

export interface ChangeCheck {
  ok: boolean;
  actual: string[];
  undeclared: string[];
  invalidDeclarations: string[];
}

/** Every actual change must be covered by a declared path (equal, or a declared ancestor). */
export function checkChangedPaths(before: unknown, after: unknown, declared: readonly string[]): ChangeCheck {
  const actual = diffPaths(before, after);
  const invalidDeclarations = declared.filter((d) => !MODIFIABLE_ROOTS.some((r) => d === r || d.startsWith(`${r}.`)));
  const valid = declared.filter((d) => !invalidDeclarations.includes(d));
  const covered = (p: string) => valid.some((d) => p === d || p.startsWith(`${d}.`));
  const undeclared = actual.filter((p) => !covered(p));
  return { ok: undeclared.length === 0 && invalidDeclarations.length === 0, actual, undeclared, invalidDeclarations };
}
