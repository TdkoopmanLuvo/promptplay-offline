import type { TokenUsage } from "@/ai/types";

/**
 * Development cost/abuse metrics: aggregate numbers only (no prompts, no
 * identifiers). In-memory per server process; not billing.
 */
export interface RunStats {
  mode: "create" | "modify";
  outcome: "success" | string;
  latencyMs: number;
  aiCalls: number;
  classifierCalls: number;
  repairs: number;
  /** Validator messages that triggered repairs (schema paths/limits; never user text). */
  repairReasons: string[];
  usage: TokenUsage[];
  decisions: string[]; // decision per policy evaluation, e.g. "prompt:ALLOW"
}

const MAX_SAMPLES = 500;

class DevMetrics {
  private runs: RunStats[] = [];

  record(r: RunStats): void {
    this.runs.push(r);
    if (this.runs.length > MAX_SAMPLES) this.runs.shift();
  }

  snapshot() {
    const pick = (mode: "create" | "modify") => this.runs.filter((r) => r.mode === mode);
    const lat = (rs: RunStats[]) => {
      const ok = rs.filter((r) => r.outcome === "success").map((r) => r.latencyMs).sort((a, b) => a - b);
      if (!ok.length) return null;
      return { n: ok.length, medianMs: ok[Math.floor(ok.length / 2)]!, maxMs: ok[ok.length - 1]! };
    };
    const successes = this.runs.filter((r) => r.outcome === "success");
    const tokens = new Map<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>();
    for (const r of this.runs) {
      for (const u of r.usage) {
        const t = tokens.get(u.model) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        t.input += u.inputTokens;
        t.output += u.outputTokens;
        t.cacheRead += u.cacheReadTokens;
        t.cacheWrite += u.cacheWriteTokens;
        tokens.set(u.model, t);
      }
    }
    const failures: Record<string, number> = {};
    for (const r of this.runs) if (r.outcome !== "success") failures[r.outcome] = (failures[r.outcome] ?? 0) + 1;
    const decisions = this.runs.flatMap((r) => r.decisions);
    return {
      runs: this.runs.length,
      generationLatency: lat(pick("create")),
      modificationLatency: lat(pick("modify")),
      aiCallsPerSuccessfulGame: successes.length ? successes.reduce((n, r) => n + r.aiCalls, 0) / successes.length : null,
      repairAttempts: this.runs.reduce((n, r) => n + r.repairs, 0),
      tokensByModel: Object.fromEntries(tokens),
      failures,
      safetyBlocks: decisions.filter((d) => d.endsWith(":BLOCK")).length,
      requireReview: decisions.filter((d) => d.endsWith(":REQUIRE_REVIEW")).length,
    };
  }
}

/** One instance per server process (survives dev hot reloads). */
const g = globalThis as unknown as { __promptplayDevMetrics?: DevMetrics };
export const devMetrics: DevMetrics = (g.__promptplayDevMetrics ??= new DevMetrics());
