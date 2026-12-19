import { createServer } from "node:net";
import { connect } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alphaConfig } from "@/server/alpha/config";
import { requireTester } from "@/server/alpha/guard";
import { buildMessage, smtpSend } from "@/server/alpha/mail";
import { SESSION_COOKIE, signSession } from "@/server/alpha/session";
import { alphaEnv, TEST_DATA_DIR } from "./helpers";

/**
 * Closed access: request (no access) → admin list (+ a note to info@getluvo.nl when mail is set up) → the admin
 * approves with a personal, revocable invitation code → sign in → revoke. Plus abuse, duplicates and no-mail.
 */

const OUTBOX = join(TEST_DATA_DIR, "mail-outbox.jsonl");
let ipN = 0;
const nextIp = () => `203.0.113.${(ipN++ % 250) + 1}`;
const post = (url: string, body: unknown, opts: { cookie?: string; ip?: string; origin?: string } = {}) =>
  new Request(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body), headers: { "x-forwarded-for": opts.ip ?? nextIp(), host: "localhost", ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.origin ? { origin: opts.origin } : {}) } });
const mails = () => (existsSync(OUTBOX) ? readFileSync(OUTBOX, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string; subject: string; text: string }) : []);
const cookieOf = (res: Response) => res.headers.get("set-cookie")?.split(";")[0] ?? "";
const admin = () => `${SESSION_COOKIE}=${signSession("t1", Math.floor(Date.now() / 1000), alphaConfig())}`;
const ask = (email: string, extra: Record<string, unknown> = {}, ip?: string) => requestRoute.POST(post("/api/access/request", { email, adult: true, privacy: true, ...extra }, { ip }));

let requestRoute: typeof import("../../app/api/access/request/route");
let accessRoute: typeof import("../../app/api/access/route");
let adminRoute: typeof import("../../app/api/admin/access/route");
let proxy: typeof import("../../proxy").proxy;
let mod: typeof import("@/server/alpha/accounts");

async function load(env: Record<string, string> = {}) {
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(alphaEnv({ PROMPTPLAY_ADMIN_TESTERS: "t1", ...env }))) vi.stubEnv(k, v as string);
  requestRoute = await import("../../app/api/access/request/route");
  accessRoute = await import("../../app/api/access/route");
  adminRoute = await import("../../app/api/admin/access/route");
  ({ proxy } = await import("../../proxy"));
  mod = await import("@/server/alpha/accounts");
}
beforeEach(() => load({ PROMPTPLAY_MAIL_OUTBOX: "1" }));
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
const store = () => mod.accessStore()!;
const idOf = (email: string) => store().requestByEmail(email)!.id;
const signIn = (code: string) => accessRoute.POST(post("/api/access", { code, adult: true, privacy: true }));
const opens = (cookie: string, path = "/music/video") => proxy(new NextRequest(`http://localhost${path}`, { headers: { cookie } })).headers.get("x-middleware-next") === "1";

