/**
 * "Mac boost": an optional second local Ollama (the owner's own computer, reached through an SSH
 * tunnel that appears on this server's loopback) that is used while it is reachable, with the
 * server's own models as the fallback. Nothing goes to a third party either way.
 *
 * - Reachability is checked with a short request to the boost's /api/tags and cached briefly, so a
 *   switched-off computer costs at most one ~1.5 s check per CHECK_TTL_MS.
 * - Generation: a boost failure that is about reachability or time (model_unavailable, timeout) is
 *   retried once on the base interpreter. A refusal or invalid output is returned as is.
 * - Safety: a boost classifier that is "unavailable" falls back to the base classifier. If both are
 *   unavailable the result stays "unavailable", so the safety layer still fails closed.
 */
import type { ClassifierSignals } from "@/safety/types";
import { InterpreterError, type ClassifyRequest, type GameInterpreter, type InterpretRequest, type InterpretResult, type SafetyClassifier, type TokenUsage } from "./types";

const CHECK_TTL_MS = 30_000;
const CHECK_TIMEOUT_MS = 1_500;

export interface BoostProbe {
  /** True when the boost Ollama answers and has every required model. */
  available(): Promise<boolean>;
  /** Forget the cached answer (after a boost call failed for reachability). */
  invalidate(): void;
}

export function boostProbe(url: string, models: string[], fetchImpl: typeof fetch = fetch, now: () => number = Date.now): BoostProbe {
  let cached: { at: number; ok: boolean } | null = null;
  return {
    async available() {
      if (cached && now() - cached.at < CHECK_TTL_MS) return cached.ok;
      let ok = false;
      try {
        const res = await fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
        if (res.ok) {
          const j = (await res.json()) as { models?: { name?: string; model?: string }[] };
          const names = new Set((j.models ?? []).flatMap((m) => [m.name, m.model]).filter((n): n is string => Boolean(n)));
          ok = models.every((m) => names.has(m) || names.has(`${m}:latest`));
        }
      } catch {
        ok = false;
      }
      cached = { at: now(), ok };
      return ok;
    },
    invalidate() {
      cached = null;
    },
  };
}

const RETRY_ON_BASE = new Set(["model_unavailable", "timeout"]);

export class BoostInterpreter implements GameInterpreter {
  /** Model that made the last answer, for logs and the privacy wording ("boost" or "base"). */
  lastRoute: "boost" | "base" = "base";
  constructor(private readonly boost: GameInterpreter, private readonly base: GameInterpreter, private readonly probe: BoostProbe) {}

  get model(): string {
    return this.base.model;
  }

  async interpret(req: InterpretRequest): Promise<InterpretResult> {
    if (await this.probe.available()) {
      try {
        const r = await this.boost.interpret(req);
        this.lastRoute = "boost";
        return r;
      } catch (e) {
        if (!(e instanceof InterpreterError) || !RETRY_ON_BASE.has(e.kind)) throw e;
        this.probe.invalidate();
      }
    }
    this.lastRoute = "base";
    return this.base.interpret(req);
  }
}

export class BoostClassifier implements SafetyClassifier {
  constructor(private readonly boost: SafetyClassifier, private readonly base: SafetyClassifier, private readonly probe: BoostProbe) {}

  get model(): string {
    return this.base.model;
  }

  async classify(req: ClassifyRequest): Promise<{ signals: ClassifierSignals; usage: TokenUsage | null }> {
    if (await this.probe.available()) {
      const r = await this.boost.classify(req);
      if (r.signals.status !== "unavailable") return r;
      this.probe.invalidate();
    }
    return this.base.classify(req);
  }
}
