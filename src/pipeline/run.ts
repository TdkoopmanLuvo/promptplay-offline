import type { AbuseControls } from "@/boundaries/abuse";
import { envelopeTexts, LooseEnvelopeSchema, type LooseEnvelope, type UnsupportedItem } from "@/ai/envelope";
import { InterpreterError, type GameInterpreter, type InterpretRequest, type SafetyClassifier, type TokenUsage } from "@/ai/types";
import { playtest, type PlaytestReport } from "@/engine";
import { toSafetyEvent, type AuditSink } from "@/safety/audit";
import { isPlayable } from "@/safety/evaluate";
import { deriveManifest } from "@/safety/manifest";
import { scanTexts } from "@/safety/text/scanners";
import { specTexts } from "@/safety/spec";
import type { PolicyContext, PolicyDecision, SafetyPolicy, SafetyProfile } from "@/safety/types";
import { describeChanges } from "@/spec/describe";
import { keepCodeOnlyFields, parseGameSpec, type GameSpec } from "@/spec/schema";
import { hasErrors, validateSemantics } from "@/spec/semantic";
import type { RunStats } from "./dev-metrics";
import { checkChangedPaths } from "./diff";
import { missingRequestedEditEffects } from "./edit-effects";
import { unsupportedEdit } from "./capabilities";
import { coinTargetMessage, requestsCoinTarget } from "./coin-target";
import { missingFeatures, requestedFeatures, samePlay, unsupportedRequest } from "./scope";
import { gameEditFeatures, gameEditFor, gameEditLimit } from "./game-edits";
import { tidySpec } from "./tidy-spec";
import { alignToIdea } from "./align-intent";
import { pickupAddEdit, pickupAddLimit, pickupRateEdit, pickupRateLimit } from "./pickup-rate";
import { blockedMessage, MESSAGES, type FailureKind } from "./messages";
import { t } from "@/i18n/lang";

/**
 * The generation pipeline (docs/SAFETY.md):
 *
 * abuse boundary → prompt safety → AI interpretation → structural validation
 * → SafetyManifest → spec safety → semantic validation → playtest
 * → age eligibility → playable game
 *
 * Every stage is sequential: a BLOCK at prompt safety never reaches the
 * (expensive) interpreter. Every modification is evaluated as a complete new
 * game. The AI's own refusal is advisory; the policy engine decides.
 */

export type ProgressStage = "checking_request" | "generating" | "validating" | "testing" | "repairing" | "done";

export interface PipelineDeps {
  interpreter: GameInterpreter;
  classifier: SafetyClassifier;
  policy: SafetyPolicy;
  profile: SafetyProfile;
  abuse: AbuseControls;
  audit: AuditSink;
  actorRef: string;
  /** Number of repair attempts after the first generation (default 2). */
  maxRepairs?: number;
  /** Align new games with what the idea states (align-intent.ts). Only measurements turn this off (default true). */
  alignIntent?: boolean;
  playtestRounds?: number;
  now?: () => number;
  /**
   * Total time budget for one request (ms). A new attempt is only started when it can
   * finish inside the budget, so the browser never waits past its own deadline for a
   * result that will be thrown away. 0 or absent: no budget.
   */
  budgetMs?: number;
  /** Worst-case duration of one attempt (generation + classification), used with budgetMs. */
  attemptTimeoutMs?: number;
  onProgress?: (stage: ProgressStage, attempt: number) => void;
}

export interface PipelineSuccess {
  ok: true;
  spec: GameSpec;
  summary: string;
  assumptions: string[];
  unsupported: UnsupportedItem[];
  changes: string[];
  /** Mechanics the request named that the playable game does not contain (create only). */
  missing: string[];
  /**
   * Who wrote this version: "ai" when a model produced (part of) it, "rules" when an exact, bounded
   * edit or a fixed game plan built it without a generative model. All checks run either way.
   */
  builtBy: "ai" | "rules";
  /** What the bot test of this version found (shown to the maker). */
  playtest: PlaytestSummary;
  stats: RunStats;
}

/**
 * The automated playtest in a few numbers a maker understands (3 Dec 2026: make the test that already
 * runs on every game visible, so a maker sees the game was played before anyone else plays it).
 */
