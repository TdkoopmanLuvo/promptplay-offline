import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaClassifier, OllamaInterpreter, type OllamaConfig } from "@/ai/ollama";
import { InterpreterError } from "@/ai/types";
import { estimateUsd, priceOf } from "@/server/alpha/spend";
import { aiConsentText, privacyConfig, privacyNotices } from "@/server/alpha/privacy";
import { EXAMPLE_SPECS } from "@/spec/examples";

afterEach(() => vi.unstubAllEnvs());

const cfg: OllamaConfig = { url: "http://127.0.0.1:11434", generationModel: "gen-model", classifierModel: "cls-model", generationTimeoutMs: 5000, classifierTimeoutMs: 5000, numCtx: 16384 };
const reply = (content: string, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({ message: { content }, prompt_eval_count: 100, eval_count: 50 }), { status })) as unknown as typeof fetch;

describe("OllamaInterpreter", () => {
  it("sends the generation prompt with a bounded JSON schema to the local server and returns the parsed envelope", async () => {
    const envelope = { spec: EXAMPLE_SPECS["coin-rush"], summary: "ok", assumptions: [], unsupported: [], changedPaths: null, declined: null };
    const f = reply(JSON.stringify(envelope));
    const r = await new OllamaInterpreter(cfg, f).interpret({ mode: "create", prompt: "A coin race" });
    expect((r.raw as { summary: string }).summary).toBe("ok");
    expect(r.usage).toMatchObject({ model: "ollama:gen-model", inputTokens: 100, outputTokens: 50 });
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("gen-model");
    expect(body.stream).toBe(false);
    expect(body).not.toHaveProperty("think");
    expect(JSON.stringify(body.format)).toMatch(/maxItems/); // bounds kept for local grammars
  });

  it("maps failures to interpreter errors (pipeline fails safely)", async () => {
    await expect(new OllamaInterpreter(cfg, reply("not json")).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "invalid_json" });
    await expect(new OllamaInterpreter(cfg, reply("")).interpret({ mode: "create", prompt: "x" })).rejects.toMatchObject({ kind: "refusal" });
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(new OllamaInterpreter(cfg, down).interpret({ mode: "create", prompt: "x" })).rejects.toBeInstanceOf(InterpreterError);
  });
});

describe("OllamaClassifier", () => {
  it("returns flags from the local model", async () => {
    const r = await new OllamaClassifier(cfg, reply(JSON.stringify({ flags: [{ category: "gambling", confidence: "high", path: null }] }))).classify({ stage: "prompt", texts: [{ path: "prompt", value: "x" }] });
    expect(r.signals).toEqual({ status: "ok", flags: [{ category: "gambling", confidence: "high" }] });
  });

  it("never throws: a server error, bad JSON or unreachable server is 'unavailable' (policy fails closed)", async () => {
    const texts = [{ path: "prompt", value: "x" }];
    expect((await new OllamaClassifier(cfg, reply("{}", 500)).classify({ stage: "prompt", texts })).signals).toEqual({ status: "unavailable" });
    expect((await new OllamaClassifier(cfg, reply("nope")).classify({ stage: "prompt", texts })).signals).toEqual({ status: "unavailable" });
    expect((await new OllamaClassifier(cfg, reply(JSON.stringify({ flags: [{ category: "made_up", confidence: "high", path: null }] }))).classify({ stage: "prompt", texts })).signals).toEqual({ status: "unavailable" });
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect((await new OllamaClassifier(cfg, down).classify({ stage: "prompt", texts })).signals).toEqual({ status: "unavailable" });
  });
});

