import { handleStudioProviderEvents } from "@/lib/studio-provider-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export function POST(request: Request) {
  return handleStudioProviderEvents(request);
}
