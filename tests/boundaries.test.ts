import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** Module boundary rules from docs/ARCHITECTURE.md. */

const ROOT = join(import.meta.dirname, "..");
const SRC = join(ROOT, "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

function imports(file: string): string[] {
  const src = readFileSync(file, "utf8");
  return [...src.matchAll(/(?:import|export)[^'"]*from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
}

const RULES: Record<string, { allowed: string[]; forbiddenGlobals?: RegExp }> = {
  mechanics: { allowed: [] },
  // i18n: the fixed texts in Dutch or English (src/i18n/lang.ts, no dependencies).
  spec: { allowed: ["mechanics", "spec", "zod", "i18n"] },
  safety: { allowed: ["safety", "mechanics", "spec", "@noble/hashes"] },
  boundaries: { allowed: ["safety"] },
  engine: {
    allowed: ["engine", "spec", "mechanics", "i18n"],
    forbiddenGlobals: /\b(window|document|localStorage|fetch|Date\.now|Math\.random|performance\.now|requestAnimationFrame)\b/,
  },
};

function moduleOf(spec: string, file: string): string {
  if (spec.startsWith("@/")) return spec.slice(2).split("/")[0]!;
  if (spec.startsWith(".")) {
    const abs = join(file, "..", spec);
    return relative(SRC, abs).split("/")[0]!;
  }
  // Package root: "@scope/name" or "name".
  const parts = spec.split("/");
  return spec.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]!;
}

describe("module boundaries", () => {
  for (const [mod, rule] of Object.entries(RULES)) {
    it(`${mod} only imports from ${rule.allowed.join(", ") || "nothing"}`, () => {
      const dir = join(SRC, mod);
      for (const f of files(dir)) {
        for (const spec of imports(f)) {
          const target = moduleOf(spec, f);
          expect(rule.allowed, `${relative(ROOT, f)} imports ${spec}`).toContain(target);
        }
        if (rule.forbiddenGlobals) {
          const code = readFileSync(f, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
          expect(code, relative(ROOT, f)).not.toMatch(rule.forbiddenGlobals);
        }
      }
    });
  }
});

describe("plain-text rendering", () => {
  it("no component renders raw HTML", () => {
    const dirs = [join(ROOT, "app"), join(SRC, "ui"), join(SRC, "render")];
    for (const f of dirs.flatMap(files)) {
      expect(readFileSync(f, "utf8"), relative(ROOT, f)).not.toMatch(/dangerouslySetInnerHTML|innerHTML\s*=/);
    }
  });
});

describe("safety layer independence", () => {
  it("safety imports spec only as types, and never engine, ai, ui or render", () => {
    for (const f of files(join(SRC, "safety"))) {
      const src = readFileSync(f, "utf8");
      for (const line of src.split("\n").filter((l) => /from\s+["']@\/spec/.test(l))) {
        expect(line, relative(ROOT, f)).toMatch(/^import type /);
      }
    }
  });

  it("no child-safety logic is scattered into the engine or UI", () => {
    const dirs = [join(SRC, "engine"), join(SRC, "ui"), join(SRC, "render"), join(ROOT, "app")];
    for (const f of dirs.flatMap(files)) {
      expect(readFileSync(f, "utf8"), relative(ROOT, f)).not.toMatch(/\b(AgeTier|ageTier|CHILD|YOUNG_TEEN|ContentRating)\b/);
    }
  });
});

describe("API keys and AI providers stay server-side", () => {
  const clientDirs = [join(SRC, "ui"), join(SRC, "render"), join(SRC, "engine"), join(SRC, "spec"), join(SRC, "safety"), join(SRC, "pipeline")];
  const clientFiles = [...clientDirs.flatMap(files), join(ROOT, "app", "page.tsx"), join(ROOT, "app", "layout.tsx")];

  it("client-reachable code never imports the SDK, provider implementations or server modules", () => {
    for (const f of clientFiles) {
      for (const spec of imports(f)) {
        expect(spec, relative(ROOT, f)).not.toMatch(/^@google\/genai|^@anthropic-ai\/|^@\/server|^@\/ai\/gemini/);
      }
      expect(readFileSync(f, "utf8"), relative(ROOT, f)).not.toMatch(/GEMINI_API_KEY|ANTHROPIC_API_KEY|process\.env\.(?!NODE_ENV)/);
    }
  });

  it("provider implementations and server modules are marked server-only", () => {
    const serverFiles = [...files(join(SRC, "server")), ...files(join(SRC, "ai")).filter((f) => /gemini/.test(f))];
    expect(serverFiles.length).toBeGreaterThan(0);
    for (const f of serverFiles) expect(readFileSync(f, "utf8"), relative(ROOT, f)).toMatch(/^import "server-only";/m);
  });

  it("the built client bundle contains no key material or provider code (when a build exists)", () => {
    const staticDir = join(ROOT, ".next", "static");
    if (!existsSync(staticDir)) return; // no build present — run `npm run build` first to exercise this check
    const all = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? all(p) : p.endsWith(".js") ? [p] : [];
      });
    const bundle = all(staticDir);
    expect(bundle.length).toBeGreaterThan(0);
    for (const f of bundle) {
      const js = readFileSync(f, "utf8");
      expect(js, relative(ROOT, f)).not.toMatch(/AIza[0-9A-Za-z_-]{35}|GEMINI_API_KEY|x-goog-api-key|generativelanguage\.googleapis\.com|You are the game developer inside promptplay|child-safety classifier/);
    }
  });
});
