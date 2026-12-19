import type { Metadata } from "next";
import { ArtistFlow } from "@/ui/ArtistFlow";

/** /maker: the same three steps as /artiest, for musicians, photographers and dancers (?rol=foto, ?rol=dans). */
export const metadata: Metadata = { title: "Voor makers · PromptPlay" };

export default function Page() {
  return <ArtistFlow />;
}