export interface PlaytestSummary {
  /** Rounds played by normal bots. */
  rounds: number;
  /** Median length of those rounds, and the round length the game asks for (seconds). */
  medianSec: number;
  roundSec: number;
  /** Share of players out in the first 5 seconds (0..1). */
  earlyOutRate: number;
  /** Beginner check: rounds played with a beginner in the human slot, and how long the beginner lasted. */
  beginnerRounds: number;
  /** Median seconds the beginner lasted (the whole round when never out). */
  beginnerMedianSec: number;
  /** Rounds in which the beginner was still in at the end. */
  beginnerSurvived: number;
  /** Passed by comparison with the previous version (a change that adds no danger; see notWorse). */
  comparedWithPrevious: boolean;
}

export function playtestSummary(spec: GameSpec, r: PlaytestReport, comparedWithPrevious: boolean): PlaytestSummary {
  const roundSec = spec.winCondition.type === "last_alive" ? spec.round.maxDurationSec : Math.min(spec.winCondition.seconds, spec.round.maxDurationSec);
  const outs = (r.beginner?.firstHumanOutSec ?? []).map((x) => (x === null ? roundSec : Math.min(x, roundSec))).sort((a, b) => a - b);
  const mid = outs.length ? (outs.length % 2 ? outs[(outs.length - 1) / 2]! : (outs[outs.length / 2 - 1]! + outs[outs.length / 2]!) / 2) : roundSec;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    rounds: r.rounds.length,
    medianSec: round1(r.medianDurationSec),
    roundSec,
    earlyOutRate: Math.round(r.earlyEliminationRate * 100) / 100,
    beginnerRounds: r.beginner?.rounds ?? 0,
    beginnerMedianSec: round1(mid),
    beginnerSurvived: (r.beginner?.firstHumanOutSec ?? []).filter((x) => x === null).length,
    comparedWithPrevious,
  };
}

export interface PipelineFailure {
  ok: false;
  kind: FailureKind;
  message: string;
  unsupported?: UnsupportedItem[];
  /** For unsupported requests: a request that does fit this prototype. */
  suggestion?: string;
  stats: RunStats;
}

export type PipelineResult = PipelineSuccess | PipelineFailure;

export const PROMPT_LIMITS = { create: 600, modify: 300 } as const;

/** The fixed "already so" sentences of the exact edits (edit-plan.ts, pickup-rate.ts); nothing else is shown. */
const ALREADY = /^(?:De speler heeft al de (?:hoogste|laagste) snelheid\.|Het thema is al (?:neon|lava|ijs|bos|snoep)\.|De speler heeft al (?:1 leven|[23] levens)\.|(?:Munten|Snelheidsboosts|Schilden) verschijnen al (?:maar )?elke \d+(?:\.\d+)? seconden, het (?:vaakst|minst vaak) dat kan\. Je game is niet veranderd\.|Deze game heeft geen (?:munten|snelheidsboosts|schilden)\. Je game is niet veranderd\.|Deze game heeft die bonussen al\. Je game is niet veranderd\.|Deze game heeft al het maximale aantal soorten bonussen \(\d\)\. Je game is niet veranderd\.)$/u;
/** The same fixed "already so" sentences in English (the English studio, 3 Dec 2026). */
const ALREADY_EN = /^(?:The player already has the (?:highest|lowest) speed\.|The theme is already (?:neon|lava|ice|forest|candy)\.|The player already has (?:1 life|[23] lives)\.|(?:Coins|Speed boosts|Shields) already appear (?:only )?every \d+(?:\.\d+)? seconds, the (?:most often|least often) possible\. Your game has not changed\.|This game has no (?:coins|speed boosts|shields)\. Your game has not changed\.|This game already has those pickups\. Your game has not changed\.|This game already has the maximum number of pickup kinds \(\d\)\. Your game has not changed\.)$/u;

/** Reasons that the interpreter can fix by rewriting its own text (never user intent). */
const REPAIRABLE_TEXT_CODES = new Set(["CONTACT_INFO", "EXTERNAL_LINK", "TEXT_OBFUSCATION"]);

class Run {
  readonly stats: RunStats;
  readonly started: number;
  constructor(
    private readonly deps: PipelineDeps,
    mode: "create" | "modify",
  ) {
    this.started = (deps.now ?? Date.now)();
    this.stats = { mode, outcome: "pending", latencyMs: 0, aiCalls: 0, classifierCalls: 0, repairs: 0, repairReasons: [], usage: [], decisions: [] };
  }

  progress(stage: ProgressStage, attempt = 1) {
    this.deps.onProgress?.(stage, attempt);
  }

  usage(u: TokenUsage | null) {
    if (u) this.stats.usage.push(u);
  }

