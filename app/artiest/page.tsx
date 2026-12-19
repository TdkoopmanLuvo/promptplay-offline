import type { Metadata } from "next";
import { ArtistFlow } from "@/ui/ArtistFlow";

export const metadata: Metadata = { title: "Voor makers · PromptPlay" };

export default function Page() {
  return <ArtistFlow />;
}
