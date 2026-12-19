import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashCode } from "@/server/alpha/session";

/** Every test run stores alpha data in its own temporary directory, never in the project. */
export const TEST_DATA_DIR = mkdtempSync(join(tmpdir(), "promptplay-alpha-test-"));

/** Fictional test secrets and invite codes — never real values. */
export const TEST_SESSION_SECRET = "test-session-secret-0123456789-abcdef";
export const TEST_PEPPER = "test-invite-pepper-0123456789-abcdefgh";
export const CODE_T1 = "ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-23";
export const CODE_T2 = "2345-6789-ABCD-EFGH-JKLM-NPQR-ST";
export const NOW = 1_800_000_000;

export function alphaEnv(over: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: "test",
    PROMPTPLAY_SESSION_SECRET: TEST_SESSION_SECRET,
    PROMPTPLAY_INVITE_PEPPER: TEST_PEPPER,
    PROMPTPLAY_INVITES: `t1:${hashCode(CODE_T1, TEST_PEPPER)},t2:${hashCode(CODE_T2, TEST_PEPPER)}`,
    PROMPTPLAY_DATA_DIR: TEST_DATA_DIR,
    ...over,
  };
}