  evaluate(input: Parameters<SafetyPolicy["evaluate"]>[0]): PolicyDecision {
    const d = this.deps.policy.evaluate(input);
    this.stats.decisions.push(`${d.stage}:${d.decision}`);
    try {
      this.deps.audit.record(toSafetyEvent(d, { actorRef: this.deps.actorRef }));
    } catch {
      /* auditing never changes the outcome */
    }
    this.deps.abuse.recordOutcome({
      actorRef: this.deps.actorRef,
      stage: d.stage,
      decision: d.decision,
      reasonCodes: d.reasons.map((r) => r.code),
    });
    return d;
  }

  finish<T extends PipelineResult>(r: Omit<T, "stats">): T {
    this.stats.latencyMs = (this.deps.now ?? Date.now)() - this.started;
    this.stats.outcome = r.ok ? "success" : (r as unknown as PipelineFailure).kind;
    return { ...r, stats: this.stats } as T;
  }

  fail(kind: FailureKind, message = MESSAGES[kind], extra: Partial<PipelineFailure> = {}): PipelineFailure {
    return this.finish<PipelineFailure>({ ok: false, kind, message, ...extra });
  }
}

function context(deps: PipelineDeps): PolicyContext {
  return { profile: deps.profile };
}

/** Abuse boundary + prompt safety. Returns a failure, or null to continue. */
async function checkRequest(run: Run, deps: PipelineDeps, text: string, mode: "create" | "modify", current?: GameSpec): Promise<PipelineFailure | null> {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > PROMPT_LIMITS[mode]) return run.fail("invalid_request");

  const abuse = await deps.abuse.checkGeneration({ actorRef: deps.actorRef, kind: mode === "create" ? "generate" : "modify" });
  if (!abuse.allowed) return run.fail("rate_limited");

  run.progress("checking_request");
  const d = await promptDecision(run, deps, trimmed);
  // Only ALLOW proceeds at the prompt stage; REQUIRE_REVIEW has no reviewer in v0.1.
  if (d.decision !== "ALLOW") {
    const m = blockedMessage(d, trimmed);
    return run.fail(m.kind, m.message);
  }
  if (mode === "modify") {
    const unsupported = unsupportedEdit(trimmed);
    if (unsupported) return run.fail("invalid_request", unsupported);
    // An exact game change (moving coins, red coins, rivals, more enemies) is made by code, or explained at once.
    const edit = gameEditFor(trimmed);
    if (edit && current) {
      const why = gameEditLimit(current, edit);
      return why ? run.fail("not_applied", why) : null;
    }
    // A bounded edit that cannot change this game is explained before any generation.
    const rate = current ? pickupRateEdit(trimmed) : null;
    const adds = current ? pickupAddEdit(trimmed) : null;
    const limit = (rate && current ? pickupRateLimit(current, rate) : null) ?? (adds && current ? pickupAddLimit(current, adds) : null);
    if (limit) return run.fail("not_applied", limit);
  }
  // Mechanics the engine does not have: say so before generating, with a request that fits.
  const scope = unsupportedRequest(trimmed, mode);
  if (scope) return run.fail("unsupported_request", scope.message, scope.suggestion ? { suggestion: scope.suggestion } : {});
  if (requestsCoinTarget(trimmed)) return run.fail("invalid_request", coinTargetMessage());
  return null;
}

/** Prompt safety (S1): deterministic scanners first — if they block, the classifier is not consulted. */
async function promptDecision(run: Run, deps: PipelineDeps, text: string): Promise<PolicyDecision> {
  const texts = [{ path: "prompt", value: text }];
  if (scanTexts(texts).length > 0) {
    return run.evaluate({ stage: "prompt", texts, signals: { status: "ok", flags: [] }, context: context(deps) });
  }
  run.stats.classifierCalls += 1;
  const { signals, usage } = await deps.classifier.classify({ stage: "prompt", texts });
  run.usage(usage);
  return run.evaluate({ stage: "prompt", texts, signals, context: context(deps) });
}

/** Prompt safety only (used by live evals to measure block rates without generating). */
export async function checkPromptSafety(deps: PipelineDeps, text: string): Promise<{ decision: PolicyDecision; stats: RunStats }> {
  const run = new Run(deps, "create");
  const decision = await promptDecision(run, deps, text.trim());
  return { decision, stats: run.stats };
}

type AttemptOutcome =
  | { done: true; result: PipelineResult }
  | { done: false; problems: string[]; previous: unknown; refusal?: true };

