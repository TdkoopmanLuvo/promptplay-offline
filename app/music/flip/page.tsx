import type { Metadata } from "next";
import { MusicFlip } from "@/ui/MusicFlip";

export const metadata: Metadata = { title: "Flip je riff · PromptPlay" };

export default function Page() {
  return <MusicFlip />;
}
