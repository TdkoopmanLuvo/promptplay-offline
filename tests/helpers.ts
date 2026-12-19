import { EXAMPLE_SPECS } from "@/spec/examples";
import { parseGameSpec, type GameSpec } from "@/spec/schema";

export function example(name: string): GameSpec {
  const r = parseGameSpec(EXAMPLE_SPECS[name]);
  if (!r.ok) throw new Error(`example ${name} invalid: ${JSON.stringify(r.issues)}`);
  return r.spec;
}

/** Deep-copy an example and apply a mutation; returns the raw (unparsed) object. */
export function mutate(name: string, fn: (s: any) => void): unknown {
  const raw = structuredClone(EXAMPLE_SPECS[name]);
  fn(raw);
  return raw;
}

export function specWith(name: string, fn: (s: any) => void): GameSpec {
  const r = parseGameSpec(mutate(name, fn));
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.spec;
}
