export const ACCESS_REQUEST_TIMEOUT_MS = 30_000;
export type AccessError = "invalid_code" | "consent_required" | "adult_required" | "too_many_attempts" | "network" | "timeout";
export type AccessResult = { ok: true } | { ok: false; error: AccessError };

/** No storage, logging or automatic retry of invitation codes. */
export async function requestAccess(input: { code: string; adult: boolean; school?: boolean; privacy: boolean }): Promise<AccessResult> {
  if ((!input.adult && input.school !== true) || !input.privacy) return { ok: false, error: "consent_required" };
  if (!input.code.trim()) return { ok: false, error: "invalid_code" };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<AccessResult>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, error: "timeout" });
    }, ACCESS_REQUEST_TIMEOUT_MS);
  });
  const operation = async (): Promise<AccessResult> => {
    try {
      const response = await fetch("/api/access", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input), signal: controller.signal,
      });
      if (response.status === 429) return { ok: false, error: "too_many_attempts" };
      const body: unknown = await response.json().catch(() => null);
      const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
      if (response.ok) return data.ok === true ? { ok: true } : { ok: false, error: "network" };
      const error = data.error;
      return { ok: false, error: error === "invalid_code" || error === "consent_required" || error === "adult_required" || error === "too_many_attempts" ? error : "network" };
    } catch {
      return { ok: false, error: "network" };
    }
  };
  try {
    return await Promise.race([operation(), deadline]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
