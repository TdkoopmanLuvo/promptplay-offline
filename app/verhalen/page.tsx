import type { Metadata } from "next";
import { Stories } from "@/ui/Stories";

export const metadata: Metadata = { title: "Wekelijkse verhalen · PromptPlay" };

export default function Page() {
  return <Stories />;
}
