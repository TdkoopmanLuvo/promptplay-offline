import { notFound } from "next/navigation";
import { fanPagesEnabled } from "@/server/alpha/guard";
import { FanClip } from "@/ui/FanClip";

export const metadata = { title: "Maak een clip | PromptPlay", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function FanClipPage({ params }: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) notFound();
  const { id } = await params;
  if (!/^[a-z2-7]{12}$/.test(id)) notFound();
  return <FanClip id={id} />;
}
