import type { UnsupportedItem } from "@/ai/envelope";
import type { GameSpec } from "@/spec/schema";
import { locallyValidSpec } from "@/pipeline/local-check";
import { t } from "@/i18n/lang";
import type { PlaytestSummary } from "@/pipeline/run";

export type ProgressStage = "waiting" | "checking_request" | "generating" | "validating" | "testing" | "repairing" | "done";

export type GameResult =
  | { ok: true; spec: GameSpec; summary: string; assumptions: string[]; unsupported: UnsupportedItem[]; changes: string[]; missing: string[]; builtBy?: "ai" | "rules"; playtest?: PlaytestSummary }
  | { ok: false; kind: string; message: string; devHint?: string; suggestion?: string };

/** The bot-test numbers (newer servers); anything malformed is left out, never shown half. */
function parsePlaytest(value: unknown): PlaytestSummary | undefined {
  if (!value || typeof value !== "object") return undefined;
  const p = value as Record<string, unknown>;
  const n = (k: string, max: number) => typeof p[k] === "number" && Number.isFinite(p[k]) && (p[k] as number) >= 0 && (p[k] as number) <= max;
  if (!(n("rounds", 100) && n("medianSec", 3600) && n("roundSec", 3600) && n("earlyOutRate", 1) && n("beginnerRounds", 100) && n("beginnerMedianSec", 3600) && n("beginnerSurvived", 100) && typeof p.comparedWithPrevious === "boolean")) return undefined;
  return p as unknown as PlaytestSummary;
}

type Body = { action: "create"; prompt: string } | { action: "modify"; spec: GameSpec; request: string };

const STAGES = new Set<ProgressStage>(["waiting", "checking_request", "generating", "validating", "testing", "repairing", "done"]);

/** Only accept a complete result, so a broken stream cannot erase the current game. */
function parseResult(value: unknown): GameResult | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (r.ok === false) {
    if (typeof r.kind !== "string" || typeof r.message !== "string") return null;
    return {
      ok: false,
      kind: r.kind,
      message: r.message,
      ...(typeof r.devHint === "string" ? { devHint: r.devHint } : {}),
      ...(typeof r.suggestion === "string" ? { suggestion: r.suggestion } : {}),
    };
  }
  const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(v => typeof v === "string");
  if (r.ok !== true || typeof r.summary !== "string" || !strings(r.assumptions) || !strings(r.changes)
    || !Array.isArray(r.unsupported)) return null;
  const unsupported: UnsupportedItem[] = [];
  for (const item of r.unsupported) {
    if (!item || typeof item !== "object" || typeof item.request !== "string"
      || (item.substitution !== null && typeof item.substitution !== "string")) return null;
    unsupported.push({ request: item.request, substitution: item.substitution });
  }
  // Older servers send no `missing`; anything other than a string list is treated as none.
  const missing = strings(r.missing) ? r.missing : [];
  const spec = locallyValidSpec(r.spec);
  // Who built it (server ≥ demo branch); unknown on older servers, then the page claims nothing.
  const builtBy = r.builtBy === "ai" || r.builtBy === "rules" ? r.builtBy : undefined;
  const playtest = parsePlaytest(r.playtest);
  return spec ? { ok: true, spec, summary: r.summary, assumptions: r.assumptions, unsupported, changes: r.changes, missing, ...(builtBy ? { builtBy } : {}), ...(playtest ? { playtest } : {}) } : null;
}

/** A broken connection must not leave the editor disabled forever. */
export const GAME_REQUEST_TIMEOUT_MS = 15 * 60_000;

const cancelled = (): GameResult => ({ ok: false, kind: "cancelled", message: t("Gestopt met wachten.", "Stopped waiting.") });

function waitForSlot(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, 12_000 + Math.floor(Math.random() * 6_000));
    if (signal?.aborted) done();
    else signal?.addEventListener("abort", done, { once: true });
  });
}