describe("closed access: requests and personal invitations", () => {
  it("a request gives no access, lands in the admin list and notifies info@getluvo.nl; approving gives a code that signs in", async () => {
    const email = "Anna.Test@Example.NL ";
    const res = await ask(email);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const norm = "anna.test@example.nl";
    const req = store().requestByEmail(norm)!;
    expect(req).toMatchObject({ status: "pending", notified: true });
    const note = mails().filter((m) => m.to === "info@getluvo.nl").pop()!;
    expect(note.text).toContain(norm);
    // The admin link stands alone on its line, with no period after it (a mail app opened ".../admin/access.").
    expect(note.text).toMatch(/\nhttps:\/\/play\.getluvo\.nl\/admin\/access\n/);
    expect(mails().some((m) => m.to === norm)).toBe(false); // nothing is mailed to the requester
    // The admin approves: a personal code (shown once).
    const ok = await adminRoute.POST(post("/api/admin/access", { action: "approve", id: req.id }, { cookie: admin() }));
    const { code, mailed } = (await ok.json()) as { code: string; mailed: boolean };
    expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{1,4})+$/);
    // since 5 Dec 2026 the person gets the code by mail, once (only after approval, never at request time)
    expect(mailed).toBe(true);
    const invites = mails().filter((m) => m.to === norm);
    expect(invites).toHaveLength(1);
    expect(invites[0]!.text).toContain(`/access#code=${encodeURIComponent(code)}`);
    const login = await signIn(code);
    expect(login.status).toBe(200);
    const cookie = cookieOf(login);
    expect(opens(cookie)).toBe(true);
    expect(requireTester(new Request("http://localhost/api/rooms", { headers: { cookie } })).ok).toBe(true);
    // Taking access away works at once, also for the open session; the code no longer signs in.
    await adminRoute.POST(post("/api/admin/access", { action: "reject", id: req.id }, { cookie: admin() }));
    expect(opens(cookie)).toBe(false);
    expect((await signIn(code)).status).toBe(401);
    // Giving access again makes a new code; the old one stays dead.
    const again = (await (await adminRoute.POST(post("/api/admin/access", { action: "approve", id: req.id }, { cookie: admin() }))).json()) as { code: string };
    expect(again.code).not.toBe(code);
    expect((await signIn(code)).status).toBe(401);
    expect((await signIn(again.code)).status).toBe(200);
  });

  it("duplicate requests: one entry, one notification, the same answer", async () => {
    const email = "twice@example.org";
    await ask(email);
    const notes = () => mails().filter((m) => m.to === "info@getluvo.nl" && m.text.includes(email)).length;
    expect(notes()).toBe(1);
    for (let i = 0; i < 3; i++) expect(await (await ask(email.toUpperCase())).json()).toEqual({ ok: true });
    expect(notes()).toBe(1);
    expect(store().requests().filter((r) => r.email === email)).toHaveLength(1);
    expect(store().requestByEmail(email)!.repeats).toBe(3);
    // Approved or rejected addresses that ask again: same answer, no change, no notification.
    await adminRoute.POST(post("/api/admin/access", { action: "reject", id: idOf(email) }, { cookie: admin() }));
    expect(await (await ask(email)).json()).toEqual({ ok: true });
    expect(store().requestByEmail(email)!.status).toBe("rejected");
    expect(notes()).toBe(1);
  });

  it("abuse: bad input, missing consent, bots (hidden field), other sites, floods from one address, big bodies", async () => {
    expect((await requestRoute.POST(post("/api/access/request", { email: "not-an-address", adult: true, privacy: true }))).status).toBe(400);
    expect((await requestRoute.POST(post("/api/access/request", { email: "a@example.org", adult: true }))).status).toBe(400);
    expect((await requestRoute.POST(post("/api/access/request", { email: "x".repeat(300) + "@example.org", adult: true, privacy: true }))).status).toBe(400);
    expect((await requestRoute.POST(new Request("http://localhost/api/access/request", { method: "POST", body: "x".repeat(5_000), headers: { "x-forwarded-for": nextIp() } }))).status).toBe(400);
    expect((await requestRoute.POST(post("/api/access/request", { email: "evil@example.org", adult: true, privacy: true }, { origin: "https://evil.example" }))).status).toBe(403);
    expect(await (await ask("bot@example.org", { website: "http://spam" })).json()).toEqual({ ok: true });
    expect(store().requestByEmail("bot@example.org")).toBeNull(); // bot: dropped silently
    const ip = "198.51.100.77";
    for (let i = 0; i < 5; i++) expect((await ask(`flood${i}@example.org`, {}, ip)).status).toBe(200);
    expect((await ask("flood5@example.org", {}, ip)).status).toBe(429);
    expect(store().requestByEmail("flood5@example.org")).toBeNull();
    // Header injection in the notification is impossible: the address is validated before it is used.
    expect((await ask("a@example.org\r\nBcc: x@evil.example")).status).toBe(400);
  });

  it("a daily cap keeps a flood from filling the list (same answer, nothing stored)", () => {
    const s = store();
    const t = 2_000_000_000; // a day of its own, so only these requests count
    const kinds = Array.from({ length: mod.REQUESTS_PER_DAY + 5 }, (_, i) => s.addRequest(`cap-${i}@flood.example`, t).kind);
    expect(kinds.filter((k) => k === "new")).toHaveLength(mod.REQUESTS_PER_DAY);
    expect(kinds.slice(-5)).toEqual(["dropped", "dropped", "dropped", "dropped", "dropped"]);
    for (const r of s.requests().filter((r) => r.email.endsWith("@flood.example"))) s.deleteRequest(r.id);
  });

  it("without mail the list still works, and it says that the notification is missing", async () => {
    await load({}); // no PROMPTPLAY_MAIL_OUTBOX and no SMTP settings
    const email = "nomail@example.org";
    expect(await (await ask(email)).json()).toEqual({ ok: true });
    expect(store().requestByEmail(email)).toMatchObject({ status: "pending", notified: false });
    const ok = await adminRoute.POST(post("/api/admin/access", { action: "approve", id: idOf(email) }, { cookie: admin() }));
    expect(ok.status).toBe(200);
  });

  it("the admin API answers 404 without a session, 403 not_admin to a signed-in non-admin, and refuses other sites", async () => {
    await ask("someone@example.org");
    const id = idOf("someone@example.org");
    expect((await adminRoute.POST(post("/api/admin/access", { action: "approve", id }))).status).toBe(404);
    const t2 = `${SESSION_COOKIE}=${signSession("t2", Math.floor(Date.now() / 1000), alphaConfig())}`;
    const notAdmin = await adminRoute.POST(post("/api/admin/access", { action: "approve", id }, { cookie: t2 }));
    expect(notAdmin.status).toBe(403);
    expect(await notAdmin.json()).toEqual({ error: "not_admin" });
    expect((await adminRoute.POST(post("/api/admin/access", { action: "reject", id }, { cookie: admin(), origin: "https://evil.example" }))).status).toBe(403);
    expect(store().requestByEmail("someone@example.org")!.status).toBe("pending");
  });

  it("existing testers with an invitation code keep access; the admin can revoke and restore one at once", async () => {
    const t2 = `${SESSION_COOKIE}=${signSession("t2", Math.floor(Date.now() / 1000), alphaConfig())}`;
    expect(opens(t2, "/")).toBe(true);
    await adminRoute.POST(post("/api/admin/access", { action: "revoke-tester", tid: "t2" }, { cookie: admin() }));
    expect(opens(t2, "/")).toBe(false);
    await adminRoute.POST(post("/api/admin/access", { action: "restore-tester", tid: "t2" }, { cookie: admin() }));
    expect(opens(t2, "/")).toBe(true);
    expect((await adminRoute.POST(post("/api/admin/access", { action: "revoke-tester", tid: "t1" }, { cookie: admin() }))).status).toBe(409);
  });

  it("deleting a request removes the address and ends access", async () => {
    const email = "gone@example.org";
    await ask(email);
    const { code } = (await (await adminRoute.POST(post("/api/admin/access", { action: "approve", id: idOf(email) }, { cookie: admin() }))).json()) as { code: string };
    const cookie = cookieOf(await signIn(code));
    await adminRoute.POST(post("/api/admin/access", { action: "delete", id: idOf(email) }, { cookie: admin() }));
    expect(store().requestByEmail(email)).toBeNull();
    expect(opens(cookie)).toBe(false);
  });

  it("rooms refuse requests without a session, even when the proxy is bypassed", async () => {
    const rooms = await import("../../app/api/rooms/route");
    const res = await rooms.POST(new NextRequest("http://localhost/api/rooms", { method: "POST", body: JSON.stringify({ action: "create" }), headers: { "content-type": "application/json" } }));
    expect(res.status).toBe(401);
  });

  it("stores only the address, a status, times, the notification flag and a repeat count; codes only as a hash", async () => {
    const email = "data@example.org";
    await ask(email);
    const { code } = (await (await adminRoute.POST(post("/api/admin/access", { action: "approve", id: idOf(email) }, { cookie: admin() }))).json()) as { code: string };
    const db = (store() as unknown as { store: { db: { prepare: (s: string) => { all: () => Record<string, unknown>[] } } } }).store.db;
    expect(db.prepare("PRAGMA table_info(access_requests)").all().map((c) => c.name).sort()).toEqual(["created_at", "decided_at", "email", "id", "notified", "repeats", "status"]);
    const raw = JSON.stringify(db.prepare("SELECT * FROM personal_invites").all());
    expect(raw).not.toContain(code);
    expect(raw).not.toContain(code.replace(/-/g, ""));
  });
});

