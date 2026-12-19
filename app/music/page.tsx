import type { Metadata } from "next";
import { MusicMaker } from "@/ui/MusicMaker";

export const metadata: Metadata = { title: "Muziek maken · PromptPlay" };

export default function Page() {
  return <MusicMaker />;
}