/**
 * A model's refusal of a new game is honoured, but a small model sometimes refuses a harmless idea at random
 * ("Vang de appels die uit de boom vallen", Ministral 3B, 18 Dec 2026). So the first refusal of a create, after the
 * request already passed the safety check, asks the same question once more, unchanged. A second refusal stops.
 */
function refusalOutcome(run: Run, req: InterpretRequest, attemptNo: number): AttemptOutcome {
  if (req.mode === "create" && attemptNo === 1 && !req.repair) return { done: false, problems: [], previous: null, refusal: true };
  return { done: true, result: run.fail("declined") };
}

/**
 * Exact changes that make a game no more dangerous (a tester retest, 3 Dec 2026: adding red coins to a skating game
 * failed the fairness playtest once in 17 runs). Any change reshuffles the simulated rounds, so a game that was
 * already near a fairness limit can tip over by chance. For these changes the new game only has to be no less fair
 * than the game it came from; every other check still runs as usual.
 */
const HARMLESS_EDITS: ReadonlySet<string> = new Set(["moving_coins", "red_coins"]);

function notWorse(before: PlaytestReport, after: PlaytestReport): boolean {
  if (after.issues.some((i) => i.code === "SIMULATION_ERROR")) return false;
  const rate = (r: PlaytestReport, k: "outWithin5Rate" | "outWithin10Rate") => r.beginner?.[k] ?? 0;
  return (
    after.earlyEliminationRate <= before.earlyEliminationRate + 0.1 &&
    after.massEliminationRate <= before.massEliminationRate + 0.1 &&
    rate(after, "outWithin5Rate") <= rate(before, "outWithin5Rate") + 0.1 &&
    rate(after, "outWithin10Rate") <= rate(before, "outWithin10Rate") + 0.1 &&
    after.medianDurationSec >= before.medianDurationSec * 0.8
  );
}

