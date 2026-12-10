import { notFound } from "next/navigation";
import { RenderClient } from "./RenderClient";

/**
 * Dev-only stage for the landing dioramas: /render?d=lend renders one scene on a transparent page, and
 * scripts/render-dioramas.sh screenshots each into public/3d/scene-<name>.png. Not served in production.
 */
export default async function RenderPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { d } = await searchParams;
  return <RenderClient name={d ?? "lend"} />;
}
