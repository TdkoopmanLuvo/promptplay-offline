/** Runs once when the Next.js server starts. In offline mode it refuses unsafe settings and blocks outbound fetches. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { isOffline, offlineProblems, installOfflineGuard } = await import("@/offline");
  if (!isOffline()) return;
  const problems = offlineProblems();
  if (problems.length) throw new Error(`PromptPlay offline mode cannot start:\n- ${problems.join("\n- ")}`);
  installOfflineGuard();
  console.log("[offline] PromptPlay offline mode: only this computer can be reached.");
}
