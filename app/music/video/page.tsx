import type { Metadata } from "next";
import { DanceVideo } from "@/ui/DanceVideo";

export const metadata: Metadata = { title: "Dansvideo · PromptPlay" };

export default function Page() {
  return <DanceVideo />;
}
