import { notFound } from "next/navigation";
import { MasterRender } from "@/ui/MasterRender";

export const dynamic = "force-dynamic";

/**
 * Only for making the PromptPlay masters (scripts/dj-catalog-render.mjs), in a separate container started
 * with PROMPTPLAY_MASTER_RENDER=1. Everywhere else this page does not exist.
 */
export default function Page() {
  if (process.env.PROMPTPLAY_MASTER_RENDER !== "1") notFound();
  return <MasterRender />;
}
