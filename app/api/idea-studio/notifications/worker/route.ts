import { handleStudioWorker } from "@/lib/studio-leads";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export function POST(request: Request) {
  return handleStudioWorker(request);
}
