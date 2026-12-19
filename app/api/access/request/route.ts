import { accessStore, normaliseEmail } from "@/server/alpha/accounts";
import { json, readJson, requestThrottle, sameOrigin } from "@/server/alpha/access-api";
import { alphaConfig } from "@/server/alpha/config";
import { mailReady, mails, notifyAddress, sendMail } from "@/server/alpha/mail";
import { clientKey } from "@/server/alpha/throttle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/access/request  { email, adult: true, privacy: true, website?: "" }
 *
 * Ask for access. This gives no access: the request goes to the admin list and, when mail is set up, a note
 * goes to info@getluvo.nl. The answer is the same ({ ok: true }) for a new address, a repeated one, one that
 * already has access or was rejected, and for requests dropped by the abuse limits, so it reveals nothing.
 * `website` is a hidden field that people never fill in; requests that fill it are dropped silently.
 */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const cfg = alphaConfig();
  const store = cfg.configured ? accessStore(cfg) : null;
  if (!store) return json({ error: "unavailable" }, 503);
  const ip = clientKey(request);
  if (requestThrottle.blocked(ip)) return json({ error: "too_many_attempts" }, 429);
  const body = await readJson(request);
  const email = normaliseEmail(body?.email);
  if (!email) return json({ error: "bad_request" }, 400);
  if (body?.adult !== true || body?.privacy !== true) return json({ error: "consent_required" }, 400);
  requestThrottle.fail(ip);
  if (typeof body?.website === "string" && body.website.trim() !== "") return json({ ok: true }); // bot
  const now = Math.floor(Date.now() / 1000);
  try {
    const added = store.addRequest(email, now);
    if (added.kind === "new" && mailReady() && store.takeMail(now)) {
      if (await sendMail(mails.newRequest(notifyAddress(), email))) store.markNotified(added.request.id);
    }
    return json({ ok: true });
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
