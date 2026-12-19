import type { Metadata } from "next";
import { MusicMixer } from "@/ui/MusicMixer";

export const metadata: Metadata = { title: "Mix met eigen opnames · PromptPlay" };

export default function Page() {
  return <MusicMixer />;
}
