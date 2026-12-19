import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { isAdmin } from "@/server/alpha/accounts";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";
import { fanPagesEnabled } from "@/server/fan/store";
import { scoutStore } from "@/server/fan/scout";
import { levelName } from "@/ui/maker-level";
import { ScoutRequest } from "@/ui/ScoutRequest";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "PromptPlay — talent scouten", robots: { index: false, follow: false } };

const ROLE: Record<string, string> = { music: "Muziek", photo: "Foto", dance: "Dans" };
const nl = (n: number) => n.toLocaleString("nl-NL");

/**
 * The scout side for labels: makers who chose to be visible (from Zilver, shown as "opkomend"), with numbers from real fans, counted
 * fairly. Labels (and the admin, to look) only. A label can ask for contact; the maker decides.
 */
export default async function Page() {
  const cfg = alphaConfig();
  if (!cfg.gateEnabled || !fanPagesEnabled()) notFound();
  const session = activeSession((await cookies()).get(SESSION_COOKIE)?.value, Math.floor(Date.now() / 1000), cfg);
  const s = scoutStore();
  const label = session ? s.isLabel(session.tid) : false;
  if (!label && !isAdmin(session, cfg)) notFound();
  const list = s.list();
  return (
    <main className="page studio scout" data-testid="scout">
      <header className="studio-top"><p className="eyebrow">promptplay · scouten</p><a href="/games">Galerij</a></header>
      <h1>Talent met echte fans</h1>
      <p>
        Deze makers kozen er zelf voor om zichtbaar te zijn. Hun cijfers komen van echte fans: een apparaat telt hoogstens één keer per dag per game.
        &quot;Recent&quot; is de laatste twee weken, &quot;groei&quot; vergelijkt die met de twee weken ervoor.
      </p>
      <p className="muted small">Een contract maak je zelf met de maker; PromptPlay brengt jullie alleen in contact. Je ziet niets over fans.</p>
      {!label && <p className="notice small">Je kijkt als beheerder; contact aanvragen kan alleen met een labelcode.</p>}
      {list.length === 0 ? <p className="muted" data-testid="scout-empty">Nog niemand zichtbaar. Makers worden zichtbaar vanaf niveau Zilver, als ze dat zelf aanzetten.</p> : (
        <ul className="scout-list">
          {list.map((e) => (
            <li key={e.key} className="scout-card" data-testid={`scout-${e.key}`}>
              <p><b>{e.name}</b> · {ROLE[e.role] ?? e.role}{e.genre && ` · ${e.genre}`}{e.region && ` · ${e.region}`} <span className={`maker-badge maker-badge-${e.level}`}>{e.level === "zilver" ? "Opkomend" : levelName(e.level)}</span></p>
              {e.about && <p className="small">{e.about}</p>}
              <p className="small">
                {nl(e.plays)} keer gespeeld · {nl(e.returning)}× door terugkomers · {nl(e.followClicks)} klikken naar de maker · recent {nl(e.recent)}
                {e.growth !== null && ` (${e.growth >= 0 ? "+" : ""}${e.growth}%)`}
              </p>
              <p className="small">Speel: {e.games.map((g, i) => <span key={g.id}>{i > 0 && " · "}<a href={`/fan/${g.id}`} target="_blank" rel="noopener">{g.title}</a></span>)}</p>
              {label && <ScoutRequest makerKey={e.key} name={e.name} />}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
