import type { Metadata } from "next";
import { AudioDj } from "@/ui/AudioDj";

export const metadata: Metadata = { title: "AI-DJ · PromptPlay" };

export default function Page() {
  return <AudioDj />;
}
