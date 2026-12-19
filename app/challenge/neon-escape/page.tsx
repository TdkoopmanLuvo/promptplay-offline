import type { Metadata } from "next";
import { NeonChallenge } from "@/ui/NeonChallenge";

export const metadata: Metadata = { title: "promptplay — Neon Escape challenge", robots: { index: false, follow: false } };

/** Closed access: like every page, only for signed-in testers (src/server/alpha/guard.ts). */
export default function Page() {
  return <NeonChallenge />;
}
