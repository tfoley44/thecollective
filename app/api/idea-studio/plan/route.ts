import { handleStudioPlan } from "../../../../lib/studio-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

export async function POST(request: Request) {
  return handleStudioPlan(request);
}
