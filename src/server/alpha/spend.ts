import "server-only";
import type { TokenUsage } from "@/ai/types";

/**
 * Estimated AI spend, used as a TECHNICAL cap inside the app. Provider budget
 * alerts are notifications, not hard caps; this guard refuses work before it
 * starts. On the free tier the real cost is $0 — the estimate still bounds how
 * much a run could cost if the same traffic ran on the paid tier.
 *
 * Gemini API paid list prices, USD per 1M tokens (ai.google.dev/gemini-api/docs/pricing,
 * read 2026-10-09; 3.6–3.8 Flash at their 2026 price, which doubles from 2027-01-01).
 * Thinking tokens are billed as output. Cache discounts are ignored (conservative).
 */
export const GEMINI_PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash": { input: 1.5, output: 9 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
};

/** Unknown models are priced at the most expensive known rate, never at zero. */
const MAX_PRICE = Object.values(GEMINI_PRICES).reduce((m, p) => ({ input: Math.max(m.input, p.input), output: Math.max(m.output, p.output) }), { input: 0, output: 0 });

/** Local models (Ollama, usage reported as "ollama:<model>") run on this machine and cost nothing. */
export const isLocalModel = (model: string) => model.startsWith("ollama:");

export const priceOf = (model: string) => (isLocalModel(model) ? { input: 0, output: 0 } : (GEMINI_PRICES[model] ?? MAX_PRICE));

export function estimateUsd(usage: readonly TokenUsage[]): number {
  return usage.reduce((usd, u) => {
    const p = priceOf(u.model);
    return usd + (u.inputTokens * p.input + (u.outputTokens + (u.thinkingTokens ?? 0)) * p.output) / 1e6;
  }, 0);
}

/**
 * Worst-case cost of one create/modify request, reserved before it may start:
 * (1 + maxRepairs) generation calls at the full output allowance and the most
 * expensive configured generation model, plus four classifier calls.
 */
export function worstCaseRequestUsd(o: { generationModels: readonly string[]; classifierModels: readonly string[]; maxRepairs: number; maxOutputTokens: number }): number {
  const priciest = (ms: readonly string[]) => ms.map(priceOf).reduce((m, p) => ({ input: Math.max(m.input, p.input), output: Math.max(m.output, p.output) }), { input: 0, output: 0 });
  const gen = priciest(o.generationModels);
  const cls = priciest(o.classifierModels);
  const genCall = (12_000 * gen.input + o.maxOutputTokens * gen.output) / 1e6;
  const clsCall = (3_000 * cls.input + 1_024 * cls.output) / 1e6;
  return (1 + o.maxRepairs) * genCall + 4 * clsCall;
}
