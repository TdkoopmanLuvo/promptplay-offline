import { PermissiveLocalAbuseControls, type AbuseControls } from "@/boundaries/abuse";
import { InterpreterError, type ClassifyRequest, type GameInterpreter, type InterpretRequest, type InterpretResult, type SafetyClassifier } from "@/ai/types";
import type { PipelineDeps, ProgressStage } from "@/pipeline/run";
import { createSafetyPolicy, InMemoryAuditSink, resolveProfile, type ClassifierFlag, type ClassifierSignals } from "@/safety";
import { EXAMPLE_SPECS } from "@/spec/examples";

export type Scripted = unknown | InterpreterError;

export class FakeInterpreter implements GameInterpreter {
  readonly model = "fake-generator";
  readonly calls: InterpretRequest[] = [];
  constructor(private readonly script: Scripted[]) {}
  async interpret(req: InterpretRequest): Promise<InterpretResult> {
    this.calls.push(req);
    const next = this.script.length > 1 ? this.script.shift() : this.script[0];
    if (next instanceof InterpreterError) throw next;
    return { raw: structuredClone(next), usage: { model: this.model, inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

/** Flags texts containing any trigger word; otherwise clean. */
export class FakeClassifier implements SafetyClassifier {
  readonly model = "fake-classifier";
  readonly calls: ClassifyRequest[] = [];
  constructor(
    private readonly triggers: Record<string, ClassifierFlag["category"]> = { school: "targeting_real_person_or_place", "mystery box": "gambling" },
    private readonly unavailable: "never" | "always" | "spec" = "never",
  ) {}
  async classify(req: ClassifyRequest): Promise<{ signals: ClassifierSignals; usage: null }> {
    this.calls.push(req);
    if (this.unavailable === "always" || (this.unavailable === "spec" && req.stage === "spec")) return { signals: { status: "unavailable" }, usage: null };
    const flags: ClassifierFlag[] = [];
    for (const t of req.texts) {
      for (const [word, category] of Object.entries(this.triggers)) {
        if (t.value.toLowerCase().includes(word)) flags.push({ category, confidence: "high", path: t.path });
      }
    }
    return { signals: { status: "ok", flags }, usage: null };
  }
}

export function envelope(spec: unknown, over: Record<string, unknown> = {}) {
  return {
    declined: false,
    declineReason: null,
    summary: "A game where the floor keeps changing.",
    assumptions: ["You play against 3 bots."],
    unsupported: [],
    changedPaths: [],
    spec,
    ...over,
  };
}

export const golden = (name: string) => structuredClone(EXAMPLE_SPECS[name]) as Record<string, any>;

export function deps(interpreter: GameInterpreter, classifier: SafetyClassifier = new FakeClassifier(), extra: Partial<PipelineDeps> = {}) {
  const progress: ProgressStage[] = [];
  const audit = new InMemoryAuditSink();
  const d: PipelineDeps = {
    interpreter,
    classifier,
    policy: createSafetyPolicy({ hashKey: new TextEncoder().encode("pipeline-test-key-0123456789") }),
    profile: resolveProfile(), // no accounts ⇒ CHILD
    abuse: new PermissiveLocalAbuseControls() as AbuseControls,
    audit,
    actorRef: "test-actor",
    playtestRounds: 4,
    onProgress: (s) => progress.push(s),
    ...extra,
  };
  return { deps: d, progress, audit };
}
