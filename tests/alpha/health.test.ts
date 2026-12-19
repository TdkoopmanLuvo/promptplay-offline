import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GET } from "../../app/api/health/route";
import { resetAlphaStoreCache } from "@/server/alpha/store";

const configure = () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PROMPTPLAY_SESSION_SECRET", "s".repeat(32));
  vi.stubEnv("PROMPTPLAY_INVITE_PEPPER", "p".repeat(32));
  vi.stubEnv("PROMPTPLAY_INVITES", "t1:" + "a".repeat(64));
  vi.stubEnv("PROMPTPLAY_DATA_DIR", "/dev/null/unwritable");
};
let tempDir: string | undefined;
afterEach(() => { resetAlphaStoreCache(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); if (tempDir) rmSync(tempDir, { recursive: true, force: true }); tempDir = undefined; });

describe("public readiness", () => {
  it("returns only a healthy flag when access is configured and storage is writable", async () => {
    configure();
    tempDir = mkdtempSync(join(tmpdir(), "promptplay-health-"));
    vi.stubEnv("PROMPTPLAY_DATA_DIR", tempDir);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
  it("fails closed without production access configuration and exposes no details", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PROMPTPLAY_SESSION_SECRET", "");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: false });
  });
  it("returns 503 when its database is not writable", async () => {
    configure();
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });
});

describe("optional local AI readiness",()=>{
  function readyStore() {
    configure();
    tempDir=mkdtempSync(join(tmpdir(),"promptplay-health-ai-"));
    vi.stubEnv("PROMPTPLAY_DATA_DIR",tempDir);
    vi.stubEnv("PROMPTPLAY_LOCAL_AI_ONLY","true");
    vi.stubEnv("OLLAMA_URL","http://127.0.0.1:11435");
    vi.stubEnv("PROMPTPLAY_OLLAMA_GENERATION_MODEL","qwen2.5:1.5b");
    vi.stubEnv("PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL","qwen3:1.7b");
    vi.stubEnv("PROMPTPLAY_OLLAMA_ARENA_DESIGN_MODEL","promptplay-custom:arena-v1");
  }
  const request=()=>new Request("http://localhost/api/health?ai=1");
  it("checks local model presence without exposing model names",async()=>{
    readyStore();
    const fetcher=vi.fn().mockResolvedValue(Response.json({models:[{name:"qwen2.5:1.5b"},{name:"qwen3:1.7b"},{name:"promptplay-custom:arena-v1"}]}));
    vi.stubGlobal("fetch",fetcher);
    expect(await (await GET(request())).json()).toEqual({ok:true,ai:"ready"});
    expect(fetcher.mock.calls[0]![0]).toBe("http://127.0.0.1:11435/api/tags");
  });
  it("keeps the site healthy if a model is missing or Ollama is down",async()=>{
    readyStore();
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({models:[]})));
    expect(await (await GET(request())).json()).toEqual({ok:true,ai:"unavailable"});
    vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("offline")));
    expect(await (await GET(request())).json()).toEqual({ok:true,ai:"unavailable"});
    expect(await (await GET()).json()).toEqual({ok:true});
  });
  it("never probes a nonlocal endpoint",async()=>{
    readyStore();
    vi.stubEnv("OLLAMA_URL","https://external.example");
    const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
    expect(await (await GET(request())).json()).toEqual({ok:true,ai:"unavailable"});
    expect(fetcher).not.toHaveBeenCalled();
  });
});
