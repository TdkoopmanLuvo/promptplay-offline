import type { Metadata } from "next";
import { limitConfig } from "@/server/alpha/limits";
import { StartGuide } from "@/ui/StartGuide";

export const metadata: Metadata = { title: "Startgids · PromptPlay", robots: { index: false, follow: false } };
// The limits come from the server configuration at request time (never raised here).
export const dynamic = "force-dynamic";

export default function Page() {
  const cfg = limitConfig(0);
  return <StartGuide limits={{ perWindow: cfg.testerPerWindow, perDay: cfg.testerPerDay }} />;
}
