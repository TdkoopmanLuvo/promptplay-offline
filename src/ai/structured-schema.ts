import { z } from "zod";

/**
 * Convert a Zod schema to a provider's structured-output JSON Schema subset:
 * every object closed (`additionalProperties: false`, all properties
 * required) and unsupported keywords removed. Anything removed is still
 * enforced server-side by Zod after the response arrives, and documented to
 * the model in the system prompt.
 */
export interface StructuredSchemaOptions {
  /** Keywords the provider accepts in addition to the basics. */
  keep?: readonly string[];
  /** Rewrite `const: x` as `enum: [x]` for providers without `const`. */
  constToEnum?: boolean;
  /**
   * Merge `anyOf` unions of objects into one object (for providers that do
   * not enforce required fields inside union branches). Shared enum fields
   * are merged, numeric bounds widened, and fields not in every branch become
   * nullable. Pair with `dropNulls` on the response; the original Zod schema
   * still validates the exact shape server-side.
   */
  flattenObjectUnions?: boolean;
}

type Json = Record<string, unknown>;

const isObjectSchema = (n: unknown): n is Json => !!n && typeof n === "object" && (n as Json).type === "object" && !!(n as Json).properties;

function mergeProperty(a: Json, b: Json): Json {
  if (Array.isArray(a.enum) && Array.isArray(b.enum)) return { ...a, enum: [...new Set([...a.enum, ...b.enum])] };
  if (a.type === b.type && (a.type === "number" || a.type === "integer")) {
    const out: Json = { ...a };
    const lo = [a.minimum, b.minimum].filter((v): v is number => typeof v === "number");
    const hi = [a.maximum, b.maximum].filter((v): v is number => typeof v === "number");
    if (lo.length === 2) out.minimum = Math.min(...lo);
    else delete out.minimum;
    if (hi.length === 2) out.maximum = Math.max(...hi);
    else delete out.maximum;
    return out;
  }
  return a; // same-named fields of other kinds are identical in our schemas
}

const nullable = (p: Json): Json => ({ anyOf: [p, { type: "null" }] });

function flatten(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(flatten);
  if (!node || typeof node !== "object") return node;
  const out: Json = {};
  for (const [k, v] of Object.entries(node as Json)) out[k] = flatten(v);
  const branches = out.anyOf;
  if (Array.isArray(branches) && branches.length > 1 && branches.every(isObjectSchema)) {
    const props = new Map<string, Json>();
    const counts = new Map<string, number>();
    for (const b of branches as Json[]) {
      for (const [name, schema] of Object.entries(b.properties as Json)) {
        props.set(name, props.has(name) ? mergeProperty(props.get(name)!, schema as Json) : (schema as Json));
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    const properties: Json = {};
    for (const [name, schema] of props) properties[name] = counts.get(name) === branches.length ? schema : nullable(schema);
    delete out.anyOf;
    return { ...out, type: "object", properties };
  }
  return out;
}

/** Remove null-valued object fields recursively (inverse of the flattening's nullable fields). */
export function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (!value || typeof value !== "object") return value;
  const out: Json = {};
  for (const [k, v] of Object.entries(value as Json)) if (v !== null) out[k] = dropNulls(v);
  return out;
}

const ALWAYS_DROP = new Set(["$schema"]);
const OPTIONAL = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "format",
]);

function clean(node: unknown, opts: StructuredSchemaOptions): unknown {
  if (Array.isArray(node)) return node.map((n) => clean(n, opts));
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    // Keys of a `properties` map are field names, not keywords (a field may be called "pattern" or "format").
    if (k === "properties" && v && typeof v === "object") {
      out.properties = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([name, sub]) => [name, clean(sub, opts)]));
      continue;
    }
    if (ALWAYS_DROP.has(k)) continue;
    if (OPTIONAL.has(k) && !opts.keep?.includes(k)) continue;
    // Drop JSON-unsafe integer bounds produced for z.int() (±2^53).
    if ((k === "minimum" || k === "maximum") && typeof v === "number" && !Number.isSafeInteger(v) && Math.abs(v) > 1e15) continue;
    // `oneOf` (emitted by Zod for discriminated unions) is not in the documented subsets; our branches are disjoint, so anyOf is equivalent.
    if (k === "oneOf") {
      out.anyOf = clean(v, opts);
      continue;
    }
    if (k === "const" && opts.constToEnum) {
      out.enum = [v];
      continue;
    }
    out[k] = clean(v, opts);
  }
  if (out.type === "object" && out.properties && typeof out.properties === "object") {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties as object);
  }
  return out;
}

export function toStructuredSchema(schema: z.ZodType, opts: StructuredSchemaOptions = {}): Record<string, unknown> {
  const cleaned = clean(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }), opts);
  // Flatten after cleaning (enums exist by then), then close objects again.
  return (opts.flattenObjectUnions ? clean(flatten(cleaned), opts) : cleaned) as Record<string, unknown>;
}

/**
 * Gemini structured output. Findings from live testing:
 * - no documented `const` / `oneOf` → const becomes enum, oneOf becomes anyOf;
 * - required fields inside `anyOf` object branches are not enforced → object
 *   unions are flattened (branch fields nullable, nulls dropped afterwards);
 * - Gemini rejects schemas above an undocumented complexity limit ("Request
 *   contains an invalid argument"); numeric/array bounds were the main cost
 *   once runtime modifiers were added, so bounds are not sent. Every range is
 *   still enforced server-side by Zod (with repair feedback) and documented in
 *   the system prompt.
 */
export const GEMINI_SCHEMA_OPTIONS: StructuredSchemaOptions = {
  keep: [],
  constToEnum: true,
  flattenObjectUnions: true,
};
