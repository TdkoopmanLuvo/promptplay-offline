import "server-only";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import type { Duplex } from "node:stream";
import { connect as tlsConnect } from "node:tls";

/**
 * Outgoing mail for closed access, through the mailbox PromptPlay already has (Google Workspace on
 * getluvo.nl: smtp.gmail.com, port 465, an app password). No mail service, no dependency: a small SMTP
 * client over TLS. Two kinds of mail: a note to PromptPlay (info@getluvo.nl) that a new access request is
 * waiting, and (since 5 Dec 2026) the personal code to the person, once, when the admin approves the request.
 * Nothing else is ever mailed to them: no newsletter, no reminders.
 *
 * PROMPTPLAY_MAIL_OUTBOX=1 writes mails to <data dir>/mail-outbox.jsonl instead of sending them: for tests
 * and a preview without a mailbox. The rollout script removes it, so live always sends real mail.
 */

export interface MailConfig { host: string; port: number; user: string; pass: string; from: string }
export interface Mail { to: string; subject: string; text: string }

export function mailConfig(env: Record<string, string | undefined> = process.env): MailConfig | null {
  const { PROMPTPLAY_SMTP_HOST: host, PROMPTPLAY_SMTP_USER: user, PROMPTPLAY_SMTP_PASS: pass } = env;
  const from = env.PROMPTPLAY_MAIL_FROM || user;
  if (!host || !user || !pass || !from) return null;
  return { host, port: Number(env.PROMPTPLAY_SMTP_PORT || 465), user, pass, from };
}
export const mailOutbox = (env: Record<string, string | undefined> = process.env) => env.PROMPTPLAY_MAIL_OUTBOX === "1";
/** Can this server send (or, in outbox mode, record) mail at all? */
export const mailReady = (env: Record<string, string | undefined> = process.env) => mailOutbox(env) || !!mailConfig(env);

const SAFE_ADDR = /^[^\s<>\r\n]+@[^\s<>\r\n]+$/;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

/** The full message (headers + base64 UTF-8 body). Exported for tests. */
export function buildMessage(m: Mail, from: string, now = new Date()): string {
  if (!SAFE_ADDR.test(m.to) || !SAFE_ADDR.test(from)) throw new Error("bad address");
  const domain = from.split("@")[1];
  return [
    `From: PromptPlay <${from}>`,
    `To: <${m.to}>`,
    `Subject: =?UTF-8?B?${b64(m.subject.replace(/[\r\n]/g, " "))}?=`,
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(12).toString("hex")}@${domain}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "Auto-Submitted: auto-generated",
    "",
    wrap(b64(m.text)),
  ].join("\r\n");
}

/** One SMTP conversation: implicit TLS, AUTH PLAIN, one recipient. Rejects on any non-success reply. */
export async function smtpSend(cfg: MailConfig, m: Mail, open: () => Duplex = () => tlsConnect({ host: cfg.host, port: cfg.port, servername: cfg.host }), timeoutMs = 15_000): Promise<void> {
  const sock = open();
  let buf = "";
  const waiters: ((line: string) => void)[] = [];
  const replies: string[] = [];
  const failed = new Promise<never>((_, reject) => {
    sock.on("error", reject);
    sock.on("close", () => reject(new Error("connection closed")));
    setTimeout(() => reject(new Error("smtp timeout")), timeoutMs).unref?.();
  });
  failed.catch(() => {}); // settled after a normal QUIT too; only the races below act on it
  sock.setEncoding?.("utf8");
  sock.on("data", (chunk: string | Buffer) => {
    buf += chunk.toString();
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^\d{3} /.test(line) || !/^\d{3}-/.test(line)) { const w = waiters.shift(); if (w) w(line); else replies.push(line); }
    }
  });
  const reply = () => Promise.race([new Promise<string>((res) => { const r = replies.shift(); if (r !== undefined) res(r); else waiters.push(res); }), failed]);
  const expect = async (code: string) => { const line = await reply(); if (!line.startsWith(code)) throw new Error(`smtp: ${line.slice(0, 3)}`); };
  const send = (s: string) => sock.write(s + "\r\n");
  try {
    await expect("220");
    send(`EHLO ${cfg.from.split("@")[1]}`); await expect("250");
    send(`AUTH PLAIN ${Buffer.from(`\0${cfg.user}\0${cfg.pass}`).toString("base64")}`); await expect("235");
    send(`MAIL FROM:<${cfg.from}>`); await expect("250");
    send(`RCPT TO:<${m.to}>`); await expect("25");
    send("DATA"); await expect("354");
    const body = buildMessage(m, cfg.from).replace(/\r\n\./g, "\r\n..");
    sock.write(body + "\r\n.\r\n"); await expect("250");
    send("QUIT"); await expect("221").catch(() => {}); // the mail is accepted already; a missing goodbye is fine
  } finally {
    sock.destroy();
  }
}