describe("mail", () => {
  it("builds a plain UTF-8 message without header injection", () => {
    const m = buildMessage({ to: "a@example.org", subject: "Hallo\r\nBcc: x@evil", text: "Café" }, "info@getluvo.nl");
    expect(m).not.toMatch(/\r\nBcc:/);
    expect(m).toContain("From: PromptPlay <info@getluvo.nl>");
    expect(() => buildMessage({ to: "a@example.org>\r\nBcc: x@evil", subject: "x", text: "y" }, "info@getluvo.nl")).toThrow();
  });

  it("speaks SMTP: EHLO, AUTH PLAIN, MAIL, RCPT, DATA with dot-stuffing, QUIT", async () => {
    const seen: string[] = [];
    const server = createServer((s) => {
      s.on("error", () => {});
      s.write("220 test ESMTP\r\n");
      let buf = ""; let data = false;
      s.on("data", (c) => {
        buf += c.toString();
        let i;
        while ((i = buf.indexOf("\r\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (data) { if (line === ".") { data = false; s.write("250 queued\r\n"); } else seen.push("D:" + line); continue; }
          seen.push(line.split(" ")[0]!);
          if (line.startsWith("EHLO")) s.write("250-test\r\n250 AUTH PLAIN\r\n");
          else if (line.startsWith("AUTH")) s.write(line.endsWith(Buffer.from("\0u@getluvo.nl\0pw").toString("base64")) ? "235 ok\r\n" : "535 no\r\n");
          else if (line.startsWith("DATA")) { data = true; s.write("354 go\r\n"); }
          else if (line.startsWith("QUIT")) { s.write("221 bye\r\n"); s.end(); }
          else s.write("250 ok\r\n");
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    const cfg = { host: "127.0.0.1", port, user: "u@getluvo.nl", pass: "pw", from: "u@getluvo.nl" };
    await smtpSend(cfg, { to: "a@example.org", subject: "Code", text: "x" }, () => connect(port, "127.0.0.1"));
    expect(seen.filter((l) => !l.startsWith("D:"))).toEqual(["EHLO", "AUTH", "MAIL", "RCPT", "DATA", "QUIT"]);
    await expect(smtpSend({ ...cfg, pass: "wrong" }, { to: "a@example.org", subject: "Code", text: "x" }, () => connect(port, "127.0.0.1"))).rejects.toThrow(/535/);
    server.close();
  });
});


describe("the personal code mail (5 Dec 2026)", () => {
  it("carries the link and the code, and says it is sent once", async () => {
    const { mails } = await import("@/server/alpha/mail");
    const m = mails.invite("lena@example.com", "ABCD-EFGH-2345");
    expect(m.to).toBe("lena@example.com");
    expect(m.subject).toBe("Je toegang tot PromptPlay");
    expect(m.text).toContain("/access#code=ABCD-EFGH-2345");
    expect(m.text).toContain("ABCD-EFGH-2345\n");
    expect(m.text).toMatch(/één keer/);
    expect(m.text).not.toMatch(/nieuwsbrief aan|aanmelden voor/);
  });
});

describe("klasmodus: codes for a class group", () => {
  const until = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const create = (body: Record<string, unknown>, cookie = admin()) => adminRoute.POST(post("/api/admin/access", { action: "create-class", ...body }, { cookie }));

  it("the admin makes codes for a class at once; each signs in; ending the class stops all of them, also open sessions", async () => {
    const res = await create({ name: "Herman Brood HipHop", count: 3, until: until(3) });
    expect(res.status).toBe(200);
    const { codes, group } = (await res.json()) as { codes: string[]; group: { id: string; codes: number; active: number } };
    expect(codes).toHaveLength(3);
    expect(new Set(codes).size).toBe(3);
    expect(group).toMatchObject({ codes: 3, active: 3 });
    // Class codes are not mixed into the personal list of requests.
    expect(store().invites().some((i) => i.classId)).toBe(false);
    const cookies: string[] = [];
    for (const code of codes) {
      const login = await signIn(code);
      expect(login.status).toBe(200);
      cookies.push(cookieOf(login));
    }
    expect(cookies.every((c) => opens(c))).toBe(true);
    expect(store().anyClassActive(Math.floor(Date.now() / 1000))).toBe(true);
    const end = await adminRoute.POST(post("/api/admin/access", { action: "revoke-class", id: group.id }, { cookie: admin() }));
    expect(end.status).toBe(200);
    expect(cookies.some((c) => opens(c))).toBe(false);
    expect((await signIn(codes[0]!)).status).toBe(401);
    expect(store().classGroup(group.id)).toMatchObject({ active: 0 });
  });

  it("codes stop by themselves after the end date, and are deleted 30 days later", async () => {
    const { codes, group } = (await (await create({ name: "Klas 1", count: 1, until: until(0) })).json()) as { codes: string[]; group: { id: string; expiresAt: number } };
    const cookie = cookieOf(await signIn(codes[0]!));
    expect(opens(cookie)).toBe(true);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime((group.expiresAt + 1) * 1000);
    expect(opens(cookie)).toBe(false);
    expect((await signIn(codes[0]!)).status).toBe(401);
    store().purge(group.expiresAt + 31 * 86_400);
    expect(store().classGroup(group.id)).toBeNull();
  });

  it("refuses bad input, too many codes, dates in the past or too far ahead, and non-admins", async () => {
    expect((await create({ name: "x", count: 3, until: until(2) })).status).toBe(400);
    expect((await create({ name: "<script>", count: 3, until: until(2) })).status).toBe(400);
    expect((await create({ name: "Klas", count: 41, until: until(2) })).status).toBe(400);
    expect((await create({ name: "Klas", count: 0, until: until(2) })).status).toBe(400);
    expect((await create({ name: "Klas", count: 3, until: until(-2) })).status).toBe(400);
    expect((await create({ name: "Klas", count: 3, until: until(200) })).status).toBe(400);
    expect((await create({ name: "Klas", count: 3, until: "2027-02-30" })).status).toBe(400);
    const notAdmin = `${SESSION_COOKIE}=${signSession("t2", Math.floor(Date.now() / 1000), alphaConfig())}`;
    expect((await create({ name: "Klas", count: 3, until: until(2) }, notAdmin)).status).not.toBe(200);
  });

  it("the end date is the end of that day in Amsterdam, winter and summer", () => {
    expect(new Date(mod.endOfDayAmsterdam("2027-02-16")! * 1000).toISOString()).toBe("2027-02-16T22:59:59.000Z");
    expect(new Date(mod.endOfDayAmsterdam("2027-06-16")! * 1000).toISOString()).toBe("2027-06-16T21:59:59.000Z");
    expect(mod.endOfDayAmsterdam("16-02-2027")).toBeNull();
  });
});

describe("jeugdmodus: school codes for pupils under 18 (10 Dec 2026)", () => {
  const until = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const create = (body: Record<string, unknown>) => adminRoute.POST(post("/api/admin/access", { action: "create-class", ...body }, { cookie: admin() }));
  const signInPupil = (code: string, extra: Record<string, unknown> = {}) => accessRoute.POST(post("/api/access", { code, adult: false, school: true, privacy: true, ...extra }));

  it("a youth group needs the school's consent confirmation; its codes sign in pupils who say they are under 18", async () => {
    expect((await create({ name: "Klas 2B", count: 2, until: until(3), youth: true })).status).toBe(400);
    const res = await create({ name: "Klas 2B", count: 2, until: until(3), youth: true, schoolConsent: true });
    expect(res.status).toBe(200);
    const { codes, group } = (await res.json()) as { codes: string[]; group: { id: string; youth: boolean } };
    expect(group.youth).toBe(true);
    const login = await signInPupil(codes[0]!);
    expect(login.status).toBe(200);
    const tid = store().tidForCode(codes[0]!)!;
    expect(store().youthTester(tid)).toBe(true);
    expect(mod.isYouth(tid)).toBe(true);
    // An adult in the same group may still confirm 18+.
    expect((await signIn(codes[1]!)).status).toBe(200);
  });

  it("an ordinary code does not sign in someone under 18, and neither box ticked is refused", async () => {
    const { codes } = (await (await create({ name: "Volwassenen", count: 1, until: until(3) })).json()) as { codes: string[] };
    const res = await signInPupil(codes[0]!);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "adult_required" });
    expect((await accessRoute.POST(post("/api/access", { code: codes[0], adult: false, privacy: true }))).status).toBe(400);
    expect(mod.isYouth(store().tidForCode(codes[0]!)!)).toBe(false);
  });

  it("pupils never reach the cloud AI provider; adults and the local AI are not affected (11 Dec 2026)", async () => {
    const guard = await import("@/server/alpha/guard");
    const { codes } = (await (await create({ name: "Klas 4A", count: 1, until: until(3), youth: true, schoolConsent: true })).json()) as { codes: string[] };
    expect((await signInPupil(codes[0]!)).status).toBe(200);
    const pupil = store().tidForCode(codes[0]!)!;
    expect(guard.youthCloudAiBlocked(pupil, "gemini")).toBe(true);
    expect(guard.youthCloudAiBlocked(pupil, "ollama")).toBe(false);
    expect(guard.youthCloudAiBlocked("t1", "gemini")).toBe(false);
  });

  it("pupils cannot publish a fan game, change one, or go on a public ranking", async () => {
    vi.stubEnv("PROMPTPLAY_FAN_PAGES", "true");
    const { codes } = (await (await create({ name: "Klas 3C", count: 1, until: until(3), youth: true, schoolConsent: true })).json()) as { codes: string[] };
    const cookie = cookieOf(await signInPupil(codes[0]!));
    const campaigns = await import("../../app/api/fan-campaigns/route");
    const one = await import("../../app/api/fan-campaigns/[id]/route");
    const board = await import("../../app/api/fan-public/[id]/board/route");
    const publish = await campaigns.POST(post("/api/fan-campaigns", { title: "x" }, { cookie }));
    expect(publish.status).toBe(403);
    expect(await publish.json()).toMatchObject({ error: "youth_not_public" });
    const list = new Request("http://localhost/api/fan-campaigns/f-1", { method: "PATCH", body: JSON.stringify({ listed: true }), headers: { cookie } });
    expect((await one.PATCH(list, { params: Promise.resolve({ id: "f-1" }) })).status).toBe(403);
    const run = await board.POST(post("/api/fan-public/f-1/board", { name: "Snelle Vos 42", levels: [] }, { cookie }), { params: Promise.resolve({ id: "f-1" }) });
    expect(run.status).toBe(403);
    // An adult is not stopped by the youth check (the game does not exist, so: not found).
    const adult = await board.POST(post("/api/fan-public/f-1/board", { name: "Snelle Vos 42", levels: [] }, { cookie: admin() }), { params: Promise.resolve({ id: "f-1" }) });
    expect(adult.status).not.toBe(403);
  });
});

describe("playing with friends at home (10 Dec 2026)", () => {
  const roomReq = (body: unknown, cookie?: string) => new NextRequest("http://localhost/api/rooms", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) } });

  it("with fan pages on, a friend joins a room by its invite link without a code; starting a room still needs one", async () => {
    vi.stubEnv("PROMPTPLAY_FAN_PAGES", "true");
    const rooms = await import("../../app/api/rooms/route");
    expect((await rooms.POST(roomReq({ action: "create" }))).status).toBe(401);
    const made = await rooms.POST(roomReq({ action: "create" }, admin()));
    expect(made.status).toBe(200);
    const { roomId } = (await made.json()) as { roomId: string };
    const joined = await rooms.POST(roomReq({ action: "join", roomId }));
    expect(joined.status).toBe(200);
    expect(await joined.json()).toMatchObject({ roomId, playerId: 1 });
    expect((await rooms.POST(roomReq({ action: "set_music", roomId, token: "x", music: null }))).status).toBe(401);
    // A guessed room id does not exist.
    expect((await rooms.POST(roomReq({ action: "join", roomId: "0".repeat(32) }))).status).toBe(404);
    expect(proxy(new NextRequest("http://localhost/room?r=" + roomId)).headers.get("x-middleware-next")).toBe("1");
  });

  it("without fan pages a room still needs a code for everything", async () => {
    const rooms = await import("../../app/api/rooms/route");
    expect((await rooms.POST(roomReq({ action: "join", roomId: "0".repeat(32) }))).status).toBe(401);
  });

  it("GET /api/access says whether the session is a pupil, so the studio can hide public features", async () => {
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const res = await adminRoute.POST(post("/api/admin/access", { action: "create-class", name: "Klas 4D", count: 1, until, youth: true, schoolConsent: true }, { cookie: admin() }));
    const { codes } = (await res.json()) as { codes: string[] };
    const pupil = cookieOf(await accessRoute.POST(post("/api/access", { code: codes[0], adult: false, school: true, privacy: true })));
    const me = (cookie?: string) => accessRoute.GET(new Request("http://localhost/api/access", { headers: cookie ? { cookie } : {} })).then((r) => r.json());
    expect(await me(pupil)).toEqual({ youth: true });
    expect(await me(admin())).toEqual({ youth: false });
    expect(await me()).toEqual({ youth: false });
  });
});