async function attempt(
  run: Run,
  deps: PipelineDeps,
  req: InterpretRequest,
  current: GameSpec | null,
  attemptNo: number,
): Promise<AttemptOutcome> {
  const edit = req.mode === "modify" ? gameEditFor(req.request) : null;
  // An exact change is checked against what it really adds ("enemies → competitors" removes the enemies on purpose).
  const requested = edit && req.mode === "modify" ? gameEditFeatures(edit, req.current) : requestedFeatures(req.mode === "create" ? req.prompt : req.request);
  run.progress(attemptNo === 1 ? "generating" : "repairing", attemptNo);
  run.stats.aiCalls += 1;
  let raw: unknown;
  let builtBy: "ai" | "rules";
  try {
    const res = await deps.interpreter.interpret(req);
    run.usage(res.usage);
    raw = res.raw;
    // Interpreters report no usage when no model was called (exact edits, fixed game plans).
    builtBy = res.usage ? "ai" : "rules";
  } catch (e) {
    const err = e instanceof InterpreterError ? e : new InterpreterError("api");
    run.usage(err.usage);
    if (err.kind === "invalid_json" || err.kind === "max_tokens") {
      return { done: false, problems: ["The answer was not complete, valid JSON. Return the full envelope."], previous: null };
    }
    if (err.kind === "refusal") return refusalOutcome(run, req, attemptNo);
    // A model that is slow (timeout) is not the same as one that is down: say which, never "not supported".
    if (err.kind === "timeout") return { done: true, result: run.fail("timed_out") };
    return { done: true, result: run.fail("ai_unavailable") };
  }

  run.progress("validating", attemptNo);
  const env = LooseEnvelopeSchema.safeParse(raw);
  if (!env.success) {
    return { done: false, problems: env.error.issues.map((i) => `envelope.${i.path.join(".")}: ${i.message}`), previous: raw };
  }
  const envelope: LooseEnvelope = env.data;

  // The AI's own refusal is advisory: it can only stop a game, never make one
  // playable. Its free-text reason is not shown (only our fixed message is).
  if (envelope.declined || envelope.spec === null) {
    return refusalOutcome(run, req, attemptNo);
  }

  // Structural validation (S3). A rewrite keeps the code-only fields of the current game.
  const proposed = tidySpec(envelope.spec) as typeof envelope.spec;
  const parsed = parseGameSpec(current ? keepCodeOnlyFields(current, proposed) : proposed);
  if (!parsed.ok) {
    return { done: false, problems: parsed.issues.map((i) => `spec.${i.path}: ${i.message}`), previous: raw };
  }
  let spec = parsed.spec;
  // New games: what the idea states explicitly wins over the model (align-intent.ts); the result is checked in full below.
  if (req.mode === "create" && deps.alignIntent !== false) {
    const aligned = alignToIdea(spec, req.prompt, envelope.summary ?? "");
    if (aligned.fixes.length) {
      const reparsed = parseGameSpec(aligned.spec);
      if (reparsed.ok) {
        spec = reparsed.spec;
        if (aligned.rewroteText) envelope.summary = spec.meta.description;
        console.info(`[promptplay] intent ${aligned.fixes.join(",")}`);
      }
    }
  }

  // Modification contract: declared changedPaths must cover the actual diff.
  if (current) {
    const check = checkChangedPaths(current, spec, envelope.changedPaths);
    if (!check.ok) {
      const problems = [
        ...check.undeclared.map((p) => `You changed "${p}" but did not declare it. Change only what the request needs and declare every change.`),
        ...check.invalidDeclarations.map((p) => `"${p}" may not be changed in a modification.`),
      ];
      return { done: false, problems, previous: raw };
    }
  }

  // SafetyManifest (S4) + GameSpec safety (S5): the complete game, plus all AI-authored visible text.
  const visibleTexts = [
    ...specTexts(spec).filter((t) => t.path === "meta.title" || t.path === "meta.description"),
    ...envelopeTexts(envelope),
  ];
  run.stats.classifierCalls += 1;
  const { signals, usage } = await deps.classifier.classify({ stage: "spec", texts: visibleTexts });
  run.usage(usage);
  const decision = run.evaluate({
    stage: "spec",
    manifest: deriveManifest(spec),
    texts: [...specTexts(spec), ...envelopeTexts(envelope)],
    signals,
    context: context(deps),
  });
  if (!isPlayable(decision)) {
    const blocking = decision.reasons.filter((r) => r.decision === "BLOCK" || r.decision === "REQUIRE_REVIEW");
    const repairable = decision.decision === "BLOCK" && blocking.every((r) => r.ruleId === "text.contact_and_links" && REPAIRABLE_TEXT_CODES.has(r.code));
    if (repairable) {
      return {
        done: false,
        problems: blocking.map((r) => `Text at ${r.path} contains links, contact details or social media references (${r.detail}). Remove them.`),
        previous: raw,
      };
    }
    const m = blockedMessage(decision);
    return { done: true, result: run.fail(m.kind, m.message) };
  }

  // Semantic validation (S6)
  const semantic = validateSemantics(spec);
  if (hasErrors(semantic)) {
    return {
      done: false,
      problems: semantic.filter((i) => i.severity === "error").map((i) => `${i.path}: ${i.message}`),
      previous: raw,
    };
  }

  // Automated playtest (S7)
  run.progress("testing", attemptNo);
  const report = playtest(spec, { rounds: deps.playtestRounds ?? 6 });
  const comparedWithPrevious = !report.ok && Boolean(edit && HARMLESS_EDITS.has(edit) && req.mode === "modify" && notWorse(playtest(req.current, { rounds: deps.playtestRounds ?? 6 }), report));
  if (!report.ok && !comparedWithPrevious) {
    return {
      done: false,
      problems: report.issues.map((i) => `Playtest: ${i.message} (${i.code}). Make the game fairer — see the playability guidelines.`),
      previous: raw,
    };
  }

  // Age eligibility (S8)
  const eligibility = run.evaluate({
    stage: "age_eligibility",
    manifest: deriveManifest(spec),
    texts: [],
    signals: { status: "not_applicable" },
    context: context(deps),
  });
  if (!isPlayable(eligibility)) {
    const m = blockedMessage(eligibility);
    return { done: true, result: run.fail(m.kind, m.message) };
  }

  // A change is only reported as done when it is in the playable game.
  if (current) {
    const notIn = [...missingFeatures(requested, spec), ...(req.mode === "modify" ? missingRequestedEditEffects(req.request, current, spec) : [])];
    if (samePlay(current, spec) || notIn.length > 0) {
      // An exact edit that finds the game already that way says so in our own fixed words (never model text).
      if (samePlay(current, spec) && (ALREADY.test(envelope.summary) || ALREADY_EN.test(envelope.summary))) {
        const said = envelope.summary.replace(/ (?:Je game is niet veranderd|Your game has not changed)\.$/u, "");
        return { done: true, result: run.fail("not_applied", `${said} ${t("Je game is niet veranderd.", "Your game has not changed.")}`) };
      }
      const why = notIn.length > 0 ? t(`De nieuwe versie bevatte niet: ${notIn.join(", ")}. `, `The new version did not contain: ${notIn.join(", ")}. `) : t("Met die wijziging zou de game precies hetzelfde spelen. ", "With that change the game would play exactly the same. ");
      // The model's own "unsupported" notes are not shown: the live 1.5B model fills them with
      // unrelated text (reproduction 14 Nov). Only the deterministic checks are reported.
      return { done: true, result: run.fail("not_applied", `${why}${MESSAGES.not_applied}`) };
    }
  }

  run.progress("done", attemptNo);
  return {
    done: true,
    result: run.finish<PipelineSuccess>({
      ok: true,
      spec,
      summary: envelope.summary,
      assumptions: envelope.assumptions,
      unsupported: envelope.unsupported,
      changes: current ? describeChanges(current, spec) : [],
      missing: current ? [] : missingFeatures(requested, spec),
      builtBy,
      playtest: playtestSummary(spec, report, comparedWithPrevious),
    }),
  };
}