/** Send (or record) a mail. Never throws: returns false when it could not be sent. Never logs addresses. */
export async function sendMail(m: Mail, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  try {
    if (mailOutbox(env)) {
      const dir = env.PROMPTPLAY_DATA_DIR || `${process.cwd()}/.data`;
      mkdirSync(dir, { recursive: true });
      appendFileSync(`${dir}/mail-outbox.jsonl`, JSON.stringify({ at: new Date().toISOString(), ...m }) + "\n", { mode: 0o600 });
      return true;
    }
    const cfg = mailConfig(env);
    if (!cfg) return false;
    await smtpSend(cfg, m);
    return true;
  } catch (e) {
    console.error("[access] mail not sent:", (e as Error).message.slice(0, 80));
    return false;
  }
}

const site = (env: Record<string, string | undefined> = process.env) => (env.PROMPTPLAY_PUBLIC_URL || "https://play.getluvo.nl").replace(/\/$/, "");
/** Where new requests are reported. */
export const notifyAddress = (env: Record<string, string | undefined> = process.env) => env.PROMPTPLAY_ACCESS_NOTIFY_EMAIL || "info@getluvo.nl";

export const mails = {
  /** To PromptPlay, not to the requester. Contains the address that asked, so the admin can recognise it. */
  newRequest: (to: string, requester: string): Mail => ({
    to, subject: "Nieuwe toegangsaanvraag voor PromptPlay",
    // The link stands alone on its line: with a period after it, some mail apps open "…/admin/access." (a 404).
    text: `${requester} vraagt toegang tot PromptPlay.\n\nKeur goed of weiger op de beheerpagina (log in met je beheercode):\n${site()}/admin/access\n\nBij goedkeuren mailt PromptPlay de persoonlijke code naar deze persoon. Lukt dat niet, dan zie je de code op de beheerpagina en stuur je hem zelf.\n\n— PromptPlay`,
  }),
  /**
   * To the person, once, when the admin approves: the personal link and code. The code is not stored in plain
   * text anywhere; this mail is the only copy besides the admin's screen.
   */
  invite: (to: string, code: string): Mail => ({
    to, subject: "Je toegang tot PromptPlay",
    text: `Hoi,\n\nJe aanvraag voor PromptPlay is goedgekeurd. Open deze persoonlijke link op je telefoon of computer:\n${site()}/access#code=${encodeURIComponent(code)}\n\nOf ga naar ${site()}/access, kies "Ik heb een uitnodigingscode" en vul deze code in:\n${code}\n\nDeel de link en de code niet met anderen: ze zijn alleen voor jou.\n\nHoe je een game van je eigen nummer, foto of dans maakt: ${site()}/maak\n\nGroet,\nTom van PromptPlay\n\nJe krijgt deze mail één keer, omdat je zelf toegang aanvroeg. PromptPlay stuurt je geen nieuwsbrief of reclame.`,
  }),
};
