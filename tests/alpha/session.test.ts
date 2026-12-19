import { describe, expect, it } from "vitest";
import { alphaConfig, parseInvites } from "@/server/alpha/config";
import { hashCode, newInviteCode, normaliseCode, SESSION_TTL_SEC, signSession, testerForCode, verifySession } from "@/server/alpha/session";
import { alphaEnv, CODE_T1, CODE_T2, NOW } from "./helpers";

describe("alpha configuration", () => {
  it("the gate is always on in production, even without any configuration (fail closed)", () => {
    const cfg = alphaConfig({ NODE_ENV: "production" });
    expect(cfg.gateEnabled).toBe(true);
    expect(cfg.configured).toBe(false);
    expect(testerForCode(CODE_T1, cfg)).toBeNull();
  });

  it("in development/test the gate is off until invites are configured", () => {
    expect(alphaConfig({ NODE_ENV: "test" }).gateEnabled).toBe(false);
    expect(alphaConfig({ NODE_ENV: "development" }).gateEnabled).toBe(false);
    expect(alphaConfig(alphaEnv()).gateEnabled).toBe(true);
  });

  it.each([
    ["short session secret", { PROMPTPLAY_SESSION_SECRET: "too-short" }],
    ["short pepper", { PROMPTPLAY_INVITE_PEPPER: "too-short" }],
    ["secret equal to pepper", { PROMPTPLAY_SESSION_SECRET: "x".repeat(40), PROMPTPLAY_INVITE_PEPPER: "x".repeat(40) }],
    ["no invites", { PROMPTPLAY_INVITES: "" }],
  ])("is not configured with %s (nobody can sign in)", (_name, over) => {
    const cfg = alphaConfig({ ...alphaEnv(), NODE_ENV: "production", ...over });
    expect(cfg.configured).toBe(false);
    expect(testerForCode(CODE_T1, cfg)).toBeNull();
  });

  it("rejects malformed and duplicate invite entries", () => {
    const { invites, problems } = parseInvites(`t1:${"a".repeat(64)},bad,T2:${"b".repeat(64)},t1:${"c".repeat(64)},t3:xyz`);
    expect(invites.map((i) => i.tid)).toEqual(["t1"]);
    expect(problems.length).toBe(4);
  });
});

describe("invite codes", () => {
  it("new codes carry ≥128 bits, are grouped and differ every time", () => {
    const a = newInviteCode();
    const b = newInviteCode();
    expect(a).not.toBe(b);
    expect(normaliseCode(a)).toMatch(/^[A-HJ-NP-Z2-9]{26}$/);
    expect(a).toMatch(/^([A-Z0-9]{4}-){6}[A-Z0-9]{2}$/);
  });

  it("valid codes map to their tester; case and separators do not matter", () => {
    const cfg = alphaConfig(alphaEnv());
    expect(testerForCode(CODE_T1, cfg)).toBe("t1");
    expect(testerForCode(CODE_T2.toLowerCase().replace(/-/g, " "), cfg)).toBe("t2");
  });

  it("wrong, empty, truncated and oversized codes are rejected", () => {
    const cfg = alphaConfig(alphaEnv());
    for (const c of ["", "AAAA-BBBB", CODE_T1.slice(0, -1), `${CODE_T1}X`, "Z".repeat(500)]) expect(testerForCode(c, cfg)).toBeNull();
  });

  it("only hashes are configured — the plain code never appears in the configuration", () => {
    const env = alphaEnv();
    expect(env.PROMPTPLAY_INVITES).not.toContain(normaliseCode(CODE_T1));
    expect(env.PROMPTPLAY_INVITES).toContain(hashCode(CODE_T1, env.PROMPTPLAY_INVITE_PEPPER!));
  });
});

describe("signed session cookies", () => {
  const cfg = () => alphaConfig(alphaEnv());

  it("a signed session verifies and carries the tester id and consent time", () => {
    const s = verifySession(signSession("t1", NOW, cfg()), NOW + 10, cfg());
    expect(s).toMatchObject({ tid: "t1", iat: NOW, exp: NOW + SESSION_TTL_SEC, consentAt: NOW });
  });

  it("rejects tampered payloads and signatures", () => {
    const c = signSession("t1", NOW, cfg());
    const [body, sig] = c.split(".");
    const forged = Buffer.from(JSON.stringify({ v: 1, tid: "t2", iat: NOW, exp: NOW + 999999, consentAt: NOW })).toString("base64url");
    expect(verifySession(`${forged}.${sig}`, NOW, cfg())).toBeNull();
    expect(verifySession(`${body}.${sig!.slice(0, -2)}AA`, NOW, cfg())).toBeNull();
    expect(verifySession(`${body}`, NOW, cfg())).toBeNull();
    expect(verifySession(`${body}.${sig}.x`, NOW, cfg())).toBeNull();
    expect(verifySession("", NOW, cfg())).toBeNull();
    expect(verifySession("x".repeat(5000), NOW, cfg())).toBeNull();
  });

  it("rejects a cookie signed with another secret", () => {
    const other = alphaConfig({ ...alphaEnv(), PROMPTPLAY_SESSION_SECRET: "another-secret-another-secret-123456" });
    expect(verifySession(signSession("t1", NOW, other), NOW, cfg())).toBeNull();
  });

  it("expires after 14 days", () => {
    const c = signSession("t1", NOW, cfg());
    expect(verifySession(c, NOW + SESSION_TTL_SEC - 1, cfg())).not.toBeNull();
    expect(verifySession(c, NOW + SESSION_TTL_SEC, cfg())).toBeNull();
  });

  it("is revoked as soon as the tester id is removed from PROMPTPLAY_INVITES", () => {
    const c = signSession("t2", NOW, cfg());
    const withoutT2 = alphaConfig({ ...alphaEnv(), PROMPTPLAY_INVITES: alphaEnv().PROMPTPLAY_INVITES!.split(",").filter((e) => !e.startsWith("t2:")).join(",") });
    expect(verifySession(c, NOW, withoutT2)).toBeNull();
  });

  it("cannot be issued or verified when access is not configured", () => {
    const off = alphaConfig({ NODE_ENV: "production" });
    expect(() => signSession("t1", NOW, off)).toThrow();
    expect(verifySession(signSession("t1", NOW, cfg()), NOW, off)).toBeNull();
  });
});