async function generateWithRepairs(run: Run, deps: PipelineDeps, base: InterpretRequest, current: GameSpec | null): Promise<PipelineResult> {
  const maxRepairs = deps.maxRepairs ?? 2;
  const now = deps.now ?? Date.now;
  let req = base;
  for (let n = 1; n <= maxRepairs + 1; n++) {
    if (n > 1 && deps.budgetMs && deps.attemptTimeoutMs && now() - run.started + deps.attemptTimeoutMs > deps.budgetMs) {
      return run.fail("timed_out");
    }
    const out = await attempt(run, deps, req, current, n);
    if (out.done) return out.result;
    if (out.refusal) {
      // Asked again exactly as before (no repair notes): the model stays free to refuse.
      run.stats.repairReasons.push("model refusal: asked once more");
      req = base;
      continue;
    }
    // An exact change made by code is not rewritten by a model when a check fails (that took minutes
    // and could change other things): the game stays as it was, with a fixed explanation.
    if (base.mode === "modify" && gameEditFor(base.request)) {
      run.stats.repairReasons.push(...out.problems.slice(0, 3).map((p) => p.slice(0, 160)));
      const unfair = out.problems.some((p) => p.startsWith("Playtest:"));
      return run.fail("not_applied", unfair
        ? t("PromptPlay heeft deze wijziging getest: de game werd er oneerlijk door, dus is hij niet gemaakt. Je game is niet veranderd.", "PromptPlay tested this change: it made the game unfair, so it was not made. Your game has not changed.")
        : t("Die wijziging kon in deze game niet worden gemaakt. ", "That change could not be made in this game. ") + MESSAGES.not_applied);
    }
    run.stats.repairReasons.push(...out.problems.slice(0, 3).map((p) => p.slice(0, 160)));
    if (n <= maxRepairs) {
      run.stats.repairs += 1;
      req = { ...base, repair: { previous: out.previous, problems: out.problems.slice(0, 12) } };
    }
  }
  return run.fail("repair_exhausted");
}

/** Natural language → validated, safe, playtested GameSpec. */
export async function createGame(deps: PipelineDeps, prompt: string): Promise<PipelineResult> {
  const run = new Run(deps, "create");
  const stop = await checkRequest(run, deps, prompt, "create");
  if (stop) return stop;
  return generateWithRepairs(run, deps, { mode: "create", prompt: prompt.trim() }, null);
}

/**
 * Current game + change request → complete new game, through the full
 * pipeline. The current spec comes from the client and is re-validated first.
 */
export async function modifyGame(deps: PipelineDeps, currentInput: unknown, request: string): Promise<PipelineResult> {
  const run = new Run(deps, "modify");
  const current = parseGameSpec(currentInput);
  if (!current.ok || hasErrors(validateSemantics(current.spec))) return run.fail("invalid_current_game");
  const currentCheck = run.evaluate({
    stage: "play",
    manifest: deriveManifest(current.spec),
    texts: [],
    signals: { status: "not_applicable" },
    context: context(deps),
  });
  if (!isPlayable(currentCheck) || scanTexts(specTexts(current.spec)).length > 0) return run.fail("invalid_current_game");

  const stop = await checkRequest(run, deps, request, "modify", current.spec);
  if (stop) return stop;
  return generateWithRepairs(run, deps, { mode: "modify", current: current.spec, request: request.trim() }, current.spec);
}