/** A full local queue retries with a pause; queued requests receive progress on the same connection. */
export async function runGameRequest(body: Body, onProgress: (stage: ProgressStage, attempt: number) => void, signal?: AbortSignal): Promise<GameResult> {
  const deadline = Date.now() + GAME_REQUEST_TIMEOUT_MS;
  for (;;) {
    if (signal?.aborted) return cancelled();
    if (Date.now() >= deadline) return { ok: false, kind: "request_timeout", message: t("De wachtrij voor de AI duurde te lang. Je huidige game en tekst zijn veilig. Probeer het later opnieuw.", "The queue for the AI took too long. Your current game and text are safe. Please try again later.") };
    const result = await singleRequest(body, onProgress, signal);
    if (result.ok || result.kind !== "ai_busy") return result;
    onProgress("waiting", 1);
    await waitForSlot(signal);
  }
}

async function singleRequest(body: Body, onProgress: (stage: ProgressStage, attempt: number) => void, stop?: AbortSignal): Promise<GameResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveStop: (result: GameResult) => void = () => {};
  const stopped = new Promise<GameResult>((resolve) => { resolveStop = resolve; });
  const onStop = () => { controller.abort(); resolveStop(cancelled()); };
  if (stop?.aborted) onStop();
  else stop?.addEventListener("abort", onStop, { once: true });
  const deadline = new Promise<GameResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, kind: "request_timeout", message: "De verbinding duurde te lang. Je huidige game en tekst zijn veilig. De server kan je verzoek nog aan het afmaken zijn: wacht een paar minuten voor je het opnieuw probeert." });
    }, GAME_REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      performGameRequest(body, (stage, attempt) => { if (!controller.signal.aborted) onProgress(stage, attempt); }, controller.signal),
      deadline,
      stopped,
    ]);
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener("abort", onStop);
    controller.abort();
  }
}

/** Calls the server pipeline and reports real progress events as they arrive. */
async function performGameRequest(body: Body, onProgress: (stage: ProgressStage, attempt: number) => void, signal: AbortSignal): Promise<GameResult> {
  const fallback: GameResult = { ok: false, kind: "ai_unavailable", message: t("De verbinding met de gamebouwer werd onderbroken. Je huidige game is veilig. Probeer het zo opnieuw.", "The connection to the game builder was interrupted. Your current game is safe. Please try again in a moment.") };
  let res: Response;
  try {
    res = await fetch("/api/game", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  } catch {
    return fallback;
  }
  if (!res.ok || !res.body) {
    if (res.status === 401 || res.status === 403) return { ok: false, kind: "unauthorized", message: t("De gamebouwer is niet beschikbaar. Je huidige game is veilig. Probeer het later opnieuw.", "The game builder is not available. Your current game is safe. Please try again later.") };
    if (res.status === 400 || res.status === 413) return { ok: false, kind: "invalid_request", message: t("Beschrijf je game in een of twee zinnen.", "Please describe your game in a sentence or two.") };
    if (res.status === 429) return { ok: false, kind: "rate_limited", message: t("De gamebouwer is bezig of je limiet is bereikt. Je huidige game is veilig. Probeer het later opnieuw.", "The game builder is busy or your limit has been reached. Your current game is safe. Please try again later.") };
    return fallback;
  }
  if (signal.aborted) return fallback;
  const reader = res.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let buffer = "";
  function parseLine(line: string): GameResult | null {
    if (!line.trim()) return null;
    let msg: { type?: string; stage?: ProgressStage; attempt?: number; result?: unknown };
    try {
      msg = JSON.parse(line);
      if (!msg || typeof msg !== "object") return null;
    } catch {
      return null;
    }
    if (msg.type === "result") return parseResult(msg.result);
    if (msg.type === "progress" && msg.stage && STAGES.has(msg.stage)) {
      const attempt = Number.isInteger(msg.attempt) && msg.attempt! > 0 ? msg.attempt! : 1;
      onProgress(msg.stage, attempt);
    }
    return null;
  }
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        const result = parseLine(line);
        // The result is terminal. Do not wait for a proxy to close its connection.
        if (result) return result;
      }
      if (done) return parseLine(buffer) ?? fallback;
    }
  } catch {
    return fallback;
  } finally {
    // Cancellation is best effort and must not delay showing an already received result.
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}
