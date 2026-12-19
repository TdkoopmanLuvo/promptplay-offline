import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { accessStore, isAdmin } from "@/server/alpha/accounts";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession } from "@/server/alpha/guard";
import { mailOutbox, mailReady, notifyAddress } from "@/server/alpha/mail";
import { SESSION_COOKIE } from "@/server/alpha/session";
import { AdminAccess, AdminSwitch } from "@/ui/AdminAccess";
import { AdminClasses } from "@/ui/AdminClasses";
import { AdminFeatured } from "@/ui/AdminFeatured";
import { AdminLabels } from "@/ui/AdminLabels";
import { scoutStore } from "@/server/fan/scout";
import { fanPagesEnabled, fanStore, playable } from "@/server/fan/store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "PromptPlay — toegang beheren", robots: { index: false, follow: false } };

/**
 * Admin only (PROMPTPLAY_ADMIN_TESTERS or an admin invitation). Without closed access there is nothing to
 * manage (404). Someone signed in with a code that is not an admin code gets a clear page instead of a 404:
 * on 28 Nov the admin, signed in with another code, landed on "This page could not be found".
 */
export default async function Page() {
  const cfg = alphaConfig();
  if (!cfg.gateEnabled) notFound();
  const session = activeSession((await cookies()).get(SESSION_COOKIE)?.value, Math.floor(Date.now() / 1000), cfg);
  if (!isAdmin(session, cfg)) {
    return (
      <main className="page studio admin-access">
        <header className="studio-top"><p className="eyebrow">promptplay · beheer</p><a href="/">Terug</a></header>
        <h1>Alleen voor beheer</h1>
        <p className="notice" role="alert" data-testid="admin-not-admin">
          Je bent ingelogd met een code zonder beheerrechten. Aanvragen goedkeuren of weigeren kan alleen met je beheercode.
        </p>
        <AdminSwitch />
      </main>
    );
  }
  const store = accessStore(cfg)!;
  store.purge(Math.floor(Date.now() / 1000));
  const revoked = new Set(store.revokedTesters());
  const invites = store.invites();
  const mail = mailOutbox() ? "outbox" : mailReady() ? "on" : "off";
  return (
    <main className="page studio admin-access">
      <header className="studio-top"><p className="eyebrow">promptplay · beheer</p><a href="/">Terug</a></header>
      <h1>Toegang beheren</h1>
      <p><a href="/admin/cijfers" data-testid="admin-kerncijfers">Kerncijfers bekijken</a></p>
      {mail === "off" && <p className="notice" role="alert" data-testid="admin-no-mail"><b>Notificaties ontbreken:</b> mail is niet ingesteld, dus er gaat geen bericht naar {notifyAddress()}. Nieuwe aanvragen zie je alleen in deze lijst.</p>}
      {mail === "outbox" && <p className="notice" role="alert" data-testid="admin-no-mail"><b>Notificaties ontbreken:</b> testmodus, mails worden niet verstuurd maar op de server bewaard. Nieuwe aanvragen zie je alleen in deze lijst.</p>}
      <AdminAccess
        me={session!.tid}
        requests={store.requests().map((r) => ({ ...r, invite: invites.find((i) => i.requestId === r.id && i.revokedAt === null)?.tid ?? null }))}
        testers={cfg.invites.map((i) => ({ tid: i.tid, revoked: revoked.has(i.tid) }))}
      />
      <AdminClasses groups={store.classGroups()} />
      {fanPagesEnabled() && (
        <AdminFeatured games={fanStore().all().filter((m) => m.listed === true && playable(m)).sort((a, b) => b.created - a.created).map((m) => ({ id: m.id, title: m.title, artist: m.artist, role: m.role ?? "music", plays: m.plays, featured: m.featured === true }))} />
      )}
      {fanPagesEnabled() && (
        <AdminLabels labels={Object.entries(scoutStore().labels()).map(([tid, l]) => ({ tid, name: l.name }))} known={[...cfg.invites.map((i) => i.tid), ...invites.filter((i) => i.revokedAt === null).map((i) => i.tid)]} />
      )}
    </main>
  );
}
