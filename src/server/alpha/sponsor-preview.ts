import "server-only";

/** Tester ids allowed to open /sponsor-preview; empty (the default) means nobody, so regular testers never see it. */
export function previewTesters(env: Record<string, string | undefined> = process.env): string[] {
  return (env.PROMPTPLAY_SPONSOR_PREVIEW_TESTERS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Fixed QA setup for CI only: `?setup=calm` is honoured only when PROMPTPLAY_SPONSOR_PREVIEW_QA=1.
 * Production never sets it, so players always get the normal game.
 */
export function qaSetup(param: unknown, env: Record<string, string | undefined> = process.env): "calm" | null {
  return env.PROMPTPLAY_SPONSOR_PREVIEW_QA === "1" && param === "calm" ? "calm" : null;
}
