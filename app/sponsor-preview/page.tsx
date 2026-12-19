import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";
import { previewTesters, qaSetup } from "@/server/alpha/sponsor-preview";
import { SponsorPreview } from "@/ui/SponsorPreview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "promptplay — sponsorpilot (preview)", robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // proxy.ts already requires a valid tester session; this narrows it to the preview list.
  const cfg = alphaConfig();
  if (cfg.gateEnabled) {
    const session = activeSession((await cookies()).get(SESSION_COOKIE)?.value, Math.floor(Date.now() / 1000), cfg);
    if (!session || !previewTesters().includes(session.tid)) notFound();
  }
  return <SponsorPreview setup={qaSetup((await searchParams).setup)} />;
}
