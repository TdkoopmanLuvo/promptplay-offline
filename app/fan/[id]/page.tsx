import { notFound } from "next/navigation";
import { fanPagesEnabled } from "@/server/alpha/guard";
import { FanGame } from "@/ui/FanGame";

export const metadata = { title: "Speel | PromptPlay", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function FanPage({ params }: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) notFound();
  const { id } = await params;
  if (!/^[a-z2-7]{12}$/.test(id)) notFound();
  return <FanGame id={id} />;
}