describe("local provider: cost and privacy", () => {

  it("local models cost nothing; unknown hosted models are still priced at the maximum", () => {
    expect(priceOf("ollama:qwen2.5:7b")).toEqual({ input: 0, output: 0 });
    expect(estimateUsd([{ model: "ollama:llama3.2:3b", inputTokens: 5000, outputTokens: 2000, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 }])).toBe(0);
    expect(priceOf("some-hosted-model").output).toBeGreaterThan(0);
  });

  it("privacy notice and consent text say that nothing leaves the laptop, with Llama attribution", () => {
    const local = privacyConfig({ PROMPTPLAY_AI_PROVIDER: "ollama" });
    const all = privacyNotices(local).flatMap((n) => n.sections.flatMap((s) => s.paragraphs)).join("\n");
    expect(all).toMatch(/Er wordt niets naar een AI-dienst buiten deze laptop gestuurd/);
    expect(all).toMatch(/Nothing is sent to an AI service outside this laptop/);
    expect(all).toMatch(/Built with Llama/);
    expect(all).not.toMatch(/Gemini/);
    expect(aiConsentText(local).en).toMatch(/running on this laptop/);
    expect(aiConsentText(privacyConfig({})).en).toMatch(/Google Gemini/);
  });

  it("the provider defaults to Gemini; only the exact value 'ollama' selects local models", async () => {
    vi.stubEnv("PROMPTPLAY_AI_PROVIDER", "Ollama");
    const { serverConfig } = await import("@/server/config");
    expect(serverConfig().provider).toBe("gemini");
    vi.stubEnv("PROMPTPLAY_AI_PROVIDER", "ollama");
    expect(serverConfig().provider).toBe("ollama");
    expect(serverConfig().ollama).toMatchObject({ generationModel: "llama3.2:3b", classifierModel: "qwen2.5:7b", url: "http://127.0.0.1:11434" });
    vi.stubEnv("PROMPTPLAY_LOCAL_AI_ONLY", "true");
    vi.stubEnv("PROMPTPLAY_AI_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    expect(serverConfig().provider).toBe("ollama");
    expect(serverConfig().apiKey).toBeNull();
  });
});

it("passes an explicit disabled reasoning mode to local classification",async()=>{
 const f=reply(JSON.stringify({flags:[]}));
 const r=await new OllamaClassifier({...cfg,think:false},f).classify({stage:"prompt",texts:[{path:"prompt",value:"A coin race"}]});
 expect(r.signals.status).toBe("ok");
 const init=(f as unknown as {mock:{calls:[string,RequestInit][]}}).mock.calls[0]![1];
 expect(JSON.parse(String(init.body)).think).toBe(false);
});

it("isolates classifier memory and reasoning settings from generation",async()=>{
 const options={...cfg,numCtx:8192,think:true,classifierNumCtx:2048,classifierThink:false};
 const f=reply(JSON.stringify({flags:[]}));
 await new OllamaClassifier(options,f).classify({stage:"prompt",texts:[{path:"prompt",value:"A coin race"}]});
 const init=(f as unknown as {mock:{calls:[string,RequestInit][]}}).mock.calls[0]![1];const body=JSON.parse(String(init.body));
 expect(body.options.num_ctx).toBe(2048);expect(body.think).toBe(false);
 const gen=reply(JSON.stringify({spec:EXAMPLE_SPECS["coin-rush"]}));await new OllamaInterpreter(options,gen).interpret({mode:"create",prompt:"A coin race"});
 const g=JSON.parse(String((gen as unknown as {mock:{calls:[string,RequestInit][]}}).mock.calls[0]![1].body));expect(g.options.num_ctx).toBe(8192);expect(g.think).toBe(true);
});
it("loads only explicit local server prompt and classifier options",async()=>{
 vi.stubEnv("PROMPTPLAY_OLLAMA_NUM_CTX","8192");vi.stubEnv("PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_CTX","2048");vi.stubEnv("PROMPTPLAY_OLLAMA_CLASSIFIER_THINK","false");vi.stubEnv("PROMPTPLAY_OLLAMA_PROMPT_STYLE","compact");
 const {serverConfig}=await import("@/server/config");expect(serverConfig().ollama).toMatchObject({numCtx:8192,classifierNumCtx:2048,classifierThink:false,promptStyle:"compact"});
 vi.stubEnv("PROMPTPLAY_OLLAMA_PROMPT_STYLE","typo");vi.stubEnv("PROMPTPLAY_OLLAMA_CLASSIFIER_THINK","typo");expect(serverConfig().ollama.promptStyle).toBe("full");expect(serverConfig().ollama.classifierThink).toBeUndefined();
});
