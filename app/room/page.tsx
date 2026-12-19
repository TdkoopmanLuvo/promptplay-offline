import type { Metadata } from "next";
import { LiveRoom } from "@/ui/LiveRoom";
export const metadata: Metadata = { title: "Live multiplayer | PromptPlay", description: "Speel een live muntenspel met vrienden op eigen telefoon of pc." };
export default function Page() { return <LiveRoom />; }
