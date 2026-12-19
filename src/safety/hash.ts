import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** Canonical JSON (sorted keys) so equal subjects hash equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
}

/**
 * Keyed SHA-256 (HMAC-SHA256), hex. The key is a server-side secret, so a
 * short or well-known text (e.g. a game title) cannot be recovered from an
 * audit record by hashing guesses. Synchronous and runtime-independent.
 */
export function hashString(str: string, key: Uint8Array): string {
  return bytesToHex(hmac(sha256, key, utf8ToBytes(str)));
}

export const hashValue = (value: unknown, key: Uint8Array) => hashString(canonicalJson(value), key);

/** Random per-process key, used when no audit hash key is configured (hashes are then not stable across restarts). */
export function randomHashKey(): Uint8Array {
  const key = new Uint8Array(32);
  globalThis.crypto.getRandomValues(key);
  return key;
}

export function hashKeyFrom(secret: string | undefined | null): Uint8Array {
  return secret && secret.length >= 16 ? utf8ToBytes(secret) : randomHashKey();
}
